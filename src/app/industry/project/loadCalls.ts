// The calls of a project as its page shows them (calls.ts; design section
// 7): each under the main character of its account, with the build units
// that ESI shows behind it. On the service role, since a call belongs to its
// account and the page is read by others: the caller has asked access.ts
// first, and nothing here returns an account id.
import { chain, filter, map, uniq } from 'ramda'

import { createServiceClient } from '@/utils/supabase/service'

import { buildUnitsByCall, type BuildJob, type CallFact } from './calls'
import { mainsOf } from './loadClaimants'

// A call of the project, under its claimant.
export type ProjectCall = {
  claimantId: number
  name: string
  typeId: number
  quantity: number
  createdAt: string
  // Build units given to this call.
  build: number
}

type CallRow = {
  id: string
  project_id: string
  type_id: number | string
  user_id: string
  quantity: number | string
  created_at: string
}

type BuildRow = {
  job_id: number | string
  type_id: number | string
  units: number | string
  installer_user_id: string | null
  director_user_ids: string[] | null
}

const COLUMNS = 'id, project_id, type_id, user_id, quantity, created_at'

const toFact = (r: CallRow): CallFact => ({
  id: r.id,
  account: r.user_id,
  typeId: Number(r.type_id),
  quantity: Number(r.quantity),
  createdAt: r.created_at,
})

export const loadProjectCalls = async (projectId: string): Promise<ProjectCall[]> => {
  const service = createServiceClient()
  const { data: here, error } = await service
    .from('industry_project_call')
    .select(COLUMNS)
    .eq('project_id', projectId)
    .order('created_at')
    .returns<CallRow[]>()
  if (error) console.error(`[industry project] calls failed: ${error.message}`)
  const rows = here ?? []
  if (rows.length === 0) return []

  const userIds = uniq(map((r) => r.user_id, rows))
  const typeIds = uniq(map((r) => Number(r.type_id), rows))
  // The calls of the same accounts for the same types in every project: one
  // build is counted for one call only, the oldest first.
  const [{ data: all }, { data: builds, error: buildError }, mains] = await Promise.all([
    service
      .from('industry_project_call')
      .select(COLUMNS)
      .in('user_id', userIds)
      .in('type_id', typeIds)
      .returns<CallRow[]>(),
    service.rpc('industry_project_call_builds', { p_user_ids: userIds, p_type_ids: typeIds }).returns<BuildRow[]>(),
    mainsOf(userIds),
  ])
  if (buildError) console.error(`[industry project] build check failed: ${buildError.message}`)
  const jobs = map(
    (b: BuildRow): BuildJob => ({
      jobId: Number(b.job_id),
      typeId: Number(b.type_id),
      units: Number(b.units),
      installer: b.installer_user_id,
      directors: b.director_user_ids ?? [],
    }),
    (builds as BuildRow[] | null) ?? []
  )
  const given = buildUnitsByCall(map(toFact, all ?? rows), jobs)
  return chain((r: CallRow): ProjectCall[] => {
    const main = mains[r.user_id]
    // An account with no character left has no name to show the call under.
    return main
      ? [
          {
            claimantId: main.characterId,
            name: main.name,
            typeId: Number(r.type_id),
            quantity: Number(r.quantity),
            createdAt: r.created_at,
            build: given[r.id] ?? 0,
          },
        ]
      : []
  }, rows)
}

// The viewer's own calls among them: the calls under the viewer's main.
export const ownCalls = (calls: readonly ProjectCall[], ownCharacterIds: ReadonlySet<number>): ProjectCall[] =>
  filter((c: ProjectCall) => ownCharacterIds.has(c.claimantId), [...calls])
