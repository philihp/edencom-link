// The freelance jobs of a project's corporation, as the project pages read
// them (docs/industry-project/design.md sections 4, 5 and 9): what a job
// delivers in units, why a job is not linked to a need, and what the last
// pulls say about our access to the corporation.
//
// Pure: no I/O. The loader (load.ts) feeds it the stored rows and the
// heartbeats; tested in test/industryProjectFreelance.test.ts.
import { ascend, filter, map, reduce, sortWith } from 'ramda'
import { match } from 'ts-pattern'

// The extract and its grant, as src/jobs/corpFreelanceJobs.js names them
// (which cannot be imported here: it drags the cron-side plumbing in).
export const FREELANCE_JOB = 'corp-freelance-jobs'
export const CORP_FREELANCE_SCOPE = 'esi-corporations.read_freelance_jobs.v1'

export type FreelanceJob = {
  jobId: string
  name: string
  state: string
  // The contribution method, or null while the job's detail is not read yet.
  method: string | null
  itemTypeIds: number[]
  itemGroupIds: number[]
  officeLocationIds: number[]
  progressCurrent: number
  progressDesired: number
  submissionMultiplier: number | null
  rewardPerContribution: number | null
  // The ISK of the reward that no pilot earned yet, as EVE reports it; null
  // for a job read before the extract stored it.
  rewardRemaining: number | null
  expiresAt: string | null
  lastModified: string
  // The most pilots that can sign up for the job in game (ESI's
  // `max_committed_participants`); null or absent: no limit known.
  participantLimit?: number | null
}

const ACTIVE = 'Active'
const DELIVER_ITEM = 'DeliverItem'

export const isActive = (job: FreelanceJob): boolean => job.state === ACTIVE

// Progress in units of the item. A job counts `multiplier` progress for each
// unit; in every real job read so far the multiplier is 1.
export const unitsOf = (progress: number, multiplier: number | null): number =>
  multiplier != null && multiplier > 0 ? Math.floor(progress / multiplier) : progress

// ── Why a job is not linked ─────────────────────────────────────────────────
// One freelance job fills one need of one project (design section 5). A new
// job is linked by the database after each pull; the list below holds the
// jobs of the corporation that this project does not hold, each with why.

export type NotLinked =
  // The detail is not read yet, so what the job takes is not known.
  | { kind: 'no-detail' }
  // Not an item delivery (a mining job, a kill job): it fills no need.
  | { kind: 'not-delivery'; method: string }
  // It takes an item group: its progress cannot be split by type.
  | { kind: 'item-group' }
  // It takes several types: its progress cannot be split by type.
  | { kind: 'several-types'; count: number }
  // It takes no type at all.
  | { kind: 'no-type' }
  // It takes one type, and the project has no need for it.
  | { kind: 'no-need'; typeId: number }
  // It takes one type that the project needs, and no project holds it: the
  // next pull links it, unless the jobs of the need already cover the need.
  | { kind: 'need'; typeId: number }
  // The same, and the owner took it off a project by hand, so the database
  // does not link it again.
  | { kind: 'held'; typeId: number }
  // The same, and another project of the viewer holds it.
  | { kind: 'elsewhere'; typeId: number; projectId: string; projectName: string }
  // The same, and the job is not active any more. Only a person links it.
  | { kind: 'closed'; typeId: number }

// What the page knows about the links of the corporation's jobs.
export type JobLinks = {
  // Jobs that this project holds. They are not in the list.
  here: ReadonlySet<string>
  // Jobs that another project of the viewer holds, by job id.
  elsewhere: ReadonlyMap<string, { projectId: string; projectName: string }>
  // Jobs the owner took off a project by hand.
  held: ReadonlySet<string>
}

export const NO_LINKS: JobLinks = { here: new Set(), elsewhere: new Map(), held: new Set() }

// A job that takes deliveries of exactly one item type: the only kind that
// can fill a need. The type, or null.
export const oneTypeOf = (job: FreelanceJob): number | null =>
  job.method === DELIVER_ITEM && job.itemGroupIds.length === 0 && job.itemTypeIds.length === 1
    ? job.itemTypeIds[0]
    : null

const onTheBill = (job: FreelanceJob, typeId: number, links: JobLinks): NotLinked => {
  const other = links.elsewhere.get(job.jobId)
  if (other) return { kind: 'elsewhere', typeId, projectId: other.projectId, projectName: other.projectName }
  if (links.held.has(job.jobId)) return { kind: 'held', typeId }
  return isActive(job) ? { kind: 'need', typeId } : { kind: 'closed', typeId }
}

export const notLinkedReason = (
  job: FreelanceJob,
  needTypeIds: ReadonlySet<number>,
  links: JobLinks = NO_LINKS
): NotLinked => {
  if (job.method == null) return { kind: 'no-detail' }
  if (job.method !== DELIVER_ITEM) return { kind: 'not-delivery', method: job.method }
  if (job.itemGroupIds.length > 0) return { kind: 'item-group' }
  if (job.itemTypeIds.length > 1) return { kind: 'several-types', count: job.itemTypeIds.length }
  if (job.itemTypeIds.length === 0) return { kind: 'no-type' }
  const typeId = job.itemTypeIds[0]
  return needTypeIds.has(typeId) ? onTheBill(job, typeId, links) : { kind: 'no-need', typeId }
}

// The owner can link the job to this project by hand.
export const canLink = (reason: NotLinked): reason is Extract<NotLinked, { typeId: number }> =>
  reason.kind === 'need' || reason.kind === 'held' || reason.kind === 'elsewhere' || reason.kind === 'closed'

// The reason as one sentence. `typeName` names the one type of a job that
// has one.
export const notLinkedText = (reason: NotLinked, typeName: string | null): string =>
  match(reason)
    .with({ kind: 'no-detail' }, () => 'The detail of this job is not read yet.')
    .with({ kind: 'not-delivery' }, ({ method }) => `Not an item delivery (${method}). It cannot be linked.`)
    .with(
      { kind: 'item-group' },
      () => 'Takes an item group. It cannot be linked: its progress cannot be split by type.'
    )
    .with(
      { kind: 'several-types' },
      ({ count }) => `Takes ${count} item types. It cannot be linked: its progress cannot be split by type.`
    )
    .with({ kind: 'no-type' }, () => 'Takes no item type. It cannot be linked.')
    .with(
      { kind: 'no-need' },
      ({ typeId }) => `Takes ${typeName ?? `#${typeId}`}, which is not on the bill of this project.`
    )
    .with(
      { kind: 'need' },
      ({ typeId }) =>
        `Takes ${typeName ?? `#${typeId}`}, a component of this project. The next pull links it, unless the jobs of that component cover it already.`
    )
    .with(
      { kind: 'held' },
      ({ typeId }) =>
        `Takes ${typeName ?? `#${typeId}`}. You took this job off a project, so it is not linked again by itself.`
    )
    .with(
      { kind: 'elsewhere' },
      ({ typeId, projectName }) => `Takes ${typeName ?? `#${typeId}`}. It is linked to your project ${projectName}.`
    )
    .with(
      { kind: 'closed' },
      ({ typeId }) =>
        `Takes ${typeName ?? `#${typeId}`}. The job is not active any more. Link it to count what it took in.`
    )
    .exhaustive()

export type NotLinkedRow = { job: FreelanceJob; reason: NotLinked }

// The jobs that can be linked first, then by name.
const inNotLinkedOrder = sortWith<NotLinkedRow>([
  ascend((r) => Number(!canLink(r.reason))),
  ascend((r) => r.job.name.toLowerCase()),
])

// An active job is always in the list. A job that is not active is in it only
// when a link would count something: it can be linked and it took units in.
const isListed = (row: NotLinkedRow): boolean =>
  isActive(row.job) || (canLink(row.reason) && row.job.progressCurrent > 0)

// The "not linked" list of a project: the corporation's jobs that this
// project does not hold, each with its reason.
export const notLinkedRows = (
  jobs: readonly FreelanceJob[],
  needTypeIds: ReadonlySet<number>,
  links: JobLinks = NO_LINKS
): NotLinkedRow[] =>
  inNotLinkedOrder(
    filter(
      isListed,
      map(
        (job: FreelanceJob): NotLinkedRow => ({ job, reason: notLinkedReason(job, needTypeIds, links) }),
        filter((job: FreelanceJob) => !links.here.has(job.jobId), [...jobs])
      )
    )
  )

// ── What a need holds ───────────────────────────────────────────────────────

// The units a job took in.
export const deliveredUnits = (job: FreelanceJob): number => unitsOf(job.progressCurrent, job.submissionMultiplier)

// A job with no real target carries the largest count the extract stores.
const NO_TARGET = Number.MAX_SAFE_INTEGER

// The units a job asks for, or null for a job with no real target.
export const targetUnits = (job: FreelanceJob): number | null =>
  job.progressDesired >= NO_TARGET ? null : unitsOf(job.progressDesired, job.submissionMultiplier)

// The reward ISK that a pilot can still earn from a job. A job that is not
// active pays nothing more. EVE's own figure where the job has one; else the
// units not yet delivered at the reward for one unit, and 0 when that is not
// known either.
export const remainingReward = (job: FreelanceJob): number => {
  if (!isActive(job)) return 0
  if (job.rewardRemaining != null) return job.rewardRemaining
  const target = targetUnits(job)
  return target == null || job.rewardPerContribution == null
    ? 0
    : Math.max(0, target - deliveredUnits(job)) * job.rewardPerContribution
}

// A job that a project holds, with the need it fills.
export type LinkedJob = { typeId: number; source: 'auto' | 'manual'; job: FreelanceJob }

// The units delivered to each need: the sum over its jobs (design section 6).
// The reward ISK still open over the jobs of one need.
export const remainingRewardOf = (linked: readonly LinkedJob[]): number =>
  reduce((sum: number, l: LinkedJob) => sum + remainingReward(l.job), 0, linked)

export const deliveredByType = (linked: readonly LinkedJob[]): Record<number, number> =>
  reduce(
    (acc: Record<number, number>, l: LinkedJob) => ({
      ...acc,
      [l.typeId]: (acc[l.typeId] ?? 0) + deliveredUnits(l.job),
    }),
    {},
    linked
  )

// ── What the last pulls say ─────────────────────────────────────────────────

// The newest finished run of the extract for one puller of one corporation,
// as latest_heartbeats() gives it. A row with a registration is a pull with a
// character's token; a row with none is the public listing, read with no
// token.
export type Beat = {
  registrationId: string | null
  endedAt: string
  ok: boolean | null
  error: string | null
  skippedReason: string | null
}

export type CorporationAccess =
  // The last good pull was a manager's: jobs, progress and names.
  | { kind: 'manager'; at: string }
  // No character of the account in the corporation grants the scope.
  | { kind: 'no-grant'; at: string | null }
  // A character grants the scope, and ESI refused it for the in-game role.
  | { kind: 'refused'; at: string | null; reason: string }
  // A character grants the scope, and its last pull failed.
  | { kind: 'failed'; at: string | null; error: string }
  // The last good pull was the public listing, for no reason we recorded.
  | { kind: 'public'; at: string }
  // A character grants the scope and nothing is pulled yet.
  | { kind: 'pending' }

const time = (beat: Beat): number => Date.parse(beat.endedAt) || 0

const newest = (beats: readonly Beat[]): Beat | null =>
  reduce<Beat, Beat | null>((best, beat) => (best == null || time(beat) > time(best) ? beat : best), null, beats)

const isGood = (beat: Beat): boolean => beat.ok === true && beat.skippedReason == null

// Our access to one corporation's freelance jobs. `grantedHere`: a character
// of the account, in the corporation today, holds a token with the scope.
// `beats`: the latest runs of the extract for the corporation.
//
// In one run a corporation gets a manager's pull or, when no character could
// do one, the public pull. So the newest GOOD run says which of the two we
// have now; an older manager's pull does not hide that today's is public.
export const corporationAccess = (grantedHere: boolean, beats: readonly Beat[]): CorporationAccess => {
  const good = newest(filter(isGood, beats))
  if (good?.registrationId != null) return { kind: 'manager', at: good.endedAt }
  const at = good?.endedAt ?? null
  if (!grantedHere) return { kind: 'no-grant', at }
  const tried = newest(filter((b) => b.registrationId != null, beats))
  if (tried?.skippedReason != null) return { kind: 'refused', at, reason: tried.skippedReason }
  if (tried?.ok === false) return { kind: 'failed', at, error: tried.error ?? 'unknown error' }
  return at == null ? { kind: 'pending' } : { kind: 'public', at }
}

// When the stored jobs were last read from ESI, by any pull.
export const lastPullAt = (access: CorporationAccess): string | null => (access.kind === 'pending' ? null : access.at)

const PUBLIC_ONLY = 'Until then the page shows the public jobs only, with no names.'

// How the grant is given. The registrations page has no tick box for a
// corporation job, so the grant is turned on in the request template on the
// ESI Access page (/settings/grants). Its save button, when the page is
// opened from here, goes on to EVE's sign-in, which asks for the new grant.
const HOW_TO_GRANT =
  'Tick it on the ESI Access page, press "Save and add character", and sign in at EVE Online with that character.'

// The owner's warning for one corporation, or null when there is nothing to
// say. The notice that draws it (grantNotice.tsx) ends with the links to the
// two pages.
export const accessNotice = (access: CorporationAccess, corporationName: string): string | null =>
  match(access)
    .with({ kind: 'manager' }, { kind: 'pending' }, () => null)
    .with(
      { kind: 'no-grant' },
      () =>
        `We cannot read the freelance jobs of ${corporationName} as a manager: no character of yours in it grants "Corporation freelance jobs". ${HOW_TO_GRANT} ${PUBLIC_ONLY}`
    )
    .with(
      { kind: 'refused' },
      ({ reason }) =>
        `We cannot read the freelance jobs of ${corporationName} as a manager: ${reason}. A character with the Project Manager or Director role must grant "Corporation freelance jobs". ${HOW_TO_GRANT} ${PUBLIC_ONLY}`
    )
    .with(
      { kind: 'failed' },
      ({ error }) =>
        `The last pull of the freelance jobs of ${corporationName} with a character's token failed: ${error}. ${PUBLIC_ONLY}`
    )
    .with(
      { kind: 'public' },
      () =>
        `The last pull of ${corporationName} read the public jobs only, with no names. The next pull tries your character again.`
    )
    .exhaustive()
