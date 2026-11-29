// Unit coverage for src/app/industry/pi.ts: PI measured by what leaves the
// planet through its customs office. The types come from the asset history,
// the totals from the planetary export tax.
import assert from 'node:assert/strict'
import test from 'node:test'

import { buildFlow, type FlowJob } from '../src/app/industry/flow.ts'
import {
  EXPORT_BASE,
  exportsFromVersions,
  piTierOf,
  PULL_INTERVAL,
  rateCandidates,
  summarizePi,
  type PiExport,
  type PiTax,
  type PiTier,
} from '../src/app/industry/pi.ts'

const HOUR = 3_600_000
const DAY = 24 * HOUR
const REG = 'reg-a'
const P1 = 2398 // a P1 type
const P2 = 2312 // a P2 type
const TIERS: Record<number, PiTier> = { [P1]: 1, [P2]: 2 }
const tierOf = (typeId: number) => TIERS[typeId] ?? null

const close = (actual: number, expected: number) =>
  assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} ≠ ${expected}`)

test('piTierOf reads P0 from the category and P1–P4 from the group name', () => {
  assert.equal(piTierOf({ categoryID: 42, groupName: 'Planet Solid - Raw Resource' }), 0)
  assert.equal(piTierOf({ categoryID: 43, groupName: 'Basic Commodities - Tier 1' }), 1)
  assert.equal(piTierOf({ categoryID: 43, groupName: 'Advanced Commodities - Tier 4' }), 4)
  assert.equal(piTierOf({ categoryID: 43, groupName: 'Something else' }), null)
  assert.equal(piTierOf({ categoryID: 4, groupName: 'Mineral' }), null)
})

test('exportsFromVersions: a debut and each growth are exports, a shrink is a haul', () => {
  const v = (quantity: number, validFrom: number) => ({
    itemId: 'x',
    registrationId: REG,
    typeId: P1,
    quantity,
    validFrom,
  })
  const exports = exportsFromVersions([v(300, 3 * HOUR), v(100, 0), v(50, 2 * HOUR)])
  assert.deepEqual(
    exports.map((e) => [e.at, e.units]),
    [
      [0, 100],
      [3 * HOUR, 250],
    ]
  )
})

// A 5% customs rate on P1: 1000 units pay 1000 × 400 × 0.05 = 20,000.
const RATE = 0.05
const tax = (units: number, tier: PiTier, at: number): PiTax => ({
  registrationId: REG,
  at,
  amount: units * EXPORT_BASE[tier] * RATE,
  kind: 'export',
})

test('rateCandidates reads the rate off a pull where the tax and the seen export line up', () => {
  const exports: PiExport[] = [{ registrationId: REG, typeId: P1, units: 1000, at: 10 * HOUR }]
  const taxes = [tax(1000, 1, 9 * HOUR), tax(500, 1, 10 * HOUR - PULL_INTERVAL - 1)]
  const rates = rateCandidates(exports, taxes, tierOf)
  assert.equal(rates.length, 1)
  close(rates[0], RATE)
})

test('summarizePi scales the seen exports up to the tax', () => {
  // Day 1: 1000 P1 seen, and its tax. Day 2: 1000 more exported and hauled
  // before the pull, so only the tax shows it.
  const exports: PiExport[] = [{ registrationId: REG, typeId: P1, units: 1000, at: DAY }]
  const taxes = [tax(1000, 1, DAY - HOUR), tax(1000, 1, 2 * DAY)]
  const pi = summarizePi(exports, taxes, tierOf, 0, 3 * DAY)
  close(pi.rate ?? 0, RATE)
  assert.equal(pi.types.length, 1)
  assert.equal(pi.types[0].seen, 1000)
  close(pi.types[0].units, 2000)
  close(pi.coverage ?? 0, 0.5)
  close(pi.exportTax, 40_000)
})

test('summarizePi never scales below what was seen, and counts import tax apart', () => {
  const exports: PiExport[] = [{ registrationId: REG, typeId: P2, units: 10, at: DAY }]
  const taxes: PiTax[] = [
    { registrationId: REG, at: DAY - HOUR, amount: 10 * EXPORT_BASE[2] * RATE, kind: 'export' },
    { registrationId: REG, at: DAY - 2 * HOUR, amount: 1234, kind: 'import' },
  ]
  const pi = summarizePi(exports, taxes, tierOf, 0, 3 * DAY)
  close(pi.types[0].units, 10)
  close(pi.importTax, 1234)
  close(pi.coverage ?? 0, 1)
})

test('with no rate to read, the seen exports stand and coverage is unknown', () => {
  const exports: PiExport[] = [{ registrationId: REG, typeId: P1, units: 70, at: DAY }]
  const pi = summarizePi(exports, [], tierOf, 0, 3 * DAY)
  close(pi.types[0].units, 70)
  assert.equal(pi.coverage, null)
  assert.equal(pi.rate, null)
})

test('buildFlow draws PI the jobs consumed as planetary industry', () => {
  const jobs: FlowJob[] = [
    {
      id: 'j',
      family: 'manufacturing',
      status: 'delivered',
      start: DAY,
      end: 2 * DAY,
      flow: { fee: 0, inputs: [[P1, 100, 1000]], output: [1, 1, 1500] },
    },
  ]
  const flow = buildFlow(jobs, 0, 3 * DAY, () => 'pi', new Map([[P1, 40]]))
  const value = (source: string) => flow.links.find((l) => l.source === source && l.target === 'in:pi')?.value ?? 0
  close(value('src:pi'), 400)
  close(value('src:stock'), 600)
})
