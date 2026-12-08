// The contributor list of an industry project
// (src/app/industry/project/contributors.ts).
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  contributorRows,
  corporationText,
  eveWhoHref,
  contributorShare,
  contributorTotals,
  type ContributionJob,
  type Participant,
} from '../src/app/industry/project/contributors.ts'

const JOBS: Record<string, ContributionJob> = {
  plates: { typeId: 21017, multiplier: 1 },
  plates2: { typeId: 21017, multiplier: 2 },
  bays: { typeId: 21019, multiplier: null },
}
const PRICES = { 21017: 100, 21019: 1000 }

const row = (over: Partial<Participant>): Participant => ({
  jobId: 'plates',
  characterId: 1,
  name: 'Ada',
  state: 'Committed',
  contributed: 0,
  ...over,
})

test('one row for each character, over every job, with the value at Jita split', () => {
  const rows = contributorRows(
    [
      row({ contributed: 30 }),
      row({ jobId: 'plates2', contributed: 40 }),
      row({ jobId: 'bays', contributed: 2 }),
      row({ characterId: 2, name: 'Bo', contributed: 10 }),
    ],
    JOBS,
    PRICES,
    new Set([2])
  )
  assert.deepEqual(rows, [
    {
      characterId: 1,
      name: 'Ada',
      corporation: null,
      // 30 + 40 / 2 plates, and 2 bays.
      units: 52,
      isk: 50 * 100 + 2 * 1000,
      reward: 0,
      lines: [
        { typeId: 21017, units: 50, reward: 0 },
        { typeId: 21019, units: 2, reward: 0 },
      ],
      signedUpOnly: false,
      yours: false,
    },
    {
      characterId: 2,
      name: 'Bo',
      corporation: null,
      units: 10,
      isk: 1000,
      reward: 0,
      lines: [{ typeId: 21017, units: 10, reward: 0 }],
      signedUpOnly: false,
      yours: true,
    },
  ])
})

test('a pilot who signed up and delivered nothing is in the list, last', () => {
  const rows = contributorRows(
    [row({ characterId: 3, name: 'Cy' }), row({ characterId: 2, name: 'Bo', contributed: 1 })],
    JOBS,
    PRICES,
    new Set()
  )
  assert.deepEqual(
    rows.map((c) => [c.name, c.signedUpOnly]),
    [
      ['Bo', false],
      ['Cy', true],
    ]
  )
  assert.deepEqual(rows[1].lines, [])
})

test('a participant of a job that the project does not hold is not in the list', () => {
  assert.deepEqual(contributorRows([row({ jobId: 'other', contributed: 9 })], JOBS, PRICES, new Set()), [])
})

test('a type with no price adds units and no value', () => {
  const rows = contributorRows([row({ contributed: 5 })], JOBS, {}, new Set())
  assert.equal(rows[0].units, 5)
  assert.equal(rows[0].isk, 0)
})

test('a share is by value, or by units when nothing has a price', () => {
  const priced = contributorRows(
    [row({ contributed: 30 }), row({ characterId: 2, name: 'Bo', jobId: 'bays', contributed: 1 })],
    JOBS,
    PRICES,
    new Set()
  )
  const all = contributorTotals(priced)
  assert.deepEqual(all, { units: 31, isk: 4000 })
  assert.equal(contributorShare(priced[0], all), 0.75)

  const unpriced = contributorRows(
    [row({ contributed: 30 }), row({ characterId: 2, name: 'Bo', contributed: 10 })],
    JOBS,
    {},
    new Set()
  )
  assert.equal(contributorShare(unpriced[0], contributorTotals(unpriced)), 0.75)
  assert.equal(contributorShare(unpriced[0], { units: 0, isk: 0 }), 0)
})

test('eveWhoHref: the page of a pilot on EVE Who is its character id', () => {
  assert.equal(eveWhoHref(90193481), 'https://evewho.com/character/90193481')
})

test("a contributor row carries the pilot's corporation, or null when no pull read it", () => {
  const jobs = { j: { typeId: 21017, multiplier: 1 } }
  const rows = contributorRows(
    [
      {
        jobId: 'j',
        characterId: 1,
        name: 'Ada',
        state: 'Committed',
        contributed: 3,
        corporation: { corporationId: 98000001, name: 'Example Corp' },
      },
      { jobId: 'j', characterId: 2, name: 'Bo', state: 'Committed', contributed: 1 },
    ],
    jobs,
    {},
    new Set()
  )
  assert.deepEqual(
    rows.map((r) => [r.name, r.corporation]),
    [
      ['Ada', { corporationId: 98000001, name: 'Example Corp' }],
      ['Bo', null],
    ]
  )
  assert.equal(corporationText({ corporationId: 98000001, name: 'Example Corp' }), 'Example Corp')
  assert.equal(corporationText({ corporationId: 98000001, name: null }), 'Corporation #98000001')
})
