import assert from 'node:assert/strict'
import { test } from 'node:test'

import { copySlices, waitMs } from '../src/jobs/marketPriceBackfillPlan.js'

const at = (iso: string) => Date.parse(iso)
const MINUTE = 60_000

test('copySlices lists every slice in order', () => {
  assert.deepEqual(copySlices({ slices: 4 }), [0, 1, 2, 3])
  assert.deepEqual(copySlices({ slices: 1 }), [0])
})

test('copySlices leaves out the slices already copied', () => {
  assert.deepEqual(copySlices({ slices: 5, done: new Set([0, 3]) }), [1, 2, 4])
  assert.deepEqual(copySlices({ slices: 2, done: new Set([0, 1]) }), [])
})

test('waitMs is 0 outside the two windows', () => {
  assert.equal(waitMs(at('2026-12-13T17:10:00.000Z')), 0)
  assert.equal(waitMs(at('2026-12-13T17:59:59.999Z')), 0)
  assert.equal(waitMs(at('2026-12-13T09:29:59.999Z')), 0)
  assert.equal(waitMs(at('2026-12-13T13:10:00.000Z')), 0)
})

test('waitMs waits for minute 10 while the hourly run is at work', () => {
  assert.equal(waitMs(at('2026-12-13T17:00:00.000Z')), 10 * MINUTE)
  assert.equal(waitMs(at('2026-12-13T17:03:30.000Z')), 6.5 * MINUTE)
  assert.equal(waitMs(at('2026-12-13T23:09:59.000Z')), 1000)
})

test('waitMs waits for 13:00 UTC through the daily jobs', () => {
  assert.equal(waitMs(at('2026-12-13T09:30:00.000Z')), 210 * MINUTE)
  assert.equal(waitMs(at('2026-12-13T12:59:00.000Z')), MINUTE)
  // 13:00 is in the hourly window, so the copy then waits for 13:10.
  assert.equal(waitMs(at('2026-12-13T13:00:00.000Z')), 10 * MINUTE)
  // A wait from the hourly window never ends inside the daily one.
  assert.equal(waitMs(at('2026-12-13T10:05:00.000Z')), 175 * MINUTE)
})
