// Claimants and the slices of the overall bar of an industry project
// (src/app/industry/project/claimants.ts, slices.ts).
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { claimantMarks, claimantsFrom, ownRows, withClaimants } from '../src/app/industry/project/claimants.ts'
import { contributorRows, type Contributor, type Participant } from '../src/app/industry/project/contributors.ts'
import { claimSlices, sliceCentres } from '../src/app/industry/project/slices.ts'

const reg = (characterId: number, userId: string, name: string, isMain = false, createdAt = '2026-01-01') => ({
  characterId,
  userId,
  name,
  isMain,
  createdAt,
  corporationId: 98,
})

const REGS = [
  reg(1, 'a', 'Main A', true, '2026-03-01'),
  reg(2, 'a', 'Alt A', false, '2026-01-01'),
  reg(3, 'b', 'Oldest B', false, '2026-01-01'),
  reg(4, 'b', 'Newer B', false, '2026-02-01'),
]

test('the main of the account is the claimant of each of its characters', () => {
  const claimants = claimantsFrom([1, 2, 3, 4, 9], REGS)
  assert.equal(claimants[2].characterId, 1)
  assert.equal(claimants[1].name, 'Main A')
  // No character is flagged main: the oldest registration.
  assert.equal(claimants[4].characterId, 3)
  // No account holds the character: it is absent, its own claimant.
  assert.equal(claimants[9], undefined)
})

test('a character that two accounts hold goes with the newest registration', () => {
  const claimants = claimantsFrom([2], [...REGS, reg(2, 'b', 'Alt A', false, '2026-06-01')])
  assert.equal(claimants[2].characterId, 3)
})

const part = (characterId: number, name: string, contributed: number, jobId = 'j'): Participant => ({
  jobId,
  characterId,
  name,
  state: 'Committed',
  contributed,
})

test('the rows of an alt and its main fold into one contributor, and the alt is not named', () => {
  const raw = [part(1, 'Main A', 2), part(2, 'Alt A', 5), part(9, 'Outsider', 1)]
  const folded = withClaimants(raw, claimantsFrom([1, 2, 9], REGS))
  assert.ok(!JSON.stringify(folded).includes('Alt A'))
  const rows = contributorRows(folded, { j: { typeId: 10, multiplier: 1 } }, { 10: 100 }, new Set([1, 2]))
  assert.deepEqual(
    rows.map((r) => [r.name, r.units, r.yours]),
    [
      ['Main A', 7, true],
      ['Outsider', 1, false],
    ]
  )
  assert.deepEqual(
    ownRows(raw, new Set([1, 2])).map((p) => p.name),
    ['Main A', 'Alt A']
  )
})

test('a row has the worst thank-you mark of its characters', () => {
  const claimants = claimantsFrom([1, 2], REGS)
  assert.deepEqual(claimantMarks({ 1: 'sent', 2: 'failed', 9: 'waiting' }, claimants), { 1: 'failed', 9: 'waiting' })
})

const contributor = (characterId: number, isk: number, units = 1): Contributor => ({
  characterId,
  name: `P${characterId}`,
  corporation: null,
  units,
  isk,
  reward: 0,
  lines: [],
  signedUpOnly: units === 0,
  yours: false,
})

test('slices: the largest first, the small ones joined, the rest last, and the sum is the delivered part', () => {
  const slices = claimSlices(
    [contributor(1, 20), contributor(2, 300), contributor(3, 4), contributor(4, 5), contributor(5, 0, 0)],
    'value',
    400,
    1000
  )
  assert.deepEqual(
    slices.map((s) => [s.kind, s.amount]),
    [
      ['pilot', 300],
      ['pilot', 20],
      ['more', 9],
      ['rest', 71],
    ]
  )
  assert.equal(
    slices.reduce((n, s) => n + s.amount, 0),
    400
  )
  assert.deepEqual(sliceCentres(slices, 1000), [0.15, 0.31, 0.3245, 0.3645])
})

test('slices: one small pilot keeps the name; pilots that pass the bar are cut; units when the bar is in units', () => {
  assert.deepEqual(
    claimSlices([contributor(1, 500), contributor(2, 5)], 'value', 505, 1000).map((s) => s.kind),
    ['pilot', 'pilot']
  )
  const cut = claimSlices([contributor(1, 300), contributor(2, 100)], 'value', 200, 1000)
  assert.deepEqual(
    cut.map((s) => s.amount),
    [150, 50]
  )
  assert.deepEqual(
    claimSlices([contributor(1, 0, 7)], 'units', 10, 20).map((s) => [s.kind, s.amount]),
    [
      ['pilot', 7],
      ['rest', 3],
    ]
  )
  assert.deepEqual(claimSlices([contributor(1, 5)], 'value', 0, 100), [])
})
