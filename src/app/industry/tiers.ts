// The material tier of a type, for the industry flow Sankey
// (docs/industry-flow/design.md section 2.2). The tier is read from the
// mirrored SDE only: the category, the group and the group's name. A wrong
// tier is a wrong label on the diagram, not a wrong number.
//
// The owner's table (2026-11-29): raw, PI, intermediate, composite, hybrid
// and biochemical reactions, advanced components, capital components (they
// move differently from advanced ones), and final products. The view can
// merge the two component tiers into one, and intermediate with composite
// into "composite reactions".
//
// Pure: no I/O.

export type Tier =
  | 'raw'
  | 'pi'
  | 'intermediate'
  | 'composite'
  | 'hybrid'
  | 'biochemical'
  | 'advancedComponent'
  | 'capitalComponent'
  | 'final'

// A tier after the view's merges.
export type ShownTier = Tier | 'component' | 'compositeReactions'

export type TierMerge = { components: boolean; reactions: boolean }

export type TierSource = { categoryID: number | null; groupID: number; groupName: string | null }

// SDE categories.
const MATERIAL = 4
const COMMODITY = 17
const ASTEROID = 25
const PLANETARY_RESOURCES = 42
const PLANETARY_COMMODITIES = 43

// Group names that carry a tier, whatever their category.
const BY_GROUP_NAME: ReadonlyArray<[string, Tier]> = [
  ['intermediate materials', 'intermediate'],
  ['composite', 'composite'],
  ['molecular-forged materials', 'composite'],
  ['hybrid polymers', 'hybrid'],
  ['biochemical material', 'biochemical'],
  ['mineral', 'raw'],
  ['ice product', 'raw'],
  ['moon materials', 'raw'],
  ['harvestable cloud', 'raw'],
  ['compressed gas', 'raw'],
  ['salvaged materials', 'raw'],
  ['ancient salvage', 'raw'],
]

const byGroupName = new Map(BY_GROUP_NAME)

export const tierOf = ({ categoryID, groupName }: TierSource): Tier => {
  const name = (groupName ?? '').trim().toLowerCase()
  const named = byGroupName.get(name)
  if (named) return named
  if (categoryID === PLANETARY_RESOURCES || categoryID === PLANETARY_COMMODITIES) return 'pi'
  if (categoryID === COMMODITY && name.includes('component')) {
    return name.includes('capital') ? 'capitalComponent' : 'advancedComponent'
  }
  if (categoryID === ASTEROID) return 'raw'
  // Fuel blocks are in the Material category, but our own jobs make them.
  if (categoryID === MATERIAL && name !== 'fuel block') return 'raw'
  return 'final'
}

export const mergeTier = (tier: Tier, { components, reactions }: TierMerge): ShownTier => {
  if (components && (tier === 'advancedComponent' || tier === 'capitalComponent')) return 'component'
  if (reactions && (tier === 'intermediate' || tier === 'composite')) return 'compositeReactions'
  return tier
}

export const TIER_LABELS: Readonly<Record<ShownTier, string>> = {
  raw: 'raw',
  pi: 'PI',
  intermediate: 'intermediate',
  composite: 'composite',
  compositeReactions: 'composite reactions',
  hybrid: 'hybrid',
  biochemical: 'biochemical',
  advancedComponent: 'advanced components',
  capitalComponent: 'capital components',
  component: 'components',
  final: 'final products',
}

// Top to bottom on the diagram: the order material climbs.
export const TIER_ORDER: readonly ShownTier[] = [
  'raw',
  'pi',
  'intermediate',
  'composite',
  'compositeReactions',
  'hybrid',
  'biochemical',
  'advancedComponent',
  'capitalComponent',
  'component',
  'final',
]
