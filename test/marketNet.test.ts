// The /market net-of-fees fold (src/app/market/net.ts), against a fixture of
// the JSON contract of ledger_sales() in docs/ledger/stage-3.md.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { filter, map } from 'ramda'

import { totalsOf } from '../src/app/market/aggregate.ts'
import {
  isk,
  ledgerNet,
  netOf,
  netTotals,
  parallelRun,
  parseSales,
  salesKey,
  tradeKey,
  type Sales,
} from '../src/app/market/net.ts'
import type { Trade } from '../src/app/market/trade.ts'

const fixture: unknown = JSON.parse(readFileSync(new URL('./fixtures/ledgerSales.json', import.meta.url), 'utf8'))
const sales = parseSales(fixture) as Sales

const REG = '11111111-1111-4111-8111-111111111111'
const CORP = 98000001

const trade = (over: Partial<Trade>): Trade => ({
  source: 'market',
  transaction_id: 0,
  side: 'sell',
  registration_id: REG,
  corporation_id: null,
  client_id: 1,
  location_id: 60003760,
  date: '2026-11-03T12:00:00Z',
  type_id: 34,
  quantity: 1,
  unit_price: 1,
  seen_at: '2026-11-03T12:05:00Z',
  contract: null,
  payment: null,
  ...over,
})

// The page's own trades for the four fixture rows, plus a contract.
const PAGE: Trade[] = [
  trade({ transaction_id: 1001, quantity: 1000, unit_price: 5.1 }),
  trade({ transaction_id: 1002, quantity: 10, unit_price: 100, date: '2026-11-04T08:30:00Z' }),
  trade({
    transaction_id: 2001,
    side: 'buy',
    registration_id: null,
    corporation_id: CORP,
    quantity: 4,
    unit_price: 250.25,
    date: '2026-11-05T10:00:00Z',
  }),
  trade({
    transaction_id: 2002,
    registration_id: null,
    corporation_id: CORP,
    quantity: 2,
    unit_price: 500,
    date: '2026-11-06T10:00:00Z',
  }),
  trade({
    source: 'contract',
    transaction_id: 3001,
    unit_price: 7000,
    date: '2026-11-07T00:00:00Z',
    contract: { title: null, items: [] },
  }),
]

test('parseSales accepts the contract and refuses anything else', () => {
  assert.ok(sales)
  assert.equal(parseSales(null), null)
  assert.equal(parseSales({ ...sales, scope: 'everyone' }), null)
  assert.equal(parseSales({ ...sales, window: { from: 'Nov', to: '2026-12-01' } }), null)
  assert.equal(parseSales({ ...sales, trades: [{ ...sales.trades[0], tax_basis: 'guess' }] }), null)
  assert.equal(parseSales({ ...sales, trades: [{ ...sales.trades[0], net: '1.234' }] }), null)
  assert.equal(parseSales({ ...sales, unallocated: { sales_tax: 0 } }), null)
})

test('a ledger trade and a page trade meet on the owner and the transaction_id', () => {
  assert.deepEqual(map(salesKey, sales.trades), [`r:${REG}:1001`, `r:${REG}:1002`, `c:${CORP}:2001`, `c:${CORP}:2002`])
  assert.deepEqual(map(tradeKey, PAGE), [`r:${REG}:1001`, `r:${REG}:1002`, `c:${CORP}:2001`, `c:${CORP}:2002`, null])
  // The same id under another owner is another trade.
  assert.equal(tradeKey(trade({ transaction_id: 1001, registration_id: 'other' })), 'r:other:1001')
})

test('each trade shows its fees by basis: exact, estimate, unknown', () => {
  const net = ledgerNet(sales, PAGE)
  const [exact, shared, buy, none, contract] = map(netOf(net), PAGE)
  assert.deepEqual(exact?.salesTax, { cents: 22950, estimate: false })
  assert.deepEqual(exact?.brokerFee, { cents: 7650, estimate: true })
  assert.equal(exact?.netCents, 479400)
  assert.equal(exact?.netEstimate, true)
  assert.equal(exact?.disagrees, false)

  assert.deepEqual(shared?.salesTax, { cents: 4500, estimate: true })
  assert.deepEqual(shared?.brokerFee, { cents: null, estimate: false })
  assert.equal(shared?.disagrees, true)

  // A buy pays no sales tax; its net is its cost.
  assert.deepEqual(buy?.salesTax, { cents: null, estimate: false })
  assert.equal(buy?.netCents, 100400)

  // Basis none is unknown, not 0.
  assert.deepEqual(none?.salesTax, { cents: null, estimate: false })
  assert.equal(none?.netEstimate, true)

  assert.equal(contract, null)
  // A trade the ledger read does not have gets no figure.
  assert.equal(netOf(net)(trade({ transaction_id: 4242 })), null)
})

test('the unallocated fees come through in cents', () => {
  assert.deepEqual(ledgerNet(sales, PAGE).unallocated, { salesTaxCents: 1225, brokerFeeCents: 775 })
})

test('an unallocated broker fee below zero is part of the contract', () => {
  const below = parseSales({ ...sales, unallocated: { sales_tax: 0, broker_fee: '-1500000000.00' } })
  assert.ok(below)
  assert.equal(ledgerNet(below, PAGE).unallocated.brokerFeeCents, -150000000000)
})

test('window totals of the sales side', () => {
  const totals = netTotals(ledgerNet(sales, PAGE), 'sell')(PAGE)
  assert.deepEqual(totals, {
    grossCents: 710000,
    salesTaxCents: 27450,
    salesTaxEstimate: true,
    brokerFeeCents: 7650,
    brokerFeeEstimate: true,
    netCents: 710000 - 27450 - 7650,
    missing: 0,
    unknownFee: 2,
  })
})

test('window totals of the purchases side: gross plus broker fees', () => {
  const totals = netTotals(ledgerNet(sales, PAGE), 'buy')(PAGE)
  assert.equal(totals.grossCents, 100100)
  assert.equal(totals.salesTaxCents, 0)
  assert.equal(totals.brokerFeeCents, 300)
  assert.equal(totals.netCents, 100400)
})

test('a market trade with no ledger figure is counted as missing', () => {
  const extra = trade({ transaction_id: 5555, quantity: 3, unit_price: 10 })
  const totals = netTotals(ledgerNet(sales, PAGE), 'sell')([...PAGE, extra])
  assert.equal(totals.missing, 1)
  assert.equal(totals.grossCents, 710000 + 3000)
})

// The parallel run (stage-3.md, "Checks"): the turnover with the flag on is
// the turnover with the flag off.
test('parallel run: the fold never changes the trades or their turnover', () => {
  const before = structuredClone(PAGE)
  const net = ledgerNet(sales, PAGE)
  assert.deepEqual(PAGE, before)
  const turnover = (side: 'sell' | 'buy') => ({
    on: isk(netTotals(net, side)(PAGE).grossCents),
    off: totalsOf(filter((t: Trade) => t.source === 'market' && t.side === side, PAGE)).total,
  })
  assert.deepEqual(map(turnover, ['sell', 'buy'] as const), [
    { on: 7100, off: 7100 },
    { on: 1001, off: 1001 },
  ])
})

test('parallel run: the ledger turnover equals the page turnover on the fixture', () => {
  const run = parallelRun(PAGE, sales.trades)
  assert.deepEqual(run.differences, [])
  assert.equal(run.pageCents, run.ledgerCents)
  assert.deepEqual(ledgerNet(sales, PAGE).parallel, { pageCents: 810100, ledgerCents: 810100, differences: 0 })
})

test('parallel run: each difference is listed', () => {
  const page = [
    trade({ transaction_id: 1001, quantity: 1000, unit_price: 5.2 }),
    trade({ transaction_id: 7777, quantity: 1, unit_price: 9 }),
  ]
  const run = parallelRun(page, sales.trades.slice(0, 2))
  assert.deepEqual(run.differences, [
    { kind: 'gross', key: `r:${REG}:1001`, pageCents: 520000, ledgerCents: 510000 },
    { kind: 'not_in_ledger', key: `r:${REG}:7777`, pageCents: 900 },
    { kind: 'not_on_page', key: `r:${REG}:1002`, ledgerCents: 100000 },
  ])
})

test('parallel run: only page trades inside the read window take part', () => {
  const outside = trade({ transaction_id: 8888, date: '2026-12-01T00:00:00Z' })
  assert.equal(ledgerNet(sales, [...PAGE, outside]).parallel?.differences, 0)
})

test('a truncated ledger list has no parallel run', () => {
  assert.equal(ledgerNet({ ...sales, truncated: true }, PAGE).parallel, null)
})
