// Unit coverage for src/jobs/miningFields.js: ESI mining ledger entries →
// character_mining rows. The one rule worth pinning is that a key never
// appears twice in one upsert batch (Postgres refuses the whole batch), so a
// repeated (date, system, type) is summed into one row.
import assert from 'node:assert/strict'
import test from 'node:test'

import { toMiningRows } from '../src/jobs/miningFields.js'

const REG = '00000000-0000-0000-0000-000000000001'
const SEEN_AT = '2026-11-29T05:00:00.000Z'

test('maps each ledger entry to one row', () => {
  const rows = toMiningRows(
    REG,
    SEEN_AT
  )([
    { date: '2026-11-28', solar_system_id: 30004759, type_id: 1230, quantity: 12000 },
    { date: '2026-11-28', solar_system_id: 30004759, type_id: 1228, quantity: 500 },
  ])
  assert.deepEqual(rows, [
    {
      registration_id: REG,
      date: '2026-11-28',
      solar_system_id: 30004759,
      type_id: 1230,
      quantity: 12000,
      seen_at: SEEN_AT,
    },
    {
      registration_id: REG,
      date: '2026-11-28',
      solar_system_id: 30004759,
      type_id: 1228,
      quantity: 500,
      seen_at: SEEN_AT,
    },
  ])
})

test('sums a key that ESI sends twice', () => {
  const rows = toMiningRows(
    REG,
    SEEN_AT
  )([
    { date: '2026-11-28', solar_system_id: 1, type_id: 2, quantity: 100 },
    { date: '2026-11-28', solar_system_id: 1, type_id: 2, quantity: 50 },
    { date: '2026-11-27', solar_system_id: 1, type_id: 2, quantity: 7 },
  ])
  assert.equal(rows.length, 2)
  assert.equal(rows.find((r) => r.date === '2026-11-28')?.quantity, 150)
  assert.equal(rows.find((r) => r.date === '2026-11-27')?.quantity, 7)
})

test('an empty ledger gives no rows', () => {
  assert.deepEqual(toMiningRows(REG, SEEN_AT)([]), [])
})
