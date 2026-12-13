// Pure rules of the market price export and load
// (src/jobs/marketPriceExport.js, src/jobs/marketPriceLoad.js), apart from
// them so a test can import them without a database or a file.
import { map, range, reject } from 'ramda'

const MINUTE_MS = 60_000

// The columns of the export file, in the file's order: tab-separated text,
// Postgres COPY's own format. The three columns of the new primary key come
// first (the market as its id in market_price_market), so a plain `sort` puts
// the file in the order of that key. The order counts: rows that go into the
// index at its right end fill each leaf page, and rows that go in before
// other rows split the pages in two (measured: an index 55% larger). The
// other columns are every column of the old table, so the file is also a
// full copy of the history.
export const EXPORT_COLUMNS = [
  'market_id',
  'type_id',
  'valid_from',
  'market',
  'strategy',
  'buy_max',
  'sell_min',
  'valid_until',
  'is_current',
]

// 0 when every market of the old table has its id. The open rows are enough
// (one small partial index): every market the job tracks has open rows.
export const UNKNOWN_MARKETS_SQL =
  'select count(*) from (select distinct market from public.market_price_over_time where is_current) d ' +
  'where not exists (select 1 from public.market_price_market m where m.name = d.market)'

const isTimestamp = (text) => /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?\+00$/.test(text)

// Every version that began before the cutoff. A version's own columns never
// change after its insert (the hourly job only moves valid_until and
// is_current), so the rows before a cutoff that is an hour old are the same
// set at any later time.
/**
 * @param {string} cutoff a UTC timestamp as Postgres prints it
 * @returns {string}
 */
export const exportCommand = (cutoff) => {
  if (!isTimestamp(cutoff)) throw new Error(`not a UTC timestamp: ${cutoff}`)
  return (
    '\\copy (select m.id, o.type_id, o.valid_from, o.market, o.strategy, o.buy_max, o.sell_min, ' +
    'o.valid_until, o.is_current from public.market_price_over_time o ' +
    'join public.market_price_market m on m.name = o.market ' +
    `where o.valid_from < '${cutoff}') to stdout`
  )
}

/**
 * @param {{ cutoff: string, versions: number, sha256: string }} manifest
 * @returns {string}
 */
export const recordCommand = ({ cutoff, versions, sha256 }) => {
  if (!isTimestamp(cutoff)) throw new Error(`not a UTC timestamp: ${cutoff}`)
  if (!Number.isSafeInteger(versions) || versions <= 0) throw new Error(`not a row count: ${versions}`)
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error(`not a SHA-256: ${sha256}`)
  return (
    'insert into public.market_price_export (cutoff, versions, sha256) ' +
    `values ('${cutoff}', ${versions}, '${sha256}') ` +
    'on conflict (id) do update set cutoff = excluded.cutoff, versions = excluded.versions, ' +
    'sha256 = excluded.sha256, exported_at = now()'
  )
}

// The file in chunks of `size` lines: { chunk, from, to }, lines counted from
// 1, both ends in the chunk.
/**
 * @param {number} lines
 * @param {number} size
 * @returns {{ chunk: number, from: number, to: number }[]}
 */
export const chunkRanges = (lines, size) =>
  map(
    (chunk) => ({ chunk, from: chunk * size + 1, to: Math.min((chunk + 1) * size, lines) }),
    range(0, Math.ceil(lines / size))
  )

// The chunks still to load, in order.
/**
 * @param {{ chunk: number }[]} chunks
 * @param {Set<number>} done
 */
export const chunksToLoad = (chunks, done = new Set()) => reject(({ chunk }) => done.has(chunk), chunks)

// `sed -n` prints the lines of one chunk. It reads to the end of the file on
// purpose: a `q` at the last line would close the pipe on gunzip, and the
// pipeline would then report a failure that is none.
export const sedRange = ({ from, to }) => `${from},${to}p`

// One chunk goes into a table of the session, then into market_price_version
// in the order of the primary key. A version that is there already (a chunk
// sent twice, or the open rows that the switch kept) is left as it is.
export const LOAD_STAGE_SQL =
  'create temp table market_price_load (market_id smallint not null, type_id bigint not null, ' +
  'valid_from timestamptz not null, market text not null, strategy text, buy_max numeric, ' +
  'sell_min numeric, valid_until timestamptz, is_current boolean)'

export const LOAD_COPY_COMMAND = '\\copy market_price_load from pstdin'

// The id in the file must still be the id of that market: a row whose market
// has another id now gives a null, which the column refuses, so the chunk
// fails and nothing of it stays.
export const LOAD_INSERT_SQL =
  'insert into public.market_price_version (valid_from, type_id, market_id, strategy, buy_max, sell_min) ' +
  'select l.valid_from, l.type_id::integer, ' +
  '(select m.id from public.market_price_market m where m.name = l.market and m.id = l.market_id), ' +
  'public.market_price_strategy_code(l.strategy), l.buy_max, l.sell_min ' +
  'from market_price_load l order by 3, 2, 1 ' +
  'on conflict do nothing'

// The load stays out of two windows, to keep its disk IO off the other jobs:
//
//   :00–:10 of each hour       the hourly market-prices run
//   09:30–13:00 UTC each day   the daily extract jobs and the SDE mirror
//
// How long to wait from `now` (ms since the epoch) before the next chunk may
// start; 0 when it may start at once.
const HOURLY_QUIET_MINUTES = 10
const DAILY_FROM_MINUTE = 9 * 60 + 30
const DAILY_TO_MINUTE = 13 * 60

export const waitMs = (now) => {
  const date = new Date(now)
  const minuteOfDay = date.getUTCHours() * 60 + date.getUTCMinutes()
  const intoMinute = date.getUTCSeconds() * 1000 + date.getUTCMilliseconds()
  const until = (minute) => (minute - minuteOfDay) * MINUTE_MS - intoMinute
  if (minuteOfDay >= DAILY_FROM_MINUTE && minuteOfDay < DAILY_TO_MINUTE) return until(DAILY_TO_MINUTE)
  return date.getUTCMinutes() < HOURLY_QUIET_MINUTES
    ? until(minuteOfDay - date.getUTCMinutes() + HOURLY_QUIET_MINUTES)
    : 0
}
