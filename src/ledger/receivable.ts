// The receivable rule of ledger stage 5 (docs/ledger/stage-5.md "The
// receivable rule"; design.md "a sale on credit"). Pure: contracts, journal
// rows and prices in; entries out (src/ledger/build.ts numbers and checks
// them).
//
// A zero-price contract is a sale on credit: the group gives the items, and
// the buyer sends the ISK later as a player donation.
//
//   opened   a contract of the group completes: item exchange, price 0 and
//            reward 0, issued by the group (its issuer party is in the
//            group), the acceptor is not in the group, the contract offers
//            items. Debit 1400 Receivables, credit 4100 Revenue: contract
//            sales, at the Jita split of the items at the completion hour
//            (a hull_price row wins, as in the app). Estimated.
//   settled  a player_donation into a wallet of the group, money in, whose
//            first party has an open receivable. The cash line stays in the
//            view of stage 2 (debit 1000, credit 4900); this entry moves it:
//            debit 4900 the amount paid, credit 1400 the estimate, and the
//            difference (estimate − paid) to 4100, so the sale ends at what
//            was paid. One journal row settles one receivable: of the open
//            receivables of that counterparty, the estimate nearest the
//            amount, then the nearest in time, then the lower contract id.
//   written off  a receivable still open WRITE_OFF_DAYS after it was opened:
//            debit 5900 Other expense, credit 1400. The event time is the
//            day the limit passes; a receivable whose limit passes after
//            `asOf` stays open.
//
// `asOf` is a property of the sources (the newest event time they hold), not
// the clock, so two builds of the same sources give the same entries (I-6).
//
// A contract between two members of the group posts nothing. A type with no
// price takes 0 cents and the memo `no_price`; a price from before the Jita
// record (market_price_at's exact: false) gives the memo `early_price`.
//
// The state of the fold (the open receivables) is mutated in place inside
// one call (the accepted exception of CLAUDE.md for large accumulators).
import { ascend, groupBy, isNil, map, reduce, sortWith, toPairs, values } from 'ramda'

import type { Entry, Line } from './build.ts'
import { toCents } from './money.ts'
import { priceKey } from './replayEvents.ts'

export const RULE_VERSION = 1
export const WRITE_OFF_DAYS = 30
const DAY = 86_400_000

export const ACCOUNT = {
  cash: '1000',
  receivable: '1400',
  contractSales: '4100',
  otherIncome: '4900',
  otherExpense: '5900',
} as const

export const MEMO = {
  opened: 'receivable',
  noPrice: 'no_price',
  earlyPrice: 'early_price',
  settled: 'settled',
  writtenOff: 'write_off',
} as const

export const SOURCE = { contract: 'contract', journal: 'journal', writeOff: 'write_off' } as const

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

export const completedAt = (c: Contract): number | null => {
  const at = c.dateCompleted ?? c.dateAccepted
  return at === null ? null : Date.parse(at)
}

const offered = (c: Contract): ContractItem[] => c.items.filter((i) => i.isIncluded && i.quantity > 0)

// The contracts that open a receivable.
export const isReceivable =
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

// The probes a build needs: one for each offered type at its completion hour.
export const priceProbes = (group: Group, contracts: readonly Contract[]): { type_id: number; as_of: string }[] => {
  const probes = new Map<string, { type_id: number; as_of: string }>()
  contracts.filter(isReceivable(group)).forEach((c) =>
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

// One open receivable in the fold.
export type Receivable = {
  contractId: number
  counterpartyId: number
  entity: Entity
  openedAt: number
  estimateCents: bigint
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

// The entry that opens the receivable of one contract, and the receivable.
export const openEntry = (group: Group, prices: Prices, c: Contract): { entry: Entry; receivable: Receivable } => {
  const at = completedAt(c) as number
  const entity = issuerEntity(group, c) as Entity
  const counterpartyId = c.acceptorId as number
  const byType = toPairs(groupBy((i: ContractItem) => String(i.typeId), offered(c)) as Record<string, ContractItem[]>)
  type TypeLine = { typeId: number; units: bigint; price: { cents: bigint | null; exact: boolean } }
  const typeLines: TypeLine[] = sortWith<[string, ContractItem[]]>([ascend(([t]) => Number(t))], byType).map(
    ([typeId, items]) => ({
      typeId: Number(typeId),
      units: reduce((acc: bigint, i: ContractItem) => acc + BigInt(i.quantity), 0n, items),
      price: unitCents(prices, Number(typeId), at),
    })
  )
  const valueOf = (t: TypeLine): bigint => (t.price.cents ?? 0n) * t.units
  const estimateCents = reduce((acc: bigint, t: TypeLine) => acc + valueOf(t), 0n, typeLines)
  const memo = typeLines.some((t) => t.price.cents === null)
    ? MEMO.noPrice
    : typeLines.some((t) => !t.price.exact)
      ? MEMO.earlyPrice
      : MEMO.opened
  return {
    entry: {
      eventAt: at,
      sourceKind: SOURCE.contract,
      sourceId: String(c.contractId),
      estimated: true,
      memo,
      lines: [
        line(ACCOUNT.receivable, estimateCents, entity, counterpartyId),
        ...typeLines.map((t) => line(ACCOUNT.contractSales, -valueOf(t), entity, counterpartyId, t.typeId, t.units)),
      ],
    },
    receivable: { contractId: c.contractId, counterpartyId, entity, openedAt: at, estimateCents },
  }
}

export const walletEntity = (w: Wallet): Entity =>
  w.registrationId !== null
    ? { registrationId: w.registrationId, corporationId: null }
    : { registrationId: null, corporationId: w.corporationId }

export const donationSourceId = (d: Donation): string =>
  d.wallet.registrationId !== null
    ? `${d.wallet.registrationId}:${d.entryId}`
    : `${d.wallet.corporationId}:${d.wallet.division}:${d.entryId}`

const absolute = (v: bigint): bigint => (v < 0n ? -v : v)

// The application rule: of the open receivables of the counterparty, the
// estimate nearest the amount, then the nearest in time, then the lower
// contract id.
export const pickReceivable = (open: readonly Receivable[], amountCents: bigint, at: number): Receivable | null =>
  open.length === 0
    ? null
    : sortWith<Receivable>(
        [
          (a, b) => {
            const da = absolute(a.estimateCents - amountCents)
            const db = absolute(b.estimateCents - amountCents)
            return da < db ? -1 : da > db ? 1 : 0
          },
          ascend((r) => Math.abs(at - r.openedAt)),
          ascend((r) => r.contractId),
        ],
        [...open]
      )[0]

export const settleEntry = (r: Receivable, d: Donation): Entry => {
  const at = Date.parse(d.date)
  const difference = r.estimateCents - d.amountCents
  return {
    eventAt: at,
    sourceKind: SOURCE.journal,
    sourceId: donationSourceId(d),
    estimated: false,
    memo: MEMO.settled,
    lines: [
      line(ACCOUNT.otherIncome, d.amountCents, walletEntity(d.wallet), r.counterpartyId),
      line(ACCOUNT.receivable, -r.estimateCents, r.entity, r.counterpartyId, null, null),
      ...(difference === 0n ? [] : [line(ACCOUNT.contractSales, difference, r.entity, r.counterpartyId)]),
    ],
  }
}

export const writeOffEntry = (r: Receivable): Entry => ({
  eventAt: r.openedAt + WRITE_OFF_DAYS * DAY,
  sourceKind: SOURCE.writeOff,
  sourceId: String(r.contractId),
  estimated: true,
  memo: MEMO.writtenOff,
  lines: [
    line(ACCOUNT.otherExpense, r.estimateCents, r.entity, r.counterpartyId),
    line(ACCOUNT.receivable, -r.estimateCents, r.entity, r.counterpartyId),
  ],
})

// An event of the fold. The order is the event time, then the source key,
// as build.ts orders the entries.
type Event = { at: number; key: string; contract?: Contract; donation?: Donation }

const byKey = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

type State = {
  open: Map<number, Receivable[]>
  entries: Entry[]
  settled: Map<number, { contractId: number; donation: Donation }>
}

const dueOf = (r: Receivable): number => r.openedAt + WRITE_OFF_DAYS * DAY

const removeOpen = (state: State, r: Receivable) => {
  const rest = (state.open.get(r.counterpartyId) ?? []).filter((x) => x.contractId !== r.contractId)
  if (rest.length === 0) state.open.delete(r.counterpartyId)
  else state.open.set(r.counterpartyId, rest)
}

// Write off each open receivable whose limit passed before `at`, oldest
// limit first.
const writeOffBefore = (state: State, at: number) => {
  const due = sortWith<Receivable>(
    [ascend(dueOf), ascend((r) => r.contractId)],
    [...state.open.values()].flat().filter((r) => dueOf(r) < at)
  )
  due.forEach((r) => {
    removeOpen(state, r)
    state.entries.push(writeOffEntry(r))
  })
}

export type ReceivableInput = {
  group: Group
  contracts: readonly Contract[]
  donations: readonly Donation[]
  prices: Prices
  asOf: number
}

export type ReceivableResult = {
  entries: Entry[]
  open: Receivable[]
  // contract id → the journal row that settled it
  settledBy: Map<number, Donation>
}

const isPayment =
  (group: Group) =>
  (d: Donation): boolean =>
    d.amountCents > 0n && d.firstPartyId !== null && !inGroup(group, d.firstPartyId)

// The fold: contracts and donations in event order; entries out.
export const receivables = ({ group, contracts, donations, prices, asOf }: ReceivableInput): ReceivableResult => {
  const events: Event[] = sortWith<Event>(
    [ascend((e) => e.at), (a, b) => byKey(a.key, b.key)],
    [
      ...map(
        (c: Contract) => ({ at: completedAt(c) as number, key: `${SOURCE.contract}:${c.contractId}`, contract: c }),
        contracts.filter(isReceivable(group))
      ),
      ...map(
        (d: Donation) => ({ at: Date.parse(d.date), key: `${SOURCE.journal}:${donationSourceId(d)}`, donation: d }),
        donations.filter(isPayment(group))
      ),
    ]
  )
  const state = reduce(
    (s: State, e: Event) => {
      writeOffBefore(s, e.at)
      if (e.contract !== undefined) {
        const { entry, receivable } = openEntry(group, prices, e.contract)
        s.entries.push(entry)
        s.open.set(receivable.counterpartyId, [...(s.open.get(receivable.counterpartyId) ?? []), receivable])
        return s
      }
      const d = e.donation as Donation
      const r = pickReceivable(s.open.get(d.firstPartyId as number) ?? [], d.amountCents, e.at)
      if (r === null) return s
      removeOpen(s, r)
      s.entries.push(settleEntry(r, d))
      s.settled.set(r.contractId, { contractId: r.contractId, donation: d })
      return s
    },
    { open: new Map(), entries: [], settled: new Map() } as State,
    events
  )
  writeOffBefore(state, asOf)
  return {
    entries: state.entries,
    open: sortWith<Receivable>([ascend((r) => r.contractId)], [...state.open.values()].flat()),
    settledBy: new Map(map(([k, v]) => [Number(k), v.donation] as [number, Donation], [...state.settled.entries()])),
  }
}

// ── The Receivable check ─────────────────────────────────────────────────────
// For each counterparty: opened − settled − written off = open, to the cent.
// The three flows are read from the entries (the 1400 lines by memo); the
// open balance from the fold's state. They are two ways to the same number.

export type Flows = {
  opened: bigint
  settled: bigint
  writtenOff: bigint
  count: { opened: number; settled: number; writtenOff: number }
}

const emptyFlows = (): Flows => ({
  opened: 0n,
  settled: 0n,
  writtenOff: 0n,
  count: { opened: 0, settled: 0, writtenOff: 0 },
})

export const flowsByCounterparty = (entries: readonly Entry[]): Map<number, Flows> =>
  reduce(
    (acc: Map<number, Flows>, e: Entry) => {
      e.lines
        .filter((l) => l.account === ACCOUNT.receivable && l.counterpartyId !== null)
        .forEach((l) => {
          const f = acc.get(l.counterpartyId as number) ?? emptyFlows()
          if (e.memo === MEMO.settled) {
            f.settled += -l.amountCents
            f.count.settled += 1
          } else if (e.memo === MEMO.writtenOff) {
            f.writtenOff += -l.amountCents
            f.count.writtenOff += 1
          } else {
            f.opened += l.amountCents
            f.count.opened += 1
          }
          acc.set(l.counterpartyId as number, f)
        })
      return acc
    },
    new Map<number, Flows>(),
    entries
  )

export type ReceivableCheck = { ok: boolean; counterparties: number; failing: number }

export const receivableCheck = (entries: readonly Entry[], open: readonly Receivable[]): ReceivableCheck => {
  const flows = flowsByCounterparty(entries)
  const openBy = reduce(
    (acc: Map<number, bigint>, r: Receivable) =>
      acc.set(r.counterpartyId, (acc.get(r.counterpartyId) ?? 0n) + r.estimateCents),
    new Map<number, bigint>(),
    open
  )
  const ids = new Set([...flows.keys(), ...openBy.keys()])
  const failing = [...ids].filter((id) => {
    const f = flows.get(id) ?? emptyFlows()
    return f.opened - f.settled - f.writtenOff !== (openBy.get(id) ?? 0n)
  }).length
  return { ok: failing === 0, counterparties: ids.size, failing }
}

// The totals of the report: counts and cents of each flow, and the open
// balance.
export const totalsOf = (entries: readonly Entry[], open: readonly Receivable[]) => {
  const all = reduce(
    (acc: Flows, f: Flows) => ({
      opened: acc.opened + f.opened,
      settled: acc.settled + f.settled,
      writtenOff: acc.writtenOff + f.writtenOff,
      count: {
        opened: acc.count.opened + f.count.opened,
        settled: acc.count.settled + f.count.settled,
        writtenOff: acc.count.writtenOff + f.count.writtenOff,
      },
    }),
    emptyFlows(),
    values(Object.fromEntries(flowsByCounterparty(entries)))
  )
  const paid = reduce(
    (acc: bigint, e: Entry) =>
      acc +
      (e.memo === MEMO.settled
        ? e.lines.filter((l) => l.account === ACCOUNT.otherIncome).reduce((s, l) => s + l.amountCents, 0n)
        : 0n),
    0n,
    entries
  )
  return {
    ...all,
    paid,
    open: { count: open.length, cents: reduce((acc: bigint, r: Receivable) => acc + r.estimateCents, 0n, open) },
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

// A contract that can open a receivable once its status and items are known:
// the facts that do not need those two reads. The job asks for the status
// and the items of these only.
export const mayBeReceivable =
  (group: Group) =>
  (row: ContractDbRow): boolean =>
    isReceivable(group)(
      toContract(row, 'finished', [{ contract_id: row.contract_id, type_id: 0, quantity: 1, is_included: true }])
    )
