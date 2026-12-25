// The parallel run of ledger stage 5 in production (docs/ledger/stage-5.md
// "Parallel run with payments.ts"): for each zero-price contract of the
// group, the deposit the contract-sale rule took beside the journal row that
// /market's time-window match (src/app/market/payments.ts) found, and the
// list of contracts where the two do not agree. The lab did the same over a
// lab copy (src/ledger/labStage5.ts); the build job gives it from the rows it
// reads, so gate 5 can be judged on production. Pure; tested.
import { map } from 'ramda'

import { accountParties, type ContractTradeRow } from '../app/market/contracts.ts'
import type { Donation as PaymentDonation } from '../app/market/payments.ts'
import { characterWallet, corporationWallet, giftWallet, isGift, matchPayments } from '../app/market/payments.ts'
import { toCents } from './money.ts'
import { compare, type ContractMatches, type Outcome, outcomeOf, type OutcomeTotals } from './parallelRun.ts'
import type { Contract, Donation, Gift } from './receivable.ts'

type Num = number | string

export type GroupRow = { registration_id: string | null; character_id: Num | null; corporation_id: Num | null }

export type RuleResult = {
  takenBy: ReadonlyMap<number, readonly Donation[]>
  gifts: readonly Gift[]
  paymentNotFound: readonly Gift[]
}

export type Disagreement = {
  contractId: number
  outcome: Exclude<Outcome, 'same'>
  rule: string | null
  payments: string | null
}

export type ParallelReport = {
  totals: Record<Outcome | 'none', OutcomeTotals>
  disagreements: Disagreement[]
}

// The build's contract in the shape /market reads.
const tradeRow = (c: Contract): ContractTradeRow =>
  ({
    owner: { kind: 'character', registrationId: '' },
    contract_id: c.contractId,
    type: c.type,
    status: c.status,
    for_corporation: c.forCorporation,
    issuer_id: c.issuerId,
    issuer_corporation_id: c.issuerCorporationId,
    acceptor_id: c.acceptorId,
    price: c.price,
    reward: c.reward,
    title: null,
    start_location_id: null,
    date_accepted: c.dateAccepted,
    date_completed: c.dateCompleted,
    seen_at: '',
  }) as unknown as ContractTradeRow

const entryName = (m: { wallet: string; entryId: number } | null): string | null =>
  m === null ? null : `${m.wallet}#${m.entryId}`

export const parallelReport = ({
  groupRows,
  contracts,
  donations,
  result,
}: {
  groupRows: readonly GroupRow[]
  contracts: readonly Contract[]
  donations: readonly Donation[]
  result: RuleResult
}): ParallelReport => {
  const characterIds = groupRows.flatMap((r) => (r.character_id == null ? [] : [String(r.character_id)]))
  const corporationIds = groupRows.flatMap((r) => (r.corporation_id == null ? [] : [String(r.corporation_id)]))
  const ours = { characterIds: new Set(characterIds), corporationIds: new Set(corporationIds) }
  const parties = accountParties(characterIds, corporationIds)
  const characterOf = new Map(
    groupRows.flatMap((r) =>
      r.registration_id == null || r.character_id == null ? [] : [[r.registration_id, r.character_id] as const]
    )
  )
  const characterIdOf = (registrationId: string) => characterOf.get(registrationId) ?? undefined

  // The wallet of a journal row, named as payments.ts names it.
  const walletOf = (d: Donation): string =>
    d.wallet.registrationId !== null
      ? characterWallet(characterIdOf(d.wallet.registrationId) ?? 0)
      : corporationWallet(d.wallet.corporationId)

  // payments.ts on the same contracts and journal rows.
  const gifts = contracts.map(tradeRow).filter(isGift(ours, parties))
  const paymentDonations: PaymentDonation[] = donations.map((d) => ({
    wallet: walletOf(d),
    entry_id: d.entryId,
    date: d.date,
    amount: Number(d.amountCents) / 100,
    first_party_id: d.firstPartyId ?? 0,
  }))
  const payments = matchPayments(gifts, paymentDonations)
  const giftById = new Map(map((g) => [Number(g.contract_id), g] as const, gifts))

  // The rule: what it took, and the estimate of what it did not post.
  const estimateOf = new Map<number, bigint>(
    map((g) => [g.contractId, g.estimateCents] as [number, bigint], [...result.gifts, ...result.paymentNotFound])
  )
  const contractIds = [...new Set([...estimateOf.keys(), ...result.takenBy.keys(), ...giftById.keys()])].sort(
    (a, b) => a - b
  )

  const rows: ContractMatches[] = contractIds.map((id) => {
    const taken = result.takenBy.get(id)
    const paid = payments.get(String(id))
    const gift = giftById.get(id)
    const rulePaid = taken === undefined ? 0n : taken.reduce((sum, d) => sum + d.amountCents, 0n)
    return {
      contractId: id,
      // An advance sale posts what was paid; the others carry the Jita estimate.
      estimateCents: estimateOf.get(id) ?? rulePaid,
      rule:
        taken === undefined || taken.length === 0
          ? null
          : { wallet: walletOf(taken[0]), entryId: taken[0].entryId, amountCents: rulePaid },
      payments:
        paid === undefined || gift === undefined
          ? null
          : { wallet: giftWallet(gift) ?? '', entryId: paid.entry_id, amountCents: toCents(paid.amount) ?? 0n },
    }
  })

  const disagreements = rows.flatMap((m): Disagreement[] => {
    const outcome = outcomeOf(m)
    return outcome === null || outcome === 'same'
      ? []
      : [{ contractId: m.contractId, outcome, rule: entryName(m.rule), payments: entryName(m.payments) }]
  })
  return { totals: compare(rows), disagreements }
}
