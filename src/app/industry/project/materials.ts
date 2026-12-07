// The raw materials of a component (docs/industry-project/design.md section
// 6, "Raw materials"): what the direct inputs of the component's blueprint
// cost at Jita split. The page shows it beside the Jita split of the
// component, as a guide for the reward of a freelance job.
//
// One level only: the inputs of the blueprint that makes the component, not
// the inputs of those inputs. The pilot's blueprint and structure are not
// known, so the cost uses one assumption: ME 10 on the component blueprint,
// and the structure inputs of the project. The module eve-industry does the
// arithmetic and the rounding, as it does for the bill.
//
// Pure: no I/O. The loader feeds it SDE rows and prices.
import { cost } from 'eve-industry'
import { ascend, descend, filter, map, reduce, sortWith, sum, zipWith } from 'ramda'

import { modifiers, type Assumption } from './bill.ts'

// The ME that a pilot's component blueprint is taken to have.
export const COMPONENT_ME = 10

export type RecipeMaterial = { typeId: number; quantity: number }

// The blueprint that makes a type: one run at ME 0.
export type Recipe = {
  // The units that one run makes.
  productQuantity: number
  materials: readonly RecipeMaterial[]
}

// One input for the whole need. `price` is the Jita split of one unit, or
// null when the market has no bid and no ask.
export type MaterialLine = { typeId: number; quantity: number; price: number | null }

export type MaterialCost = {
  // The runs that make the units, and the units those runs make.
  runs: number
  units: number
  lines: MaterialLine[]
  // The lines that have a price, in ISK.
  isk: number
  // Lines with no price. They add nothing to isk, so isk is a minimum.
  unpriced: number
  // The cost of one unit, or null when no line has a price.
  each: number | null
}

const runsFor = (units: number, productQuantity: number): number =>
  Math.max(1, Math.ceil(units / Math.max(1, productQuantity)))

const isPriced = (line: MaterialLine): boolean => line.price != null

const lineIsk = (line: MaterialLine): number => line.quantity * (line.price ?? 0)

// What it costs to build `units` of a component in one job.
export const materialCost = (
  recipe: Recipe,
  units: number,
  prices: Readonly<Record<number, number>>,
  a: Assumption,
  me: number = COMPONENT_ME
): MaterialCost => {
  const runs = runsFor(units, recipe.productQuantity)
  const made = runs * Math.max(1, recipe.productQuantity)
  const quantities = cost({ base: map((m) => m.quantity, recipe.materials), runs, ...modifiers(me, a) })
  const lines = zipWith(
    (m: RecipeMaterial, quantity: number): MaterialLine => ({
      typeId: m.typeId,
      quantity,
      price: prices[m.typeId] ?? null,
    }),
    recipe.materials,
    quantities
  )
  const priced = filter(isPriced, lines)
  const isk = sum(map(lineIsk, priced))
  return {
    runs,
    units: made,
    lines,
    isk,
    unpriced: lines.length - priced.length,
    each: priced.length === 0 ? null : isk / made,
  }
}

// One need of the bill for the total: the cost of its materials when pilots
// build it, or what it costs to buy when nothing makes it.
export type NeedCost = {
  quantity: number
  // The Jita split of one unit of the need, or null.
  price: number | null
  // Null for a need that is bought.
  materials: MaterialCost | null
}

export type BillCost = {
  isk: number
  // Inputs and bought needs with no price. They add nothing to isk.
  unpriced: number
}

const addNeedCost = (acc: BillCost, n: NeedCost): BillCost =>
  n.materials
    ? { isk: acc.isk + n.materials.isk, unpriced: acc.unpriced + n.materials.unpriced }
    : { isk: acc.isk + n.quantity * (n.price ?? 0), unpriced: acc.unpriced + Number(n.price == null) }

// The whole bill from raw materials: each component at the cost of its
// inputs, each bought need at Jita split.
export const billMaterialCost = (needs: readonly NeedCost[]): BillCost =>
  reduce(addNeedCost, { isk: 0, unpriced: 0 }, needs)

const count = (n: number): string => n.toLocaleString('en-US', { maximumFractionDigits: 0 })

const byCost = sortWith<MaterialLine>([descend(lineIsk), ascend((l) => l.typeId)])

// The inputs as one line of text, the largest cost first, for the hint of a
// cell: "For 68 units at ME 10: 680 Nano-Factory, 340 Broadcast Node".
export const materialsHint = (c: MaterialCost, names: Readonly<Record<number, string>>): string => {
  const ordered = byCost(c.lines)
  const parts = map((l) => `${count(l.quantity)} ${names[l.typeId] ?? `#${l.typeId}`}`, ordered)
  const missing =
    c.unpriced === 0 ? '' : ` (${c.unpriced === 1 ? '1 input has' : `${count(c.unpriced)} inputs have`} no price)`
  return `For ${count(c.units)} ${c.units === 1 ? 'unit' : 'units'} at ME ${COMPONENT_ME}: ${parts.join(', ')}${missing}`
}
