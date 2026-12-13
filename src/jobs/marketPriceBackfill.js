// Copies the history of market_price_over_time into the slim
// market_price_version, one slice for each call of
// market_price_backfill_copy_slice() (docs/market-prices/compression.md).
//
//   pnpm run market-price-backfill [-- --slices <n>] [--pause <seconds>] [--dry-run]
//
// The arithmetic is in Postgres; this module only says which slices, and
// keeps the load low: a slice is one sequential pass over the old table and
// one append to the new one, a pause follows each slice, and no slice starts
// while the hourly market-prices run or the daily jobs are at work (waitMs).
// A slice already copied is skipped by the function itself, so a run that
// stopped is started again as it is. `--slices` counts only on the first run:
// the first call fixes the plan (the cutoff and the number of slices).
//
// Nothing reads market_price_version until the switch migration, which also
// copies the versions that began after the cutoff. So this command can run at
// any time before it and changes nothing a page shows.
import { map } from 'ramda'

import { sudoSupabase } from '../supabase.js'
import { cli, forEachSequential } from './lib.js'
import { copySlices, waitMs } from './marketPriceBackfillPlan.js'

const TAG = 'market-price-backfill'

const DEFAULT_SLICES = 16
const DEFAULT_PAUSE_SECONDS = 60

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// The plan a first run fixed, or null before any slice was copied.
const storedPlan = async () => {
  const { data, error } = await sudoSupabase.from('market_price_backfill').select('cutoff, slices').maybeSingle()
  if (error) throw error
  return data
}

const copiedSlices = async () => {
  const { data, error } = await sudoSupabase.from('market_price_backfill_slice').select('slice').order('slice')
  if (error) throw error
  return new Set(map((row) => Number(row.slice), data ?? []))
}

// NOT tried again on an error: a call that the gateway gave up on can still
// be at work in the database, and a second call would only wait behind it for
// its lock. Start the command again later; a slice that did finish is skipped.
const copySlice = async (slice, slices) => {
  const { data, error } = await sudoSupabase.rpc('market_price_backfill_copy_slice', {
    p_slice: slice,
    p_slices: slices,
  })
  if (error) throw error
  return data
}

const waitForQuiet = async () => {
  const ms = waitMs(Date.now())
  if (ms === 0) return
  console.log(`[${TAG}] waiting ${Math.ceil(ms / 60_000)} min for the other jobs`)
  await sleep(ms)
  await waitForQuiet()
}

export const runMarketPriceBackfill = async ({
  slices = DEFAULT_SLICES,
  pauseSeconds = DEFAULT_PAUSE_SECONDS,
  dryRun = false,
} = {}) => {
  const plan = await storedPlan()
  const count = plan?.slices ?? slices
  const todo = copySlices({ slices: count, done: await copiedSlices() })
  console.log(
    `[${TAG}] ${todo.length} of ${count} slice(s) to copy` +
      (plan ? `, versions before ${plan.cutoff}` : ', the first call fixes the cutoff')
  )
  if (dryRun) return

  const total = { versions: 0 }
  await forEachSequential(todo, async (slice) => {
    await waitForQuiet()
    const answer = await copySlice(slice, count)
    total.versions += Number(answer?.versions ?? 0)
    console.log(`[${TAG}] slice ${slice}: ${answer?.versions} version(s)${answer?.copied ? '' : ' (already copied)'}`)
    await sleep(pauseSeconds * 1000)
  })
  console.log(`[${TAG}] done: ${total.versions} version(s) in ${todo.length} slice(s)`)
}

const arg = (name) => {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : null
}
const numberArg = (name, fallback) => (arg(name) === null ? fallback : Number(arg(name)))
cli(import.meta.url, TAG, () =>
  runMarketPriceBackfill({
    slices: numberArg('--slices', DEFAULT_SLICES),
    pauseSeconds: numberArg('--pause', DEFAULT_PAUSE_SECONDS),
    dryRun: process.argv.includes('--dry-run'),
  })
)
