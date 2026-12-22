// MCP tools that pull a job's data from ESI now, as the refresh buttons of
// /account/registrations do: refresh_job starts the runs, refresh_status
// reads how they went. One call is one job for one character (the owner's
// rule, 2026-12-22): refreshing everything must not be easy. The rules of which runs a call asks for are the pure
// refreshQuery.ts.
//
// refresh_job does not call ESI in the call. It starts the same on-demand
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

const startRun = async (userId: string, run: Run): Promise<string> => {
  if (run.job === 'corp-freelance-jobs') return dispatchFreelanceJobs(userId, run.corporationId as number)
  const target = run.registrationId == null ? null : { id: run.registrationId, name: run.characterName }
  return dispatchSingleJob(userId, run.job, target)
}

const OUTCOME_NOTE: Record<string, string> = {
  started: 'A run began. Read its state with refresh_status, then read the data again.',
  covered:
    'No run began: a run of the same work is going or ended in the last 10 minutes. Read its state with refresh_status.',
  'no-character': 'No run began: no character of yours is in that corporation.',
}

export const registerRefreshTools = (server: McpServer): void => {
  server.registerTool(
    'refresh_job',
    {
      title: 'Pull fresh data from ESI now',
      description:
        "Start one extract job that pulls data from ESI now, for one character, as one refresh button of /account/registrations does, instead of waiting for the schedule. One call is one job for one character: ask the user which job and which character, and never loop over jobs or characters to refresh everything. A character job (character-*) runs for that character. A corporation job (corp-*) runs for that character's corporation. corp-freelance-jobs runs only for a corporation with an open industry project of the user's. A shared job takes no character and runs only for an admin. Nothing runs while a run of the same work is going or ended in the last 10 minutes. A run takes seconds to minutes; read its state with refresh_status, then read the data again. Nothing changes in game.",
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
      inputSchema: z.object({
        job: z
          .enum(JOB_NAMES as [string, ...string[]])
          .describe(
            'The one job to run. For industry jobs: character-industry-jobs or corp-industry-jobs. For assets: character-assets or corp-assets.'
          ),
        character: z
          .string()
          .optional()
          .describe(
            "The exact name of the one character of the user's to refresh for (for a corporation job, one in that corporation). Required for every job but a shared one."
          ),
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
      const needsChancellor = JOBS.find((e) => e.job === args.job)?.kickable === 'chancellor'
      const needsProjects = args.job === 'corp-freelance-jobs'
      const [chancellor, openProjectCorporations] = await Promise.all([
        needsChancellor ? isChancellor(userId) : Promise.resolve(false),
        needsProjects ? loadOpenProjectCorporations(supabase, userId) : Promise.resolve(new Set<number>()),
      ])

      const plan = planRefresh(args, { catalog: JOBS, registrations, chancellor, openProjectCorporations })
      if (!plan.ok) return textResult(plan.message)

      const outcome = await startRun(userId, plan.run)
      return textResult({
        job: plan.run.job,
        character: plan.run.characterName,
        outcome,
        note: OUTCOME_NOTE[outcome],
      })
    }
  )

  server.registerTool(
    'refresh_status',
    {
      title: 'State of your recent refreshes',
      description:
        'The on-demand runs of your account (refresh_job, the refresh buttons of the site, a character add), newest first: job, character, status (pending, running, done, error), when it was asked for, began and ended, and the error. When a run is done, read the data again.',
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
