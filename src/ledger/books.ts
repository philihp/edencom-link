// The stored run on /ledger (docs/ledger/stage-5.md): the customer deposits
// still held and the advance sales, folded from the run rows of ledger_books.
// Pure; tested.
//
// A run line is debit-positive: a deposit credits 2200 (negative), a release
// or an advance sale debits it (positive). So the ISK still held for a
// counterparty is minus the sum of its 2200 lines. An advance sale credits
// 4100, so its revenue is minus the sum of its 4100 lines.
import { ascend, descend, groupBy, map, pipe, prop, reduce, sortWith, toPairs } from 'ramda'

import { toCents } from './money.ts'

export const DEPOSITS = '2200'
export const CONTRACT_SALES = '4100'
export const ADVANCE_SALE = 'paid_in_advance'
export const DEPOSIT = 'deposit'

export type BookRow = {
  run_id: number | string | null
  account_code: string
  amount: number | string
  date: string
  kind: string
  source_id: string
  counterparty_id: number | string | null
}

export type HeldDeposit = { counterpartyId: string; heldCents: bigint; lastPaid: string; payments: number }
export type AdvanceSale = { contractId: string; date: string; counterpartyId: string | null; revenueCents: bigint }

export type Books = {
  runId: string | null
  held: HeldDeposit[]
  heldCents: bigint
  advanceSales: AdvanceSale[]
}

const cents = (r: BookRow): bigint => toCents(r.amount) ?? 0n
const sumCents = (rows: readonly BookRow[]): bigint => reduce((a: bigint, r: BookRow) => a + cents(r), 0n, rows)
const latest = (rows: readonly BookRow[]): string =>
  reduce((a: string, r: BookRow) => (r.date > a ? r.date : a), '', rows)

const heldOf: (rows: readonly BookRow[]) => HeldDeposit[] = pipe(
  (rows: readonly BookRow[]) => rows.filter((r) => r.account_code === DEPOSITS && r.counterparty_id != null),
  groupBy((r: BookRow) => String(r.counterparty_id)),
  toPairs,
  map(([counterpartyId, rows]) => {
    const deposits = (rows ?? []).filter((r) => r.kind === DEPOSIT)
    return {
      counterpartyId,
      heldCents: -sumCents(rows ?? []),
      lastPaid: latest(deposits),
      payments: deposits.length,
    }
  }),
  (xs: HeldDeposit[]) => xs.filter((d) => d.heldCents > 0n),
  sortWith<HeldDeposit>([descend((d) => d.heldCents), ascend(prop('counterpartyId'))])
)

// source_id is `<source kind>:<id>`; an advance sale's source is its contract.
const contractIdOf = (sourceId: string): string => sourceId.slice(sourceId.indexOf(':') + 1)

const advanceSalesOf: (rows: readonly BookRow[]) => AdvanceSale[] = pipe(
  (rows: readonly BookRow[]) => rows.filter((r) => r.kind === ADVANCE_SALE && r.account_code === CONTRACT_SALES),
  groupBy((r: BookRow) => r.source_id),
  toPairs,
  map(([sourceId, rows]) => ({
    contractId: contractIdOf(sourceId),
    date: latest(rows ?? []),
    counterpartyId: (rows ?? [])[0]?.counterparty_id != null ? String((rows ?? [])[0].counterparty_id) : null,
    revenueCents: -sumCents(rows ?? []),
  })),
  sortWith<AdvanceSale>([descend(prop('date')), ascend(prop('contractId'))])
)

export const booksOf = (rows: readonly BookRow[]): Books => {
  const held = heldOf(rows)
  const run = rows.find((r) => r.run_id != null)
  return {
    runId: run ? String(run.run_id) : null,
    held,
    heldCents: reduce((a: bigint, d: HeldDeposit) => a + d.heldCents, 0n, held),
    advanceSales: advanceSalesOf(rows),
  }
}
