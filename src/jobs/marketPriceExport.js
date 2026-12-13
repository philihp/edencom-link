// Writes the history of market_price_over_time to a file on this computer
// (docs/market-prices/compression.md, step 1).
//
//   pnpm run market-price-export [-- --db <url>] [--out <folder>]
//
// The database has no room for the old table and the slim one side by side.
// So the history leaves the database, the switch migration removes the old
// table, and `pnpm run market-price-load` puts the file into
// market_price_version.
//
// READ-ONLY on the price table: one sequential pass (COPY), sorted on this
// computer in the order of the new primary key and compressed. The file keeps
// every column of the old table, so it is also a full copy of the history.
// The one write is the row in market_price_export (the cutoff, the row count
// and the SHA-256 of the file), which the switch migration asks for before it
// removes the old table.
import { writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { UNKNOWN_MARKETS_SQL, exportCommand, recordCommand } from './marketPriceArchivePlan.js'
import { arg, bash, command, databaseUrl, query, sha256Of } from './marketPricePsql.js'

const TAG = 'market-price-export'

// Only versions that began before the start of the last hour: no write that
// began that long ago is still open, so the set does not change any more.
const CUTOFF_SQL = "select date_trunc('hour', now()) - interval '1 hour'"

const EXPORT_PIPELINE =
  'psql -d "$MARKET_PRICE_DB" -X -q -v ON_ERROR_STOP=1 -c "$MARKET_PRICE_COPY" ' +
  "| LC_ALL=C sort -t $'\\t' -k1,1n -k2,2n -k3,3 " +
  '| gzip > "$MARKET_PRICE_FILE"'

const fileName = (cutoff) => `market_price_over_time.${cutoff.slice(0, 13).replace(' ', 'T')}.tsv.gz`

export const runMarketPriceExport = async ({ db = databaseUrl(), out = '.' } = {}) => {
  if (query(db, UNKNOWN_MARKETS_SQL) !== '0') {
    throw new Error('a market of market_price_over_time has no row in market_price_market: add it first')
  }
  const cutoff = query(db, CUTOFF_SQL)
  const file = resolve(join(out, fileName(cutoff)))
  console.log(`[${TAG}] versions before ${cutoff} to ${file}`)
  bash(db, EXPORT_PIPELINE, { MARKET_PRICE_COPY: exportCommand(cutoff), MARKET_PRICE_FILE: file })

  const versions = Number(bash(db, 'gunzip -c "$MARKET_PRICE_FILE" | wc -l', { MARKET_PRICE_FILE: file }))
  const manifest = { cutoff, versions, sha256: await sha256Of(file) }
  writeFileSync(`${file}.json`, `${JSON.stringify(manifest, null, 2)}\n`)
  query(db, recordCommand(manifest))
  console.log(`[${TAG}] done: ${versions} version(s), sha256 ${manifest.sha256}`)
  console.log(`[${TAG}] KEEP THIS FILE: after the switch it is the only copy of the history`)
  return { file, ...manifest }
}

command(import.meta.url, TAG, () => runMarketPriceExport({ out: arg('--out') ?? '.' }))
