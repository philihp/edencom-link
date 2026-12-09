// The value timeline of an industry project
// (src/app/industry/project/timeline.ts): the delivered value after each
// change of a linked job's progress.
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  framedTimeline,
  pointAt,
  stepPath,
  valueTimeline,
  type ProgressPoint,
  type TimelineJob,
  type TimelineNeed,
  withInHand,
} from '../src/app/industry/project/timeline.ts'

const HOUR = 3_600_000
const T0 = Date.parse('2026-12-03T00:00:00Z')
const at = (hours: number): number => T0 + hours * HOUR

const NEEDS: TimelineNeed[] = [
  { typeId: 1, quantity: 100, price: 10 },
  { typeId: 2, quantity: 10, price: 1000 },
  { typeId: 3, quantity: 5, price: null },
  { typeId: 9, quantity: 500, price: 2 },
]

const JOBS: Record<string, TimelineJob> = {
  a: { typeId: 1, multiplier: 1 },
  b: { typeId: 1, multiplier: 2 },
  c: { typeId: 2, multiplier: null },
  n: { typeId: 3, multiplier: 1 },
  m: { typeId: 9, multiplier: 1 },
}

const point = (jobId: string, hours: number, progress: number): ProgressPoint => ({ jobId, at: at(hours), progress })

test('no history is no timeline', () => {
  assert.deepEqual(valueTimeline(NEEDS, JOBS, []), [])
})

test('each change of a job is a step, at the price of its type', () => {
  assert.deepEqual(valueTimeline(NEEDS, JOBS, [point('a', 1, 20), point('c', 2, 3), point('a', 3, 50)]), [
    { t: at(1), isk: 200, units: 20 },
    { t: at(2), isk: 3200, units: 23 },
    { t: at(3), isk: 3500, units: 53 },
  ])
})

test('the rows can come in any order', () => {
  const rows = [point('a', 3, 50), point('c', 2, 3), point('a', 1, 20)]
  assert.deepEqual(
    valueTimeline(NEEDS, JOBS, rows).map((p) => p.isk),
    [200, 3200, 3500]
  )
})

test('two jobs of one need add up, each in its own units', () => {
  // Job b counts 2 progress for a unit: 40 progress is 20 units.
  assert.deepEqual(
    valueTimeline(NEEDS, JOBS, [point('a', 1, 30), point('b', 2, 40)]).map((p) => p.units),
    [30, 50]
  )
})

test('a need never counts more than its quantity', () => {
  const out = valueTimeline(NEEDS, JOBS, [point('a', 1, 90), point('b', 2, 60)])
  // 90 units, then 90 + 30 = 120 units delivered to a need of 100.
  assert.deepEqual(out, [
    { t: at(1), isk: 900, units: 90 },
    { t: at(2), isk: 1000, units: 100 },
  ])
})

test('changes at the same moment are one point', () => {
  assert.deepEqual(valueTimeline(NEEDS, JOBS, [point('a', 1, 10), point('c', 1, 1)]), [
    { t: at(1), isk: 1100, units: 11 },
  ])
})

test('a need with no price adds units and no value', () => {
  assert.deepEqual(valueTimeline(NEEDS, JOBS, [point('n', 1, 4)]), [{ t: at(1), isk: 0, units: 4 }])
})

test('a bought material is in it, and a job that the project does not hold is not', () => {
  assert.deepEqual(valueTimeline(NEEDS, JOBS, [point('m', 1, 100), point('x', 2, 7)]), [
    { t: at(1), isk: 200, units: 100 },
  ])
})

test('the units in hand now end the timeline, so stock allocated by hand counts', () => {
  const points = valueTimeline(NEEDS, JOBS, [point('m', 1, 100)])
  // 2 more units of type 9 were allocated by hand.
  assert.deepEqual(withInHand(points, NEEDS, { 9: 102 }, at(10)), [
    { t: at(1), isk: 200, units: 100 },
    { t: at(10), isk: 204, units: 102 },
  ])
  // Nothing by hand: no new point.
  assert.deepEqual(withInHand(points, NEEDS, { 9: 100 }, at(10)), points)
  // Only by hand: one point.
  assert.deepEqual(withInHand([], NEEDS, { 1: 3 }, at(10)), [{ t: at(10), isk: 30, units: 3 }])
  assert.deepEqual(withInHand([], NEEDS, {}, at(10)), [])
})

test('a progress that went down takes the value down', () => {
  assert.deepEqual(
    valueTimeline(NEEDS, JOBS, [point('a', 1, 50), point('a', 2, 40)]).map((p) => p.isk),
    [500, 400]
  )
})

test('the framed timeline starts at zero and ends now', () => {
  const points = valueTimeline(NEEDS, JOBS, [point('a', 5, 20)])
  assert.deepEqual(framedTimeline(points, at(0), at(10)), [
    { t: at(0), isk: 0, units: 0 },
    { t: at(5), isk: 200, units: 20 },
    { t: at(10), isk: 200, units: 20 },
  ])
  assert.deepEqual(framedTimeline([], at(0), at(10)), [])
})

test('a delivery from before the project was made moves the start', () => {
  const points = valueTimeline(NEEDS, JOBS, [point('a', -3, 20)])
  assert.deepEqual(
    framedTimeline(points, at(0), at(10)).map((p) => p.t),
    [at(-3), at(10)]
  )
})

test('the point at a moment is the last one at or before it', () => {
  const points = valueTimeline(NEEDS, JOBS, [point('a', 1, 20), point('a', 3, 50)])
  assert.equal(pointAt(points, at(0)), null)
  assert.equal(pointAt(points, at(2))?.isk, 200)
  assert.equal(pointAt(points, at(3))?.isk, 500)
})

test('the path is flat to the next moment, then straight to its value', () => {
  const points = [
    { t: 0, isk: 0, units: 0 },
    { t: 10, isk: 5, units: 1 },
  ]
  assert.equal(
    stepPath(
      points,
      (t) => t,
      (p) => 100 - p.isk
    ),
    'M0.0 100.0 H10.0 V95.0'
  )
})
