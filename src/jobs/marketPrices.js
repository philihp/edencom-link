import { TRACKED_MARKETS, fetchMarketPrices } from '../gnfMarket.js'
import { sudoSupabase } from '../supabase.js'
import { cli, forEachSequential } from './lib.js'
import { goneIds, normalizePrices, partitionPrices } from './marketPriceReconcile.js'

const TAG = 'market-prices'

// GET https://appraise.gnf.lt/market/<market>/prices.json →
// market_price_version (append-only history) and market_price_current (the
// open row of each type). Records the best bid and best ask for every type
// the service prices in each tracked market, versioned so the spreadsheet's
// price columns can be reconstructed as of any past moment rather than only
// ever showing "now" (docs/market-prices/README.md).
//
// Account-wide work against a public third-party feed, so — like
// industry-systems — it takes no character scope and runs on the service role.

// PostgREST caps a single select; page through every open row so a market's
// 20k+ types don't silently truncate the "current" set (which would read as a
// mass delisting to the reconcile). The view market_price is the open rows
// with the market's name and the strategy's name; ordered by type_id, this
// paging is a walk of the primary key of market_price_current.
const PAGE = 1000

const fetchCurrentRows = async (market, from = 0) => {
  const { data, error } = await sudoSupabase
    .from('market_price')
    .select('type_id, buy_max, sell_min, strategy')
    .eq('market', market)
    .order('type_id', { ascending: true })
    .range(from, from + PAGE - 1)
  if (error) throw error
  const page = data ?? []
  if (page.length < PAGE) return page
  return [...page, ...(await fetchCurrentRows(market, from + PAGE))]
}

// One call, one transaction (market_price_apply): a version for each type
// whose price moved, an end mark for each type the feed stopped pricing, and
// the market's confirmed_at. A type whose price did not move gets no write:
// the hourly valid_until touch of ~40,000 rows is gone.
const applyChanges = async (market, now, changes) => {
  const { error } = await sudoSupabase.rpc('market_price_apply', {
    p_market: market,
    p_opened: changes.inserts,
    p_gone: goneIds(changes),
    p_now: now,
  })
  if (error) throw error
}

export const syncMarketPrices = async (market) => {
  const feed = await fetchMarketPrices(market)
  const fetched = normalizePrices(feed)
  const current = await fetchCurrentRows(market)
  const changes = partitionPrices(market, current, fetched)
  await applyChanges(market, new Date().toISOString(), changes)
  console.log(
    `[${TAG}] ${market}: ${fetched.length} type(s); ${changes.touchIds.length} unchanged, ${changes.inserts.length} opened, ${changes.closeIds.length} closed`
  )
  return { market, ...changes }
}

export const runMarketPrices = async ({ markets = TRACKED_MARKETS } = {}) => {
  await forEachSequential(markets, syncMarketPrices)
}

cli(import.meta.url, TAG, runMarketPrices)
