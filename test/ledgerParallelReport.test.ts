import assert from 'node:assert/strict'
import { test } from 'node:test'

import { parallelReport } from '../src/ledger/parallelReport.ts'
import type { Contract, Donation } from '../src/ledger/receivable.ts'

const REG = 'reg-1'
const ME = 9001
const CORP = 98000001

const groupRows = [
  { registration_id: REG, character_id: ME, corporation_id: null },
  { registration_id: null, character_id: null, corporation_id: CORP },
]

const contract = (contractId: number, acceptorId: number, accepted: string): Contract => ({
  contractId,
  type: 'item_exchange',
  status: 'finished',
  forCorporation: false,
  issuerId: ME,
  issuerCorporationId: CORP,
  acceptorId,
  price: 0,
  reward: 0,
  dateAccepted: accepted,
  dateCompleted: accepted,
  items: [],
})

const donation = (entryId: number, from: number, date: string, isk: number): Donation => ({
  wallet: { registrationId: REG, corporationId: null, division: null },
  entryId,
  date,
  amountCents: BigInt(isk * 100),
  firstPartyId: from,
})

test('parallelReport sorts each contract into its outcome and lists the ones that differ', () => {
  // 1: both rules take entry 11. 2: only the rule (paid 30 days before).
  // 3: only payments.ts (the rule called it a gift). 4: neither.
  const contracts = [
    contract(1, 501, '2026-12-01T10:00:00Z'),
    contract(2, 502, '2026-12-01T10:00:00Z'),
    contract(3, 503, '2026-12-01T10:00:00Z'),
    contract(4, 504, '2026-12-01T10:00:00Z'),
  ]
  const d11 = donation(11, 501, '2026-12-01T11:00:00Z', 1000)
  const d12 = donation(12, 502, '2026-11-01T10:00:00Z', 2000)
  const d13 = donation(13, 503, '2026-12-01T12:00:00Z', 3000)
  const report = parallelReport({
    groupRows,
    contracts,
    donations: [d11, d12, d13],
    result: {
      takenBy: new Map([
        [1, [d11]],
        [2, [d12]],
      ]),
      gifts: [
        { contractId: 3, counterpartyId: 503, at: 0, estimateCents: 500_000n },
        { contractId: 4, counterpartyId: 504, at: 0, estimateCents: 700_000n },
      ],
      paymentNotFound: [],
    },
  })
  assert.equal(report.totals.same.count, 1)
  assert.equal(report.totals.rule_only.count, 1)
  assert.equal(report.totals.payments_only.count, 1)
  assert.equal(report.totals.none.count, 1)
  assert.equal(report.totals.different.count, 0)
  assert.equal(report.totals.rule_only.rulePaidCents, 200_000n)
  assert.equal(report.totals.payments_only.paymentsPaidCents, 300_000n)
  assert.deepEqual(report.disagreements, [
    { contractId: 2, outcome: 'rule_only', rule: `character:${ME}#12`, payments: null },
    { contractId: 3, outcome: 'payments_only', rule: null, payments: `character:${ME}#13` },
  ])
})

test('parallelReport marks a contract the two rules pay from different entries', () => {
  const c = contract(7, 507, '2026-12-01T10:00:00Z')
  const near = donation(21, 507, '2026-12-01T10:30:00Z', 100)
  const old = donation(22, 507, '2026-10-01T10:00:00Z', 100)
  const report = parallelReport({
    groupRows,
    contracts: [c],
    donations: [near, old],
    result: { takenBy: new Map([[7, [old]]]), gifts: [], paymentNotFound: [] },
  })
  assert.equal(report.totals.different.count, 1)
  assert.deepEqual(report.disagreements, [
    { contractId: 7, outcome: 'different', rule: `character:${ME}#22`, payments: `character:${ME}#21` },
  ])
})
