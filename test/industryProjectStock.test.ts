// The pure rules of the stock panel of an industry project
// (src/app/industry/project/stock.ts): the counts A and H, the text of a
// place, the jump count, the rows of the panel with their marks, and the
// summary line.
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  allocatedByType,
  hangarText,
  homeSystems,
  inHand,
  inHandByProject,
  inHandByType,
  jumpsFrom,
  jumpsText,
  parseQuantity,
  placeText,
  stockPanel,
  stockSummary,
  type Holder,
  type Stack,
  type StockInput,
  type StockRow,
} from '../src/app/industry/project/stock.ts'

const CORP: Holder = { kind: 'corporation', corporationId: 98000001 }
const PILOT: Holder = { kind: 'character', registrationId: 'a1' }

// Station 60000001 is in system 30000001 (home), 60000002 in 30000002, one
// jump out; structure 1000000000001 is in 30000004, three jumps out.
const SYSTEM_OF = { 60000001: 30000001, 60000002: 30000002, 1000000000001: 30000004 }
const GRAPH = new Map<number, number[]>([
  [30000001, [30000002]],
  [30000002, [30000001, 30000003]],
  [30000003, [30000002, 30000004]],
  [30000004, [30000003]],
  [30000009, []],
])

const row = (over: Partial<StockRow> = {}): StockRow => ({
  id: 'r1',
  projectId: 'p1',
  typeId: 100,
  itemId: 1001,
  holder: CORP,
  quantity: 50,
  status: 'held',
  source: 'manual',
  seenAt: '2026-12-06T12:00:00Z',
  rootLocationId: 60000001,
  rootLocationType: 'station',
  locationFlag: 'CorpSAG3',
  divisionFlag: 'CorpSAG3',
  ...over,
})

const stack = (over: Partial<Stack> = {}): Stack => ({
  itemId: 1001,
  typeId: 100,
  holder: CORP,
  quantity: 170,
  allocated: 0,
  rootLocationId: 60000001,
  rootLocationType: 'station',
  locationFlag: 'CorpSAG3',
  divisionFlag: 'CorpSAG3',
  ...over,
})

const input = (over: Partial<StockInput> = {}): StockInput => ({
  projectId: 'p1',
  needs: [
    { typeId: 100, quantity: 100 },
    { typeId: 200, quantity: 40 },
  ],
  delivered: {},
  rows: [],
  stacks: [],
  systemOf: SYSTEM_OF,
  officeSystems: [30000001],
  jumps: jumpsFrom(GRAPH, [30000001]),
  projectNames: { p1: 'Sotiyo', p2: 'Athanor' },
  ...over,
})

test('allocatedByType sums the held rows of each type and leaves the lost ones out', () => {
  const rows = [
    row({ quantity: 50 }),
    row({ id: 'r2', itemId: 1002, quantity: 30, source: 'auto' }),
    row({ id: 'r3', itemId: 1003, quantity: 20, status: 'lost' }),
    row({ id: 'r4', typeId: 200, itemId: 2001, quantity: 7 }),
  ]
  assert.deepEqual(allocatedByType(rows), { 100: 80, 200: 7 })
  assert.deepEqual(allocatedByType([]), {})
})

test('in hand is the larger of delivered and allocated', () => {
  assert.equal(inHand(120, 80), 120)
  assert.equal(inHand(20, 80), 80)
  assert.equal(inHand(0, 0), 0)
})

test('inHandByType has every type with a delivery or an allocation', () => {
  assert.deepEqual(inHandByType({ 100: 120, 300: 5 }, { 100: 80, 200: 7 }), { 100: 120, 200: 7, 300: 5 })
})

test('inHandByProject counts the stock of each project for that project only', () => {
  const rows = [
    row({ quantity: 50 }),
    row({ id: 'r2', projectId: 'p2', itemId: 1002, quantity: 90 }),
    row({ id: 'r3', projectId: 'p3', typeId: 200, itemId: 2001, quantity: 4 }),
  ]
  assert.deepEqual(inHandByProject({ p1: { 100: 20 }, p2: { 100: 95 } }, rows), {
    p1: { 100: 50 },
    p2: { 100: 95 },
    p3: { 200: 4 },
  })
})

test('hangarText names the hangar, and says when the stack is in a container', () => {
  assert.equal(hangarText({ divisionFlag: 'CorpSAG3', locationFlag: 'CorpSAG3' }), 'office › hangar 3')
  assert.equal(hangarText({ divisionFlag: 'CorpSAG2', locationFlag: 'Unlocked' }), 'office › hangar 2 › container')
  assert.equal(hangarText({ divisionFlag: 'CorpDeliveries', locationFlag: 'CorpDeliveries' }), 'deliveries')
  assert.equal(hangarText({ divisionFlag: 'Hangar', locationFlag: 'Hangar' }), 'hangar')
  assert.equal(hangarText({ divisionFlag: 'Hangar', locationFlag: 'Cargo' }), 'hangar › container')
  // No hangar above the stack: the stack's own flag, or nothing known.
  assert.equal(hangarText({ divisionFlag: null, locationFlag: 'AssetSafety' }), 'AssetSafety')
  assert.equal(hangarText({ divisionFlag: null, locationFlag: null }), 'place not known')
})

test('placeText puts the name of the root place first', () => {
  const place = { divisionFlag: 'CorpSAG3', locationFlag: 'CorpSAG3' }
  assert.equal(placeText('C-J6MT - Sotiyo', place), 'C-J6MT - Sotiyo › office › hangar 3')
  assert.equal(placeText(null, place), 'office › hangar 3')
})

test('jumpsFrom counts the gate jumps from the nearest start', () => {
  const one = jumpsFrom(GRAPH, [30000001])
  assert.deepEqual(
    [...one].sort(([a], [b]) => a - b),
    [
      [30000001, 0],
      [30000002, 1],
      [30000003, 2],
      [30000004, 3],
    ]
  )
  // A system with no gate route is absent.
  assert.equal(one.has(30000009), false)
  // Two starts: each system counts from the nearer one.
  const two = jumpsFrom(GRAPH, [30000001, 30000004, 30000001])
  assert.equal(two.get(30000002), 1)
  assert.equal(two.get(30000003), 1)
  assert.equal(two.get(30000004), 0)
  assert.equal(jumpsFrom(GRAPH, []).size, 0)
  // A start that the graph does not know still counts for itself.
  assert.deepEqual([...jumpsFrom(GRAPH, [31000005])], [[31000005, 0]])
})

test('jumpsText', () => {
  assert.equal(jumpsText(1), '1 jump')
  assert.equal(jumpsText(7), '7 jumps')
  assert.equal(jumpsText(null), 'no gate route')
})

test('homeSystems are the delivery offices, else the system with the most stock', () => {
  const rows = [
    row({ quantity: 10 }),
    row({ id: 'r2', itemId: 1002, rootLocationId: 60000002, quantity: 90 }),
    row({ id: 'r3', itemId: 1003, rootLocationId: 60000001, quantity: 500, status: 'lost' }),
  ]
  assert.deepEqual(homeSystems([30000004, 30000004], rows, SYSTEM_OF), [30000004])
  assert.deepEqual(homeSystems([], rows, SYSTEM_OF), [30000002])
  assert.deepEqual(homeSystems([], [], SYSTEM_OF), [])
  // A stack that sits in space counts for that system.
  assert.deepEqual(
    homeSystems([], [row({ rootLocationId: 30000003, rootLocationType: 'solar_system' })], SYSTEM_OF),
    [30000003]
  )
})

test('stockPanel: the counts of a need', () => {
  const [armor, marines] = stockPanel(
    input({
      delivered: { 100: 120 },
      rows: [
        row({ id: 'r1', itemId: 1001, quantity: 70, source: 'auto' }),
        row({ id: 'r2', itemId: 1002, quantity: 15, source: 'manual' }),
        row({ id: 'r3', itemId: 1003, quantity: 9, status: 'lost' }),
        row({ id: 'r4', typeId: 200, itemId: 2001, quantity: 25 }),
      ],
    })
  )
  // Delivered 120 of a need of 100; the automatic rows hold 70 of those 100.
  assert.equal(armor.need, 100)
  assert.equal(armor.delivered, 120)
  assert.equal(armor.allocated, 85)
  assert.equal(armor.inHand, 120)
  assert.equal(armor.notFound, 30)
  assert.equal(armor.lost, 9)
  assert.equal(armor.lines.length, 3)
  // Nothing delivered, stock allocated by hand: it is in hand, none not found.
  assert.equal(marines.delivered, 0)
  assert.equal(marines.allocated, 25)
  assert.equal(marines.inHand, 25)
  assert.equal(marines.notFound, 0)
  assert.equal(marines.lost, 0)
})

test('stockPanel: the lines of a need, in order, with their marks', () => {
  const [armor] = stockPanel(
    input({
      rows: [
        row({ id: 'far', itemId: 1004, quantity: 60, rootLocationId: 1000000000001, rootLocationType: 'item' }),
        row({ id: 'lost', itemId: 1003, quantity: 99, status: 'lost' }),
        row({ id: 'small', itemId: 1001, quantity: 5 }),
        row({ id: 'big', itemId: 1002, quantity: 40 }),
        row({ id: 'near', itemId: 1005, quantity: 80, rootLocationId: 60000002 }),
        row({ id: 'nowhere', itemId: 1006, quantity: 3, rootLocationId: 77, rootLocationType: 'item' }),
        row({ id: 'other project', projectId: 'p2', itemId: 1007, quantity: 1 }),
        row({ id: 'other type', typeId: 200, itemId: 2001, quantity: 1 }),
      ],
    })
  )
  // Held first, the home system first, then the larger stack; lost last.
  assert.deepEqual(
    armor.lines.map((l) => l.row.id),
    ['big', 'small', 'near', 'far', 'nowhere', 'lost']
  )
  assert.deepEqual(
    armor.lines.map((l) => l.mark),
    [
      { kind: 'here' },
      { kind: 'here' },
      { kind: 'elsewhere', jumps: 1 },
      { kind: 'elsewhere', jumps: 3 },
      { kind: 'unknown' },
      { kind: 'here' },
    ]
  )
  assert.deepEqual(
    armor.lines.map((l) => l.systemId),
    [30000001, 30000001, 30000002, 30000004, null, 30000001]
  )
})

test('stockPanel: a system with no gate route, and a project with no home system', () => {
  const island = { ...SYSTEM_OF, 60000009: 30000009 }
  const [cut] = stockPanel(input({ systemOf: island, rows: [row({ rootLocationId: 60000009 })] }))
  assert.deepEqual(cut.lines[0].mark, { kind: 'elsewhere', jumps: null })
  // No office and no stock with a known system: nothing is "elsewhere".
  const [bare] = stockPanel(
    input({ officeSystems: [], jumps: new Map(), rows: [row({ rootLocationId: 77, rootLocationType: 'item' })] })
  )
  assert.deepEqual(bare.lines[0].mark, { kind: 'here' })
})

test('stockPanel: free stock and the stock of other projects', () => {
  const [armor, marines] = stockPanel(
    input({
      rows: [
        row({ id: 'mine', itemId: 1001, quantity: 120 }),
        row({ id: 'theirs', projectId: 'p2', itemId: 1001, quantity: 50 }),
        row({ id: 'theirs lost', projectId: 'p2', itemId: 1009, quantity: 5, status: 'lost' }),
        row({ id: 'unnamed', projectId: 'p9', itemId: 1008, quantity: 2 }),
      ],
      stacks: [
        // Full: 120 for this project and 50 for the other one.
        stack({ itemId: 1001, quantity: 170, allocated: 170 }),
        stack({ itemId: 1002, quantity: 300, allocated: 0, rootLocationId: 60000002 }),
        stack({ itemId: 1003, quantity: 40, allocated: 10, locationFlag: 'Unlocked', divisionFlag: 'CorpSAG2' }),
        stack({ itemId: 3001, typeId: 200, holder: PILOT, quantity: 60, allocated: 0, locationFlag: 'Hangar' }),
        // More held than the stack has (the pull is older): never below zero.
        stack({ itemId: 1004, quantity: 5, allocated: 9 }),
      ],
    })
  )
  // The home system first, though the stack elsewhere is larger.
  assert.deepEqual(
    armor.free.map((f) => [f.stack.itemId, f.free, f.mark.kind]),
    [
      [1003, 30, 'here'],
      [1002, 300, 'elsewhere'],
    ]
  )
  assert.deepEqual(
    armor.others.map((o) => [o.row.id, o.projectName]),
    [
      ['theirs', 'Athanor'],
      ['unnamed', 'another project'],
    ]
  )
  assert.deepEqual(
    marines.free.map((f) => [f.stack.itemId, f.free, f.stack.holder]),
    [[3001, 60, PILOT]]
  )
  assert.deepEqual(marines.others, [])
})

test('stockSummary adds the panel up', () => {
  const needs = stockPanel(
    input({
      delivered: { 100: 50, 200: 10 },
      rows: [
        row({ id: 'a', itemId: 1001, quantity: 30, source: 'auto' }),
        // The same stack, by hand: one stack, two rows.
        row({ id: 'b', itemId: 1001, quantity: 20, source: 'manual' }),
        row({ id: 'c', itemId: 1002, quantity: 45, rootLocationId: 60000002 }),
        row({ id: 'd', itemId: 1003, quantity: 9, status: 'lost' }),
        row({ id: 'e', typeId: 200, itemId: 2001, quantity: 6, rootLocationId: 1000000000001 }),
        row({ id: 'f', typeId: 200, itemId: 2002, quantity: 1, rootLocationId: null, rootLocationType: null }),
      ],
      stacks: [
        stack({ itemId: 1005, quantity: 100, allocated: 60 }),
        stack({ itemId: 2005, typeId: 200, quantity: 8, allocated: 0 }),
        stack({ itemId: 9005, typeId: 999, quantity: 1000, allocated: 0 }),
      ],
    })
  )
  assert.deepEqual(stockSummary(needs), {
    allocated: 102,
    stacks: 4,
    places: [
      { rootLocationId: 60000001, units: 50 },
      { rootLocationId: 60000002, units: 45 },
      { rootLocationId: 1000000000001, units: 6 },
    ],
    elsewhere: 51,
    lost: 9,
    // Type 100: 50 delivered, 30 in automatic rows. Type 200: 10 delivered,
    // no automatic row.
    notFound: 30,
    free: 48,
  })
})

test('stockSummary of a project with no stock', () => {
  assert.deepEqual(stockSummary(stockPanel(input())), {
    allocated: 0,
    stacks: 0,
    places: [],
    elsewhere: 0,
    lost: 0,
    notFound: 0,
    free: 0,
  })
})

test('parseQuantity: empty is every free unit, else a whole number of 1 or more', () => {
  assert.equal(parseQuantity(''), null)
  assert.equal(parseQuantity(null), null)
  assert.equal(parseQuantity(undefined), null)
  assert.equal(parseQuantity('  '), null)
  assert.equal(parseQuantity('120'), 120)
  assert.equal(parseQuantity(' 1,200 '), 1200)
  assert.equal(parseQuantity('0'), undefined)
  assert.equal(parseQuantity('-5'), undefined)
  assert.equal(parseQuantity('1.5'), undefined)
  assert.equal(parseQuantity('ten'), undefined)
  assert.equal(parseQuantity('1e3'), undefined)
  assert.equal(parseQuantity('9999999999999'), undefined)
})
