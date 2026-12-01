// The bill of an industry project: the blueprint choices rule, the ME limit
// and the needs of one run (src/app/industry/project/bill.ts).
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ASSUMPTION,
  billNeeds,
  choiceKind,
  formatReduction,
  KEEPSTAR_TYPE_ID,
  meLimit,
  NAME_MAX,
  parseMe,
  parseName,
  SOTIYO_TYPE_ID,
  structureReduction,
  type BillMaterial,
} from '../src/app/industry/project/bill.ts'

// The Keepstar blueprint's materials that the design document names, plus the
// two that are bought.
const MARKET_NETWORK = 21961
const MEDICAL_CENTER = 21963
const LABORATORY = 21955
const ACCELERATION_COILS = 21957
const MARINES = 3810
const JANITOR = 13267

const keepstar: BillMaterial[] = [
  { typeId: JANITOR, quantity: 250, buildable: false },
  { typeId: ACCELERATION_COILS, quantity: 8, buildable: true },
  { typeId: MARKET_NETWORK, quantity: 800, buildable: true },
  { typeId: MARINES, quantity: 1000, buildable: false },
  { typeId: LABORATORY, quantity: 80, buildable: true },
  { typeId: MEDICAL_CENTER, quantity: 200, buildable: true },
]

const quantityOf = (needs: ReturnType<typeof billNeeds>, typeId: number) =>
  needs.find((n) => n.typeId === typeId)?.quantity

test('a structure is a structure, a titan is a titan, and a titan with no research is a faction titan', () => {
  assert.equal(choiceKind(KEEPSTAR_TYPE_ID, true), 'structure')
  assert.equal(choiceKind(SOTIYO_TYPE_ID, true), 'structure')
  assert.equal(choiceKind(11567, true), 'titan')
  assert.equal(choiceKind(42241, false), 'faction titan')
})

test('the ME control goes to 10, and stays at 0 for a blueprint with no material research', () => {
  assert.equal(meLimit(true), 10)
  assert.equal(meLimit(false), 0)
  assert.equal(parseMe('10', true), 10)
  assert.equal(parseMe(' 7 ', true), 7)
  assert.equal(parseMe(0, true), 0)
  assert.equal(parseMe('11', true), null)
  assert.equal(parseMe('-1', true), null)
  assert.equal(parseMe('2.5', true), null)
  assert.equal(parseMe('', true), null)
  assert.equal(parseMe(null, true), null)
  assert.equal(parseMe('0', false), 0)
  assert.equal(parseMe('1', false), null)
})

test('the structure inputs take about 5.99% off, as the module stacks them', () => {
  const reduction = structureReduction()
  assert.ok(Math.abs(reduction - (1 - 0.99 * (1 - 0.024 * 2.1))) < 1e-9)
  assert.equal(formatReduction(reduction), '−5.99%')
  assert.equal(structureReduction({ roleBonus: 0, rigBonus: 0, securityMultiplier: 1 }), 0)
})

test('a Keepstar at ME 10 needs what the design document says', () => {
  const needs = billNeeds(keepstar, 10)
  assert.equal(quantityOf(needs, MARKET_NETWORK), 677)
  assert.equal(quantityOf(needs, MEDICAL_CENTER), 170)
  assert.equal(quantityOf(needs, LABORATORY), 68)
  assert.equal(quantityOf(needs, ACCELERATION_COILS), 7)
  assert.equal(quantityOf(needs, MARINES), 847)
  assert.equal(quantityOf(needs, JANITOR), 212)
})

test('ME 0 still takes the structure inputs, and no input takes nothing', () => {
  assert.equal(quantityOf(billNeeds(keepstar, 0), MARKET_NETWORK), 753)
  const plain = { roleBonus: 0, rigBonus: 0, securityMultiplier: 1 }
  assert.equal(quantityOf(billNeeds(keepstar, 0, plain), MARKET_NETWORK), 800)
})

test('a need of one unit never drops below one', () => {
  const [need] = billNeeds([{ typeId: 1, quantity: 1, buildable: true }], 10)
  assert.equal(need.quantity, 1)
  assert.equal(need.baseQuantity, 1)
})

test('needs keep the base quantity and come in page order: built first, larger first', () => {
  const needs = billNeeds(keepstar, 10)
  assert.deepEqual(
    needs.map((n) => n.typeId),
    [MARKET_NETWORK, MEDICAL_CENTER, LABORATORY, ACCELERATION_COILS, MARINES, JANITOR]
  )
  assert.deepEqual(
    needs.map((n) => n.position),
    [0, 1, 2, 3, 4, 5]
  )
  assert.deepEqual(
    needs.map((n) => n.baseQuantity),
    [800, 200, 80, 8, 1000, 250]
  )
  assert.deepEqual(
    needs.map((n) => n.buildable),
    [true, true, true, true, false, false]
  )
})

test('equal quantities order by type id, so the order never changes', () => {
  const needs = billNeeds(
    [
      { typeId: 30, quantity: 5, buildable: true },
      { typeId: 10, quantity: 5, buildable: true },
      { typeId: 20, quantity: 5, buildable: true },
    ],
    0
  )
  assert.deepEqual(
    needs.map((n) => n.typeId),
    [10, 20, 30]
  )
})

test('an empty bill is empty', () => {
  assert.deepEqual(billNeeds([], 10), [])
})

test('the assumption is a Sotiyo, a Tech II rig, nullsec', () => {
  assert.deepEqual(ASSUMPTION, { roleBonus: 0.01, rigBonus: 0.024, securityMultiplier: 2.1 })
})

test('a name is trimmed and folded, an empty one takes the fallback, a long one is refused', () => {
  assert.equal(parseName('  keepstar   for the east ', 'Keepstar'), 'keepstar for the east')
  assert.equal(parseName('   ', 'Keepstar'), 'Keepstar')
  assert.equal(parseName(null, 'Keepstar'), 'Keepstar')
  assert.equal(parseName('x'.repeat(NAME_MAX), 'Keepstar'), 'x'.repeat(NAME_MAX))
  assert.equal(parseName('x'.repeat(NAME_MAX + 1), 'Keepstar'), null)
  assert.equal(parseName('', ''), null)
})
