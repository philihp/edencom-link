// /structure/revenue day totals with the ledger's group (src/app/structure/revenue/split.ts).
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { daySplit, groupParties, isFromGroup } from '../src/app/structure/revenue/split.ts'

const parties = groupParties([
  { character_id: 90000001, corporation_id: null },
  { character_id: '90000002', corporation_id: null },
  { character_id: null, corporation_id: 98000001 },
])

test('the group holds every character and corporation id as text', () => {
  assert.deepEqual([...parties].sort(), ['90000001', '90000002', '98000001'])
})

test('tax from the group is split off the revenue; tax paid to self stays apart', () => {
  const split = daySplit(
    [
      { amount: 100, first_party_id: 12345 },
      { amount: '40.5', first_party_id: '90000001' },
      { amount: 10, first_party_id: 98000001 },
      { amount: -7, first_party_id: 98000001 },
      { amount: null, first_party_id: 1 },
    ],
    parties
  )
  assert.deepEqual(split, { fromOthers: 100, fromGroup: 50.5, paidToSelf: -7 })
})

test('with no group (the ledger gate shut) every arrival is revenue', () => {
  const split = daySplit(
    [
      { amount: 100, first_party_id: 12345 },
      { amount: 40, first_party_id: 90000001 },
      { amount: -7, first_party_id: 98000001 },
    ],
    undefined
  )
  assert.deepEqual(split, { fromOthers: 140, fromGroup: undefined, paidToSelf: -7 })
})

test('an outgoing row or an unknown payer is never from the group', () => {
  assert.equal(isFromGroup({ amount: -5, first_party_id: 90000001 }, parties), false)
  assert.equal(isFromGroup({ amount: 5, first_party_id: null }, parties), false)
  assert.equal(isFromGroup({ amount: 5, first_party_id: 90000001 }, undefined), false)
})
