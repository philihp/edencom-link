// Sales net of fees (docs/ledger/stage-3.md, "On /market"): from the trades of
// the page and the JSON of ledger_sales() to the figures the page draws. Pure:
// no I/O.
//
// Rules:
// - The ledger read never changes the trade list. The page keeps its own
//   trades; this fold only adds a figure beside each market trade. So the
//   turnover with the flag on is the turnover with the flag off
//   (`parallelRun` lists each trade where the two reads do not agree).
// - A trade is found by its owner and its transaction_id. A character trade's
//   wallet_key is the registration uuid; a corporation trade's wallet_key is
//   `<corporation_id>:<division>`, and the page does not know the division.
// - A fee with basis `exact` is a fact. A fee with basis `shared` or `order`
//   is an estimate (`≈`). A fee with basis `none` is unknown (`—`), never 0.
// - Every sum is integer cents (src/ledger/money.ts), never a float sum.
// - A contract trade gets no figure (out of scope for stage 3).
import { filter, indexBy, map, propEq, reduce } from 'ramda'

import { toCents } from '../../ledger/money.ts'
import type { Side, Trade } from './trade.ts'

// ---------------------------------------------------------------------------
// The contract: the JSON of ledger_sales() as stage-3.md defines it.

export type LinkRule = 'sell_context' | 'buy_escrow' | 'buy_order_fill' | 'none'
export type TaxBasis = 'exact' | 'shared' | 'none'
export type FeeBasis = 'order' | 'none'

type Amount = number | string

export type SalesTrade = {
  wallet_key: string
  transaction_id: number | string
  side: Side
  date: string
  type_id: number
  quantity: number
  unit_price: Amount
  gross: Amount
  client_id: number
  location_id: number
  link_rule: LinkRule
  agrees: boolean | null
  sales_tax: Amount
  tax_basis: TaxBasis
  broker_fee: Amount
  fee_basis: FeeBasis
  net: Amount
}

export type SalesTotals = {
  trades: number
  linked: number
  no_journal_row: number
  unlinked: number
  disagree: number
  gross_sold: Amount
  gross_bought: Amount
  sales_tax: Amount
  broker_fee: Amount
  net_sold: Amount
}

export type Sales = {
  window: { from: string; to: string }
  scope: 'group' | 'wallet'
  truncated: boolean
  trades: SalesTrade[]
  totals: SalesTotals
  unallocated: { sales_tax: Amount; broker_fee: Amount }
}

// ---------------------------------------------------------------------------
// Parse. A value that is not the contract's shape is a fault: the page then
// says the fees are not available, and shows the trades as it does today.

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isText = (v: unknown): v is string => typeof v === 'string'
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0
const isId = (v: unknown): boolean => isCount(v) || (isText(v) && /^\d+$/.test(v))
const isAmount = (v: unknown): boolean => {
  try {
    return (typeof v === 'string' || typeof v === 'number') && toCents(v) !== null
  } catch {
    return false
  }
}
const oneOf =
  (values: readonly string[]) =>
  (v: unknown): boolean =>
    isText(v) && values.includes(v)
const DAY = /^\d{4}-\d{2}-\d{2}$/

const isSide = oneOf(['sell', 'buy'])
const isLinkRule = oneOf(['sell_context', 'buy_escrow', 'buy_order_fill', 'none'])
const isTaxBasis = oneOf(['exact', 'shared', 'none'])
const isFeeBasis = oneOf(['order', 'none'])

const isSalesTrade = (v: unknown): boolean =>
  isObject(v) &&
  isText(v.wallet_key) &&
  isId(v.transaction_id) &&
  isSide(v.side) &&
  isText(v.date) &&
  isAmount(v.gross) &&
  isLinkRule(v.link_rule) &&
  (v.agrees === null || typeof v.agrees === 'boolean') &&
  isAmount(v.sales_tax) &&
  isTaxBasis(v.tax_basis) &&
  isAmount(v.broker_fee) &&
  isFeeBasis(v.fee_basis) &&
  isAmount(v.net)

const isTotals = (v: unknown): boolean =>
  isObject(v) &&
  ['trades', 'linked', 'no_journal_row', 'unlinked', 'disagree'].every((k) => isCount(v[k])) &&
  ['gross_sold', 'gross_bought', 'sales_tax', 'broker_fee', 'net_sold'].every((k) => isAmount(v[k]))

// The JSON of ledger_sales(), or null when the value is not one.
export const parseSales = (v: unknown): Sales | null =>
  isObject(v) &&
  isObject(v.window) &&
  isText(v.window.from) &&
  DAY.test(v.window.from) &&
  isText(v.window.to) &&
  DAY.test(v.window.to) &&
  (v.scope === 'group' || v.scope === 'wallet') &&
  typeof v.truncated === 'boolean' &&
  Array.isArray(v.trades) &&
  v.trades.every(isSalesTrade) &&
  isTotals(v.totals) &&
  isObject(v.unallocated) &&
  isAmount(v.unallocated.sales_tax) &&
  isAmount(v.unallocated.broker_fee)
    ? (v as unknown as Sales)
    : null

// ---------------------------------------------------------------------------
// The key of a trade: the owner and the transaction_id.

// '<corporation_id>:<division>' is a corporation wallet; anything else is a
// registration uuid.
const ownerOfWallet = (walletKey: string): string => {
  const [head, division] = walletKey.split(':')
  return division === undefined ? `r:${walletKey}` : `c:${head}`
}

export const salesKey = (row: Pick<SalesTrade, 'wallet_key' | 'transaction_id'>): string =>
  `${ownerOfWallet(row.wallet_key)}:${String(row.transaction_id)}`

// The key of a page trade, or null for a contract (it has no ledger figure).
export const tradeKey = (t: Trade): string | null =>
  t.source !== 'market'
    ? null
    : t.registration_id !== null
      ? `r:${t.registration_id}:${t.transaction_id}`
      : t.corporation_id !== null
        ? `c:${t.corporation_id}:${t.transaction_id}`
        : null

// ---------------------------------------------------------------------------
// One trade's figures, in integer cents.

// A fee the page can show: its cents, or null when its basis is `none`; and
// whether it is an estimate.
export type Fee = { cents: number | null; estimate: boolean }

export type TradeNet = {
  side: Side
  grossCents: number
  // Always 'none' (null cents) on a buy: a buy pays no sales tax.
  salesTax: Fee
  brokerFee: Fee
  // Sell: gross − the known fees. Buy: gross + the known broker fee (the cost).
  // An estimate when a fee is an estimate or unknown.
  netCents: number
  netEstimate: boolean
  // The journal amount did not agree with quantity × unit price (I-8).
  disagrees: boolean
}

const cents = (v: Amount): number => Number(toCents(v) ?? 0n)

const taxOf = (row: SalesTrade): Fee =>
  row.side === 'buy' || row.tax_basis === 'none'
    ? { cents: null, estimate: false }
    : { cents: cents(row.sales_tax), estimate: row.tax_basis === 'shared' }

const brokerOf = (row: SalesTrade): Fee =>
  row.fee_basis === 'none' ? { cents: null, estimate: false } : { cents: cents(row.broker_fee), estimate: true }

const unsure = (fee: Fee): boolean => fee.cents === null || fee.estimate

export const tradeNet = (row: SalesTrade): TradeNet => {
  const salesTax = taxOf(row)
  const brokerFee = brokerOf(row)
  return {
    side: row.side,
    grossCents: cents(row.gross),
    salesTax,
    brokerFee,
    netCents: cents(row.net),
    netEstimate: unsure(brokerFee) || (row.side === 'sell' && unsure(salesTax)),
    disagrees: row.agrees === false,
  }
}

// The ledger figures of one page trade, or null: a contract, or a trade the
// ledger read does not have (outside its window, or past `truncated`).
export const netOf =
  (net: LedgerNet) =>
  (t: Trade): TradeNet | null => {
    const key = tradeKey(t)
    return key === null ? null : (net.byKey[key] ?? null)
  }

// ---------------------------------------------------------------------------
// Window totals for one side, over the page's own trades in the window.

export type NetTotals = {
  // The page's own turnover of market trades on this side, as today.
  grossCents: number
  // The sums of the fees that a trade takes. Each is an estimate when one of
  // its parts is.
  salesTaxCents: number
  salesTaxEstimate: boolean
  brokerFeeCents: number
  brokerFeeEstimate: boolean
  // Sell: gross − sales tax − broker fees. Buy: gross + broker fees.
  netCents: number
  // Market trades with no ledger figure, and those with a fee of basis `none`.
  missing: number
  unknownFee: number
}

const ZERO: NetTotals = {
  grossCents: 0,
  salesTaxCents: 0,
  salesTaxEstimate: false,
  brokerFeeCents: 0,
  brokerFeeEstimate: false,
  netCents: 0,
  missing: 0,
  unknownFee: 0,
}

const pageGrossCents = (t: Trade): number => Math.round(t.quantity * t.unit_price * 100)

const addFigure = (acc: NetTotals, t: Trade, n: TradeNet | null): NetTotals => {
  const gross = acc.grossCents + pageGrossCents(t)
  if (n === null) return { ...acc, grossCents: gross, missing: acc.missing + 1 }
  const tax = n.side === 'sell' ? n.salesTax : { cents: 0, estimate: false }
  return {
    ...acc,
    grossCents: gross,
    salesTaxCents: acc.salesTaxCents + (tax.cents ?? 0),
    salesTaxEstimate: acc.salesTaxEstimate || unsure(tax),
    brokerFeeCents: acc.brokerFeeCents + (n.brokerFee.cents ?? 0),
    brokerFeeEstimate: acc.brokerFeeEstimate || unsure(n.brokerFee),
    unknownFee: acc.unknownFee + (tax.cents === null || n.brokerFee.cents === null ? 1 : 0),
  }
}

const withNet =
  (side: Side) =>
  (t: NetTotals): NetTotals => ({
    ...t,
    netCents: side === 'sell' ? t.grossCents - t.salesTaxCents - t.brokerFeeCents : t.grossCents + t.brokerFeeCents,
  })

// The window totals of one side: `trades` are the page's trades in the window.
export const netTotals =
  (net: LedgerNet, side: Side) =>
  (trades: Trade[]): NetTotals => {
    const figureOf = netOf(net)
    const market = filter((t: Trade) => t.source === 'market' && t.side === side, trades)
    return withNet(side)(reduce((acc: NetTotals, t: Trade) => addFigure(acc, t, figureOf(t)), ZERO, market))
  }

// ---------------------------------------------------------------------------
// The parallel run: the page's turnover against the ledger's, trade by trade.

export type Difference =
  | { kind: 'not_in_ledger'; key: string; pageCents: number }
  | { kind: 'not_on_page'; key: string; ledgerCents: number }
  | { kind: 'gross'; key: string; pageCents: number; ledgerCents: number }

export type ParallelRun = {
  pageCents: number
  ledgerCents: number
  differences: Difference[]
}

// `trades` are the page's market trades and `rows` the ledger's, both over the
// same span. The two turnovers are equal exactly when `differences` is empty.
export const parallelRun = (trades: Trade[], rows: SalesTrade[]): ParallelRun => {
  const market = filter(propEq('market', 'source'), trades) as Trade[]
  const page = new Map(market.map((t) => [tradeKey(t) as string, pageGrossCents(t)]))
  const ledger = new Map(rows.map((r) => [salesKey(r), cents(r.gross)]))
  const sum = (m: Map<string, number>) => reduce((a: number, v: number) => a + v, 0, [...m.values()])
  const fromPage = [...page].flatMap(([key, pageCents]): Difference[] => {
    const ledgerCents = ledger.get(key)
    return ledgerCents === undefined
      ? [{ kind: 'not_in_ledger', key, pageCents }]
      : ledgerCents === pageCents
        ? []
        : [{ kind: 'gross', key, pageCents, ledgerCents }]
  })
  const fromLedger = [...ledger].flatMap(([key, ledgerCents]): Difference[] =>
    page.has(key) ? [] : [{ kind: 'not_on_page', key, ledgerCents }]
  )
  return { pageCents: sum(page), ledgerCents: sum(ledger), differences: [...fromPage, ...fromLedger] }
}

// ---------------------------------------------------------------------------
// What the server hands the page.

export type LedgerNet = {
  window: { from: string; to: string }
  truncated: boolean
  // Each ledger trade's figures, by `salesKey`.
  byKey: Record<string, TradeNet>
  // The fees of the read window that no trade takes. The broker fee can be
  // below zero: a trade takes the fee of its order also when the order was
  // placed before the window (thread A's lab, docs/ledger/stage-3.md).
  unallocated: { salesTaxCents: number; brokerFeeCents: number }
  // The parallel run over the read window, or null when the ledger list is
  // truncated (it then does not hold every trade of the window).
  parallel: { pageCents: number; ledgerCents: number; differences: number } | null
}

// The window [from, to) in UTC days, as a test on a trade's date.
const inDays =
  (window: { from: string; to: string }) =>
  (t: Trade): boolean =>
    Date.parse(t.date) >= Date.parse(`${window.from}T00:00:00Z`) &&
    Date.parse(t.date) < Date.parse(`${window.to}T00:00:00Z`)

// `trades` are all the page's trades; the parallel run takes those in the read
// window.
export const ledgerNet = (sales: Sales, trades: Trade[]): LedgerNet => {
  const run = sales.truncated ? null : parallelRun(filter(inDays(sales.window), trades), sales.trades)
  return {
    window: sales.window,
    truncated: sales.truncated,
    byKey: map(tradeNet, indexBy(salesKey, sales.trades)) as Record<string, TradeNet>,
    unallocated: {
      salesTaxCents: cents(sales.unallocated.sales_tax),
      brokerFeeCents: cents(sales.unallocated.broker_fee),
    },
    parallel:
      run === null
        ? null
        : { pageCents: run.pageCents, ledgerCents: run.ledgerCents, differences: run.differences.length },
  }
}

// Cents to ISK, for the formatters of src/app/isk.ts.
export const isk = (c: number): number => c / 100
