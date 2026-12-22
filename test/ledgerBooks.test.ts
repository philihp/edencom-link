// The stored run on /ledger (src/ledger/books.ts).
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { type BookRow, booksOf } from '../src/ledger/books.ts'

const row = (r: Partial<BookRow>): BookRow => ({
  run_id: 1,
  account_code: '2200',
  amount: '0.00',
  date: '2026-12-01T00:00:00+00:00',
  kind: 'deposit',
  source_id: 'journal:1',
  counterparty_id: 7,
  ...r,
})

test('a deposit is held until a release or an advance sale takes it', () => {
  const books = booksOf([
    row({ amount: '-100.00', date: '2026-10-01T00:00:00+00:00', counterparty_id: 7 }),
    row({ amount: '100.00', kind: 'deposit_released', source_id: 'deposit_release:1', counterparty_id: 7 }),
    row({ amount: '-250.50', date: '2026-11-02T00:00:00+00:00', counterparty_id: 7 }),
    row({ amount: '-40.00', date: '2026-11-05T00:00:00+00:00', counterparty_id: 8 }),
    row({ amount: '-60.00', date: '2026-11-01T00:00:00+00:00', counterparty_id: 9 }),
    row({ amount: '60.00', kind: 'paid_in_advance', source_id: 'contract:555', counterparty_id: 9 }),
    row({
      account_code: '4100',
      amount: '-60.00',
      date: '2026-11-20T00:00:00+00:00',
      kind: 'paid_in_advance',
      source_id: 'contract:555',
      counterparty_id: 9,
    }),
  ])
  assert.equal(books.runId, '1')
  assert.deepEqual(books.held, [
    { counterpartyId: '7', heldCents: 25050n, lastPaid: '2026-11-02T00:00:00+00:00', payments: 2 },
    { counterpartyId: '8', heldCents: 4000n, lastPaid: '2026-11-05T00:00:00+00:00', payments: 1 },
  ])
  assert.equal(books.heldCents, 29050n)
  assert.deepEqual(books.advanceSales, [
    { contractId: '555', date: '2026-11-20T00:00:00+00:00', counterpartyId: '9', revenueCents: 6000n },
  ])
})

test('no rows is no run', () => {
  assert.deepEqual(booksOf([]), { runId: null, held: [], heldCents: 0n, advanceSales: [] })
})
