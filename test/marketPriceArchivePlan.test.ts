import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  EXPORT_COLUMNS,
  LOAD_STAGE_SQL,
  chunkRanges,
  chunksToLoad,
  exportCommand,
  recordCommand,
  sedRange,
  waitMs,
} from '../src/jobs/marketPriceArchivePlan.js'

const at = (iso: string) => Date.parse(iso)
const MINUTE = 60_000
const SHA = 'ab'.repeat(32)

test('chunkRanges cuts the file into whole chunks and a rest', () => {
  assert.deepEqual(chunkRanges(10, 4), [
    { chunk: 0, from: 1, to: 4 },
    { chunk: 1, from: 5, to: 8 },
    { chunk: 2, from: 9, to: 10 },
  ])
  assert.deepEqual(chunkRanges(8, 4), [
    { chunk: 0, from: 1, to: 4 },
    { chunk: 1, from: 5, to: 8 },
  ])
  assert.deepEqual(chunkRanges(0, 4), [])
})

test('chunksToLoad leaves out the chunks already loaded', () => {
  const chunks = chunkRanges(10, 4)
  assert.deepEqual(chunksToLoad(chunks), chunks)
  assert.deepEqual(chunksToLoad(chunks, new Set([0, 2])), [{ chunk: 1, from: 5, to: 8 }])
  assert.deepEqual(chunksToLoad(chunks, new Set([0, 1, 2])), [])
})

test('sedRange prints the lines of one chunk', () => {
  assert.equal(sedRange({ from: 5, to: 8 }), '5,8p')
})

test('the stage table has the columns of the file, in the order of the file', () => {
  const columns = [...LOAD_STAGE_SQL.matchAll(/[(,] ?(\w+) (?:smallint|bigint|timestamptz|text|numeric|boolean)/g)]
  assert.deepEqual(
    columns.map((match) => match[1]),
    EXPORT_COLUMNS
  )
})

test('exportCommand takes only a timestamp that Postgres printed', () => {
  assert.match(exportCommand('2026-12-13 17:00:00+00'), /where o\.valid_from < '2026-12-13 17:00:00\+00'\) to stdout$/)
  assert.throws(() => exportCommand("2026-12-13'; drop table x; --"))
  assert.throws(() => exportCommand('2026-12-13T17:00:00Z'))
})

test('recordCommand refuses a manifest that is not whole', () => {
  const manifest = { cutoff: '2026-12-13 17:00:00+00', versions: 11_600_000, sha256: SHA }
  assert.match(recordCommand(manifest), /values \('2026-12-13 17:00:00\+00', 11600000, '(ab){32}'\)/)
  assert.throws(() => recordCommand({ ...manifest, versions: 0 }))
  assert.throws(() => recordCommand({ ...manifest, versions: Number.NaN }))
  assert.throws(() => recordCommand({ ...manifest, sha256: 'abc' }))
  assert.throws(() => recordCommand({ ...manifest, cutoff: 'now()' }))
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
  // 13:00 is in the hourly window, so the load then waits for 13:10.
  assert.equal(waitMs(at('2026-12-13T13:00:00.000Z')), 10 * MINUTE)
  // A wait from the hourly window never ends inside the daily one.
  assert.equal(waitMs(at('2026-12-13T10:05:00.000Z')), 175 * MINUTE)
})
