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
// Both triggers start() this: the cron route (every 5 minutes) bare, the refresh button
// of a project page with an OnDemandTarget that names the corporation.
// corp_freelance_job is written in place, so a retried or replayed step is
// harmless.
//
// After the pull of a corporation, a second step queues the thank-you EVE
// mail (a digest) for each pilot with a delivery to one of its projects that
// no mail covers yet
// (src/app/industry/project/sendThanks.ts). Best effort: a failure there is
// logged and never fails the pull, and the next run finds the same pilots.
// The same step then opens the page of each open project of the corporation,
// which makes the stored copy for visitors again
// (src/app/industry/project/warmCopies.ts). Best effort too.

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

// Step: what follows the pull of a corporation. Thank the pilots who
// delivered to its projects (the ledger row and the use-once id of each mail
// make a retried step harmless), then make the stored copies of its project
// pages again. One step, not two: each step of each run has a cost, and this
// runs every 5 minutes. A failure of the thanks does not stop the copies.
async function afterPull(corporationId: number) {
  'use step'
  const { thankContributors } = await import('@/app/industry/project/sendThanks')
  const { warmVisitorCopies } = await import('@/app/industry/project/warmCopies')
  await thankContributors(corporationId).catch((err) => {
    console.error(`[corp-freelance-jobs] thanks for corp ${corporationId} failed:`, err)
  })
  await warmVisitorCopies(corporationId)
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
          syncCorporation(unit, target?.taskId)
            .then(() =>
              afterPull(unit.corporationId).catch((err) => {
                console.error(
                  `[corp-freelance-jobs] the step after the pull of corp ${unit.corporationId} failed:`,
                  err
                )
              })
            )
            .catch((err) => {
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
