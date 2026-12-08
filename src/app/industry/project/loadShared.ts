// Reads for a project that is opened by someone who is not its owner
// (docs/industry-project/design.md section 8), and for the link preview card.
// On the service role, since the project tables are owner-only under RLS; so
// every read here names the one project, and the caller has asked access.ts
// first. A visitor gets the project, its needs, its jobs and its
// contributors. The stock panel, with the places of the stacks, stays the
// owner's: only the units by type come from the stock here, since the bars
// count them.
import type { SupabaseClient } from '@supabase/supabase-js'
import { map, reduce } from 'ramda'

import { createServiceClient } from '@/utils/supabase/service'

import type { Participant } from './contributors'
import type { LinkedJob } from './freelance'
import {
  corporationLabel,
  corporationNames,
  loadLinkedJobs,
  loadParticipants,
  loadProgressHistory,
  readAll,
  type Project,
  withPilotCorporations,
} from './load'
import type { ProgressPoint } from './timeline'

type AllocatedRow = { type_id: number | string; quantity: number | string }

// The units of stock that the project holds, by type (allocatedByType of
// stock.ts, with no place and no stack).
export const loadAllocated = async (supabase: SupabaseClient, projectId: string): Promise<Record<number, number>> =>
  reduce(
    (acc: Record<number, number>, r: AllocatedRow) => ({
      ...acc,
      [Number(r.type_id)]: (acc[Number(r.type_id)] ?? 0) + Number(r.quantity),
    }),
    {},
    await readAll<AllocatedRow>('allocated units', (from, to) =>
      supabase
        .from('industry_project_stock')
        .select('type_id, quantity')
        .eq('project_id', projectId)
        .eq('status', 'held')
        .order('id')
        .range(from, to)
        .returns<AllocatedRow[]>()
    )
  )

export type SharedProject = {
  linked: LinkedJob[]
  participants: Participant[]
  history: ProgressPoint[]
  allocated: Record<number, number>
  corporationName: string | null
}

// The jobs and the units in hand: what the overall bar needs, and all that
// the link preview card reads.
export const loadSharedProgress = async (
  project: Project
): Promise<{ linked: LinkedJob[]; allocated: Record<number, number> }> => {
  const service = createServiceClient()
  const [linked, allocated] = await Promise.all([
    loadLinkedJobs(service, project.id),
    loadAllocated(service, project.id),
  ])
  return { linked, allocated }
}

export const loadSharedProject = async (project: Project): Promise<SharedProject> => {
  const service = createServiceClient()
  const corporationId = project.corporationId
  const [{ linked, allocated }, corpNames] = await Promise.all([
    loadSharedProgress(project),
    corporationNames(service, corporationId == null ? [] : [corporationId]),
  ])
  const jobIds = map((l) => l.job.jobId, linked)
  const [participants, history] = await Promise.all([
    loadParticipants(service, jobIds).then((rows) => withPilotCorporations(service, rows)),
    loadProgressHistory(service, jobIds),
  ])
  return {
    linked,
    participants,
    history,
    allocated,
    corporationName: corporationId == null ? null : corporationLabel(corpNames, corporationId),
  }
}
