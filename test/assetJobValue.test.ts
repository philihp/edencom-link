// The industry-job term of the /asset total (src/app/asset/jobValue.ts): how
// far a job is, what it is worth by status and activity, and the install fee
// when ESI gives none. asset_value_jobs() in Postgres is the twin;
// test/sql/asset_value_day.sql pins the same cases there.
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  consumedQuantity,
  fractionDone,
  installFee,
  jobValue,
  type JobWorth,
  rigSecurityMultiplier,
} from '../src/app/asset/jobValue.ts'

const start = new Date('2026-11-01T00:00:00Z')
const end = new Date('2026-11-01T04:00:00Z') // 4 hours
const hours = (h: number) => new Date(start.getTime() + h * 3_600_000)

// Inputs 1,000, fee 100, output 2,000.
const job = (over: Partial<JobWorth>): JobWorth => ({
  activityId: 1,
  status: 'active',
  done: 0,
  input: 1000,
  output: 2000,
  fee: 100,
  ...over,
})

const close = (actual: number, expected: number) =>
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≠ ${expected}`)

test('p is the share of start → end passed', () => {
  close(fractionDone({ start, end }, start), 0)
  close(fractionDone({ start, end }, new Date(start.getTime() + 0.01 * 4 * 3_600_000)), 0.01)
  close(fractionDone({ start, end }, hours(3.2)), 0.8)
  close(fractionDone({ start, end }, end), 1)
})

test('p is kept between 0 and 1', () => {
  close(fractionDone({ start, end }, hours(-1)), 0)
  close(fractionDone({ start, end }, hours(9)), 1)
  close(fractionDone({ start, end: start }, start), 1)
})

test('a paused job stops at its pause', () => {
  close(fractionDone({ start, end, pause: hours(1) }, hours(3)), 0.25)
  // A pause after the moment has not happened yet.
  close(fractionDone({ start, end, pause: hours(3) }, hours(2)), 0.5)
})

test('at p = 0 the job holds its inputs and its fee', () => {
  close(jobValue(job({ done: 0 })), 1100)
})

test('at p = 0.01: 99% inputs, 99% fee, 1% output', () => {
  close(jobValue(job({ done: 0.01 })), 0.99 * 1000 + 0.99 * 100 + 0.01 * 2000)
})

test('at p = 0.8: 20% inputs, 20% fee, 80% output', () => {
  close(jobValue(job({ done: 0.8 })), 0.2 * 1100 + 0.8 * 2000)
})

test('at p = 1 the job is its output', () => {
  close(jobValue(job({ done: 1 })), 2000)
})

test('a reaction takes the same rule', () => {
  close(jobValue(job({ activityId: 9, done: 0.5 })), 1550)
})

test('a paused job holds the value at its pause', () => {
  const done = fractionDone({ start, end, pause: hours(1) }, hours(3))
  close(jobValue(job({ status: 'paused', done })), 0.75 * 1100 + 0.25 * 2000)
})

test('a ready job is its output, with no fee', () => {
  close(jobValue(job({ status: 'ready', done: 1 })), 2000)
  close(jobValue(job({ status: 'ready', done: 0.3 })), 2000)
})

test('a delivered job is out of the jobs term', () => {
  close(jobValue(job({ status: 'delivered', done: 1 })), 0)
})

test('a cancelled or reverted job is 0', () => {
  close(jobValue(job({ status: 'cancelled', done: 0.4 })), 0)
  close(jobValue(job({ status: 'reverted', done: 0.4 })), 0)
})

test('copying, invention and research are 0 from install to delivery', () => {
  // ESI activities: 3 TE research, 4 ME research, 5 copying, 8 invention.
  ;[3, 4, 5, 8].forEach((activityId) => {
    ;[0, 0.5, 1].forEach((done) => close(jobValue(job({ activityId, done })), 0))
    close(jobValue(job({ activityId, status: 'ready', done: 1 })), 0)
  })
})

test('the fee is ESI cost when it has one', () => {
  close(installFee({ cost: 1234, eiv: 1e6, costIndex: 0.05, facilityTax: 0.01 }), 1234)
  close(installFee({ cost: 0, eiv: 1e6, costIndex: 0.05, facilityTax: 0.01 }), 0)
})

test('a null cost is computed: EIV × (index × hull bonus + facility tax + SCC)', () => {
  close(installFee({ cost: null, eiv: 1e6, costIndex: 0.05, facilityTax: 0.01 }), 1e6 * (0.05 + 0.01 + 0.04))
  // A Sotiyo takes 5% off the index term.
  close(
    installFee({ cost: null, eiv: 1e6, costIndex: 0.05, hullTypeId: 35827, facilityTax: 0.001 }),
    1e6 * (0.05 * 0.95 + 0.001 + 0.04)
  )
})

test('the rig bonus scales with displayed security', () => {
  close(rigSecurityMultiplier(0.5), 1)
  close(rigSecurityMultiplier(0.45), 1)
  close(rigSecurityMultiplier(0.44), 1.9)
  close(rigSecurityMultiplier(0.1), 1.9)
  close(rigSecurityMultiplier(0.04), 2.1)
  close(rigSecurityMultiplier(-0.6), 2.1)
  close(rigSecurityMultiplier(null), 2.1)
})

test('consumed materials take ME, role bonus and the rig at its security', () => {
  const none = { me: 0, role: 0, rig: 0, sec: 1 }
  assert.equal(consumedQuantity(10, 100, none), 1000)
  // ME 10: 900.
  assert.equal(consumedQuantity(10, 100, { ...none, me: 10 }), 900)
  // ME 10, engineering complex, T2 rig in nullsec: 1000 × 0.9 × 0.99 × (1 − 0.024 × 2.1) = 846.0936 → 847.
  assert.equal(consumedQuantity(10, 100, { me: 10, role: 0.01, rig: 0.024, sec: 2.1 }), 847)
  // Never under one unit a run.
  assert.equal(consumedQuantity(10, 1, { me: 10, role: 0.01, rig: 0.024, sec: 2.1 }), 10)
})
