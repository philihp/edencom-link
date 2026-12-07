// The raw materials of a component of an industry project: the cost of the
// inputs of its blueprint (src/app/industry/project/materials.ts).
import assert from 'node:assert/strict'
import test from 'node:test'

import { ASSUMPTION, type Assumption } from '../src/app/industry/project/bill.ts'
import {
  billMaterialCost,
  COMPONENT_ME,
  materialCost,
  materialsHint,
  type Recipe,
} from '../src/app/industry/project/materials.ts'

// No structure, no rig: only the ME of the blueprint changes a quantity.
const PLAIN: Assumption = { roleBonus: 0, rigBonus: 0, securityMultiplier: 1 }

const NODE = 2867
const FACTORY = 2869
const TRITANIUM = 34

// A component whose one run takes 5 nodes, 10 factories and 1,000 Tritanium.
const recipe: Recipe = {
  productQuantity: 1,
  materials: [
    { typeId: NODE, quantity: 5 },
    { typeId: FACTORY, quantity: 10 },
    { typeId: TRITANIUM, quantity: 1000 },
  ],
}

const prices = { [NODE]: 2_000_000, [FACTORY]: 1_000_000, [TRITANIUM]: 4 }

test('the component blueprint is taken to have ME 10', () => {
  assert.equal(COMPONENT_ME, 10)
})

test('one job for all the units, at ME 10', () => {
  const c = materialCost(recipe, 10, prices, PLAIN)
  assert.equal(c.runs, 10)
  assert.equal(c.units, 10)
  assert.deepEqual(
    c.lines.map((l) => l.quantity),
    [45, 90, 9000]
  )
  assert.equal(c.isk, 45 * 2_000_000 + 90 * 1_000_000 + 9000 * 4)
  assert.equal(c.each, c.isk / 10)
  assert.equal(c.unpriced, 0)
})

test('ME 0 takes the base quantities', () => {
  const c = materialCost(recipe, 10, prices, PLAIN, 0)
  assert.deepEqual(
    c.lines.map((l) => l.quantity),
    [50, 100, 10000]
  )
})

test('the quantities round up for the whole job, not for each run', () => {
  // 3 runs of 5 at ME 10 are 13.5, so 14; run by run they would be 15.
  const c = materialCost(recipe, 3, prices, PLAIN)
  assert.equal(c.lines[0].quantity, 14)
})

test('a run never takes less than one unit of an input', () => {
  const one: Recipe = { productQuantity: 1, materials: [{ typeId: NODE, quantity: 1 }] }
  assert.equal(materialCost(one, 7, prices, PLAIN).lines[0].quantity, 7)
})

test('the structure inputs of the project take more off', () => {
  const plain = materialCost(recipe, 100, prices, PLAIN)
  const sotiyo = materialCost(recipe, 100, prices, ASSUMPTION)
  assert.ok(sotiyo.isk < plain.isk)
  // ME 10, the role bonus and the rig in nullsec: 0.9 × 0.99 × 0.9496.
  assert.equal(sotiyo.lines[2].quantity, Math.ceil(100_000 * 0.9 * 0.99 * (1 - 0.024 * 2.1)))
})

test('a blueprint that makes more than one unit a run needs fewer runs', () => {
  const batch: Recipe = { productQuantity: 4, materials: [{ typeId: TRITANIUM, quantity: 100 }] }
  const c = materialCost(batch, 10, prices, PLAIN, 0)
  assert.equal(c.runs, 3)
  assert.equal(c.units, 12)
  assert.equal(c.each, (300 * 4) / 12)
})

test('an input with no price is counted and adds nothing', () => {
  const c = materialCost(recipe, 10, { [NODE]: 2_000_000, [TRITANIUM]: 4 }, PLAIN)
  assert.equal(c.unpriced, 1)
  assert.equal(c.isk, 45 * 2_000_000 + 9000 * 4)
  assert.equal(c.each, c.isk / 10)
})

test('no input has a price: the cost of one unit is not known', () => {
  const c = materialCost(recipe, 10, {}, PLAIN)
  assert.equal(c.each, null)
  assert.equal(c.isk, 0)
  assert.equal(c.unpriced, 3)
})

test('the bill: components at the cost of their inputs, bought needs at Jita split', () => {
  const built = materialCost(recipe, 10, prices, PLAIN)
  const total = billMaterialCost([
    { quantity: 10, price: 99_000_000, materials: built },
    { quantity: 500, price: 4000, materials: null },
  ])
  assert.deepEqual(total, { isk: built.isk + 500 * 4000, unpriced: 0 })
})

test('the bill counts what has no price', () => {
  const partly = materialCost(recipe, 10, { [NODE]: 2_000_000 }, PLAIN)
  const total = billMaterialCost([
    { quantity: 10, price: null, materials: partly },
    { quantity: 250, price: null, materials: null },
  ])
  assert.deepEqual(total, { isk: partly.isk, unpriced: 3 })
})

test('the hint lists the inputs, the largest cost first', () => {
  const names = { [NODE]: 'Broadcast Node', [FACTORY]: 'Nano-Factory' }
  assert.equal(
    materialsHint(materialCost(recipe, 10, prices, PLAIN), names),
    'For 10 units at ME 10: 45 Broadcast Node, 90 Nano-Factory, 9,000 #34'
  )
})

test('the hint says when an input has no price', () => {
  const one: Recipe = { productQuantity: 1, materials: [{ typeId: NODE, quantity: 5 }] }
  assert.equal(
    materialsHint(materialCost(one, 1, {}, PLAIN), { [NODE]: 'Broadcast Node' }),
    'For 1 unit at ME 10: 5 Broadcast Node (1 input has no price)'
  )
})
