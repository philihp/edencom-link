// MCP wallet_summary's ledger fold (src/ledger/walletSummary.ts).
import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { Statement } from '../src/ledger/statement.ts'
import { dayWindow, ledgerWalletSummary, newestPerDivision } from '../src/ledger/walletSummary.ts'

const CHART = [
  { code: '4000', name: 'Revenue: market sales', kind: 'revenue' },
  { code: '5100', name: 'Broker fees', kind: 'expense' },
  { code: '9000', name: 'Suspense: unclassified', kind: 'equity' },
]

const month = (m: string, lines: Statement['months'][number]['lines'], extra = {}) => ({
  month: m,
  lines,
  isk_moved: '0.00',
  suspense_isk: '0.00',
  internal_rows: 0,
  internal_isk: '0.00',
  unpaired_transfers: 0,
  proven: true,
  not_proven: [],
  ...extra,
})

const statement = (months: Statement['months']): Statement =>
  ({
    window: { from: '2026-11-23', to: '2026-12-23' },
    scope: 'group',
    wallets: [],
    months,
    suspense: [],
    unpaired: [],
  }) as Statement

test('sums each account over the months, as a cash effect', () => {
  const s = ledgerWalletSummary(
    statement([
      month('2026-11', [
        { account_code: '4000', amount: '-100.10', rows: 2 },
        { account_code: '5100', amount: '5.05', rows: 1 },
      ]),
      month('2026-12', [{ account_code: '4000', amount: '-0.20', rows: 1 }], {
        internal_rows: 3,
        internal_isk: '50.00',
        suspense_isk: '1.00',
      }),
    ]),
    CHART
  )
  assert.deepEqual(s.by_account, [
    { account_code: '4000', account: 'Revenue: market sales', kind: 'revenue', net_isk: 100.3, entries: 3 },
    { account_code: '5100', account: 'Broker fees', kind: 'expense', net_isk: -5.05, entries: 1 },
  ])
  assert.equal(s.net_isk, 95.25)
  assert.deepEqual(s.internal_transfers_left_out, { entries: 3, isk: 50 })
  assert.equal(s.suspense_isk, 1)
  assert.equal(s.proven, true)
  assert.deepEqual(s.not_proven, [])
})

test('lists the months that are not proven, and names an unknown account by its code', () => {
  const s = ledgerWalletSummary(
    statement([
      month('2026-11', [{ account_code: '7777', amount: '1.00', rows: 1 }], {
        proven: false,
        not_proven: ['break'],
      }),
    ]),
    CHART
  )
  assert.equal(s.proven, false)
  assert.deepEqual(s.not_proven, [{ month: '2026-11', reasons: ['break'] }])
  assert.deepEqual(s.by_account[0], { account_code: '7777', account: '7777', kind: 'unknown', net_isk: -1, entries: 1 })
})

test('the window is the trailing days, today included, to tomorrow', () => {
  assert.deepEqual(dayWindow(new Date('2026-12-22T09:00:00Z'), 30), { from: '2026-11-23', to: '2026-12-23' })
  assert.deepEqual(dayWindow(new Date('2026-12-22T23:59:00Z'), 1), { from: '2026-12-22', to: '2026-12-23' })
})

test('keeps the newest row of each division with a balance', () => {
  const rows = newestPerDivision([
    null,
    { corporation_id: 1, division: 1, balance: '10', date: '2026-12-01T00:00:00Z' },
    { corporation_id: 1, division: 1, balance: '20', date: '2026-12-02T00:00:00Z' },
    { corporation_id: 1, division: 2, balance: null, date: '2026-12-03T00:00:00Z' },
    { corporation_id: 2, division: 1, balance: 5, date: '2026-11-01T00:00:00Z' },
  ])
  assert.deepEqual(
    rows.map((r) => [r.corporation_id, r.division, r.balance]),
    [
      [1, 1, '20'],
      [2, 1, 5],
    ]
  )
})
