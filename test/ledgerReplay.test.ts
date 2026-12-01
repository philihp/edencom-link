// The inventory replay of ledger stage 4 (docs/ledger/stage-4.md): events with
// known answers, the Units and Money checks, and I-6 (same events, same
// checksum).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { map } from 'ramda'

import { checkAll, moneyHolds, replay, shareOf, unitsHold, type ReplayEvent } from '../src/ledger/replay.ts'
import {
  allocate,
  contractEvents,
  contractSide,
  eventsOf,
  foundAt,
  originClass,
  jobEvents,
  tradeEvent,
  type Bill,
  type ContractRow,
  type Copy,
} from '../src/ledger/replayEvents.ts'

const T = (day: number, hour = 0) => Date.UTC(2026, 6, day, hour)
const buy = (id: string, at: number, typeId: number, units: number, cost: bigint): ReplayEvent => ({
  kind: 'in',
  source: 'market',
  id,
  at,
  typeId,
  units,
  cost,
  basis: 'record',
})
const sell = (id: string, at: number, typeId: number, units: number, revenue: bigint): ReplayEvent => ({
  kind: 'out',
  source: 'market',
  id,
  at,
  typeId,
  units,
  reason: 'sell',
  revenue,
  net: revenue,
})

const TWO_LOTS: ReplayEvent[] = [
  buy('b1', T(1), 34, 10, 1000n), // 1.00 ISK a unit
  buy('b2', T(2), 34, 10, 3000n), // 3.00 ISK a unit
  sell('s1', T(3), 34, 15, 9000n),
]

test('FIFO takes the oldest lot first', () => {
  const r = replay(TWO_LOTS, 'fifo')
  assert.equal(r.sales[0].cost, 1000n + 1500n)
  assert.equal(r.types['34'].poolUnits, 5)
  assert.equal(r.types['34'].poolCost, 1500n)
  assert.equal(r.sales[0].known, 15)
  assert.equal(r.sales[0].unknown, 0)
})

test('moving average takes the average cost', () => {
  const r = replay(TWO_LOTS, 'average')
  assert.equal(r.sales[0].cost, 3000n) // 15 × 2.00
  assert.equal(r.types['34'].poolCost, 1000n)
})

test('events are put in time order, then by source and id', () => {
  const r = replay([...TWO_LOTS].reverse(), 'fifo')
  assert.equal(r.sales[0].cost, 2500n)
})

test('a unit out of an empty pool is unknown and takes no cent', () => {
  const r = replay([buy('b', T(1), 34, 4, 400n), sell('s', T(2), 34, 10, 5000n)], 'fifo')
  assert.equal(r.sales[0].cost, 400n)
  assert.equal(r.sales[0].known, 4)
  assert.equal(r.sales[0].unknown, 6)
  assert.equal(r.types['34'].unitsUnsourced, 6)
  assert.equal(r.types['34'].unsourcedValue, 30) // 6 units at the sale's 5.00 ISK
  assert.equal(r.types['34'].poolUnits, 0)
  assert.ok(unitsHold(r.types['34']))
  assert.ok(moneyHolds(r.types['34']))
})

test('a part of a lot takes its share of the cost, half up, and no cent is lost', () => {
  assert.equal(shareOf(1000n, 1, 3), 333n)
  assert.equal(shareOf(1000n, 2, 3), 667n)
  assert.equal(shareOf(5n, 1, 2), 3n)
  const r = replay(
    [
      buy('b', T(1), 34, 3, 1000n),
      sell('s1', T(2), 34, 1, 0n),
      sell('s2', T(3), 34, 1, 0n),
      sell('s3', T(4), 34, 1, 0n),
    ],
    'average'
  )
  assert.deepEqual(
    r.sales.map((s) => s.cost),
    [333n, 334n, 333n]
  )
  assert.equal(r.types['34'].costSold, 1000n)
})

test('opening stock is an estimate, mining is known at zero', () => {
  const events: ReplayEvent[] = [
    { kind: 'in', source: 'opening', id: 'o', at: T(1), typeId: 34, units: 10, cost: 500n, basis: 'estimate' },
    { kind: 'in', source: 'mining', id: 'm', at: T(2), typeId: 34, units: 10, cost: 0n, basis: 'own' },
    sell('s', T(3), 34, 15, 0n),
  ]
  const fifo = replay(events, 'fifo')
  assert.deepEqual([fifo.sales[0].estimate, fifo.sales[0].known, fifo.sales[0].cost], [10, 5, 500n])
  const avg = replay(events, 'average')
  assert.equal(avg.sales[0].cost, 375n)
  assert.equal(avg.sales[0].estimate, 7.5)
  assert.equal(avg.sales[0].known, 7.5)
})

test('a job output costs its inputs plus the fee, with their quality by value', () => {
  const events: ReplayEvent[] = [
    buy('b1', T(1), 34, 100, 10000n),
    {
      kind: 'consume',
      source: 'job',
      id: 'job:1:a',
      at: T(2),
      job: 'job:1',
      inputs: [
        { typeId: 34, units: 100, weight: 1 },
        { typeId: 35, units: 100, weight: 3 },
      ],
    },
    { kind: 'produce', source: 'job', id: 'job:1:b', at: T(3), job: 'job:1', typeId: 587, units: 2, fee: 250n },
    sell('s', T(4), 587, 2, 99999n),
  ]
  const r = replay(events, 'fifo')
  assert.equal(r.types['587'].costIn, 10250n)
  assert.equal(r.types['34'].costConsumed, 10000n)
  assert.equal(r.types['35'].unitsUnsourced, 100)
  assert.equal(r.types['35'].unsourcedValue, 300)
  // Type 35 is worth 3 of every 4 ISK of the bill, and it had no source.
  assert.equal(r.sales[0].known, 0.5)
  assert.equal(r.sales[0].unknown, 1.5)
  assert.equal(r.sales[0].cost, 10250n)
})

test('the Units and Money checks hold for each type and method', () => {
  const events: ReplayEvent[] = [
    ...TWO_LOTS,
    buy('b3', T(4), 35, 7, 777n),
    sell('s2', T(5), 35, 9, 1n),
    { kind: 'out', source: 'contract', id: 'g', at: T(6), typeId: 34, units: 2, reason: 'give', revenue: 0n, net: 0n },
  ]
  ;(['fifo', 'average'] as const).forEach((method) => {
    const checks = checkAll(replay(events, method))
    assert.deepEqual(checks, { types: 2, units: 2, money: 2 })
  })
})

test('I-6: the same events give the same checksum, in any input order', () => {
  const a = replay(TWO_LOTS, 'fifo')
  const b = replay([...TWO_LOTS].reverse(), 'fifo')
  assert.equal(a.checksum, b.checksum)
  assert.notEqual(a.checksum, replay(TWO_LOTS, 'average').checksum)
  assert.notEqual(a.checksum, replay([...TWO_LOTS, buy('b9', T(9), 34, 1, 1n)], 'fifo').checksum)
})

test('a stored run writes one entry per event and a line per lot it touches', () => {
  const r = replay(TWO_LOTS, 'fifo')
  assert.equal(r.entries, 3)
  // Two buys: lot + counter each. The sell: two lots + counter.
  assert.equal(r.lines, 7)
  assert.equal(r.peakLots, 2)
})

// ── the mapping ──────────────────────────────────────────────────────────────

test('allocate divides cents by weight and keeps the total', () => {
  assert.deepEqual(allocate(100n, [1n, 1n, 1n]), [34n, 33n, 33n])
  assert.deepEqual(allocate(1000n, [3n, 1n]), [750n, 250n])
  assert.deepEqual(allocate(10n, [0n, 0n]), [5n, 5n])
  assert.deepEqual(allocate(7n, []), [])
})

test('a market buy costs its gross plus the broker fee B1 gives it; a sell is net of both fees', () => {
  const row = {
    wallet_key: 'w',
    transaction_id: 1,
    date: '2026-07-01T00:00:00Z',
    type_id: 34,
    quantity: 3,
    unit_price: 4.35,
    sales_tax: 0.5,
    broker_fee: 0.25,
    fee_basis: 'order',
  }
  const b = tradeEvent({ ...row, side: 'buy' })
  assert.equal(b.kind === 'in' && b.cost, 1305n + 25n)
  const s = tradeEvent({ ...row, side: 'sell' })
  assert.ok(s.kind === 'out')
  assert.equal(s.revenue, 1305n)
  assert.equal(s.net, 1305n - 50n - 25n)
  const none = tradeEvent({ ...row, side: 'buy', fee_basis: 'none' })
  assert.equal(none.kind === 'in' && none.cost, 1305n)
})

const GROUP = { characterIds: [1, 2], corporationIds: [900] }
const contract = (over: Partial<ContractRow>): ContractRow => ({
  contract_id: 5,
  type: 'item_exchange',
  status: 'finished',
  for_corporation: false,
  issuer_id: 1,
  issuer_corporation_id: 800,
  acceptor_id: 77,
  price: 300,
  reward: 0,
  date_accepted: '2026-07-02T00:00:00Z',
  date_completed: '2026-07-02T00:00:00Z',
  items: [
    { type_id: 34, quantity: 10, is_included: true },
    { type_id: 35, quantity: 10, is_included: true },
  ],
  ...over,
})
const PRICES = (typeId: number) => (typeId === 34 ? 1 : 2)

test('a contract is on the side of the group party, and between two members it moves nothing', () => {
  assert.equal(contractSide(GROUP, contract({})), 'sold')
  assert.equal(contractSide(GROUP, contract({ issuer_id: 77, acceptor_id: 2 })), 'bought')
  assert.equal(contractSide(GROUP, contract({ acceptor_id: 900 })), 'internal')
  assert.equal(contractSide(GROUP, contract({ for_corporation: true })), 'outside')
  assert.equal(contractSide(GROUP, contract({ status: 'outstanding' })), 'not_done')
  assert.equal(contractSide(GROUP, contract({ type: 'courier' })), 'not_done')
  assert.deepEqual(contractEvents(GROUP, PRICES)(contract({ acceptor_id: 2 })), [])
})

test('a contract price is divided over its items by their Jita value', () => {
  const sold = contractEvents(GROUP, PRICES)(contract({}))
  assert.deepEqual(
    sold.map((e) => [e.kind, e.typeId, e.kind === 'out' ? e.revenue : null]),
    [
      ['out', 34, 10000n],
      ['out', 35, 20000n],
    ]
  )
  const bought = contractEvents(GROUP, PRICES)(contract({ issuer_id: 77, acceptor_id: 1 }))
  assert.deepEqual(
    bought.map((e) => [e.kind, e.kind === 'in' ? e.cost : null]),
    [
      ['in', 10000n],
      ['in', 20000n],
    ]
  )
  const given = contractEvents(GROUP, PRICES)(contract({ price: 0 }))
  assert.ok(given.every((e) => e.kind === 'out' && e.reason === 'give'))
})

const BILL: Bill = {
  blueprintTypeId: 999,
  activityId: 1,
  productTypeId: 587,
  productQuantity: 1,
  materials: [{ typeID: 34, quantity: 100 }],
}

test('a delivered job takes the /industry bill at install and delivers runs × quantity', () => {
  const job = {
    job_id: 7,
    activity_id: 1,
    blueprint_id: 42,
    blueprint_type_id: 999,
    product_type_id: 587,
    runs: 3,
    cost: 12.5,
    status: 'delivered',
    start_date: '2026-07-01T00:00:00Z',
    end_date: '2026-07-02T00:00:00Z',
    completed_date: '2026-07-03T00:00:00Z',
  }
  const events = jobEvents(
    () => [BILL],
    () => 10,
    () => 5
  )(job)
  assert.equal(events.length, 2)
  const [consume, produce] = events
  assert.ok(consume.kind === 'consume' && produce.kind === 'produce')
  assert.deepEqual(consume.inputs, [{ typeId: 34, units: 270, weight: 5 }])
  assert.equal(produce.units, 3)
  assert.equal(produce.fee, 1250n)
  assert.equal(produce.at, Date.parse('2026-07-03T00:00:00Z'))
  assert.deepEqual(
    jobEvents(
      () => [BILL],
      () => 10,
      () => 5
    )({ ...job, status: 'cancelled' }),
    []
  )
  assert.deepEqual(
    jobEvents(
      () => [],
      () => 10,
      () => 5
    )(job),
    []
  )
})

test('way B adds the opening stock at the Jita split; way A does not', () => {
  const copy: Copy = {
    group: GROUP,
    trades: [],
    contracts: [],
    jobs: [],
    mining: [{ registration_id: 'r', date: '2026-07-01', solar_system_id: 1, type_id: 34, quantity: 5 }],
    opening: [{ owner_key: 'r', at: '2026-06-01T00:00:00Z', type_id: 34, units: 10 }],
  }
  const lookups = { priceOf: () => 1.5, billsOf: () => [], meOf: () => 0 }
  assert.equal(eventsOf(copy, lookups, 'A').length, 1)
  const b = eventsOf(copy, lookups, 'B')
  assert.equal(b.length, 2)
  assert.ok(b[0].kind === 'in' && b[0].basis === 'estimate' && b[0].cost === 1500n)
})

// ── way C: unknown origin at the Jita split ────────────────────────────────

test('way C fills a short take at the price found, as an estimate', () => {
  const fill = (typeId: number) => (typeId === 34 ? { price: 2, cls: 'mineral' as const, rule: 'asset' } : null)
  const events: ReplayEvent[] = [buy('b1', T(1), 34, 10, 1000n), sell('s1', T(3), 34, 15, 9000n)]
  const r = replay(events, 'fifo', fill)
  // 10 from the record at 1.00, 5 filled at 2.00.
  assert.equal(r.sales[0].cost, 1000n + 1000n)
  assert.equal(r.sales[0].known, 10)
  assert.equal(r.sales[0].estimate, 5)
  assert.equal(r.sales[0].unknown, 0)
  assert.equal(r.sales[0].parts.mineral, 1000)
  assert.equal(r.types['34'].unitsFilled, 5)
  assert.equal(r.types['34'].costFilled, 1000n)
  assert.equal(r.types['34'].unitsUnsourced, 0)
  assert.deepEqual(r.fillRules, { asset: { fills: 1, cost: 1000n } })
  assert.deepEqual(checkAll(r), { types: 1, units: 1, money: 1 })
})

test('way C leaves a type with no price unknown', () => {
  const r = replay([sell('s1', T(3), 35, 4, 400n)], 'average', () => null)
  assert.equal(r.sales[0].unknown, 4)
  assert.equal(r.types['35'].unitsUnsourced, 4)
  assert.deepEqual(r.fillRules, {})
})

test('way C carries the estimate parts of the inputs into the output of a job', () => {
  const fill = (typeId: number) =>
    typeId === 34
      ? { price: 1, cls: 'mineral' as const, rule: 'event' }
      : { price: 3, cls: 'raw' as const, rule: 'event' }
  const events: ReplayEvent[] = [
    buy('b1', T(1), 34, 5, 500n),
    {
      kind: 'consume',
      source: 'job',
      id: 'job:1:c',
      at: T(2),
      job: '1',
      inputs: [
        { typeId: 34, units: 10, weight: 1 },
        { typeId: 16274, units: 2, weight: 3 },
      ],
    },
    { kind: 'produce', source: 'job', id: 'job:1:p', at: T(3), job: '1', typeId: 999, units: 1, fee: 100n },
    sell('s1', T(4), 999, 1, 5000n),
  ]
  map(
    (method: 'fifo' | 'average') => {
      const r = replay(events, method, fill)
      // 5 own at 1.00 + 5 filled at 1.00 + 2 filled at 3.00 + fee 1.00
      assert.equal(r.sales[0].cost, 500n + 500n + 600n + 100n)
      assert.equal(r.sales[0].parts.mineral, 500)
      assert.equal(r.sales[0].parts.raw, 600)
      assert.equal(checkAll(r).money, checkAll(r).types)
      assert.equal(replay(events, method, fill).checksum, r.checksum)
    },
    ['fifo', 'average']
  )
})

test('foundAt takes the newest arrival at or before the event, else the event', () => {
  assert.deepEqual(foundAt([10, 20, 30], 25), { at: 20, rule: 'asset' })
  assert.deepEqual(foundAt([10, 20, 30], 30), { at: 30, rule: 'asset' })
  assert.deepEqual(foundAt([10, 20, 30], 5), { at: 5, rule: 'event' })
  assert.deepEqual(foundAt([], 5), { at: 5, rule: 'event' })
})

test('originClass sorts minerals, other raw inputs and the rest', () => {
  assert.equal(originClass(18, 4), 'mineral')
  assert.equal(originClass(423, 4), 'raw') // isotopes
  assert.equal(originClass(711, 2), 'raw') // gas, fullerenes
  assert.equal(originClass(1034, 43), 'raw') // planetary commodity
  assert.equal(originClass(428, 4), 'other') // intermediate reaction product
  assert.equal(originClass(null, null), 'other')
})

test('opening stock carries its estimated cost as the opening part', () => {
  const events: ReplayEvent[] = [
    { kind: 'in', source: 'opening', id: 'o', at: T(1), typeId: 34, units: 10, cost: 2000n, basis: 'estimate' },
    buy('b1', T(2), 34, 10, 1000n),
    sell('s1', T(3), 34, 15, 9000n),
  ]
  const r = replay(events, 'fifo')
  assert.equal(r.sales[0].parts.opening, 2000)
  assert.equal(r.sales[0].cost, 2500n)
  assert.equal(replay(events, 'average').sales[0].parts.opening, 1500)
})
