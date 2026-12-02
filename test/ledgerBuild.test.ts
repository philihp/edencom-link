// Ledger stage 5 (docs/ledger/stage-5.md): the receivable rule, the build
// (order, numbers, checksum, budget) and the parallel-run comparison, on
// events with known answers. Pinned: I-4, I-6, I-14 and the Receivable check.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { reverse } from 'ramda'

import {
  batchesOf,
  build,
  canonicalLine,
  countsOf,
  fitsBudget,
  numberEntries,
  unbalanced,
  type Entry,
} from '../src/ledger/build.ts'
import { compare, outcomeOf } from '../src/ledger/parallelRun.ts'
import {
  ACCOUNT,
  MEMO,
  WRITE_OFF_DAYS,
  groupOf,
  isReceivable,
  pickReceivable,
  priceProbes,
  receivableCheck,
  receivables,
  totalsOf,
  type Contract,
  type Donation,
  type Prices,
  type Receivable,
} from '../src/ledger/receivable.ts'
import { priceKey } from '../src/ledger/replayEvents.ts'

const A1 = '00000000-0000-0000-0000-0000000000a1'
const A2 = '00000000-0000-0000-0000-0000000000a2'
const CORP = 98000001
const OUTSIDER = 777
const OTHER = 778
const DAY = 86_400_000

const group = groupOf([
  { registration_id: A1, character_id: 9001, corporation_id: null },
  { registration_id: A2, character_id: 9002, corporation_id: null },
  { registration_id: null, character_id: null, corporation_id: CORP },
])

const T0 = Date.parse('2026-09-01T10:15:00Z')
const iso = (t: number) => new Date(t).toISOString()

const contract = (over: Partial<Contract> & { contractId: number }): Contract => ({
  type: 'item_exchange',
  status: 'finished',
  forCorporation: false,
  issuerId: 9001,
  issuerCorporationId: CORP,
  acceptorId: OUTSIDER,
  price: '0.00',
  reward: '0.00',
  dateAccepted: iso(T0),
  dateCompleted: iso(T0),
  items: [{ typeId: 34, quantity: 1000, isIncluded: true }],
  ...over,
})

const donation = (over: Partial<Donation> & { entryId: number }): Donation => ({
  wallet: { registrationId: A1, corporationId: null, division: null },
  date: iso(T0 + 3_600_000),
  amountCents: 480_000n,
  firstPartyId: OUTSIDER,
  ...over,
})

// Tritanium 5.00 ISK at every hour the tests use; type 35 4.10, early.
const prices = (extra: [string, { price: number | null; exact: boolean }][] = []): Prices => ({
  at: new Map([
    [priceKey(34, T0), { price: 5, exact: true }],
    [priceKey(34, T0 + 2 * DAY), { price: 5, exact: true }],
    [priceKey(34, T0 + 40 * DAY), { price: 5, exact: true }],
    [priceKey(35, T0), { price: 4.1, exact: false }],
    ...extra,
  ]),
  hulls: new Map([[23919, 30_000_000_000]]),
})

const asOf = T0 + 10 * DAY

const sumOf = (e: Entry): bigint => e.lines.reduce((s, l) => s + l.amountCents, 0n)
const accountSum = (entries: Entry[], account: string): bigint =>
  entries
    .flatMap((e) => e.lines)
    .filter((l) => l.account === account)
    .reduce((s, l) => s + l.amountCents, 0n)

test('groupOf: characters by EVE id, the directed corporations', () => {
  assert.equal(group.registrationOf.get('9001'), A1)
  assert.ok(group.corporationIds.has(String(CORP)))
  assert.equal(group.corporationIds.size, 1)
})

test('isReceivable: only a finished zero-price item exchange of the group to an outsider, with offered items', () => {
  const yes = isReceivable(group)
  assert.equal(yes(contract({ contractId: 1 })), true)
  assert.equal(yes(contract({ contractId: 2, acceptorId: 9002 })), false, 'a contract inside the group posts nothing')
  assert.equal(yes(contract({ contractId: 3, acceptorId: CORP })), false, 'nor to a corporation of the group')
  assert.equal(yes(contract({ contractId: 4, price: '10.00' })), false, 'a price')
  assert.equal(yes(contract({ contractId: 5, reward: '1.00' })), false, 'a reward')
  assert.equal(yes(contract({ contractId: 6, status: 'outstanding' })), false, 'not finished')
  assert.equal(yes(contract({ contractId: 7, type: 'courier' })), false, 'a courier')
  assert.equal(yes(contract({ contractId: 8, issuerId: 5555 })), false, 'issued by someone else')
  assert.equal(
    yes(contract({ contractId: 9, forCorporation: true, issuerCorporationId: 98000777 })),
    false,
    'for a corporation outside the group'
  )
  assert.equal(yes(contract({ contractId: 10, forCorporation: true })), true, 'for the directed corporation')
  assert.equal(
    yes(contract({ contractId: 11, items: [{ typeId: 34, quantity: 5, isIncluded: false }] })),
    false,
    'no offered item'
  )
  assert.equal(yes(contract({ contractId: 12, acceptorId: null })), false, 'no acceptor')
})

test('opened and settled: the sale ends at what was paid', () => {
  const r = receivables({
    group,
    contracts: [contract({ contractId: 1 })],
    donations: [donation({ entryId: 50 })],
    prices: prices(),
    asOf,
  })
  assert.equal(r.entries.length, 2)
  const [opened, settled] = r.entries
  assert.equal(opened.memo, MEMO.opened)
  assert.equal(opened.estimated, true)
  assert.deepEqual(
    opened.lines.map((l) => [l.account, l.amountCents, l.registrationId, l.counterpartyId, l.typeId, l.units]),
    [
      [ACCOUNT.receivable, 500_000n, A1, OUTSIDER, null, null],
      [ACCOUNT.contractSales, -500_000n, A1, OUTSIDER, 34, 1000n],
    ]
  )
  assert.equal(settled.memo, MEMO.settled)
  assert.deepEqual(
    settled.lines.map((l) => [l.account, l.amountCents]),
    [
      [ACCOUNT.otherIncome, 480_000n],
      [ACCOUNT.receivable, -500_000n],
      [ACCOUNT.contractSales, 20_000n],
    ]
  )
  assert.equal(accountSum(r.entries, ACCOUNT.contractSales), -480_000n, 'revenue is the 4,800 ISK paid')
  assert.equal(accountSum(r.entries, ACCOUNT.receivable), 0n)
  assert.equal(r.open.length, 0)
  assert.equal(r.settledBy.get(1)?.entryId, 50)
})

test('a payment above the estimate: the difference is more revenue', () => {
  const r = receivables({
    group,
    contracts: [contract({ contractId: 1 })],
    donations: [donation({ entryId: 50, amountCents: 600_000n })],
    prices: prices(),
    asOf,
  })
  assert.equal(r.entries[1].lines[2].amountCents, -100_000n)
  assert.equal(accountSum(r.entries, ACCOUNT.contractSales), -600_000n)
})

test('a donation into a corporation wallet of the group settles; one from a member or with money out does not', () => {
  const r = receivables({
    group,
    contracts: [contract({ contractId: 1 })],
    donations: [
      donation({ entryId: 40, firstPartyId: 9002 }),
      donation({ entryId: 41, amountCents: -480_000n }),
      donation({ entryId: 42, firstPartyId: OTHER }),
      donation({ entryId: 43, wallet: { registrationId: null, corporationId: CORP, division: 1 } }),
    ],
    prices: prices(),
    asOf,
  })
  assert.equal(r.entries.length, 2)
  assert.equal(r.entries[1].sourceId, `${CORP}:1:43`)
  assert.equal(r.entries[1].lines[0].corporationId, CORP)
  assert.equal(r.entries[1].lines[1].registrationId, A1, 'the receivable side stays on the issuer')
})

test('a payment before the contract completes settles nothing (the rule needs an open receivable)', () => {
  const r = receivables({
    group,
    contracts: [contract({ contractId: 1 })],
    donations: [donation({ entryId: 50, date: iso(T0 - 3_600_000) })],
    prices: prices(),
    asOf,
  })
  assert.equal(r.entries.length, 1)
  assert.equal(r.open.length, 1)
})

test('prices: a hull_price wins; no price gives 0 and no_price; an early price gives early_price', () => {
  const r = receivables({
    group,
    contracts: [
      contract({ contractId: 1, items: [{ typeId: 23919, quantity: 1, isIncluded: true }] }),
      contract({
        contractId: 2,
        items: [
          { typeId: 999999, quantity: 3, isIncluded: true },
          { typeId: 34, quantity: 10, isIncluded: true },
        ],
      }),
      contract({ contractId: 3, items: [{ typeId: 35, quantity: 10, isIncluded: true }] }),
    ],
    donations: [],
    prices: prices(),
    asOf,
  })
  const byId = new Map(r.entries.map((e) => [e.sourceId, e]))
  assert.equal(byId.get('1')?.lines[0].amountCents, 3_000_000_000_000n)
  assert.equal(byId.get('1')?.memo, MEMO.opened)
  assert.equal(byId.get('2')?.memo, MEMO.noPrice)
  assert.equal(byId.get('2')?.lines[0].amountCents, 5_000n, 'the priced type still counts')
  assert.deepEqual(
    byId.get('2')?.lines.map((l) => l.typeId),
    [null, 34, 999999]
  )
  assert.equal(byId.get('3')?.memo, MEMO.earlyPrice)
  assert.equal(byId.get('3')?.lines[0].amountCents, 4_100n)
})

test('priceProbes: one probe for each offered type at the completion hour', () => {
  const probes = priceProbes(group, [
    contract({ contractId: 1 }),
    contract({ contractId: 2 }),
    contract({ contractId: 3, price: '1.00' }),
  ])
  assert.deepEqual(probes, [{ type_id: 34, as_of: '2026-09-01T10:00:00.000Z' }])
})

test('write-off: open after WRITE_OFF_DAYS; a later payment then settles nothing', () => {
  const later = T0 + (WRITE_OFF_DAYS + 5) * DAY
  const r = receivables({
    group,
    contracts: [contract({ contractId: 1 })],
    donations: [donation({ entryId: 50, date: iso(later) })],
    prices: prices(),
    asOf: later + DAY,
  })
  assert.deepEqual(
    r.entries.map((e) => e.memo),
    [MEMO.opened, MEMO.writtenOff]
  )
  assert.equal(r.entries[1].eventAt, T0 + WRITE_OFF_DAYS * DAY)
  assert.deepEqual(
    r.entries[1].lines.map((l) => [l.account, l.amountCents]),
    [
      [ACCOUNT.otherExpense, 500_000n],
      [ACCOUNT.receivable, -500_000n],
    ]
  )
  assert.equal(r.open.length, 0)
})

test('write-off: a receivable younger than the limit at asOf stays open', () => {
  const r = receivables({
    group,
    contracts: [contract({ contractId: 1 })],
    donations: [],
    prices: prices(),
    asOf: T0 + WRITE_OFF_DAYS * DAY,
  })
  assert.equal(r.entries.length, 1)
  assert.equal(r.open.length, 1)
})

test('the application rule: nearest estimate, then nearest time, then the lower contract id', () => {
  const rec = (contractId: number, estimateCents: bigint, openedAt: number): Receivable => ({
    contractId,
    counterpartyId: OUTSIDER,
    entity: { registrationId: A1, corporationId: null },
    openedAt,
    estimateCents,
  })
  assert.equal(pickReceivable([rec(1, 100n, 0), rec(2, 480n, 0)], 500n, 10)?.contractId, 2)
  assert.equal(
    pickReceivable([rec(1, 520n, 0), rec(2, 480n, 9)], 500n, 10)?.contractId,
    2,
    'same distance: nearer in time'
  )
  assert.equal(
    pickReceivable([rec(3, 480n, 9), rec(2, 480n, 11)], 500n, 10)?.contractId,
    2,
    'same distance and gap: lower id'
  )
  assert.equal(pickReceivable([], 500n, 10), null)
})

test('one journal row settles one receivable', () => {
  const r = receivables({
    group,
    contracts: [
      contract({ contractId: 1 }),
      contract({ contractId: 2, dateCompleted: iso(T0 + 60_000), dateAccepted: iso(T0 + 60_000) }),
    ],
    donations: [donation({ entryId: 50, amountCents: 1_000_000n })],
    prices: prices(),
    asOf,
  })
  assert.equal(r.settledBy.size, 1)
  assert.equal(r.settledBy.has(2), true, 'same estimate: the nearer in time')
  assert.equal(r.open.length, 1)
})

test('the Receivable check: opened − settled − written off = open, for each counterparty', () => {
  const later = T0 + 40 * DAY
  const r = receivables({
    group,
    contracts: [
      contract({ contractId: 1 }),
      contract({ contractId: 2, acceptorId: OTHER }),
      contract({ contractId: 3, dateCompleted: iso(later), dateAccepted: iso(later) }),
    ],
    donations: [donation({ entryId: 50 })],
    prices: prices(),
    asOf: later + DAY,
  })
  const check = receivableCheck(r.entries, r.open)
  assert.deepEqual(check, { ok: true, counterparties: 2, failing: 0 })
  const totals = totalsOf(r.entries, r.open)
  assert.equal(totals.count.opened, 3)
  assert.equal(totals.count.settled, 1)
  assert.equal(totals.count.writtenOff, 1)
  assert.equal(totals.open.count, 1)
  assert.equal(totals.opened - totals.settled - totals.writtenOff, totals.open.cents)
  assert.equal(totals.paid, 480_000n)
  assert.equal(receivableCheck(r.entries, []).ok, false, 'a lost open receivable is found')
})

test('I-4: every entry sums to zero; unbalanced finds one that does not', () => {
  const r = receivables({
    group,
    contracts: [contract({ contractId: 1 })],
    donations: [donation({ entryId: 50 })],
    prices: prices(),
    asOf,
  })
  assert.ok(r.entries.every((e) => sumOf(e) === 0n))
  assert.equal(unbalanced(r.entries).length, 0)
  const broken = { ...r.entries[0], lines: [{ ...r.entries[0].lines[0], amountCents: 1n }, r.entries[0].lines[1]] }
  assert.equal(unbalanced([broken]).length, 1)
  assert.equal(unbalanced([{ ...r.entries[0], lines: [] }]).length, 1, 'an entry with no lines')
})

test('I-6: the same sources in another order give the same entries and checksum', () => {
  const contracts = [
    contract({ contractId: 1 }),
    contract({ contractId: 2, acceptorId: OTHER }),
    contract({ contractId: 3 }),
  ]
  const donations = [donation({ entryId: 50 }), donation({ entryId: 51, firstPartyId: OTHER })]
  const one = build(receivables({ group, contracts, donations, prices: prices(), asOf }).entries)
  const two = build(
    receivables({ group, contracts: reverse(contracts), donations: reverse(donations), prices: prices(), asOf }).entries
  )
  assert.equal(one.checksum, two.checksum)
  assert.deepEqual(
    one.entries.map((e) => e.sourceId),
    two.entries.map((e) => e.sourceId)
  )
  assert.equal(one.unbalanced, 0)
  assert.equal(one.equation, true, 'I-12: the accounts of the run sum to zero')
})

test('build: entry order is time, then source key; ids and line numbers from 1', () => {
  const e = (sourceKind: string, sourceId: string, eventAt: number): Entry => ({
    eventAt,
    sourceKind,
    sourceId,
    estimated: false,
    memo: 'm',
    lines: [],
  })
  const numbered = numberEntries([e('journal', 'x:1', 5), e('contract', '9', 5), e('contract', '10', 1)])
  assert.deepEqual(
    numbered.map((n) => [n.entryId, n.sourceKind, n.sourceId]),
    [
      [1, 'contract', '10'],
      [2, 'contract', '9'],
      [3, 'journal', 'x:1'],
    ]
  )
})

test('canonicalLine: the text ledger_run_checksum() makes in the database', () => {
  const [entry] = numberEntries(
    receivables({ group, contracts: [contract({ contractId: 1 })], donations: [], prices: prices(), asOf }).entries
  )
  assert.equal(canonicalLine(entry, entry.lines[0]), `1|${T0}|contract|1|1|receivable|1|1400|500000|${A1}||777||`)
  assert.equal(
    canonicalLine(entry, entry.lines[1]),
    `1|${T0}|contract|1|1|receivable|2|4100|-500000|${A1}||777|34|1000`
  )
})

test('I-14: the budget counts entries and lines; above it the build writes nothing', () => {
  const r = receivables({
    group,
    contracts: [contract({ contractId: 1 })],
    donations: [donation({ entryId: 50 })],
    prices: prices(),
    asOf,
  })
  const counts = countsOf(r.entries)
  assert.deepEqual(counts, { entries: 2, lines: 5, rows: 7 })
  assert.equal(fitsBudget(counts, 7), true)
  assert.equal(fitsBudget(counts, 6), false)
})

test('batchesOf: an entry never splits across two batches', () => {
  const r = build(
    receivables({
      group,
      contracts: [1, 2, 3, 4].map((id) => contract({ contractId: id, acceptorId: 1000 + id })),
      donations: [],
      prices: prices(),
      asOf,
    }).entries
  )
  const batches = batchesOf(r.entries, 5)
  assert.deepEqual(
    batches.map((b) => b.length),
    [2, 2]
  )
  assert.deepEqual(
    batchesOf(r.entries, 1).map((b) => b.length),
    [1, 1, 1, 1],
    'one entry when it alone is above the limit'
  )
})

test('parallel run: outcomes and totals', () => {
  const m = (wallet: string, entryId: number, amountCents: bigint) => ({ wallet, entryId, amountCents })
  const rows = [
    {
      contractId: 1,
      estimateCents: 100n,
      receivable: m('character:9001', 5, 90n),
      payments: m('character:9001', 5, 90n),
    },
    {
      contractId: 2,
      estimateCents: 200n,
      receivable: m('character:9001', 6, 150n),
      payments: m('character:9001', 7, 210n),
    },
    { contractId: 3, estimateCents: 300n, receivable: m('character:9001', 8, 300n), payments: null },
    { contractId: 4, estimateCents: 400n, receivable: null, payments: m('corporation:1', 8, 400n) },
    { contractId: 5, estimateCents: 500n, receivable: null, payments: null },
  ]
  assert.deepEqual(rows.map(outcomeOf), ['same', 'different', 'receivable_only', 'payments_only', null])
  const totals = compare(rows)
  assert.equal(totals.same.count, 1)
  assert.equal(totals.different.receivablePaidCents, 150n)
  assert.equal(totals.different.paymentsPaidCents, 210n)
  assert.equal(totals.payments_only.estimateCents, 400n)
  assert.equal(totals.none.count, 1)
})
