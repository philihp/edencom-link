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
import { cache } from 'react'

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
} from './load'
import { loadProjectCalls, type ProjectCall } from './loadCalls'
import { foldParticipants } from './loadClaimants'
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
  calls: ProjectCall[]
}

type SharedProgress = { linked: LinkedJob[]; allocated: Record<number, number> }

const fetchProgress = async (projectId: string): Promise<SharedProgress> => {
  const service = createServiceClient()
  const [linked, allocated] = await Promise.all([loadLinkedJobs(service, projectId), loadAllocated(service, projectId)])
  return { linked, allocated }
}

// By project id, once for a request: the link preview and the visitor's page
// both read it.
const sharedProgressOf = cache(fetchProgress)

// The jobs and the units in hand: what the overall bar needs, and all that
// the link preview card reads.
export const loadSharedProgress = (project: Project): Promise<SharedProgress> => sharedProgressOf(project.id)

// The name of the project's corporation, once for a request, for the same
// two readers.
const fetchCorporationName = async (corporationId: number | null): Promise<string | null> =>
  corporationId == null
    ? null
    : corporationLabel(await corporationNames(createServiceClient(), [corporationId]), corporationId)

export const loadSharedCorporationName = cache(fetchCorporationName)

type Reads = {
  progress: (projectId: string) => Promise<SharedProgress>
  corporationName: (corporationId: number | null) => Promise<string | null>
}

const sharedProjectWith =
  (reads: Reads) =>
  async (project: Project): Promise<SharedProject> => {
    const service = createServiceClient()
    const [{ linked, allocated }, corporationName] = await Promise.all([
      reads.progress(project.id),
      reads.corporationName(project.corporationId),
    ])
    const jobIds = map((l) => l.job.jobId, linked)
    const [participants, history, calls] = await Promise.all([
      // Under their claimants: the name of an alt is not in what a visitor
      // gets, and so not in the stored copy.
      loadParticipants(service, jobIds).then(async (rows) => (await foldParticipants(service, rows)).participants),
      loadProgressHistory(service, jobIds),
      loadProjectCalls(project.id),
    ])
    return {
      linked,
      participants,
      history,
      allocated,
      corporationName,
      calls,
    }
  }

// For a page: the reads that the link preview makes too are made once.
export const loadSharedProject = sharedProjectWith({
  progress: sharedProgressOf,
  corporationName: loadSharedCorporationName,
})

// For the stored copy (visitorCopy.ts): every read is the builder's own.
export const fetchSharedProject = sharedProjectWith({
  progress: fetchProgress,
  corporationName: fetchCorporationName,
})
