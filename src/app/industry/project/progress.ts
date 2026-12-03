// Progress of an industry project (docs/industry-project/design.md section 6):
// the four parts of a bar, the overall bar weighted by value, and what the
// open units cost to buy at Jita split.
//
// A need is in four parts, in this order: delivered (in hand), in build
// (locked by a build that ESI shows), called (a pilot said they will build
// it), open. The parts never pass the need: a second build of the same units
// shows the bar as full and no more.
//
// Pure: no I/O. The page feeds it the stored bill, the counts and the prices.
import { filter, map, reduce } from 'ramda'

export type NeedCounts = {
  // The stored bill: what the project needs of this type.
  quantity: number
  // A blueprint makes the type. Only these needs are in the overall bar.
  buildable: boolean
  // Units in hand: delivered to a freelance job, or allocated from stock.
  inHand: number
  // Units locked by builds in progress.
  locked: number
  // Units that pilots called and that no build covers yet.
  tentative: number
  // The Jita split of one unit, or null when the market has no bid and no ask.
  price: number | null
}

export type Parts = { whole: number; delivered: number; inBuild: number; called: number; open: number }

const atLeastZero = (n: number): number => Math.max(0, n)

// The four parts of one need.
export const needParts = (n: NeedCounts): Parts => {
  const delivered = Math.min(atLeastZero(n.inHand), n.quantity)
  const inBuild = Math.min(atLeastZero(n.locked), n.quantity - delivered)
  const called = Math.min(atLeastZero(n.tentative), n.quantity - delivered - inBuild)
  return { whole: n.quantity, delivered, inBuild, called, open: n.quantity - delivered - inBuild - called }
}

const NOTHING: Parts = { whole: 0, delivered: 0, inBuild: 0, called: 0, open: 0 }

const addParts = (a: Parts, b: Parts): Parts => ({
  whole: a.whole + b.whole,
  delivered: a.delivered + b.delivered,
  inBuild: a.inBuild + b.inBuild,
  called: a.called + b.called,
  open: a.open + b.open,
})

const isBuildable = (n: NeedCounts): boolean => n.buildable

// The components that pilots build, in units. A material that is bought is
// not in it.
export const overallParts = (needs: readonly NeedCounts[]): Parts =>
  reduce(addParts, NOTHING, map(needParts, filter(isBuildable, needs)))

const scale = (parts: Parts, by: number): Parts => ({
  whole: parts.whole * by,
  delivered: parts.delivered * by,
  inBuild: parts.inBuild * by,
  called: parts.called * by,
  open: parts.open * by,
})

// One need in ISK: each unit counts for the Jita split of its type. A need
// with no price counts for nothing.
const valueParts = (n: NeedCounts): Parts => scale(needParts(n), n.price ?? 0)

const hasNoPrice = (n: NeedCounts): boolean => n.price == null

export type Overall = {
  // 'value': `parts` are ISK, each unit weighted by the Jita split of its
  // type. 'units': no component has a price, so `parts` are the units.
  by: 'value' | 'units'
  parts: Parts
  // The same components in units, for the line below the headline.
  units: Parts
  // Components with no price. A bar by value leaves them out.
  unpriced: number
}

// The overall bar of a project (the owner's rule, 2026-12-03): the components
// that pilots build, each unit weighted by its value. So 2,000 cheap units
// do not fill the bar while the costly ones are open. When no component has
// a price the bar falls back to units, so it is never empty for that reason.
export const overallProgress = (needs: readonly NeedCounts[]): Overall => {
  const built = filter(isBuildable, needs)
  const value = reduce(addParts, NOTHING, map(valueParts, built))
  const units = overallParts(needs)
  return value.whole > 0
    ? { by: 'value', parts: value, units, unpriced: filter(hasNoPrice, built).length }
    : { by: 'units', parts: units, units, unpriced: 0 }
}

// A part as a fraction of the whole, for a bar segment and a legend.
export const share = (part: number, whole: number): number => (whole > 0 ? part / whole : 0)

export type Priced = {
  units: number
  isk: number
  // Types with units to price and no bid and no ask. They add nothing to isk.
  unpriced: number
}

const NO_PRICE: Priced = { units: 0, isk: 0, unpriced: 0 }

const addPriced =
  (unitsOf: (n: NeedCounts) => number) =>
  (acc: Priced, n: NeedCounts): Priced => {
    const units = unitsOf(n)
    return {
      units: acc.units + units,
      isk: acc.isk + (n.price == null ? 0 : units * n.price),
      unpriced: acc.unpriced + Number(units > 0 && n.price == null),
    }
  }

const notBuiltUnits = (n: NeedCounts): number => {
  const parts = needParts(n)
  return parts.called + parts.open
}

// What it costs to buy every unit that nobody builds: the called and the open
// parts of the overall bar, at Jita split.
export const costToBuy = (needs: readonly NeedCounts[]): Priced =>
  reduce(addPriced(notBuiltUnits), NO_PRICE, filter(isBuildable, needs))

// The value of the whole bill at Jita split, the bought materials included.
export const billValue = (needs: readonly NeedCounts[]): Priced =>
  reduce(
    addPriced((n) => n.quantity),
    NO_PRICE,
    needs
  )
