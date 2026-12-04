// The parallel run of ledger stage 5 (docs/ledger/stage-5.md "Parallel run
// with payments.ts"). Pure: for each zero-price contract, the deposit that
// the contract-sale rule matched it with (the oldest one it took, and the
// total it took), beside the journal row that /market's time-window match
// (src/app/market/payments.ts) found. The report gives counts and ISK only.
//
// A journal row is named by its wallet in the form of payments.ts
// ('character:<EVE id>' or 'corporation:<id>') and its entry id, so that the
// two rules name it the same way.
import { reduce } from 'ramda'

export type Match = { wallet: string; entryId: number; amountCents: bigint }

export type Outcome = 'same' | 'different' | 'rule_only' | 'payments_only'

export type ContractMatches = {
  contractId: number
  estimateCents: bigint
  rule: Match | null
  payments: Match | null
}

export const outcomeOf = (m: ContractMatches): Outcome | null => {
  if (m.rule === null && m.payments === null) return null
  if (m.rule === null) return 'payments_only'
  if (m.payments === null) return 'rule_only'
  return m.rule.wallet === m.payments.wallet && m.rule.entryId === m.payments.entryId ? 'same' : 'different'
}

export type OutcomeTotals = {
  count: number
  estimateCents: bigint
  rulePaidCents: bigint
  paymentsPaidCents: bigint
}

const empty = (): OutcomeTotals => ({ count: 0, estimateCents: 0n, rulePaidCents: 0n, paymentsPaidCents: 0n })

// Counts and cents for each outcome, and for the contracts neither rule
// matched ('none').
export const compare = (rows: readonly ContractMatches[]): Record<Outcome | 'none', OutcomeTotals> =>
  reduce(
    (acc: Record<Outcome | 'none', OutcomeTotals>, m: ContractMatches) => {
      const t = acc[outcomeOf(m) ?? 'none']
      t.count += 1
      t.estimateCents += m.estimateCents
      t.rulePaidCents += m.rule?.amountCents ?? 0n
      t.paymentsPaidCents += m.payments?.amountCents ?? 0n
      return acc
    },
    { same: empty(), different: empty(), rule_only: empty(), payments_only: empty(), none: empty() },
    rows
  )
