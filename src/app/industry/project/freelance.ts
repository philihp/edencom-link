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
  expiresAt: string | null
  lastModified: string
}

const ACTIVE = 'Active'
const DELIVER_ITEM = 'DeliverItem'

export const isActive = (job: FreelanceJob): boolean => job.state === ACTIVE

// Progress in units of the item. A job counts `multiplier` progress for each
// unit; in every real job read so far the multiplier is 1.
export const unitsOf = (progress: number, multiplier: number | null): number =>
  multiplier != null && multiplier > 0 ? Math.floor(progress / multiplier) : progress

// ── Why a job is not linked ─────────────────────────────────────────────────
// One freelance job fills one need. Linking comes with the next stage; until
// then every job is in the list, with what will happen to it.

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
  // It takes one type that the project needs. It can be linked.
  | { kind: 'need'; typeId: number }

export const notLinkedReason = (job: FreelanceJob, needTypeIds: ReadonlySet<number>): NotLinked => {
  if (job.method == null) return { kind: 'no-detail' }
  if (job.method !== DELIVER_ITEM) return { kind: 'not-delivery', method: job.method }
  if (job.itemGroupIds.length > 0) return { kind: 'item-group' }
  if (job.itemTypeIds.length > 1) return { kind: 'several-types', count: job.itemTypeIds.length }
  if (job.itemTypeIds.length === 0) return { kind: 'no-type' }
  const typeId = job.itemTypeIds[0]
  return needTypeIds.has(typeId) ? { kind: 'need', typeId } : { kind: 'no-need', typeId }
}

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
        `Takes ${typeName ?? `#${typeId}`}, a component of this project. The link comes with the next stage.`
    )
    .exhaustive()

export type NotLinkedRow = { job: FreelanceJob; reason: NotLinked }

// The jobs that can be linked first, then by name.
const inNotLinkedOrder = sortWith<NotLinkedRow>([
  ascend((r) => Number(r.reason.kind !== 'need')),
  ascend((r) => r.job.name.toLowerCase()),
])

// The "not linked" list of a project: the corporation's ACTIVE jobs, each
// with its reason. A finished job is not in it.
export const notLinkedRows = (jobs: readonly FreelanceJob[], needTypeIds: ReadonlySet<number>): NotLinkedRow[] =>
  inNotLinkedOrder(
    map(
      (job: FreelanceJob): NotLinkedRow => ({ job, reason: notLinkedReason(job, needTypeIds) }),
      filter(isActive, [...jobs])
    )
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

// The owner's warning for one corporation, or null when there is nothing to
// say. Each one ends at /account/registrations, where the grant is given.
export const accessNotice = (access: CorporationAccess, corporationName: string): string | null =>
  match(access)
    .with({ kind: 'manager' }, { kind: 'pending' }, () => null)
    .with(
      { kind: 'no-grant' },
      () =>
        `We cannot read the freelance jobs of ${corporationName} as a manager: no character of yours in it grants "Corporation freelance jobs". ${PUBLIC_ONLY}`
    )
    .with(
      { kind: 'refused' },
      ({ reason }) =>
        `We cannot read the freelance jobs of ${corporationName} as a manager: ${reason}. A character with the Project Manager or Director role must grant "Corporation freelance jobs". ${PUBLIC_ONLY}`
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
