// The contract-sale rule of ledger stage 5, rule version 3
// (docs/ledger/stage-5.md "The contract-sale rule"; design.md "a sale on
// credit"). Pure: contracts, journal rows and prices in; entries out
// (src/ledger/build.ts numbers and checks them). The run kind keeps the name
// `receivable`.
//
// A zero-price contract to an outsider is a gift, unless the outsider paid in
// advance (the owner, 2026-12-03: "those are all gifts, except those capital
// ships were paid for in advance"; "90 days is a good window"; "it would be
// to the same character or corp").
//
// Rule version 3 (the owner, 2026-12-08: "i will often build capital ships
// as requests from other players ... for supercapitals, these deals can last
// 6+ months normally. i try to do payment with the ship contract though, or
// from the same character. if a different person paid, we need to treat it
// separately"):
//
//   - the look-back window of a contract depends on what it offers: 90 days
//     (DEPOSIT_DAYS), or 365 days (CAPITAL_DAYS) when it offers a hull of a
//     capital or supercapital SDE group (CAPITAL_GROUP_IDS);
//   - a deposit of at least HOLD_MIN_CENTS (500,000,000 ISK) can pay for a
//     capital ship, so it is held CAPITAL_DAYS before it is released; a
//     smaller deposit is released after DEPOSIT_DAYS, as in version 2;
//   - a capital contract with no deposit to take is not a gift: it is
//     "payment not found" (no entry; the report counts it);
//   - the payer is always the acceptor ("the same character"). A payment by
//     a different person is linked by hand (stage-5.md "The manual link"),
//     not by this rule.
//
//   deposit  a player_donation into a wallet of the group, money in, whose
//            first party is not in the group. The cash line stays in the
//            view of stage 2 (debit 1000, credit 4900); this entry moves it
//            to the liability: debit 4900, credit 2200 Customer deposits.
//   advance sale  a zero-price contract of the group completes: item
//            exchange, price 0 and reward 0, issued by the group, the
//            acceptor is not in the group, the contract offers items. If the
//            acceptor has open deposits, at most DEPOSIT_DAYS old
//            (CAPITAL_DAYS for a capital contract), into the
//            wallet of the issuing character or of the issuer's corporation,
//            the contract takes all of them: debit 2200 each deposit, credit
//            4100 Revenue: contract sales at the amount paid, split over the
//            item types by their Jita value at the completion hour.
//   gift     the same contract with no such deposit: no entry. Stage 6 gives
//            it the cost side (the items leave stock as a gift expense).
//   payment not found  a capital contract with no such deposit: no entry,
//            and not a gift; the report counts it.
//   released a deposit that no contract took when its hold ends (DEPOSIT_DAYS,
//            or CAPITAL_DAYS for a deposit of at least HOLD_MIN_CENTS):
//            debit 2200, credit 4900, so it ends as other income, as stage
//            2 shows it. The event time is the day the limit passes; a
//            deposit whose limit passes after `asOf` stays open.
//
// `asOf` is a property of the sources (the newest event time they hold), not
// the clock, so two builds of the same sources give the same entries (I-6).
//
// A contract between two members of the group posts nothing. A type with no
// price takes 0 in the split (the split goes by units when no type has a
// price).
//
// The state of the fold (the open deposits) is mutated in place inside one
// call (the accepted exception of CLAUDE.md for large accumulators).
import { ascend, groupBy, isNil, map, reduce, sortWith, toPairs, values } from 'ramda'

import type { Entry, Line } from './build.ts'
import { toCents } from './money.ts'
import { priceKey } from './replayEvents.ts'

export const RULE_VERSION = 3
export const DEPOSIT_DAYS = 90
export const CAPITAL_DAYS = 365
// 500,000,000 ISK: under the price of the cheapest capital hull, so one
// instalment of a capital deal is held.
export const HOLD_MIN_CENTS = 50_000_000_000n
const DAY = 86_400_000

// The SDE groups of capital and supercapital hulls (category 6, Ship). By
// group, never by type id, so a hull CCP adds to a group counts by itself.
export const CAPITAL_GROUPS = {
  titan: 30,
  dreadnought: 485,
  freighter: 513,
  carrier: 547,
  supercarrier: 659,
  capitalIndustrialShip: 883,
  jumpFreighter: 902,
  forceAuxiliary: 1538,
  lancerDreadnought: 4594,
} as const
export const CAPITAL_GROUP_IDS: ReadonlySet<number> = new Set(Object.values(CAPITAL_GROUPS))

export const ACCOUNT = {
  cash: '1000',
  customerDeposits: '2200',
  contractSales: '4100',
  otherIncome: '4900',
} as const

export const MEMO = {
  deposit: 'deposit',
  advanceSale: 'paid_in_advance',
  released: 'deposit_released',
} as const

export const SOURCE = { contract: 'contract', journal: 'journal', release: 'deposit_release' } as const

type Num = number | string

// The group of one account: its characters (EVE id → registration uuid) and
// the corporations it directs (ledger_group()).
export type Group = {
  registrationOf: ReadonlyMap<string, string>
  corporationIds: ReadonlySet<string>
}

export const groupOf = (
  rows: readonly { registration_id: string | null; character_id: Num | null; corporation_id: Num | null }[]
): Group => ({
  registrationOf: new Map(
    rows
      .filter((r) => r.registration_id !== null && r.character_id !== null)
      .map((r) => [String(r.character_id), r.registration_id as string] as const)
  ),
  corporationIds: new Set(
    rows.filter((r) => r.registration_id === null && r.corporation_id !== null).map((r) => String(r.corporation_id))
  ),
})

export type ContractItem = { typeId: number; quantity: number; isIncluded: boolean }

export type Contract = {
  contractId: number
  type: string
  status: string | null
  forCorporation: boolean
  issuerId: number | null
  issuerCorporationId: number | null
  acceptorId: number | null
  price: Num | null
  reward: Num | null
  dateAccepted: string | null
  dateCompleted: string | null
  items: readonly ContractItem[]
}

// A wallet of the group: a registration, or a corporation division.
export type Wallet =
  | { registrationId: string; corporationId: null; division: null }
  | {
      registrationId: null
      corporationId: number
      division: number
    }

export type Donation = {
  wallet: Wallet
  entryId: number
  date: string
  amountCents: bigint
  firstPartyId: number | null
}

// A price at an hour: the Jita split in ISK, and false when market_price_at
// used the first price on record (the hour is before it).
export type Price = { price: number | null; exact: boolean }

export type Prices = {
  at: ReadonlyMap<string, Price>
  hulls: ReadonlyMap<number, number>
}

export type Entity = { registrationId: string | null; corporationId: number | null }

const isZero = (v: Num | null | undefined): boolean => Number(v ?? 0) === 0
const inGroup = (group: Group, id: Num | null | undefined): boolean =>
  id != null && (group.registrationOf.has(String(id)) || group.corporationIds.has(String(id)))

// The entity a contract's ISK goes to: the corporation for a for-corporation
// contract, else the issuing character's registration. Null when that party
// is not in the group.
export const issuerEntity = (group: Group, c: Contract): Entity | null => {
  if (c.forCorporation)
    return c.issuerCorporationId !== null && group.corporationIds.has(String(c.issuerCorporationId))
      ? { registrationId: null, corporationId: c.issuerCorporationId }
      : null
  const registrationId = c.issuerId === null ? undefined : group.registrationOf.get(String(c.issuerId))
  return registrationId === undefined ? null : { registrationId, corporationId: null }
}

// The wallets an advance payment for a contract can be in: the issuing
// character's, and its corporation's when the group directs it ("the same
// character or corp").
export const payeeKeys = (group: Group, c: Contract): Set<string> => {
  const keys = new Set<string>()
  const registrationId = c.issuerId === null ? undefined : group.registrationOf.get(String(c.issuerId))
  if (registrationId !== undefined && !c.forCorporation) keys.add(`r:${registrationId}`)
  if (c.issuerCorporationId !== null && group.corporationIds.has(String(c.issuerCorporationId)))
    keys.add(`c:${c.issuerCorporationId}`)
  return keys
}

const payeeKeyOf = (w: Wallet): string => (w.registrationId !== null ? `r:${w.registrationId}` : `c:${w.corporationId}`)

export const completedAt = (c: Contract): number | null => {
  const at = c.dateCompleted ?? c.dateAccepted
  return at === null ? null : Date.parse(at)
}

const offered = (c: Contract): ContractItem[] => c.items.filter((i) => i.isIncluded && i.quantity > 0)

// The zero-price contracts to an outsider: an advance sale or a gift.
export const isZeroPriceSale =
  (group: Group) =>
  (c: Contract): boolean =>
    c.status === 'finished' &&
    c.type === 'item_exchange' &&
    isZero(c.price) &&
    isZero(c.reward) &&
    c.acceptorId !== null &&
    c.acceptorId !== 0 &&
    !inGroup(group, c.acceptorId) &&
    issuerEntity(group, c) !== null &&
    completedAt(c) !== null &&
    offered(c).length > 0

// The offered types of the zero-price contracts: the job reads their SDE
// group (sde_published_type) for isCapitalContract.
export const offeredTypeIds = (group: Group, contracts: readonly Contract[]): number[] =>
  [...new Set(contracts.filter(isZeroPriceSale(group)).flatMap((c) => offered(c).map((i) => i.typeId)))].sort(
    (a, b) => a - b
  )

// The probes a build needs: one for each offered type at its completion hour.
export const priceProbes = (group: Group, contracts: readonly Contract[]): { type_id: number; as_of: string }[] => {
  const probes = new Map<string, { type_id: number; as_of: string }>()
  contracts.filter(isZeroPriceSale(group)).forEach((c) =>
    offered(c).forEach((i) => {
      const at = completedAt(c) as number
      probes.set(priceKey(i.typeId, at), {
        type_id: i.typeId,
        as_of: new Date(Math.floor(at / 3_600_000) * 3_600_000).toISOString(),
      })
    })
  )
  return [...probes.values()]
}

// The unit price in cents of a type at a time: hull_price first, then the
// Jita split. Null when neither has one.
export const unitCents = (prices: Prices, typeId: number, at: number): { cents: bigint | null; exact: boolean } => {
  const hull = prices.hulls.get(typeId)
  if (hull !== undefined) return { cents: BigInt(Math.round(hull * 100)), exact: true }
  const p = prices.at.get(priceKey(typeId, at))
  if (p === undefined || isNil(p.price)) return { cents: null, exact: true }
  return { cents: BigInt(Math.round(p.price * 100)), exact: p.exact }
}

const line = (
  account: string,
  amountCents: bigint,
  entity: Entity,
  counterpartyId: number | null,
  typeId: number | null = null,
  units: bigint | null = null
): Line => ({
  account,
  amountCents,
  registrationId: entity.registrationId,
  corporationId: entity.corporationId,
  counterpartyId,
  typeId,
  units,
})

export const walletEntity = (w: Wallet): Entity =>
  w.registrationId !== null
    ? { registrationId: w.registrationId, corporationId: null }
    : { registrationId: null, corporationId: w.corporationId }

export const donationSourceId = (d: Donation): string =>
  d.wallet.registrationId !== null
    ? `${d.wallet.registrationId}:${d.entryId}`
    : `${d.wallet.corporationId}:${d.wallet.division}:${d.entryId}`

// One open deposit in the fold.
export type Deposit = { donation: Donation; payerId: number; at: number }

export const depositEntry = (d: Donation): Entry => ({
  eventAt: Date.parse(d.date),
  sourceKind: SOURCE.journal,
  sourceId: donationSourceId(d),
  estimated: false,
  memo: MEMO.deposit,
  lines: [
    line(ACCOUNT.otherIncome, d.amountCents, walletEntity(d.wallet), d.firstPartyId),
    line(ACCOUNT.customerDeposits, -d.amountCents, walletEntity(d.wallet), d.firstPartyId),
  ],
})

export const releaseEntry = (dep: Deposit, days: number): Entry => ({
  eventAt: dep.at + days * DAY,
  sourceKind: SOURCE.release,
  sourceId: donationSourceId(dep.donation),
  estimated: false,
  memo: MEMO.released,
  lines: [
    line(ACCOUNT.customerDeposits, dep.donation.amountCents, walletEntity(dep.donation.wallet), dep.payerId),
    line(ACCOUNT.otherIncome, -dep.donation.amountCents, walletEntity(dep.donation.wallet), dep.payerId),
  ],
})

// The offered items of a contract by type, with units and the Jita value at
// the completion hour (0 when the type has no price).
export type TypeValue = { typeId: number; units: bigint; valueCents: bigint; priced: boolean; exact: boolean }

export const typeValues = (prices: Prices, c: Contract): TypeValue[] => {
  const at = completedAt(c) as number
  const byType = toPairs(groupBy((i: ContractItem) => String(i.typeId), offered(c)) as Record<string, ContractItem[]>)
  return sortWith<[string, ContractItem[]]>([ascend(([t]) => Number(t))], byType).map(([typeId, items]) => {
    const units = reduce((acc: bigint, i: ContractItem) => acc + BigInt(i.quantity), 0n, items)
    const price = unitCents(prices, Number(typeId), at)
    return {
      typeId: Number(typeId),
      units,
      valueCents: (price.cents ?? 0n) * units,
      priced: price.cents !== null,
      exact: price.exact,
    }
  })
}

export const estimateOf = (types: readonly TypeValue[]): bigint =>
  reduce((acc: bigint, t: TypeValue) => acc + t.valueCents, 0n, types)

// Splits `total` over the weights, to the cent: each part is the floor of
// its share, and the rest goes to the part with the largest weight (the
// first of equals). Weights that are all 0 split evenly.
export const allocate = (total: bigint, weights: readonly bigint[]): bigint[] => {
  if (weights.length === 0) return []
  const all = weights.every((w) => w === 0n) ? weights.map(() => 1n) : weights
  const sum = reduce((acc: bigint, w: bigint) => acc + w, 0n, all)
  const parts = all.map((w) => (total * w) / sum)
  const rest = total - reduce((acc: bigint, p: bigint) => acc + p, 0n, parts)
  const largest = all.reduce((best, w, i) => (w > all[best] ? i : best), 0)
  return parts.map((p, i) => (i === largest ? p + rest : p))
}

// The entry of an advance sale: the deposits it takes, revenue at what was
// paid.
export const advanceSaleEntry = (group: Group, prices: Prices, c: Contract, taken: readonly Deposit[]): Entry => {
  const entity = issuerEntity(group, c) as Entity
  const counterpartyId = c.acceptorId as number
  const types = typeValues(prices, c)
  const paid = reduce((acc: bigint, d: Deposit) => acc + d.donation.amountCents, 0n, taken)
  const weights = types.some((t) => t.valueCents > 0n) ? types.map((t) => t.valueCents) : types.map((t) => t.units)
  const parts = allocate(paid, weights)
  return {
    eventAt: completedAt(c) as number,
    sourceKind: SOURCE.contract,
    sourceId: String(c.contractId),
    estimated: types.length > 1,
    memo: MEMO.advanceSale,
    lines: [
      ...taken.map((d) =>
        line(ACCOUNT.customerDeposits, d.donation.amountCents, walletEntity(d.donation.wallet), counterpartyId)
      ),
      ...types.map((t, i) => line(ACCOUNT.contractSales, -parts[i], entity, counterpartyId, t.typeId, t.units)),
    ],
  }
}

// An event of the fold. The order is the event time, then the source key,
// as build.ts orders the entries.
type Event = { at: number; key: string; contract?: Contract; donation?: Donation }

const byKey = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

export type Gift = { contractId: number; counterpartyId: number; at: number; estimateCents: bigint }

type State = {
  open: Map<number, Deposit[]>
  entries: Entry[]
  takenBy: Map<number, Donation[]>
  gifts: Gift[]
  paymentNotFound: Gift[]
}

// The SDE group of each type the contracts offer (sde_published_type).
export type TypeGroups = ReadonlyMap<number, number>

// A contract that offers a capital or supercapital hull.
export const isCapitalContract = (groups: TypeGroups, c: Contract): boolean =>
  offered(c).some((i) => CAPITAL_GROUP_IDS.has(groups.get(i.typeId) ?? -1))

// The rule's three numbers; the job stores them in the run's params.
export type Windows = { depositDays: number; capitalDays: number; holdMinCents: bigint }

export const WINDOWS: Windows = { depositDays: DEPOSIT_DAYS, capitalDays: CAPITAL_DAYS, holdMinCents: HOLD_MIN_CENTS }

// How long a deposit stays open: a deposit that can pay for a capital ship
// is held for the capital window.
export const holdDays = (w: Windows, d: Donation): number =>
  d.amountCents >= w.holdMinCents ? w.capitalDays : w.depositDays

const dueOf =
  (w: Windows) =>
  (d: Deposit): number =>
    d.at + holdDays(w, d.donation) * DAY

const removeOpen = (state: State, dep: Deposit) => {
  const rest = (state.open.get(dep.payerId) ?? []).filter((x) => x !== dep)
  if (rest.length === 0) state.open.delete(dep.payerId)
  else state.open.set(dep.payerId, rest)
}

const depositOrder = [
  ascend((d: Deposit) => d.at),
  (a: Deposit, b: Deposit) => byKey(donationSourceId(a.donation), donationSourceId(b.donation)),
]

// Release each open deposit whose limit passed before `at`, oldest limit
// first.
const releaseBefore = (state: State, at: number, w: Windows) => {
  const due = sortWith<Deposit>(
    [ascend(dueOf(w)), ...depositOrder],
    [...state.open.values()].flat().filter((d) => dueOf(w)(d) < at)
  )
  due.forEach((d) => {
    removeOpen(state, d)
    state.entries.push(releaseEntry(d, holdDays(w, d.donation)))
  })
}

export type SaleInput = {
  group: Group
  contracts: readonly Contract[]
  donations: readonly Donation[]
  prices: Prices
  asOf: number
  typeGroups: TypeGroups
  windows?: Windows
}

export type SaleResult = {
  entries: Entry[]
  open: Deposit[]
  // contract id → the deposits it took, oldest first
  takenBy: Map<number, Donation[]>
  gifts: Gift[]
  // capital contracts with no deposit to take: no entry
  paymentNotFound: Gift[]
}

const isPayment =
  (group: Group) =>
  (d: Donation): boolean =>
    d.amountCents > 0n && d.firstPartyId !== null && !inGroup(group, d.firstPartyId)

// The fold: contracts and donations in event order; entries out.
export const contractSales = ({
  group,
  contracts,
  donations,
  prices,
  asOf,
  typeGroups,
  windows = WINDOWS,
}: SaleInput): SaleResult => {
  const events: Event[] = sortWith<Event>(
    [ascend((e) => e.at), (a, b) => byKey(a.key, b.key)],
    [
      ...map(
        (c: Contract) => ({ at: completedAt(c) as number, key: `${SOURCE.contract}:${c.contractId}`, contract: c }),
        contracts.filter(isZeroPriceSale(group))
      ),
      ...map(
        (d: Donation) => ({ at: Date.parse(d.date), key: `${SOURCE.journal}:${donationSourceId(d)}`, donation: d }),
        donations.filter(isPayment(group))
      ),
    ]
  )
  const state = reduce(
    (s: State, e: Event) => {
      releaseBefore(s, e.at, windows)
      if (e.donation !== undefined) {
        const d = e.donation
        const dep: Deposit = { donation: d, payerId: d.firstPartyId as number, at: e.at }
        s.entries.push(depositEntry(d))
        s.open.set(dep.payerId, [...(s.open.get(dep.payerId) ?? []), dep])
        return s
      }
      const c = e.contract as Contract
      const payees = payeeKeys(group, c)
      const capital = isCapitalContract(typeGroups, c)
      const since = e.at - (capital ? windows.capitalDays : windows.depositDays) * DAY
      const taken = sortWith<Deposit>(
        depositOrder,
        (s.open.get(c.acceptorId as number) ?? []).filter(
          (d) => payees.has(payeeKeyOf(d.donation.wallet)) && d.at >= since
        )
      )
      if (taken.length === 0) {
        ;(capital ? s.paymentNotFound : s.gifts).push({
          contractId: c.contractId,
          counterpartyId: c.acceptorId as number,
          at: e.at,
          estimateCents: estimateOf(typeValues(prices, c)),
        })
        return s
      }
      taken.forEach((d) => removeOpen(s, d))
      s.entries.push(advanceSaleEntry(group, prices, c, taken))
      s.takenBy.set(
        c.contractId,
        taken.map((d) => d.donation)
      )
      return s
    },
    { open: new Map(), entries: [], takenBy: new Map(), gifts: [], paymentNotFound: [] } as State,
    events
  )
  releaseBefore(state, asOf, windows)
  return {
    entries: state.entries,
    open: sortWith<Deposit>(depositOrder, [...state.open.values()].flat()),
    takenBy: state.takenBy,
    gifts: state.gifts,
    paymentNotFound: state.paymentNotFound,
  }
}

// ── The Deposit check ───────────────────────────────────────────────────────
// For each counterparty: deposited − taken − released = open, to the cent.
// The three flows are read from the entries (the 2200 lines by memo); the
// open balance from the fold's state. They are two ways to the same number.

export type Flows = {
  deposited: bigint
  taken: bigint
  released: bigint
  count: { deposited: number; taken: number; released: number }
}

const emptyFlows = (): Flows => ({
  deposited: 0n,
  taken: 0n,
  released: 0n,
  count: { deposited: 0, taken: 0, released: 0 },
})

export const flowsByCounterparty = (entries: readonly Entry[]): Map<number, Flows> =>
  reduce(
    (acc: Map<number, Flows>, e: Entry) => {
      e.lines
        .filter((l) => l.account === ACCOUNT.customerDeposits && l.counterpartyId !== null)
        .forEach((l) => {
          const f = acc.get(l.counterpartyId as number) ?? emptyFlows()
          if (e.memo === MEMO.advanceSale) {
            f.taken += l.amountCents
            f.count.taken += 1
          } else if (e.memo === MEMO.released) {
            f.released += l.amountCents
            f.count.released += 1
          } else {
            f.deposited += -l.amountCents
            f.count.deposited += 1
          }
          acc.set(l.counterpartyId as number, f)
        })
      return acc
    },
    new Map<number, Flows>(),
    entries
  )

export type DepositCheck = { ok: boolean; counterparties: number; failing: number }

export const depositCheck = (entries: readonly Entry[], open: readonly Deposit[]): DepositCheck => {
  const flows = flowsByCounterparty(entries)
  const openBy = reduce(
    (acc: Map<number, bigint>, d: Deposit) => acc.set(d.payerId, (acc.get(d.payerId) ?? 0n) + d.donation.amountCents),
    new Map<number, bigint>(),
    open
  )
  const ids = new Set([...flows.keys(), ...openBy.keys()])
  const failing = [...ids].filter((id) => {
    const f = flows.get(id) ?? emptyFlows()
    return f.deposited - f.taken - f.released !== (openBy.get(id) ?? 0n)
  }).length
  return { ok: failing === 0, counterparties: ids.size, failing }
}

// The totals of the report: counts and cents of each flow, the open
// balance, the advance sales and the gifts.
export const totalsOf = (result: SaleResult) => {
  const all = reduce(
    (acc: Flows, f: Flows) => ({
      deposited: acc.deposited + f.deposited,
      taken: acc.taken + f.taken,
      released: acc.released + f.released,
      count: {
        deposited: acc.count.deposited + f.count.deposited,
        taken: acc.count.taken + f.count.taken,
        released: acc.count.released + f.count.released,
      },
    }),
    emptyFlows(),
    values(Object.fromEntries(flowsByCounterparty(result.entries)))
  )
  const sum = (xs: readonly bigint[]) => reduce((acc: bigint, x: bigint) => acc + x, 0n, xs)
  return {
    ...all,
    open: { count: result.open.length, cents: sum(result.open.map((d) => d.donation.amountCents)) },
    sales: {
      count: result.takenBy.size,
      cents: sum([...result.takenBy.values()].flat().map((d) => d.amountCents)),
    },
    gifts: { count: result.gifts.length, estimateCents: sum(result.gifts.map((g) => g.estimateCents)) },
    paymentNotFound: {
      count: result.paymentNotFound.length,
      estimateCents: sum(result.paymentNotFound.map((g) => g.estimateCents)),
    },
  }
}

// ── From database rows ──────────────────────────────────────────────────────
// The job (PostgREST) and the lab (psql JSON) read the same columns; these
// turn them into the rule's types.

export type ContractDbRow = {
  contract_id: Num
  type: string
  for_corporation: boolean | null
  issuer_id: Num | null
  issuer_corporation_id: Num | null
  acceptor_id: Num | null
  price: Num | null
  reward: Num | null
  date_accepted: string | null
  date_completed: string | null
}

export type ItemDbRow = { contract_id: Num; type_id: Num; quantity: Num; is_included: boolean }

const numOrNull = (v: Num | null | undefined): number | null => (v === null || v === undefined ? null : Number(v))

export const toContract = (row: ContractDbRow, status: string | null, items: readonly ItemDbRow[]): Contract => ({
  contractId: Number(row.contract_id),
  type: row.type,
  status,
  forCorporation: Boolean(row.for_corporation),
  issuerId: numOrNull(row.issuer_id),
  issuerCorporationId: numOrNull(row.issuer_corporation_id),
  acceptorId: numOrNull(row.acceptor_id),
  price: row.price,
  reward: row.reward,
  dateAccepted: row.date_accepted,
  dateCompleted: row.date_completed,
  items: map(
    (i) => ({ typeId: Number(i.type_id), quantity: Number(i.quantity), isIncluded: Boolean(i.is_included) }),
    items
  ),
})

export type JournalDbRow = {
  registration_id?: string | null
  corporation_id?: Num | null
  division?: Num | null
  entry_id: Num
  date: string
  amount: Num | null
  first_party_id: Num | null
}

// A player_donation row of either journal. A row with no amount gives null.
export const toDonation = (row: JournalDbRow): Donation | null => {
  const amountCents = toCents(row.amount)
  if (amountCents === null) return null
  const wallet: Wallet =
    row.registration_id != null
      ? { registrationId: row.registration_id, corporationId: null, division: null }
      : { registrationId: null, corporationId: Number(row.corporation_id), division: Number(row.division) }
  return {
    wallet,
    entryId: Number(row.entry_id),
    date: row.date,
    amountCents,
    firstPartyId: numOrNull(row.first_party_id),
  }
}

// A contract that can be a zero-price sale once its status and items are known:
// the facts that do not need those two reads. The job asks for the status
// and the items of these only.
export const mayBeZeroPriceSale =
  (group: Group) =>
  (row: ContractDbRow): boolean =>
    isZeroPriceSale(group)(
      toContract(row, 'finished', [{ contract_id: row.contract_id, type_id: 0, quantity: 1, is_included: true }])
    )
