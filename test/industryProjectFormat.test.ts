// How the project pages write numbers (src/app/industry/project/format.ts).
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  formatDay,
  formatIskShort,
  formatPercent,
  formatUnits,
  unpricedNote,
} from '../src/app/industry/project/format.ts'

test('units take thousands separators', () => {
  assert.equal(formatUnits(0), '0')
  assert.equal(formatUnits(2160), '2,160')
})

test('a percent has one decimal, and none when it is whole', () => {
  assert.equal(formatPercent(0), '0%')
  assert.equal(formatPercent(1), '100%')
  assert.equal(formatPercent(1237 / 2160), '57.3%')
  assert.equal(formatPercent(0.5), '50%')
})

test('an ISK total is short', () => {
  assert.equal(formatIskShort(10_400_000_000), '10.4 bISK')
  assert.equal(formatIskShort(86_200_000), '86.2 mISK')
  assert.equal(formatIskShort(950_000), '950 kISK')
  assert.equal(formatIskShort(0), '0 kISK')
})

test('the note counts the types with no price', () => {
  assert.equal(unpricedNote(0), null)
  assert.equal(unpricedNote(1), '1 type has no price')
  assert.equal(unpricedNote(3), '3 types have no price')
})

test('a day is the UTC date of the timestamp', () => {
  assert.equal(formatDay('2026-11-12T23:59:01.123+00:00'), '2026-11-12')
})
