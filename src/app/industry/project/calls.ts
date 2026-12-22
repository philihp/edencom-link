// Calls and build checks of an industry project (docs/industry-project/
// design.md section 7). A call is a pilot's statement "I will deliver Q of
// this component". It is a courtesy: it reserves nothing. Only a build that
// ESI shows locks units, until that industry job is delivered. A delivery
// needs no call, and the delivery has the credit whoever called.
//
// For one need: required R, in hand H. For each call: quantity Q, delivered
// by the account's characters to the need's jobs C, build units given to the
// call B.
//
//   locked(c)    = max(0, min(Q, B) − C)       in build, not yet delivered
//   tentative(c) = max(0, Q − C − locked(c))   no build behind it
//   open         = max(0, R − H − Σ locked)    what anyone can still call
//
// Pure: no I/O. loadCalls.ts reads the rows.
import { ascend, filter, groupBy, head, map, reduce, sortWith, sum } from 'ramda'

// ── Which call a build job counts for ──────────────────────────────────────

// A call as the allocation needs it. `account` is the account's key (never
// sent to a page); `id` names the call.
export type CallFact = { id: string; account: string; typeId: number; quantity: number; createdAt: string }

// A manufacturing job in progress (industry_project_call_builds()).
export type BuildJob = {
  jobId: number
  typeId: number
  units: number
  // The account that holds the installer, or null.
  installer: string | null
  // The accounts that direct the job's corporation.
  directors: readonly string[]
}

const oldestFirst = sortWith<CallFact>([ascend((c) => c.createdAt), ascend((c) => c.id)])

// The account a job counts for: the installer's when that account has a call
// for the type; else the directing account whose call for the type was made
// first; else nobody.
const accountOf = (job: BuildJob, calls: readonly CallFact[]): string | null => {
  const forType = oldestFirst(filter((c: CallFact) => c.typeId === job.typeId, [...calls]))
  const has = (account: string): boolean => forType.some((c) => c.account === account)
  return job.installer != null && has(job.installer)
    ? job.installer
    : (head(filter((c: CallFact) => job.directors.includes(c.account), forType))?.account ?? null)
}

// The build units behind each call, by call id. One job counts once, for one
// account. An account's units for a type go to its calls for that type in the
// order the calls were made, each up to its quantity: so one build is never
// counted in two projects.
export const buildUnitsByCall = (calls: readonly CallFact[], jobs: readonly BuildJob[]): Record<string, number> => {
  const units = reduce(
    (acc: Record<string, number>, job: BuildJob) => {
      const account = accountOf(job, calls)
      const key = `${account}:${job.typeId}`
      return account == null ? acc : { ...acc, [key]: (acc[key] ?? 0) + job.units }
    },
    {},
    jobs
  )
  const groups = groupBy((c: CallFact) => `${c.account}:${c.typeId}`, [...calls])
  return Object.fromEntries(
    Object.entries(groups).flatMap(
      ([key, group]) =>
        oldestFirst(group ?? []).reduce(
          (acc: { left: number; out: Array<[string, number]> }, c) => {
            const given = Math.min(c.quantity, acc.left)
            return { left: acc.left - given, out: [...acc.out, [c.id, given] as [string, number]] }
          },
          { left: units[key] ?? 0, out: [] }
        ).out
    )
  )
}

// ── The state of one need ──────────────────────────────────────────────────

// A call of one need, as the page has it: under its claimant, with no
// account.
export type NeedCall = {
  claimantId: number
  name: string
  quantity: number
  // Units that the claimant's characters delivered to the need's jobs.
  delivered: number
  // Build units given to this call.
  build: number
}

export type CallState = NeedCall & {
  locked: number
  tentative: number
  // The tentative part no longer fits in what is open.
  pushedOut: boolean
}

export type NeedCallState = {
  calls: CallState[]
  // Σ locked, as the builds say: it can pass what the need has left.
  locked: number
  // Σ tentative.
  tentative: number
  // What anyone can still call.
  open: number
  // Builds together are more than the need has left, by this many units.
  overBuilt: number
}

const atLeastZero = (n: number): number => Math.max(0, n)

const lockedOf = (c: NeedCall): number => atLeastZero(Math.min(c.quantity, c.build) - c.delivered)

export const needCallState = (required: number, inHand: number, calls: readonly NeedCall[]): NeedCallState => {
  const left = atLeastZero(required - inHand)
  const locked = sum(map(lockedOf, calls))
  const open = atLeastZero(left - locked)
  const states = map((c): CallState => {
    const mine = lockedOf(c)
    const tentative = atLeastZero(c.quantity - c.delivered - mine)
    return { ...c, locked: mine, tentative, pushedOut: tentative > open }
  }, calls)
  return {
    calls: states,
    locked,
    tentative: sum(map((c) => c.tentative, states)),
    open,
    overBuilt: atLeastZero(locked - left),
  }
}

// The calls of one need out of the calls of a project. `deliveredOf` gives
// the units that a claimant's characters delivered to the need's jobs.
export const needCallsOf = <
  T extends { claimantId: number; name: string; typeId: number; quantity: number; build: number },
>(
  calls: readonly T[],
  typeId: number,
  deliveredOf: (claimantId: number) => number
): NeedCall[] =>
  map(
    (c: T): NeedCall => ({
      claimantId: c.claimantId,
      name: c.name,
      quantity: c.quantity,
      delivered: deliveredOf(c.claimantId),
      build: c.build,
    }),
    filter((c: T) => c.typeId === typeId, [...calls])
  )

// The most that this claimant can call: what they delivered, their own
// locked part, and what is open.
export const maxCall = (state: NeedCallState, claimantId: number, delivered: number): number => {
  const own = state.calls.find((c) => c.claimantId === claimantId)
  return delivered + (own?.locked ?? 0) + state.open
}

// ── The parts of a bar, by claimant ────────────────────────────────────────

export type CallShare = { claimantId: number; name: string; inBuild: number; called: number }

// What each call has of the in-build part and of the called part of a need's
// bar, in units. The parts of the bar never pass the need, so when the calls
// together are more, each is cut by the same part.
export const callShares = (state: NeedCallState, parts: { inBuild: number; called: number }): CallShare[] => {
  const cutLocked = state.locked > 0 ? Math.min(1, parts.inBuild / state.locked) : 0
  const cutCalled = state.tentative > 0 ? Math.min(1, parts.called / state.tentative) : 0
  return map(
    (c): CallShare => ({
      claimantId: c.claimantId,
      name: c.name,
      inBuild: c.locked * cutLocked,
      called: c.tentative * cutCalled,
    }),
    state.calls
  )
}

// The same over every need, each unit at the weight of its type: one row for
// each claimant, the largest first.
export const overallCallShares = (
  needs: ReadonlyArray<{ shares: readonly CallShare[]; weight: number }>
): CallShare[] => {
  const rows = needs.flatMap((n) =>
    map((s): CallShare => ({ ...s, inBuild: s.inBuild * n.weight, called: s.called * n.weight }), n.shares)
  )
  const byClaimant = groupBy((s: CallShare) => String(s.claimantId), rows)
  return Object.values(byClaimant).map((group): CallShare => {
    const all = group ?? []
    return {
      claimantId: all[0].claimantId,
      name: all[0].name,
      inBuild: sum(map((s) => s.inBuild, all)),
      called: sum(map((s) => s.called, all)),
    }
  })
}

// A whole number of units from a form field, or null.
export const parseCallQuantity = (raw: unknown): number | null => {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && /^\d{1,12}$/.test(raw.trim()) ? Number(raw) : NaN
  return Number.isSafeInteger(n) && n > 0 ? n : null
}

// The notice under a job that no character of the viewer accepted in game. It
// does not stop a call.
export const notAccepted = (j: { signedUp: number; limit: number | null }): string =>
  j.limit != null && j.signedUp >= j.limit
    ? 'None of your characters accepted this job, and it is full in game.'
    : 'None of your characters accepted this job. Accept it in game.'
