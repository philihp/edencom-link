// The precomputed raw-material BOMs of a Tech II ship (src/blueprintBom.ts):
// the tree walk, the job class of each step, whole runs over summed needs,
// and the blob's index back to one BOM.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  bomBlob,
  bomFor,
  buildOrder,
  CHOICES,
  rawMaterials,
  type Recipe,
  recipesByProduct,
  techTwoShipRecipes,
} from '../src/blueprintBom.ts'

const MINERAL = 1
const MORPHITE = 2
const GOO = 3
const HULL = 10
const COMPONENT = 20
const COMPOSITE = 30
const SHIP = 100

const recipe = (r: Partial<Recipe> & Pick<Recipe, 'productTypeId' | 'materials'>): Recipe => ({
  blueprintTypeId: r.productTypeId + 1000,
  activity: 'manufacturing',
  productQuantity: 1,
  categoryId: 17,
  ...r,
})

const ship = recipe({
  productTypeId: SHIP,
  categoryId: 6,
  materials: [
    { typeId: HULL, quantity: 1 },
    { typeId: COMPONENT, quantity: 100 },
    { typeId: MORPHITE, quantity: 50 },
  ],
})
const recipes = [
  ship,
  recipe({ productTypeId: HULL, categoryId: 6, materials: [{ typeId: MINERAL, quantity: 1000 }] }),
  recipe({
    productTypeId: COMPONENT,
    materials: [
      { typeId: COMPOSITE, quantity: 10 },
      { typeId: MINERAL, quantity: 3 },
    ],
  }),
  recipe({
    productTypeId: COMPOSITE,
    activity: 'reaction',
    productQuantity: 200,
    materials: [{ typeId: GOO, quantity: 100 }],
  }),
]
const byProduct = recipesByProduct(recipes)

const none = { shipRig: 'none', componentRig: 'none', reactionRig: 'none', me: 0 } as const

test('a parent comes before every input it builds', () => {
  assert.deepEqual(buildOrder(SHIP, byProduct), [SHIP, COMPONENT, COMPOSITE, HULL])
})

test('the tree down to raw types, with no rigs and ME 0 on the copy', () => {
  // Ship at ME 0 with the 1% role bonus: 99 components, 50 morphite, 1 hull.
  // Hull at ME 10: ceil(1000 × 0.9 × 0.99) = 891 mineral.
  // Component: 99 runs at ME 10 → 883 composite, 265 mineral.
  // Composite: ceil(883 / 200) = 5 whole reaction runs → 500 goo.
  const raw = rawMaterials(ship, byProduct, none)
  assert.deepEqual(Object.fromEntries(raw), { [MORPHITE]: 50, [MINERAL]: 891 + 265, [GOO]: 500 })
})

test('each rig reaches only its own job class', () => {
  const base = rawMaterials(ship, byProduct, none)
  const reactions = rawMaterials(ship, byProduct, { ...none, reactionRig: 't2' })
  assert.equal(reactions.get(MORPHITE), base.get(MORPHITE))
  assert.equal(reactions.get(MINERAL), base.get(MINERAL))
  assert.ok(reactions.get(GOO)! <= base.get(GOO)!)
  const ships = rawMaterials(ship, byProduct, { ...none, shipRig: 't2', me: 10 })
  assert.ok(ships.get(MORPHITE)! < base.get(MORPHITE)!)
})

test('an input that two jobs use is summed before it is built', () => {
  const shared = recipe({
    productTypeId: SHIP,
    categoryId: 6,
    materials: [
      { typeId: COMPOSITE, quantity: 30 },
      { typeId: COMPONENT, quantity: 1 },
    ],
  })
  // 30 + 9 composite (ceil(10 × 0.9 × 0.99)) is 39: one reaction run, not two.
  const raw = rawMaterials(shared, byProduct, none)
  assert.equal(raw.get(GOO), 100)
})

test('a cycle stops at the type met twice', () => {
  const loop = recipesByProduct([
    ship,
    recipe({ productTypeId: COMPONENT, materials: [{ typeId: COMPOSITE, quantity: 1 }] }),
    recipe({ productTypeId: COMPOSITE, materials: [{ typeId: COMPONENT, quantity: 1 }] }),
  ])
  const raw = rawMaterials(ship, loop, none)
  assert.ok(raw.has(COMPONENT))
})

test('manufacturing wins over a reaction for one product', () => {
  const both = recipesByProduct([
    recipe({ productTypeId: COMPOSITE, activity: 'reaction', blueprintTypeId: 1, materials: [] }),
    recipe({ productTypeId: COMPOSITE, blueprintTypeId: 2, materials: [] }),
  ])
  assert.equal(both.get(COMPOSITE)!.blueprintTypeId, 2)
})

test('only Tech II ship blueprints are roots', () => {
  const metaGroups = new Map([
    [SHIP, 2],
    [HULL, 1],
  ])
  assert.deepEqual(
    techTwoShipRecipes(recipes, metaGroups).map((r) => r.productTypeId),
    [SHIP]
  )
})

test('the blob holds all 297 choices and gives back each BOM', () => {
  assert.equal(CHOICES.length, 297)
  const blob = bomBlob(ship, byProduct)
  assert.deepEqual(blob.materials, [MINERAL, MORPHITE, GOO])
  assert.ok(blob.boms.length <= 297)
  CHOICES.forEach((c) => {
    const want = [...rawMaterials(ship, byProduct, c)]
      .filter(([, q]) => q > 0)
      .sort(([a], [b]) => a - b)
      .map(([typeId, quantity]) => ({ typeId, quantity }))
    assert.deepEqual(bomFor(blob, c), want)
  })
  assert.equal(bomFor(blob, { ...none, me: 11 }), null)
})
