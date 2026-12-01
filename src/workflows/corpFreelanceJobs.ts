// corp-freelance-jobs as a Vercel Workflow (docs/industry-project/design.md
// section 4), in the per-corporation fan-out shape of corpContracts.ts, with
// one difference: the unit is a corporation that has an OPEN INDUSTRY PROJECT,
// not every corporation with a scoped character. A corporation with no
// project is never pulled.
//
// Each unit names its corporation, the characters there whose token carries
// the freelance scope (forEachCorporation falls back through them when one
// lacks the Project Manager role), and the owner of its oldest open project.
// A unit with no such character, or where no character holds the role, reads
// the public listing with no token (src/jobs/corpFreelanceJobs.js).
//
// Both triggers start() this: the hourly cron route bare, the refresh button
// of a project page with an OnDemandTarget that names the corporation.
// corp_freelance_job is written in place, so a retried or replayed step is
// harmless.

import { map, reduce, splitEvery, transpose } from 'ramda'

import type { OnDemandTarget } from './lib'

type Unit = { corporationId: number; userId: string | null; registrationIds: string[] }

// Only different corporations run at the same time; two lanes, as the other
// per-corporation jobs.
const LANES = 2

// Step: the units of a scheduled run. Lazy import for the usual build-time
// env-vars reason.
async function enumerateUnits(): Promise<Unit[]> {
  'use step'
  const { enumerateFreelanceCorporations } = await import('@/jobs/corpFreelanceJobs.js')
  return (await enumerateFreelanceCorporations()) as Unit[]
}

// Step: pull one corporation.
async function syncCorporation(unit: Unit, taskId?: string) {
  'use step'
  const { withRefreshTask } = await import('./lib')
  const { runCorpFreelanceJobs } = await import('@/jobs/corpFreelanceJobs.js')
  await withRefreshTask(taskId, () => runCorpFreelanceJobs(unit))
}

export async function corpFreelanceJobsWorkflow(target?: OnDemandTarget) {
  'use workflow'
  const units: Unit[] =
    target?.corporationId != null
      ? [
          {
            corporationId: target.corporationId,
            userId: target.userId ?? null,
            registrationIds: target.registrationIds ?? [],
          },
        ]
      : await enumerateUnits()

  // Round-robin the units into LANES lanes; identical on every replay.
  const lanes = transpose(splitEvery(LANES, units))

  const failures: number[] = []
  const drainLane = (lane: Unit[]): Promise<void> =>
    reduce(
      (p, unit) =>
        p.then(() =>
          syncCorporation(unit, target?.taskId).catch((err) => {
            console.error(`[corp-freelance-jobs] corp ${unit.corporationId} failed:`, err)
            failures.push(unit.corporationId)
          })
        ),
      Promise.resolve(),
      lane
    )
  await Promise.all(map(drainLane, lanes))

  if (failures.length > 0) {
    throw new AggregateError(
      map((corporationId) => new Error(`corp ${corporationId} failed`), failures),
      `corp-freelance-jobs: ${failures.length} corp step(s) failed`
    )
  }
}
