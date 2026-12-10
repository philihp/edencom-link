// The slices of the delivered part of the overall bar (docs/industry-project/
// design.md section 6, "Overall progress"): one for each claimant, the
// largest first; the small ones joined in one; the rest (stock allocated by
// hand, deliveries of a pull that gave no names) last, under the project's
// corporation. The amounts are in the units of the bar: ISK when the bar is
// by value, units when no type has a price.
//
// Pure: no I/O.
import { descend, filter, map, sortWith, sum } from 'ramda'

import type { Contributor } from './contributors.ts'

export type Slice =
  | { kind: 'pilot'; characterId: number; name: string; amount: number }
  | { kind: 'more'; count: number; amount: number }
  | { kind: 'rest'; amount: number }

// A slice of less than this part of the whole bar is joined with the others.
export const SMALL_SLICE = 0.01

// Amounts below this part of the whole are rounding, not a slice.
const NOTHING = 1e-9

type Claimed = { characterId: number; name: string; amount: number }

const largestFirst = sortWith<Claimed>([descend((s) => s.amount)])

export const claimSlices = (
  contributors: readonly Contributor[],
  by: 'value' | 'units',
  delivered: number,
  whole: number
): Slice[] => {
  if (!(delivered > 0) || !(whole > 0)) return []
  const raw = filter(
    (s: Claimed) => s.amount > 0,
    map(
      (c): Claimed => ({ characterId: c.characterId, name: c.name, amount: by === 'value' ? c.isk : c.units }),
      contributors
    )
  )
  // The pilots' counts can pass what the bar took (a job that took more than
  // its need): then each slice is cut by the same part.
  const claimed = sum(map((s) => s.amount, raw))
  const cut = claimed > delivered ? delivered / claimed : 1
  const pilots = largestFirst(map((s) => ({ ...s, amount: s.amount * cut }), raw))
  const large = filter((s: Claimed) => s.amount / whole >= SMALL_SLICE, pilots)
  const small = filter((s: Claimed) => s.amount / whole < SMALL_SLICE, pilots)
  const more = sum(map((s) => s.amount, small))
  const rest = delivered - sum(map((s) => s.amount, pilots))
  return [
    ...map((s): Slice => ({ kind: 'pilot', ...s }), large),
    // One small slice is the pilot's own; two or more are joined.
    ...(small.length === 1 ? [{ kind: 'pilot', ...small[0] } as Slice] : []),
    ...(small.length > 1 ? [{ kind: 'more', count: small.length, amount: more } as Slice] : []),
    ...(rest / whole > NOTHING ? [{ kind: 'rest', amount: rest } as Slice] : []),
  ]
}

// The middle of each slice as a part of the whole bar, for the card below it.
export const sliceCentres = (slices: readonly Slice[], whole: number): number[] =>
  slices.reduce(
    (acc: { at: number; centres: number[] }, s) => ({
      at: acc.at + s.amount,
      centres: [...acc.centres, whole > 0 ? (acc.at + s.amount / 2) / whole : 0],
    }),
    { at: 0, centres: [] }
  ).centres
