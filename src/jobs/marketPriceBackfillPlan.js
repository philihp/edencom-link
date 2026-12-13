// Pure rules of the market price copy (src/jobs/marketPriceBackfill.js), apart
// from it so a test can import them without a database client.
import { range, reject } from 'ramda'

const MINUTE_MS = 60_000

// The slices still to copy, in order: 0 to slices − 1, less the ones done.
/**
 * @param {{ slices: number, done?: Set<number> }} plan
 * @returns {number[]}
 */
export const copySlices = ({ slices, done = new Set() }) => reject((slice) => done.has(slice), range(0, slices))

// The copy stays out of two windows, to keep its disk IO off the other jobs:
//
//   :00–:10 of each hour       the hourly market-prices run writes the table
//                              that the copy reads
//   09:30–13:00 UTC each day   the daily extract jobs and the SDE mirror
//
// How long to wait from `now` (ms since the epoch) before the next slice may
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
