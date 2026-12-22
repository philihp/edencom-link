// The ledger part of MCP wallet_summary: the group's cash statement
// (ledger_cash_statement(), docs/ledger/stage-2.md "The statement") folded
// over the whole window into one line for each account. Pure; tested.
//
// The statement gives the other line of each journal row, where income is
// negative (debit is positive). This fold gives the cash effect instead, so
// that income is positive and an expense negative, as the rest of
// wallet_summary reads.
import { ascend, chain, descend, groupBy, map, pipe, prop, reduce, sortWith, toPairs, values } from 'ramda'

import { formatCents, toCents } from './money.ts'
import type { NotProvenReason, Statement, StatementLine, StatementMonth } from './statement.ts'

export type ChartAccount = { code: string; name: string; kind: string }

export type AccountTotal = {
  account_code: string
  account: string
  kind: string
  net_isk: number
  entries: number
}

export type LedgerWalletSummary = {
  window: { from: string; to: string }
  by_account: AccountTotal[]
  net_isk: number
  internal_transfers_left_out: { entries: number; isk: number }
  suspense_isk: number
  proven: boolean
  not_proven: { month: string; reasons: NotProvenReason[] }[]
}

const cents = (v: string): bigint => toCents(v) ?? 0n
const isk = (c: bigint): number => Number(formatCents(c))
const sumCents = (xs: readonly bigint[]): bigint => reduce((a: bigint, b: bigint) => a + b, 0n, xs)

type Total = { code: string; cents: bigint; entries: number }

const accountTotals: (months: readonly StatementMonth[]) => Total[] = pipe(
  chain((m: StatementMonth) => m.lines),
  groupBy((l: StatementLine) => l.account_code),
  toPairs,
  map(([code, lines]): Total => ({
    code,
    // The cash effect is the opposite of the other line.
    cents: -sumCents((lines ?? []).map((l) => cents(l.amount))),
    entries: reduce((a: number, l: StatementLine) => a + l.rows, 0, lines ?? []),
  }))
)

const absCents = (t: Total): bigint => (t.cents < 0n ? -t.cents : t.cents)

export const ledgerWalletSummary = (statement: Statement, chart: readonly ChartAccount[]): LedgerWalletSummary => {
  const named = new Map(chart.map((a) => [a.code, a]))
  const totals = sortWith<Total>([descend((t) => absCents(t)), ascend(prop('code'))])(accountTotals(statement.months))
  const sumOf = (pick: (m: StatementMonth) => string) => sumCents(statement.months.map((m) => cents(pick(m))))
  const notProven = statement.months.filter((m) => !m.proven)
  return {
    window: statement.window,
    by_account: totals.map((t) => ({
      account_code: t.code,
      account: named.get(t.code)?.name ?? t.code,
      kind: named.get(t.code)?.kind ?? 'unknown',
      net_isk: isk(t.cents),
      entries: t.entries,
    })),
    net_isk: isk(sumCents(totals.map((t) => t.cents))),
    internal_transfers_left_out: {
      entries: reduce((a: number, m: StatementMonth) => a + m.internal_rows, 0, statement.months),
      isk: isk(sumOf((m) => m.internal_isk)),
    },
    suspense_isk: isk(sumOf((m) => m.suspense_isk)),
    proven: notProven.length === 0,
    not_proven: notProven.map((m) => ({ month: m.month, reasons: m.not_proven })),
  }
}

// The window of the summary: the trailing `days` UTC days, today included.
// p_to is excluded, so it is tomorrow. At most 366 days (the RPC's limit);
// wallet_summary takes at most 365.
const DAY_MS = 24 * 60 * 60 * 1000
const utcDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10)
export const dayWindow = (now: Date, days: number): { from: string; to: string } => ({
  from: utcDay(now.getTime() - (days - 1) * DAY_MS),
  to: utcDay(now.getTime() + DAY_MS),
})

// The newest balance of each corporation division, from one newest row read
// per division. Rows with no balance are left out.
export type DivisionBalanceRow = {
  corporation_id: number | string
  division: number | string
  balance: number | string | null
  date: string
}
export const newestPerDivision = (rows: readonly (DivisionBalanceRow | null)[]): DivisionBalanceRow[] =>
  pipe(
    (xs: readonly (DivisionBalanceRow | null)[]) =>
      xs.filter((r): r is DivisionBalanceRow => r != null && r.balance != null),
    groupBy((r: DivisionBalanceRow) => `${r.corporation_id}:${r.division}`),
    values,
    map((group) => sortWith<DivisionBalanceRow>([descend(prop('date'))])(group ?? [])[0]),
    (xs) => xs.filter((r): r is DivisionBalanceRow => r != null)
  )(rows)
