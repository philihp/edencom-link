// The bill of an industry project (docs/industry-project/design.md section 3):
// which blueprints a project can build, how far the ME control goes, and the
// needs — what one run of the blueprint consumes of each material.
//
// The site does no bonus arithmetic of its own. It gives the ME, the
// structure, the rig and the security class to cost() of the eve-industry
// module, and the module decides how the bonuses stack and how the result is
// rounded. The percent the pages show is read back from the module too.
//
// Pure: no I/O. The loader (choices.ts) feeds it SDE rows.
import { cost, type BlueprintME, type RigBonus, type SecBonus, type StructureBonus } from 'eve-industry'
import { addIndex, ascend, descend, map, sortWith, zipWith } from 'ramda'

import { RIG_BONUS, ROLE_BONUS, SEC_MULTIPLIER } from '../../blueprint/costBonuses.ts'

// ── Blueprint choices ──────────────────────────────────────────────────────
// One rule: every blueprint whose product is in group Titan, plus the Keepstar
// and the Sotiyo by type id. More choices later are more entries in this rule.
export const TITAN_GROUP_ID = 30
export const KEEPSTAR_TYPE_ID = 35834
export const SOTIYO_TYPE_ID = 35827
export const STRUCTURE_PRODUCT_IDS: readonly number[] = [KEEPSTAR_TYPE_ID, SOTIYO_TYPE_ID]

export type ChoiceKind = 'structure' | 'titan' | 'faction titan'

// The heading a choice goes under in the blueprint control. A titan whose
// blueprint has no material research is a faction titan: it exists only as
// copies, and a copy of it cannot be researched.
export const choiceKind = (productTypeId: number, researchable: boolean): ChoiceKind =>
  STRUCTURE_PRODUCT_IDS.includes(productTypeId) ? 'structure' : researchable ? 'titan' : 'faction titan'

export const CHOICE_KINDS: readonly ChoiceKind[] = ['structure', 'titan', 'faction titan']

export const KIND_LABELS: Record<ChoiceKind, string> = {
  structure: 'structures',
  titan: 'titans',
  'faction titan': 'faction titans',
}

// ── ME ─────────────────────────────────────────────────────────────────────

export const ME_MAX = 10

// The highest ME the control offers: 0 when the blueprint has no
// research_material activity.
export const meLimit = (researchable: boolean): number => (researchable ? ME_MAX : 0)

// A whole number from 0 to the limit, or null. The input is a form field.
export const parseMe = (raw: unknown, researchable: boolean): number | null => {
  const text = String(raw ?? '').trim()
  const n = /^\d{1,2}$/.test(text) ? Number(text) : NaN
  return Number.isInteger(n) && n <= meLimit(researchable) ? n : null
}

// ── The structure assumption ───────────────────────────────────────────────
// Fixed in this version: a Sotiyo with the Tech II material rig that covers
// the product, in nullsec. The three inputs are stored on the project row, so
// a later version can let the maker pick a real structure.
export type Assumption = { roleBonus: number; rigBonus: number; securityMultiplier: number }

export const ASSUMPTION: Assumption = {
  roleBonus: ROLE_BONUS.upwell,
  rigBonus: RIG_BONUS.t2,
  securityMultiplier: SEC_MULTIPLIER.nullsec,
}

export const ASSUMPTION_LABEL = 'a Sotiyo with a Tech II material rig, in nullsec'

// The casts are safe for ASSUMPTION and for a stored row, which holds only
// values that came from it. The cost of a component's materials (materials.ts)
// gives the module the same inputs.
export const modifiers = (me: number, a: Assumption) => ({
  blueprint: (me / 100) as BlueprintME,
  structure: a.roleBonus as StructureBonus,
  rig: a.rigBonus as RigBonus,
  sec: a.securityMultiplier as SecBonus,
})

// How much the structure inputs take off a bill, as a fraction, read back
// from the module: a base large enough that its rounding does not show.
const PROBE = 1e9
export const structureReduction = (a: Assumption = ASSUMPTION): number =>
  1 - cost({ base: [PROBE], runs: 1, ...modifiers(0, a) })[0] / PROBE

// "-5.99%": two decimals, with a true minus sign.
export const formatReduction = (fraction: number): string => `−${(fraction * 100).toFixed(2)}%`

// ── Needs ──────────────────────────────────────────────────────────────────

// One material of the blueprint, for one run at ME 0. `buildable` says a
// blueprint makes the type, so pilots build it; a type nothing makes (Marines
// and Janitor on a structure) is bought.
export type BillMaterial = { typeId: number; quantity: number; buildable: boolean }

export type Need = {
  typeId: number
  baseQuantity: number
  quantity: number
  buildable: boolean
  position: number
}

// The row order of the page: the components that pilots build first, the
// larger quantity first, the type id last so the order never changes.
const inPageOrder = sortWith<BillMaterial>([
  descend((m) => Number(m.buildable)),
  descend((m) => m.quantity),
  ascend((m) => m.typeId),
])

const mapIndexed = addIndex<Omit<Need, 'position'>, Need>(map)

// The needs of one run. A project is always one run.
export const billNeeds = (materials: readonly BillMaterial[], me: number, a: Assumption = ASSUMPTION): Need[] => {
  const ordered = inPageOrder(materials)
  const quantities = cost({ base: map((m) => m.quantity, ordered), runs: 1, ...modifiers(me, a) })
  return mapIndexed(
    (need, position) => ({ ...need, position }),
    zipWith(
      (m, quantity) => ({ typeId: m.typeId, baseQuantity: m.quantity, quantity, buildable: m.buildable }),
      ordered,
      quantities
    )
  )
}

// ── Name ───────────────────────────────────────────────────────────────────

export const NAME_MAX = 80

// The project's name: trimmed, inner white space folded, at most NAME_MAX
// characters. An empty name takes the fallback (the product's name).
export const parseName = (raw: unknown, fallback: string): string | null => {
  const text = String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim()
  const name = text === '' ? fallback.trim() : text
  return name.length >= 1 && name.length <= NAME_MAX ? name : null
}

// ── Description ────────────────────────────────────────────────────────────

export const DESCRIPTION_MAX = 10_000

// The owner's markdown text: line ends made \n, the ends trimmed, at most
// DESCRIPTION_MAX characters. Empty is no description (null); too long is
// refused (undefined).
export const parseDescription = (raw: unknown): string | null | undefined => {
  const text = String(raw ?? '')
    .replace(/\r\n?/g, '\n')
    .trim()
  return text === '' ? null : text.length <= DESCRIPTION_MAX ? text : undefined
}
