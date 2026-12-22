// The day totals of /structure/revenue, with the ledger's group view
// (docs/ledger/stage-2.md): facility tax that a character or a corporation of
// the reader's own group paid is a transfer inside the group, not revenue.
// Pure; tested.
import { reduce } from 'ramda'

import { REF_TYPES } from '../../../ledger/chart.ts'

export type TaxEntry = {
  amount: number | string | null
  first_party_id: number | string | null
}

export type GroupRow = {
  character_id: number | string | null
  corporation_id: number | string | null
}

export type DaySplit = {
  // Tax from outside the group: the revenue.
  fromOthers: number
  // Tax that the group's own characters and corporations paid. Undefined
  // when the reader's group is not known (the ledger gate is shut).
  fromGroup: number | undefined
  // Tax our corporation paid for its own jobs (negative).
  paidToSelf: number
}

// The ledger counts a row as internal only for a transfer ref_type.
const TAX_IS_TRANSFER = REF_TYPES.some((r) => r.refType === 'industry_job_tax' && r.transfer)

// The parties of the group: every character id and corporation id in it.
export const groupParties = (rows: readonly GroupRow[]): Set<string> =>
  new Set(rows.flatMap((r) => [r.character_id, r.corporation_id].filter((id) => id != null).map((id) => String(id))))

export const isFromGroup = (entry: TaxEntry, parties: ReadonlySet<string> | undefined): boolean =>
  parties !== undefined &&
  TAX_IS_TRANSFER &&
  Number(entry.amount ?? 0) > 0 &&
  entry.first_party_id != null &&
  parties.has(String(entry.first_party_id))

// A positive entry is tax that arrived; a negative one is tax our own
// corporation paid (see the page). With the group, an arrival from the group
// is split off the revenue.
export const daySplit = (entries: readonly TaxEntry[], parties: ReadonlySet<string> | undefined): DaySplit =>
  reduce(
    (acc: DaySplit, e: TaxEntry): DaySplit => {
      const amount = Number(e.amount ?? 0)
      if (amount < 0) return { ...acc, paidToSelf: acc.paidToSelf + amount }
      return isFromGroup(e, parties)
        ? { ...acc, fromGroup: (acc.fromGroup ?? 0) + amount }
        : { ...acc, fromOthers: acc.fromOthers + amount }
    },
    { fromOthers: 0, fromGroup: parties === undefined ? undefined : 0, paidToSelf: 0 },
    entries
  )
