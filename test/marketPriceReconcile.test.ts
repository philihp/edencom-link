// Unit coverage for the rows that the market-prices job sends to
// market_price_sync(). A field too many here turns the history into an
// append-only firehose, and an empty order book sent as a price of zero
// corrupts every downstream appraisal. The comparison itself is in the
// database: test/sql/market_price_sync.sql.
import assert from 'node:assert/strict'
import test from 'node:test'

import { normalizePrices } from '../src/jobs/marketPriceReconcile.js'

// One entry as appraise.gnf.lt returns it. An omitted side of the book still
// reports a numeric max/min — order_count is what says the book is empty.
const entry = (
  typeID: number | null,
  { buy, sell, strategy = 'orders' }: { buy?: number; sell?: number; strategy?: string } = {}
) => ({
  typeID,
  prices: {
    buy: buy === undefined ? { max: 0, order_count: 0 } : { max: buy, order_count: 3 },
    sell: sell === undefined ? { min: 0, order_count: 0 } : { min: sell, order_count: 3 },
    updated: '2026-08-16T02:59:15.014611036Z',
    strategy,
  },
})

test('normalizePrices lifts the best bid and best ask', () => {
  assert.deepEqual(normalizePrices([entry(34, { buy: 5.5, sell: 6.25 })]), [
    { type_id: 34, buy_max: 5.5, sell_min: 6.25, strategy: 'orders' },
  ])
})

test('an empty side of the book is null, not a price of zero', () => {
  const [row] = normalizePrices([entry(34, { sell: 6 })])
  assert.equal(row.buy_max, null)
  assert.equal(row.sell_min, 6)
})

test('float formatting drift below a hundredth is rounded away', () => {
  // 0.1 + 0.2 is 0.30000000000000004 in IEEE 754. Undamped, arithmetic drift
  // like this opens a new version every hour for a price nobody moved.
  const [row] = normalizePrices([entry(34, { buy: 0.1 + 0.2 })])
  assert.equal(row.buy_max, 0.3)
})

test('a nine-figure price survives rounding intact', () => {
  const [row] = normalizePrices([entry(34, { sell: 72499999999.9 })])
  assert.equal(row.sell_min, 72499999999.9)
})

test('entries without a usable type id are dropped rather than stored under null', () => {
  assert.deepEqual(
    normalizePrices([{ typeID: null, prices: {} }, entry(34, { buy: 1 })]).map((r) => r.type_id),
    [34]
  )
})

test('a duplicated type id collapses to one row, last entry winning', () => {
  const rows = normalizePrices([entry(34, { buy: 1 }), entry(34, { buy: 2 })])
  assert.equal(rows.length, 1)
  assert.equal(rows[0].buy_max, 2)
})

test('normalizePrices tolerates an absent feed', () => {
  assert.deepEqual(normalizePrices(undefined), [])
})

test('a strategy goes to the database as the feed names it', () => {
  // market_price_strategy_code() gives it a code, and an unknown name none.
  const [known, unknown, absent] = normalizePrices([
    entry(34, { buy: 5, strategy: 'orders_universe' }),
    entry(35, { buy: 5, strategy: 'something_new' }),
    { typeID: 36, prices: { buy: { max: 5, order_count: 1 } } },
  ])
  assert.equal(known.strategy, 'orders_universe')
  assert.equal(unknown.strategy, 'something_new')
  assert.equal(absent.strategy, null)
})

// A row must carry only what defines a version: the database opens a new one
// when a column of the row moves.
test('a row leaves out everything that churns hourly', () => {
  assert.deepEqual(Object.keys(normalizePrices([entry(34, { buy: 5, sell: 6 })])[0]), [
    'type_id',
    'buy_max',
    'sell_min',
    'strategy',
  ])
})
