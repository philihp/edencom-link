// Unit coverage for src/app/industry/altcorps.ts: the corps whose jobs
// /industry hides until the player ticks them.
import assert from 'node:assert/strict'
import test from 'node:test'

import { notAltcorps } from '../src/app/industry/altcorps.ts'

test('a corp the player directs starts ticked, any other corp unticked', () => {
  assert.deepEqual(notAltcorps(['98734362', '667531913'], ['98734362']), ['667531913'])
})

test('with no directorship every corp starts unticked', () => {
  assert.deepEqual(notAltcorps(['667531913'], []), ['667531913'])
})

test('a directorship in a corp the page does not list changes nothing', () => {
  assert.deepEqual(notAltcorps([], ['98734362']), [])
})
