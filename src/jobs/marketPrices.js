import { TRACKED_MARKETS, fetchMarketPrices } from '../gnfMarket.js'
import { sudoSupabase } from '../supabase.js'
import { cli, forEachSequential } from './lib.js'
import { normalizePrices } from './marketPriceReconcile.js'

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

// Its own function on purpose: when it returns, nothing holds the parsed feed
// (~11 MB of JSON), so it can be collected. Inlined below, the feed stays in
// memory until the database answers (measured: 20 MB live against 5 MB).
const fetchPrices = async (market) => normalizePrices(await fetchMarketPrices(market))

// One call, one transaction. The database compares the prices with the open
// rows (market_price_sync): a version for each type whose price moved, an end
// mark for each type the feed stopped pricing, and the market's confirmed_at.
// So the job never holds the ~20,000 stored prices of a market in memory.
//
// The whole feed goes in the one call, because a type that is absent from it
// is closed. Do not send it in batches to this function: each batch would
// close the types of the others.
const storePrices = async (market, prices, now) => {
  const { data, error } = await sudoSupabase.rpc('market_price_sync', {
    p_market: market,
    p_prices: prices,
    p_now: now,
  })
  if (error) throw error
  return data
}

export const syncMarketPrices = async (market) => {
  const prices = await fetchPrices(market)
  const { types, opened, gone, stale } = await storePrices(market, prices, new Date().toISOString())
  console.log(
    stale
      ? `[${TAG}] ${market}: a newer run stored its prices first; nothing written`
      : `[${TAG}] ${market}: ${types} type(s); ${types - opened} unchanged, ${opened} opened, ${gone} gone`
  )
  return { market, types, opened, gone, stale }
}

export const runMarketPrices = async ({ markets = TRACKED_MARKETS } = {}) => {
  await forEachSequential(markets, syncMarketPrices)
}

cli(import.meta.url, TAG, runMarketPrices)
