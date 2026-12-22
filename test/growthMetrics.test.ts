import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'

import {
  characterBuckets,
  scopeRows,
  signInWays,
  summarize,
  weekOf,
  weekly,
  type GrowthAccount,
} from '../src/app/account/settings/chancellor/growth/metrics.ts'

const account = (created: string, characters: number, extra: Partial<GrowthAccount> = {}): GrowthAccount => ({
  created,
  last_sign_in: null,
  characters,
  via: 'email',
  ...extra,
})

describe('weekOf', () => {
  it('is the Monday of the UTC week', () => {
    assert.equal(weekOf('2026-12-21'), '2026-12-21') // a Monday
    assert.equal(weekOf('2026-12-27'), '2026-12-21') // the Sunday after
    assert.equal(weekOf('2026-12-20'), '2026-12-14')
    assert.equal(weekOf('2027-01-01'), '2026-12-28') // across a year
  })
})

describe('summarize', () => {
  const accounts = [
    account('2026-01-01', 0),
    account('2026-12-01', 1, { last_sign_in: '2026-12-20' }),
    account('2026-12-15', 3, { last_sign_in: '2026-11-01' }),
    account('2026-12-20', 10),
  ]

  it('counts accounts, characters and the last 30 days', () => {
    const s = summarize(accounts, '2026-12-21')
    assert.equal(s.accounts, 4)
    assert.equal(s.characters, 14)
    assert.equal(s.withCharacters, 3)
    assert.equal(s.new30, 3) // 2026-11-22 onward
    assert.equal(s.active30, 1)
  })

  it('takes mean and median over accounts with a character', () => {
    const s = summarize(accounts, '2026-12-21')
    assert.equal(s.meanCharacters, 14 / 3)
    assert.equal(s.medianCharacters, 3)
    assert.equal(summarize([account('2026-01-01', 2), account('2026-01-01', 4)], '2026-12-21').medianCharacters, 3)
  })

  it('is all zero for no accounts', () => {
    const s = summarize([], '2026-12-21')
    assert.equal(s.meanCharacters, 0)
    assert.equal(s.medianCharacters, 0)
  })
})

describe('weekly', () => {
  it('buckets by week and runs the total from accounts before the window', () => {
    const weeks = weekly(
      {
        accounts: [
          account('2026-01-01', 1),
          account('2026-12-08', 1),
          account('2026-12-16', 2),
          account('2026-12-21', 1),
        ],
        characters: [
          { day: '2026-12-09', n: 2 },
          { day: '2026-12-16', n: 1 },
          { day: '2026-12-19', n: 4 },
        ],
      },
      '2026-12-22',
      3
    )
    assert.deepEqual(weeks, [
      { week: '2026-12-07', accounts: 1, characters: 2, totalAccounts: 2 },
      { week: '2026-12-14', accounts: 1, characters: 5, totalAccounts: 3 },
      { week: '2026-12-21', accounts: 1, characters: 0, totalAccounts: 4 },
    ])
  })
})

describe('characterBuckets', () => {
  it('puts each account in one bucket', () => {
    const buckets = characterBuckets([0, 1, 1, 4, 5, 9, 19, 20, 50].map((n) => account('2026-01-01', n)))
    assert.deepEqual(
      buckets.map((b) => [b.label, b.accounts]),
      [
        ['0', 1],
        ['1', 2],
        ['2', 0],
        ['3', 0],
        ['4–5', 2],
        ['6–9', 1],
        ['10–19', 1],
        ['20+', 2],
      ]
    )
  })
})

describe('signInWays', () => {
  it('counts each way, zero kept', () => {
    const ways = signInWays([account('2026-01-01', 1, { via: 'eve' }), account('2026-01-01', 1, { via: 'eve' })])
    assert.deepEqual(
      ways.map((w) => [w.via, w.accounts]),
      [
        ['email', 0],
        ['eve', 2],
        ['gice', 0],
        ['discord', 0],
      ]
    )
  })
})

describe('scopeRows', () => {
  const catalogue = [
    { scope: 'publicData', name: 'Public data' },
    { scope: 'a', name: 'A' },
    { scope: 'w', name: 'Write', optIn: true },
  ]

  it('keeps catalogue order and zero rows, then scopes the catalogue lacks', () => {
    const rows = scopeRows(
      [
        { scope: 'old', characters: 1, accounts: 1 },
        { scope: 'publicData', characters: 4, accounts: 2 },
        { scope: 'a', characters: 2, accounts: 1 },
      ],
      catalogue,
      4
    )
    assert.deepEqual(
      rows.map((r) => [r.scope, r.characters, r.accounts, r.share, r.optIn, r.known]),
      [
        ['publicData', 4, 2, 1, false, true],
        ['a', 2, 1, 0.5, false, true],
        ['w', 0, 0, 0, true, true],
        ['old', 1, 1, 0.25, false, false],
      ]
    )
  })

  it('has a zero share with no tokens', () => {
    assert.equal(scopeRows([], catalogue, 0)[0].share, 0)
  })
})
