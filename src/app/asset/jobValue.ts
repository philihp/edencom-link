// What one industry job is worth on the /asset "Total value" chart, at one
// moment. The rule, in TypeScript and tested; asset_value_jobs() in Postgres
// is its twin and does the real work (migration 20261130080258,
// docs/asset-valuation.md).
//
// The inputs leave the hangar at install, and the install fee leaves the
// wallet. So a job in progress holds what it consumed and what it cost, and
// gives it back as the product:
//
//   p     = (now − start) / (end − start), kept in [0, 1]; a paused job stops
//           at its pause_date
//   value = (1 − p) × (inputs + fee) + p × output
//
// so net worth stays flat on install, and a profitable job climbs in a
// straight line while it runs. Copying, invention and research are worth 0
// from install to delivery (blueprints stay out of the total). A ready job
// (finished, not delivered) is its output. A delivered job is 0: its output
// is in the hangar. A cancelled or reverted job is 0: EVE returns neither
// the materials nor the fee.
import { clamp, includes } from 'ramda'

import { hullCostMultiplier, SCC_SURCHARGE } from '../structure/eiv.ts'

// ESI job activity ids.
export const MANUFACTURING = 1
export const REACTION = 9

export type JobStatus = 'active' | 'paused' | 'ready' | 'delivered' | 'cancelled' | 'reverted'

const GONE: ReadonlyArray<string> = ['delivered', 'cancelled', 'reverted']

export const isValued = (activityId: number): boolean => activityId === MANUFACTURING || activityId === REACTION

export type JobTimes = {
  start: Date
  end: Date
  // Set while the job is paused.
  pause?: Date | null
}

// The share of the job done at `at`, in [0, 1]. A paused job stops at its
// pause. A job with no duration is done.
export const fractionDone = ({ start, end, pause }: JobTimes, at: Date): number => {
  const until = pause != null && pause < at ? pause : at
  const duration = end.getTime() - start.getTime()
  return duration > 0 ? clamp(0, 1, (until.getTime() - start.getTime()) / duration) : 1
}

export type JobWorth = {
  activityId: number
  status: JobStatus
  // fractionDone at the moment.
  done: number
  // The materials the job consumed, at the moment's price.
  input: number
  // runs × units per run × the moment's price.
  output: number
  // The install fee (ESI `cost`, or installFee's estimate).
  fee: number
}

export const jobValue = ({ activityId, status, done, input, output, fee }: JobWorth): number =>
  !isValued(activityId) || includes(status, GONE)
    ? 0
    : status === 'ready'
      ? output
      : (1 - done) * (input + fee) + done * output

export type FeeInput = {
  // ESI's `cost`: the fee the game billed. Null on some jobs (new corp jobs).
  cost: number | null
  // The job's EIV: runs × the ME0 bill at CCP's adjusted price at install.
  eiv: number
  // The system cost index for the activity at install.
  costIndex: number
  hullTypeId?: number | null
  // The facility tax rate, as a fraction.
  facilityTax: number
}

// The install fee: ESI's figure when it has one, else the game's formula,
//   EIV × (cost index × hull bonus + facility tax + SCC surcharge)
export const installFee = ({ cost, eiv, costIndex, hullTypeId, facilityTax }: FeeInput): number =>
  cost ?? eiv * (costIndex * hullCostMultiplier(hullTypeId) + facilityTax + SCC_SURCHARGE)

// The rig bonus scales with system security: highsec ×1, lowsec ×1.9,
// nullsec and wormholes ×2.1. Unknown security reads as nullsec. Range
// comparisons on the displayed (one-decimal) security.
export const rigSecurityMultiplier = (security: number | null | undefined): number => {
  if (security == null) return 2.1
  const shown = Math.round(security * 10) / 10
  if (shown >= 0.5) return 1
  if (shown > 0) return 1.9
  return 2.1
}

export type MaterialModifiers = {
  // Blueprint ME, 0–10 (reactions have none).
  me: number
  // Structure role bonus: 0.01 for an engineering complex building, or a
  // refinery reacting; else 0.
  role: number
  // The best fitted material rig covering the product: 0.02 (T1), 0.024 (T2).
  rig: number
  // rigSecurityMultiplier of the structure's system.
  sec: number
}

// What one material line consumes: the eve-industry cost() rule, with the
// game's rounding. Each run takes at least one unit.
export const consumedQuantity = (runs: number, base: number, { me, role, rig, sec }: MaterialModifiers): number =>
  Math.max(runs, Math.ceil(Math.round(runs * base * (1 - me / 100) * (1 - role) * (1 - rig * sec) * 100) / 100))
