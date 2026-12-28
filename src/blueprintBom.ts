// The raw-material bills of materials (BOMs) of a blueprint, for every rig and
// ME choice, worked out once per SDE build (src/jobs/blueprintBoms.js, a tail
// step of the sde-mirror workflow) and stored as one JSON blob per blueprint
// in `blueprint_bom`. A reader looks up the blueprint's type id, then picks
// the BOM for its own rigs and the ME of its copy with `bomFor`.
//
// What a BOM is: everything to buy to build ONE run of the blueprint from
// raw materials, with nothing in stock. Every input that a blueprint makes is
// built too, down to the types that no manufacturing or reaction blueprint
// makes (minerals, moon materials, planetary products, ice products, ...).
//
// The choices, and what each one sets:
//   - shipRig: the ME rig on the structure that builds ships. It covers the
//     blueprint's own job (ME = the copy's ME) and every other job whose
//     product is a ship, such as the Tech I hull (ME 10).
//   - componentRig: the ME rig on the Raitaru that builds every other
//     manufactured input (components, R.A.M., fuel blocks, ...), at ME 10.
//   - reactionRig: the ME rig on the Tatara that runs every reaction.
//   - me: the ME of the copy, 0 to 10.
// Fixed: nullsec, and the 1% Upwell role bonus for manufacturing (a Tatara
// has no material bonus for reactions). The rig is applied to the whole job
// class with no check that the rig covers the product.
//
// Runs: an input that several jobs use is summed over the whole tree first,
// then built in whole runs, so a reaction that makes 200 units a run for a
// need of 40 still costs a whole run. The BOM is what you must buy, not a
// share of a batch.
//
// The game's rounding is the eve-industry module's, as on the rest of the site.
//
// Pure: no I/O.
import { cost, type BlueprintME, type RigBonus, type SecBonus, type StructureBonus } from 'eve-industry'
import { ascend, equals, findIndex, map, sortBy, sortWith, uniq, xprod } from 'ramda'

import { RIG_BONUS, ROLE_BONUS, SEC_MULTIPLIER } from './app/blueprint/costBonuses.ts'

export const SHIP_CATEGORY_ID = 6
export const TECH_II_META_GROUP_ID = 2

// The ME of every intermediate blueprint (the "10/20" component BPOs).
export const COMPONENT_ME = 10
export const ME_LEVELS: readonly number[] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]

export type Rig = keyof typeof RIG_BONUS
export const RIGS: readonly Rig[] = ['none', 't1', 't2']

export type Activity = 'manufacturing' | 'reaction'

export type Material = { typeId: number; quantity: number }

// The blueprint that makes a type, for one run at ME 0.
export type Recipe = {
  blueprintTypeId: number
  activity: Activity
  productTypeId: number
  productQuantity: number
  // The product's SDE category, or null when the type is not published.
  categoryId: number | null
  materials: readonly Material[]
}

export type Choice = { shipRig: Rig; componentRig: Rig; reactionRig: Rig; me: number }

// ── Picking one recipe per product ─────────────────────────────────────────

// Several blueprints can make one type. Manufacturing wins over a reaction,
// then the lowest blueprint id, so the choice never changes between runs.
const preferred = sortWith<Recipe>([
  ascend((r) => (r.activity === 'manufacturing' ? 0 : 1)),
  ascend((r) => r.blueprintTypeId),
])

export const recipesByProduct = (recipes: readonly Recipe[]): Map<number, Recipe> =>
  preferred([...recipes]).reduce(
    (acc, r) => (acc.has(r.productTypeId) ? acc : acc.set(r.productTypeId, r)),
    new Map<number, Recipe>()
  )

// The blueprints to precompute: every manufacturing blueprint of a published
// Tech II ship, by blueprint id.
export const techTwoShipRecipes = (
  recipes: readonly Recipe[],
  metaGroupOf: ReadonlyMap<number, number | null>
): Recipe[] =>
  sortBy(
    (r: Recipe) => r.blueprintTypeId,
    recipes.filter(
      (r) =>
        r.activity === 'manufacturing' &&
        r.categoryId === SHIP_CATEGORY_ID &&
        metaGroupOf.get(r.productTypeId) === TECH_II_META_GROUP_ID
    )
  )

// ── One BOM ────────────────────────────────────────────────────────────────

type Job = { rig: number; role: number; me: number }

const jobFor = (recipe: Recipe, isRoot: boolean, c: Choice): Job =>
  recipe.activity === 'reaction'
    ? { rig: RIG_BONUS[c.reactionRig], role: ROLE_BONUS.none, me: 0 }
    : recipe.categoryId === SHIP_CATEGORY_ID
      ? { rig: RIG_BONUS[c.shipRig], role: ROLE_BONUS.upwell, me: isRoot ? c.me : COMPONENT_ME }
      : { rig: RIG_BONUS[c.componentRig], role: ROLE_BONUS.upwell, me: COMPONENT_ME }

const quantities = (recipe: Recipe, runs: number, job: Job): number[] =>
  cost({
    base: map((m) => m.quantity, recipe.materials),
    runs,
    blueprint: (job.me / 100) as BlueprintME,
    structure: job.role as StructureBonus,
    rig: job.rig as RigBonus,
    sec: SEC_MULTIPLIER.nullsec as SecBonus,
  })

// The types the root's tree builds, parents before children: a reverse
// post-order of a depth-first walk, so every type comes after every type that
// uses it, and its whole need is known before it is expanded. A type met again
// while its own walk is still open would be a cycle; it is left as raw.
export const buildOrder = (rootTypeId: number, recipes: ReadonlyMap<number, Recipe>): number[] => {
  const done = new Set<number>()
  const open = new Set<number>()
  const post: number[] = []
  const visit = (typeId: number): void => {
    if (done.has(typeId) || open.has(typeId)) return
    const recipe = recipes.get(typeId)
    if (!recipe) return
    open.add(typeId)
    recipe.materials.forEach((m) => visit(m.typeId))
    open.delete(typeId)
    done.add(typeId)
    post.push(typeId)
  }
  visit(rootTypeId)
  return post.reverse()
}

const add = (acc: Map<number, number>, typeId: number, n: number): Map<number, number> =>
  acc.set(typeId, (acc.get(typeId) ?? 0) + n)

// The raw materials of one run of the root blueprint for one choice.
export const rawMaterials = (
  root: Recipe,
  recipes: ReadonlyMap<number, Recipe>,
  c: Choice,
  order: readonly number[] = buildOrder(root.productTypeId, recipes)
): Map<number, number> => {
  const position = new Map(order.map((typeId, i) => [typeId, i] as const))
  const need = new Map<number, number>([[root.productTypeId, root.productQuantity]])
  const raw = new Map<number, number>()
  order.forEach((typeId, i) => {
    const units = need.get(typeId) ?? 0
    if (units === 0) return
    const recipe = typeId === root.productTypeId ? root : recipes.get(typeId)!
    const runs = Math.ceil(units / Math.max(1, recipe.productQuantity))
    const used = quantities(recipe, runs, jobFor(recipe, typeId === root.productTypeId, c))
    // A material is built only when it comes later in the order; one that
    // does not (no recipe, or the back edge of a cycle) is raw.
    recipe.materials.forEach((m, k) => {
      const later = (position.get(m.typeId) ?? -1) > i
      add(later ? need : raw, m.typeId, used[k])
    })
  })
  return raw
}

// ── The blob ───────────────────────────────────────────────────────────────

// The stored shape. `materials` lists every raw type any choice uses, by type
// id; each entry of `boms` is one distinct BOM, a quantity per entry of
// `materials` (0 where that BOM does not use it). `index[shipRig][componentRig]
// [reactionRig][me]` is the position of the choice's BOM in `boms`: many
// choices round to the same BOM, so each is stored once.
export type BomBlob = {
  version: 1
  blueprintTypeId: number
  productTypeId: number
  productQuantity: number
  componentMe: number
  security: 'nullsec'
  materials: number[]
  boms: number[][]
  index: Record<Rig, Record<Rig, Record<Rig, number[]>>>
}

export const CHOICES: readonly Choice[] = xprod(xprod(xprod([...RIGS], [...RIGS]), [...RIGS]), [...ME_LEVELS]).map(
  ([[[shipRig, componentRig], reactionRig], me]): Choice => ({ shipRig, componentRig, reactionRig, me })
)

const choiceKey = (c: Choice): string => `${c.shipRig}/${c.componentRig}/${c.reactionRig}/${c.me}`

const rigRecord = <T>(f: (rig: Rig) => T): Record<Rig, T> =>
  Object.fromEntries(RIGS.map((rig) => [rig, f(rig)])) as Record<Rig, T>

export const bomBlob = (root: Recipe, recipes: ReadonlyMap<number, Recipe>): BomBlob => {
  const order = buildOrder(root.productTypeId, recipes)
  const results = CHOICES.map((c) => rawMaterials(root, recipes, c, order))
  const materials = sortBy((n: number) => n, uniq(results.flatMap((r) => [...r.keys()])))
  const vectors = results.map((r) => materials.map((typeId) => r.get(typeId) ?? 0))
  const boms = uniq(vectors)
  const bomOf = new Map(CHOICES.map((c, i) => [choiceKey(c), findIndex(equals(vectors[i]), boms)] as const))
  const at = (c: Choice): number => bomOf.get(choiceKey(c))!
  return {
    version: 1,
    blueprintTypeId: root.blueprintTypeId,
    productTypeId: root.productTypeId,
    productQuantity: root.productQuantity,
    componentMe: COMPONENT_ME,
    security: 'nullsec',
    materials,
    boms,
    index: rigRecord((shipRig) =>
      rigRecord((componentRig) =>
        rigRecord((reactionRig) => ME_LEVELS.map((me) => at({ shipRig, componentRig, reactionRig, me })))
      )
    ),
  }
}

// ── The reader's side ──────────────────────────────────────────────────────

// The BOM of one choice, without the types it does not use; null for an ME or
// a rig the blob does not hold.
export const bomFor = (blob: BomBlob, c: Choice): Material[] | null => {
  const i = blob.index[c.shipRig]?.[c.componentRig]?.[c.reactionRig]?.[c.me]
  const bom = i == null ? undefined : blob.boms[i]
  return bom == null
    ? null
    : blob.materials.map((typeId, k) => ({ typeId, quantity: bom[k] })).filter((m) => m.quantity > 0)
}
