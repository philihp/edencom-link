// Ledger stage 5 (docs/ledger/stage-5.md): the contract-sale rule (customer
// deposits, advance sales, gifts), the build (order, numbers, checksum,
// budget) and the parallel-run comparison, on events with known answers.
// Pinned: I-4, I-6, I-14 and the Deposit check.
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
  CAPITAL_DAYS,
  CAPITAL_GROUPS,
  DEPOSIT_DAYS,
  HOLD_MIN_CENTS,
  MEMO,
  RULE_VERSION,
  allocate,
  contractSales,
  depositCheck,
  groupOf,
  isCapitalContract,
  isZeroPriceSale,
  offeredTypeIds,
  payeeKeys,
  priceProbes,
  totalsOf,
  type Contract,
  type Donation,
  type Prices,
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

// A payment from the outsider into a1's wallet, 12 days before T0.
const donation = (over: Partial<Donation> & { entryId: number }): Donation => ({
  wallet: { registrationId: A1, corporationId: null, division: null },
  date: iso(T0 - 12 * DAY),
  amountCents: 480_000n,
  firstPartyId: OUTSIDER,
  ...over,
})

// Tritanium 5.00 ISK at every hour the tests use; type 35 4.10, early.
const prices = (extra: [string, { price: number | null; exact: boolean }][] = []): Prices => ({
  at: new Map([
    [priceKey(34, T0), { price: 5, exact: true }],
    [priceKey(35, T0), { price: 4.1, exact: false }],
    ...extra,
  ]),
  hulls: new Map([[23919, 30_000_000_000]]),
})

const asOf = T0 + 10 * DAY

// No type in a capital group: every contract is an ordinary one.
const NO_GROUPS: ReadonlyMap<number, number> = new Map()
// Type 23919 (a hull) in the Titan group; Tritanium in Mineral (18).
const HULL = 23919
const GROUPS: ReadonlyMap<number, number> = new Map([
  [HULL, CAPITAL_GROUPS.titan],
  [34, 18],
])
const hullContract = (over: Partial<Contract> & { contractId: number }): Contract =>
  contract({ items: [{ typeId: HULL, quantity: 1, isIncluded: true }], ...over })

const sumOf = (e: Entry): bigint => e.lines.reduce((s, l) => s + l.amountCents, 0n)
const accountSum = (entries: Entry[], account: string): bigint =>
  entries
    .flatMap((e) => e.lines)
    .filter((l) => l.account === account)
    .reduce((s, l) => s + l.amountCents, 0n)

test('rule version 3: 90 days, 365 for a capital ship, a hold from 500,000,000 ISK', () => {
  assert.equal(RULE_VERSION, 3)
  assert.equal(DEPOSIT_DAYS, 90)
  assert.equal(CAPITAL_DAYS, 365)
  assert.equal(HOLD_MIN_CENTS, 50_000_000_000n)
})

test('isCapitalContract: by the SDE group of an offered type, not by type id', () => {
  assert.equal(isCapitalContract(GROUPS, hullContract({ contractId: 1 })), true)
  assert.equal(isCapitalContract(GROUPS, contract({ contractId: 2 })), false)
  assert.equal(isCapitalContract(NO_GROUPS, hullContract({ contractId: 3 })), false, 'a type with no group')
  assert.equal(
    isCapitalContract(
      GROUPS,
      hullContract({ contractId: 4, items: [{ typeId: HULL, quantity: 1, isIncluded: false }] })
    ),
    false,
    'a hull asked for, not offered'
  )
  assert.equal(
    isCapitalContract(
      new Map([[99999, CAPITAL_GROUPS.forceAuxiliary]]),
      contract({ contractId: 5, items: [{ typeId: 99999, quantity: 1, isIncluded: true }] })
    ),
    true,
    'a new hull in a capital group counts by itself'
  )
})

test('offeredTypeIds: the offered types of the zero-price contracts, once each', () => {
  assert.deepEqual(
    offeredTypeIds(group, [
      contract({ contractId: 1 }),
      hullContract({ contractId: 2 }),
      hullContract({ contractId: 3 }),
      hullContract({ contractId: 4, price: '1.00', items: [{ typeId: 35, quantity: 1, isIncluded: true }] }),
    ]),
    [34, HULL]
  )
})

const BIG = HOLD_MIN_CENTS

test('a capital contract takes a large deposit made 200 days before', () => {
  const r = contractSales({
    typeGroups: GROUPS,
    group,
    contracts: [hullContract({ contractId: 1 })],
    donations: [donation({ entryId: 50, amountCents: BIG, date: iso(T0 - 200 * DAY) })],
    prices: prices(),
    asOf,
  })
  assert.equal(r.takenBy.size, 1)
  assert.deepEqual(
    r.entries.map((e) => e.memo),
    [MEMO.deposit, MEMO.advanceSale]
  )
  assert.equal(r.paymentNotFound.length, 0)
})

test('a capital contract takes a small deposit made 200 days before only while it is open', () => {
  const r = contractSales({
    typeGroups: GROUPS,
    group,
    contracts: [hullContract({ contractId: 1 })],
    donations: [donation({ entryId: 50, amountCents: BIG - 1n, date: iso(T0 - 200 * DAY) })],
    prices: prices(),
    asOf,
  })
  assert.deepEqual(
    r.entries.map((e) => e.memo),
    [MEMO.deposit, MEMO.released],
    'a small deposit is released at 90 days, before the contract'
  )
  assert.equal(r.paymentNotFound.length, 1)
})

test('the capital window: 365 days exactly matches; older is released first', () => {
  const at = (age: number) =>
    contractSales({
      typeGroups: GROUPS,
      group,
      contracts: [hullContract({ contractId: 1 })],
      donations: [donation({ entryId: 50, amountCents: BIG, date: iso(T0 - age) })],
      prices: prices(),
      asOf,
    })
  assert.equal(at(CAPITAL_DAYS * DAY).takenBy.size, 1)
  const old = at(CAPITAL_DAYS * DAY + 1000)
  assert.equal(old.takenBy.size, 0)
  assert.deepEqual(
    old.entries.map((e) => e.memo),
    [MEMO.deposit, MEMO.released]
  )
})

test('an ordinary contract does not take a held deposit older than 90 days', () => {
  const r = contractSales({
    typeGroups: GROUPS,
    group,
    contracts: [contract({ contractId: 1 })],
    donations: [donation({ entryId: 50, amountCents: BIG, date: iso(T0 - 100 * DAY) })],
    prices: prices(),
    asOf,
  })
  assert.equal(r.takenBy.size, 0)
  assert.equal(r.gifts.length, 1, 'still a gift')
  assert.equal(r.open.length, 1, 'the deposit stays open for a capital contract')
})

test('a large deposit is released after 365 days, a small one after 90', () => {
  const r = contractSales({
    typeGroups: GROUPS,
    group,
    contracts: [],
    donations: [
      donation({ entryId: 50, amountCents: BIG, date: iso(T0) }),
      donation({ entryId: 51, amountCents: 100n, date: iso(T0) }),
    ],
    prices: prices(),
    asOf: T0 + 400 * DAY,
  })
  const released = r.entries.filter((e) => e.memo === MEMO.released)
  assert.deepEqual(
    released.map((e) => [e.sourceId, e.eventAt]),
    [
      [`${A1}:51`, T0 + DEPOSIT_DAYS * DAY],
      [`${A1}:50`, T0 + CAPITAL_DAYS * DAY],
    ]
  )
  assert.deepEqual(depositCheck(r.entries, r.open), { ok: true, counterparties: 1, failing: 0 })
})

test('payment not found: a capital contract with no deposit posts nothing and is not a gift', () => {
  const r = contractSales({
    typeGroups: GROUPS,
    group,
    contracts: [hullContract({ contractId: 1 }), contract({ contractId: 2 })],
    donations: [donation({ entryId: 50, firstPartyId: OTHER, amountCents: BIG })],
    prices: prices(),
    asOf,
  })
  assert.deepEqual(
    r.paymentNotFound.map((g) => g.contractId),
    [1],
    'a payment by a different person is not matched'
  )
  assert.deepEqual(
    r.gifts.map((g) => g.contractId),
    [2]
  )
  assert.deepEqual(
    r.entries.map((e) => e.memo),
    [MEMO.deposit]
  )
  const totals = totalsOf(r)
  assert.deepEqual(totals.paymentNotFound, { count: 1, estimateCents: 3_000_000_000_000n })
  assert.equal(totals.gifts.count, 1)
})

test('groupOf: characters by EVE id, the directed corporations', () => {
  assert.equal(group.registrationOf.get('9001'), A1)
  assert.ok(group.corporationIds.has(String(CORP)))
  assert.equal(group.corporationIds.size, 1)
})

test('isZeroPriceSale: only a finished zero-price item exchange of the group to an outsider, with offered items', () => {
  const yes = isZeroPriceSale(group)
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

test('a gift: no deposit, no entry', () => {
  const r = contractSales({
    typeGroups: NO_GROUPS,
    group,
    contracts: [contract({ contractId: 1 })],
    donations: [],
    prices: prices(),
    asOf,
  })
  assert.equal(r.entries.length, 0)
  assert.deepEqual(r.gifts, [{ contractId: 1, counterpartyId: OUTSIDER, at: T0, estimateCents: 500_000n }])
})

test('paid in advance: the deposit becomes revenue at what was paid', () => {
  const r = contractSales({
    typeGroups: NO_GROUPS,
    group,
    contracts: [contract({ contractId: 1 })],
    donations: [donation({ entryId: 50 })],
    prices: prices(),
    asOf,
  })
  assert.equal(r.entries.length, 2)
  const [deposit, sale] = r.entries
  assert.equal(deposit.memo, MEMO.deposit)
  assert.deepEqual(
    deposit.lines.map((l) => [l.account, l.amountCents, l.registrationId, l.counterpartyId]),
    [
      [ACCOUNT.otherIncome, 480_000n, A1, OUTSIDER],
      [ACCOUNT.customerDeposits, -480_000n, A1, OUTSIDER],
    ]
  )
  assert.equal(sale.memo, MEMO.advanceSale)
  assert.equal(sale.estimated, false, 'one type: the revenue is exact')
  assert.deepEqual(
    sale.lines.map((l) => [l.account, l.amountCents, l.registrationId, l.counterpartyId, l.typeId, l.units]),
    [
      [ACCOUNT.customerDeposits, 480_000n, A1, OUTSIDER, null, null],
      [ACCOUNT.contractSales, -480_000n, A1, OUTSIDER, 34, 1000n],
    ]
  )
  assert.equal(accountSum(r.entries, ACCOUNT.contractSales), -480_000n, 'revenue is the 4,800 ISK paid')
  assert.equal(accountSum(r.entries, ACCOUNT.customerDeposits), 0n)
  assert.equal(r.open.length, 0)
  assert.equal(r.gifts.length, 0)
  assert.deepEqual(
    r.takenBy.get(1)?.map((d) => d.entryId),
    [50]
  )
})

test('the window: a payment exactly DEPOSIT_DAYS before matches; one a second older is released first', () => {
  const at = (ms: number) =>
    contractSales({
      typeGroups: NO_GROUPS,
      group,
      contracts: [contract({ contractId: 1 })],
      donations: [donation({ entryId: 50, date: iso(T0 - ms) })],
      prices: prices(),
      asOf,
    })
  assert.equal(at(DEPOSIT_DAYS * DAY).takenBy.size, 1)
  const old = at(DEPOSIT_DAYS * DAY + 1000)
  assert.equal(old.takenBy.size, 0)
  assert.deepEqual(
    old.entries.map((e) => e.memo),
    [MEMO.deposit, MEMO.released]
  )
  assert.equal(old.gifts.length, 1)
})

test('a payment after the contract does not make it a sale; it stays a deposit', () => {
  const r = contractSales({
    typeGroups: NO_GROUPS,
    group,
    contracts: [contract({ contractId: 1 })],
    donations: [donation({ entryId: 50, date: iso(T0 + 3_600_000) })],
    prices: prices(),
    asOf,
  })
  assert.equal(r.gifts.length, 1)
  assert.equal(r.open.length, 1)
})

test('released: a deposit no contract takes ends as other income after DEPOSIT_DAYS', () => {
  const d = donation({ entryId: 50, date: iso(T0) })
  const before = contractSales({
    typeGroups: NO_GROUPS,
    group,
    contracts: [],
    donations: [d],
    prices: prices(),
    asOf: T0 + DEPOSIT_DAYS * DAY,
  })
  assert.equal(before.open.length, 1, 'at the limit it is still open')
  const r = contractSales({
    typeGroups: NO_GROUPS,
    group,
    contracts: [],
    donations: [d],
    prices: prices(),
    asOf: T0 + (DEPOSIT_DAYS + 1) * DAY,
  })
  assert.equal(r.open.length, 0)
  assert.equal(r.entries[1].eventAt, T0 + DEPOSIT_DAYS * DAY)
  assert.deepEqual(
    r.entries[1].lines.map((l) => [l.account, l.amountCents]),
    [
      [ACCOUNT.customerDeposits, 480_000n],
      [ACCOUNT.otherIncome, -480_000n],
    ]
  )
  assert.equal(accountSum(r.entries, ACCOUNT.otherIncome), 0n, 'the donation is other income again, as in stage 2')
})

test('payee: the issuing character or its corporation; another member, a member payer or money out do not count', () => {
  const r = contractSales({
    typeGroups: NO_GROUPS,
    group,
    contracts: [contract({ contractId: 1 })],
    donations: [
      donation({ entryId: 40, firstPartyId: 9002 }),
      donation({ entryId: 41, amountCents: -480_000n }),
      donation({ entryId: 42, firstPartyId: OTHER }),
      donation({ entryId: 44, wallet: { registrationId: A2, corporationId: null, division: null } }),
      donation({ entryId: 43, wallet: { registrationId: null, corporationId: CORP, division: 1 } }),
    ],
    prices: prices(),
    asOf,
  })
  assert.deepEqual(
    r.takenBy.get(1)?.map((d) => d.entryId),
    [43]
  )
  const sale = r.entries.find((e) => e.memo === MEMO.advanceSale) as Entry
  assert.equal(sale.lines[0].corporationId, CORP, 'the deposit side is on the wallet that got it')
  assert.equal(sale.lines[1].registrationId, A1, 'the revenue side is on the issuer')
  assert.equal(r.open.length, 2, "a2's deposit and OTHER's stay open")
  assert.deepEqual([...payeeKeys(group, contract({ contractId: 2 }))], [`r:${A1}`, `c:${CORP}`])
  assert.deepEqual([...payeeKeys(group, contract({ contractId: 3, forCorporation: true }))], [`c:${CORP}`])
})

test('a contract takes every open deposit of the counterparty; the next one is a gift', () => {
  const r = contractSales({
    typeGroups: NO_GROUPS,
    group,
    contracts: [
      contract({ contractId: 1 }),
      contract({ contractId: 2, dateCompleted: iso(T0 + 60_000), dateAccepted: iso(T0 + 60_000) }),
    ],
    donations: [donation({ entryId: 50 }), donation({ entryId: 51, date: iso(T0 - DAY), amountCents: 20_000n })],
    prices: prices(),
    asOf,
  })
  assert.deepEqual(
    r.takenBy.get(1)?.map((d) => d.entryId),
    [50, 51]
  )
  assert.equal(accountSum(r.entries, ACCOUNT.contractSales), -500_000n)
  assert.deepEqual(
    r.gifts.map((g) => g.contractId),
    [2]
  )
})

test('allocate: by weight, to the cent, the rest to the largest weight; no weight splits evenly', () => {
  assert.deepEqual(allocate(1000n, [1n, 1n, 1n]), [334n, 333n, 333n])
  assert.deepEqual(allocate(1000n, [1n, 3n]), [250n, 750n])
  assert.deepEqual(allocate(10n, [1n, 2n]), [3n, 7n])
  assert.deepEqual(allocate(7n, [0n, 0n]), [4n, 3n])
  assert.deepEqual(allocate(5n, []), [])
})

test('several types: the payment splits by Jita value (a hull_price wins); unpriced types take 0', () => {
  const r = contractSales({
    typeGroups: NO_GROUPS,
    group,
    contracts: [
      contract({
        contractId: 1,
        items: [
          { typeId: 23919, quantity: 1, isIncluded: true },
          { typeId: 34, quantity: 1000, isIncluded: true },
          { typeId: 999999, quantity: 3, isIncluded: true },
        ],
      }),
    ],
    donations: [donation({ entryId: 50, amountCents: 3_000_000_000_000n })],
    prices: prices(),
    asOf,
  })
  const sale = r.entries.find((e) => e.memo === MEMO.advanceSale) as Entry
  assert.equal(sale.estimated, true)
  const revenue = sale.lines.filter((l) => l.account === ACCOUNT.contractSales)
  assert.deepEqual(
    revenue.map((l) => l.typeId),
    [34, 23919, 999999]
  )
  assert.equal(revenue[2].amountCents, 0n)
  assert.equal(
    revenue.reduce((s, l) => s + l.amountCents, 0n),
    -3_000_000_000_000n
  )
})

test('priceProbes: one probe for each offered type at the completion hour', () => {
  const probes = priceProbes(group, [
    contract({ contractId: 1 }),
    contract({ contractId: 2 }),
    contract({ contractId: 3, price: '1.00' }),
  ])
  assert.deepEqual(probes, [{ type_id: 34, as_of: '2026-09-01T10:00:00.000Z' }])
})

test('the Deposit check: deposited − taken − released = open, for each counterparty', () => {
  const later = T0 + 120 * DAY
  const r = contractSales({
    typeGroups: NO_GROUPS,
    group,
    contracts: [contract({ contractId: 1 }), contract({ contractId: 2, acceptorId: OTHER })],
    donations: [
      donation({ entryId: 50 }),
      donation({ entryId: 51, firstPartyId: OTHER, date: iso(T0 + DAY) }),
      donation({ entryId: 52, date: iso(later - DAY) }),
    ],
    prices: prices(),
    asOf: later,
  })
  const check = depositCheck(r.entries, r.open)
  assert.deepEqual(check, { ok: true, counterparties: 2, failing: 0 })
  const totals = totalsOf(r)
  assert.deepEqual(totals.count, { deposited: 3, taken: 1, released: 1 })
  assert.equal(totals.open.count, 1)
  assert.equal(totals.deposited - totals.taken - totals.released, totals.open.cents)
  assert.deepEqual(totals.sales, { count: 1, cents: 480_000n })
  assert.deepEqual(totals.gifts, { count: 1, estimateCents: 500_000n })
  assert.equal(depositCheck(r.entries, []).ok, false, 'a lost open deposit is found')
})

test('I-4: every entry sums to zero; unbalanced finds one that does not', () => {
  const r = contractSales({
    typeGroups: NO_GROUPS,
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
  const donations = [
    donation({ entryId: 50 }),
    donation({ entryId: 51, firstPartyId: OTHER }),
    donation({ entryId: 53, date: iso(T0 - 12 * DAY) }),
    donation({ entryId: 52, firstPartyId: 779, date: iso(T0 - 100 * DAY) }),
  ]
  const one = build(
    contractSales({ typeGroups: NO_GROUPS, group, contracts, donations, prices: prices(), asOf }).entries
  )
  const two = build(
    contractSales({
      typeGroups: NO_GROUPS,
      group,
      contracts: reverse(contracts),
      donations: reverse(donations),
      prices: prices(),
      asOf,
    }).entries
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
  const [deposit, sale] = numberEntries(
    contractSales({
      typeGroups: NO_GROUPS,
      group,
      contracts: [contract({ contractId: 1 })],
      donations: [donation({ entryId: 50, date: '2026-08-20T10:00:00.000Z' })],
      prices: prices(),
      asOf,
    }).entries
  )
  assert.equal(
    canonicalLine(deposit, deposit.lines[0]),
    `1|1787220000000|journal|${A1}:50|0|deposit|1|4900|480000|${A1}||777||`
  )
  assert.equal(
    canonicalLine(deposit, deposit.lines[1]),
    `1|1787220000000|journal|${A1}:50|0|deposit|2|2200|-480000|${A1}||777||`
  )
  assert.equal(canonicalLine(sale, sale.lines[0]), `2|${T0}|contract|1|0|paid_in_advance|1|2200|480000|${A1}||777||`)
  assert.equal(
    canonicalLine(sale, sale.lines[1]),
    `2|${T0}|contract|1|0|paid_in_advance|2|4100|-480000|${A1}||777|34|1000`
  )
})

test('I-14: the budget counts entries and lines; above it the build writes nothing', () => {
  const r = contractSales({
    typeGroups: NO_GROUPS,
    group,
    contracts: [contract({ contractId: 1 })],
    donations: [donation({ entryId: 50 })],
    prices: prices(),
    asOf,
  })
  const counts = countsOf(r.entries)
  assert.deepEqual(counts, { entries: 2, lines: 4, rows: 6 })
  assert.equal(fitsBudget(counts, 6), true)
  assert.equal(fitsBudget(counts, 5), false)
})

test('batchesOf: an entry never splits across two batches', () => {
  const r = build(
    contractSales({
      typeGroups: NO_GROUPS,
      group,
      contracts: [1, 2, 3, 4].map((id) => contract({ contractId: id, acceptorId: 1000 + id })),
      donations: [1, 2, 3, 4].map((id) => donation({ entryId: id, firstPartyId: 1000 + id })),
      prices: prices(),
      asOf,
    }).entries.filter((e) => e.memo === MEMO.advanceSale)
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
      rule: m('character:9001', 5, 90n),
      payments: m('character:9001', 5, 90n),
    },
    {
      contractId: 2,
      estimateCents: 200n,
      rule: m('character:9001', 6, 150n),
      payments: m('character:9001', 7, 210n),
    },
    { contractId: 3, estimateCents: 300n, rule: m('character:9001', 8, 300n), payments: null },
    { contractId: 4, estimateCents: 400n, rule: null, payments: m('corporation:1', 8, 400n) },
    { contractId: 5, estimateCents: 500n, rule: null, payments: null },
  ]
  assert.deepEqual(rows.map(outcomeOf), ['same', 'different', 'rule_only', 'payments_only', null])
  const totals = compare(rows)
  assert.equal(totals.same.count, 1)
  assert.equal(totals.different.rulePaidCents, 150n)
  assert.equal(totals.different.paymentsPaidCents, 210n)
  assert.equal(totals.payments_only.estimateCents, 400n)
  assert.equal(totals.none.count, 1)
})
