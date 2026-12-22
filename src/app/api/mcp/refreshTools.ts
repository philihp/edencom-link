// MCP tools that pull a job's data from ESI now, as the refresh buttons of
// /account/registrations do: refresh_jobs starts the runs, refresh_status
// reads how they went. The rules of which runs a call asks for are the pure
// refreshQuery.ts.
//
// refresh_jobs does not call ESI in the call. It starts the same on-demand
// workflow run as a refresh button (dispatchSingleJob, or
// dispatchFreelanceJobs for the freelance jobs), so it has the same guards:
// a run of the same work in flight, or ended in the last 10 minutes, stands
// in for a new one (refreshCoalesce.ts), and the job then skips work that
// ended ok in the last 5 minutes. The runs write to the extract tables only,
// as the schedule does; nothing changes in game.
//
// The caller's characters, open projects and refresh tasks are read on the
// caller's bearer client, so RLS keeps them to the caller's own. The
// dispatcher writes refresh_task and starts the workflow on the service role,
// only for the registrations that read gave back.
import type { AuthInfo, McpServer } from '@modelcontextprotocol/server'
import { map, splitEvery } from 'ramda'
import { z } from 'zod'

import { isChancellor } from '@/app/account/settings/chancellor/chancellor'
import { dispatchFreelanceJobs, dispatchSingleJob } from '@/app/character/dispatchRefresh'
import { loadOpenProjectCorporations } from '@/app/industry/project/load'
import { JOBS } from '@/app/jobs/registry'
import { createBearerClient } from '@/utils/supabase/bearer'

import { textResult, type ToolResult } from './lib'
import { planRefresh, refreshableJobs, type Run } from './refreshQuery'

type ServerCtx = { http?: { authInfo?: AuthInfo } }

const callerFor = (ctx: ServerCtx) => {
  const token = ctx.http?.authInfo?.token
  const userId = ctx.http?.authInfo?.extra?.userId
  if (!token || typeof userId !== 'string') return null
  return { supabase: createBearerClient(token), userId }
}

const JOB_NAMES = refreshableJobs(JOBS)

// How many runs start at one time. Each start reads the account's recent
// tasks and, for a corporation job, the scoped tokens of the corporation.
const START_CONCURRENCY = 6

type Outcome = { job: string; character: string | null; outcome: string }

const startRun = async (userId: string, run: Run): Promise<Outcome> => {
  const character = run.characterName ?? run.registrationId
  try {
    if (run.job === 'corp-freelance-jobs') {
      const result = await dispatchFreelanceJobs(userId, run.corporationId as number)
      return { job: run.job, character, outcome: result }
    }
    const target = run.registrationId == null ? null : { id: run.registrationId, name: run.characterName }
    return { job: run.job, character, outcome: await dispatchSingleJob(userId, run.job, target) }
  } catch (err) {
    console.error(`[mcp refresh_jobs] ${run.job} for ${character ?? 'account'}:`, err)
    return { job: run.job, character, outcome: 'failed to start' }
  }
}

const startAll = async (userId: string, runs: Run[]): Promise<Outcome[]> =>
  splitEvery(START_CONCURRENCY, runs).reduce<Promise<Outcome[]>>(
    async (done, chunk) => [...(await done), ...(await Promise.all(map((r) => startRun(userId, r), chunk)))],
    Promise.resolve([])
  )

const OUTCOME_NOTE =
  'started: a run began. covered: a run of the same work is going or ended in the last 10 minutes, so none began. no-character: no character of yours is in that corporation. Read progress with refresh_status.'

export const registerRefreshTools = (server: McpServer): void => {
  server.registerTool(
    'refresh_jobs',
    {
      title: 'Pull fresh data from ESI now',
      description:
        'Start the extract jobs that pull data from ESI now, as the refresh buttons of /account/registrations do, instead of waiting for the schedule. A character job (character-*) runs once for each named character, or for all of yours. A corporation job (corp-*) runs once for each corporation of those characters. corp-freelance-jobs runs only for a corporation with an open industry project of yours. A shared job runs only for an admin. Nothing runs again while a run of the same work is going or ended in the last 10 minutes. The runs take seconds to minutes; read their state with refresh_status, then read the data again. Nothing changes in game.',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
      inputSchema: z.object({
        jobs: z
          .array(z.enum(JOB_NAMES as [string, ...string[]]))
          .min(1)
          .describe(
            'The jobs to run. For industry jobs: character-industry-jobs and corp-industry-jobs. For assets: character-assets and corp-assets.'
          ),
        characters: z
          .array(z.string())
          .optional()
          .describe('Names of your characters, exactly. Leave out for all of them. Shared jobs ignore it.'),
      }),
    },
    async (args, ctx): Promise<ToolResult> => {
      const caller = callerFor(ctx as ServerCtx)
      if (!caller) return textResult('Not signed in.')
      const { supabase, userId } = caller

      const { data, error } = await supabase.from('registration').select('id, name, corporation_id')
      if (error) return textResult(`Reading your characters failed: ${error.message}`)
      const registrations = (data ?? []).map(
        (r: { id: string; name: string | null; corporation_id: number | string | null }) => ({
          id: r.id,
          name: r.name,
          corporationId: r.corporation_id == null ? null : Number(r.corporation_id),
        })
      )
      const needsChancellor = args.jobs.some((j) => JOBS.find((e) => e.job === j)?.kickable === 'chancellor')
      const needsProjects = args.jobs.includes('corp-freelance-jobs')
      const [chancellor, openProjectCorporations] = await Promise.all([
        needsChancellor ? isChancellor(userId) : Promise.resolve(false),
        needsProjects ? loadOpenProjectCorporations(supabase, userId) : Promise.resolve(new Set<number>()),
      ])

      const plan = planRefresh(args, { catalog: JOBS, registrations, chancellor, openProjectCorporations })
      if (!plan.ok) return textResult(plan.message)

      const runs = await startAll(userId, plan.runs)
      return textResult({ runs, refused: plan.refused, note: OUTCOME_NOTE })
    }
  )

  server.registerTool(
    'refresh_status',
    {
      title: 'State of your recent refreshes',
      description:
        'The on-demand runs of your account (refresh_jobs, the refresh buttons of the site, a character add), newest first: job, character, status (pending, running, done, error), when it was asked for, began and ended, and the error. When a run is done, read the data again.',
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
      inputSchema: z.object({
        jobs: z.array(z.string()).optional().describe('Only these jobs.'),
        since_minutes: z
          .number()
          .int()
          .min(1)
          .max(1440)
          .optional()
          .describe('How far back to look, in minutes (default 60).'),
      }),
    },
    async (args, ctx): Promise<ToolResult> => {
      const caller = callerFor(ctx as ServerCtx)
      if (!caller) return textResult('Not signed in.')
      const since = new Date(Date.now() - (args.since_minutes ?? 60) * 60_000).toISOString()
      const query = caller.supabase
        .from('refresh_task')
        .select('job, character_name, status, created_at, started_at, ended_at, error')
        .gt('created_at', since)
        .order('created_at', { ascending: false })
        .limit(200)
      const { data, error } = await (args.jobs?.length ? query.in('job', args.jobs) : query)
      if (error) return textResult(`Reading your refreshes failed: ${error.message}`)
      return textResult({ since, tasks: data ?? [] })
    }
  )
}
