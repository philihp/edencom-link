import { filter, map, pipe, reduce } from 'ramda'

// Pure seam shared by the market-prices job and its tests: turn the
// appraise.gnf.lt feed into the four columns that define a version of a price.
// No I/O. The comparison with the open rows is in the database
// (market_price_sync(), tested in test/sql/market_price_sync.sql).
//
// The rows leave out volume, order_count and the feed's per-type `updated`
// stamp on purpose: those churn every hour for essentially every type, and
// would turn the history into an append-only firehose (~20k rows for each
// market and hour).

// EVE prices carry at most two decimals; the feed's own min/max are exact
// order prices, not averages, so rounding here only damps float-formatting
// drift (72499999999.90000001 vs 72499999999.9) that would otherwise open a
// new version every hour for a price nobody moved.
const round2 = (value) => {
  if (value === null || value === undefined) return null
  const n = Number(value)
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null
}

// The best bid / best ask, or null when nothing is on that side of the book.
// order_count is the authoritative "is there a book here" flag — an empty side
// still reports a numeric max/min (0), which would otherwise be stored as a
// real price of zero.
const bestPrice = (side, field) => (side && Number(side.order_count) > 0 ? round2(side[field]) : null)

// One feed entry → the row shape we send. Entries without a usable type id
// are dropped rather than stored under a null key. The strategy goes as the
// feed names it: market_price_strategy_code() gives it a code, and a name with
// no code is null there, for the store and for the comparison.
const normalizeEntry = (entry) => {
  // Number(null) and Number('') are both 0, which is finite — so a missing type
  // id would otherwise be stored as a real price row for type 0.
  const raw = entry?.typeID
  if (raw === null || raw === undefined || raw === '') return null
  const type_id = Number(raw)
  if (!Number.isFinite(type_id)) return null
  const prices = entry?.prices ?? {}
  return {
    type_id,
    buy_max: bestPrice(prices.buy, 'max'),
    sell_min: bestPrice(prices.sell, 'min'),
    strategy: prices.strategy ?? null,
  }
}

// The whole feed → storable rows, deduped on type id (last entry wins; the
// service has never shipped a duplicate).
export const normalizePrices = (feed) =>
  pipe(
    map(normalizeEntry),
    filter(Boolean),
    reduce((byType, row) => byType.set(row.type_id, row), new Map()),
    (byType) => [...byType.values()]
  )(feed ?? [])
