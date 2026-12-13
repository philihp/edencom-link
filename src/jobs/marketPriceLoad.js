// Puts the export file of `pnpm run market-price-export` into the slim
// market_price_version (docs/market-prices/compression.md, step 3).
//
//   pnpm run market-price-load -- --file <path> [--db <url>] [--chunk <lines>]
//                                 [--pause <seconds>] [--before-switch] [--dry-run]
//
// Run it AFTER the switch migration removed market_price_over_time: before
// that, the database has no room for the two copies, so the command refuses
// (`--before-switch` is for a database that has the room, such as a test
// one).
//
// The file is sorted in the order of the primary key, so each chunk adds its
// rows to the index one leaf page after the other. A pause follows each
// chunk, and no chunk starts while the hourly market-prices run or the daily
// jobs are at work (waitMs). A version that is there already is left as it
// is, so a run that stopped is started again as it is; the chunks that
// finished are in `<file>.loaded.json` and are not sent again.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { reduce } from 'ramda'

import {
  LOAD_COPY_COMMAND,
  LOAD_INSERT_SQL,
  LOAD_STAGE_SQL,
  chunkRanges,
  chunksToLoad,
  sedRange,
  waitMs,
} from './marketPriceArchivePlan.js'
import { arg, bash, command, databaseUrl, numberArg, query, sha256Of, sleep } from './marketPricePsql.js'

const TAG = 'market-price-load'

const DEFAULT_CHUNK_LINES = 250_000
const DEFAULT_PAUSE_SECONDS = 20

const LOAD_PIPELINE =
  'gunzip -c "$MARKET_PRICE_FILE" | sed -n "$MARKET_PRICE_RANGE" ' +
  '| psql -d "$MARKET_PRICE_DB" -X -q -v ON_ERROR_STOP=1 --single-transaction ' +
  '-c "$MARKET_PRICE_STAGE" -c "$MARKET_PRICE_COPY" -c "$MARKET_PRICE_INSERT"'

// As forEachSequential of ./lib.js, which this command does not import: that
// module makes the Supabase clients, and this command has only a Postgres URL.
const forEachSequential = (items, fn) =>
  reduce((settled, item) => settled.then(() => fn(item)), Promise.resolve(), items)

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'))

// The chunks that a run before this one finished, when it cut the file the
// same way.
const loadedChunks = (path, chunkLines) => {
  const stored = existsSync(path) ? readJson(path) : null
  return new Set(stored?.chunkLines === chunkLines ? stored.chunks : [])
}

const waitForQuiet = async () => {
  const ms = waitMs(Date.now())
  if (ms === 0) return
  console.log(`[${TAG}] waiting ${Math.ceil(ms / 60_000)} min for the other jobs`)
  await sleep(ms)
  await waitForQuiet()
}

export const runMarketPriceLoad = async ({
  file,
  db = databaseUrl(),
  chunkLines = DEFAULT_CHUNK_LINES,
  pauseSeconds = DEFAULT_PAUSE_SECONDS,
  beforeSwitch = false,
  dryRun = false,
}) => {
  if (!file) throw new Error('give the export file: --file <path>')
  const path = resolve(file)
  const manifest = readJson(`${path}.json`)
  if ((await sha256Of(path)) !== manifest.sha256) throw new Error(`${path} is not the file that the export wrote`)

  const oldTable = query(db, "select to_regclass('public.market_price_over_time') is not null")
  if (oldTable === 't' && !beforeSwitch) {
    throw new Error('market_price_over_time is still there: load after the switch migration')
  }

  const progress = `${path}.loaded.json`
  const done = loadedChunks(progress, chunkLines)
  const todo = chunksToLoad(chunkRanges(manifest.versions, chunkLines), done)
  console.log(
    `[${TAG}] ${todo.length} chunk(s) of ${chunkLines} line(s) to load, ${manifest.versions} version(s) in all`
  )
  if (dryRun) return

  await forEachSequential(todo, async (range) => {
    await waitForQuiet()
    bash(db, LOAD_PIPELINE, {
      MARKET_PRICE_FILE: path,
      MARKET_PRICE_RANGE: sedRange(range),
      MARKET_PRICE_STAGE: LOAD_STAGE_SQL,
      MARKET_PRICE_COPY: LOAD_COPY_COMMAND,
      MARKET_PRICE_INSERT: LOAD_INSERT_SQL,
    })
    done.add(range.chunk)
    writeFileSync(progress, `${JSON.stringify({ chunkLines, chunks: [...done] })}\n`)
    console.log(`[${TAG}] chunk ${range.chunk}: lines ${range.from} to ${range.to}`)
    await sleep(pauseSeconds * 1000)
  })

  // The visibility map, so market_price_at() answers from the index alone.
  query(db, 'vacuum (analyze) public.market_price_version')
  console.log(`[${TAG}] done: ${query(db, 'select count(*) from public.market_price_version')} version(s) in the table`)
}

command(import.meta.url, TAG, () =>
  runMarketPriceLoad({
    file: arg('--file'),
    chunkLines: numberArg('--chunk', DEFAULT_CHUNK_LINES),
    pauseSeconds: numberArg('--pause', DEFAULT_PAUSE_SECONDS),
    beforeSwitch: process.argv.includes('--before-switch'),
    dryRun: process.argv.includes('--dry-run'),
  })
)
