// The build of a stored ledger run (docs/ledger/stage-5.md "The build";
// docs/ledger/plan.md layer 4). Pure: a rule (src/ledger/receivable.ts) gives
// the entries of one group; this module puts them in their order, numbers
// them, checks them and gives the checksum. The job (src/jobs/ledgerBuild.js)
// and the lab (src/ledger/labStage5.ts) do the reads and the writes.
//
// Rules:
// - Money is integer cents (src/ledger/money.ts), as BigInt.
// - The order is the event time, then the source key (`<kind>:<id>`), so the
//   same events give the same entry ids in each build (I-6).
// - Each entry sums to zero (I-4). The database refuses one that does not
//   (the trigger ledger_line_balanced); `unbalanced` finds it before a write.
// - The checksum is sha256 of the canonical lines. The database function
//   ledger_run_checksum() makes the same text from the stored rows, so a run
//   whose stored rows differ from the computed rows fails its check.
// - The row budget (I-14) counts entries and lines. A build above it writes
//   nothing.
import { createHash } from 'node:crypto'

import { addIndex, ascend, chain, groupBy, join, map, reduce, sortWith, sum, toPairs } from 'ramda'

export type Line = {
  account: string
  amountCents: bigint
  registrationId: string | null
  corporationId: number | null
  counterpartyId: number | null
  typeId: number | null
  units: bigint | null
}

// An entry as a rule gives it: no id yet.
export type Entry = {
  eventAt: number
  sourceKind: string
  sourceId: string
  estimated: boolean
  memo: string
  lines: Line[]
}

export type NumberedLine = Line & { entryId: number; lineNo: number }
export type NumberedEntry = Omit<Entry, 'lines'> & { entryId: number; lines: NumberedLine[] }

export const sourceKey = (e: Pick<Entry, 'sourceKind' | 'sourceId'>): string => `${e.sourceKind}:${e.sourceId}`

// Code-point order, not locale order: the same in each runtime.
const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

export const inEntryOrder = (entries: readonly Entry[]): Entry[] =>
  sortWith<Entry>([ascend((e) => e.eventAt), (a, b) => byText(sourceKey(a), sourceKey(b))], [...entries])

const mapIndexed = addIndex<any, any>(map)

// Entry ids from 1 in entry order; line numbers from 1 in each entry.
export const numberEntries = (entries: readonly Entry[]): NumberedEntry[] =>
  mapIndexed(
    (e: Entry, i: number) => ({
      ...e,
      entryId: i + 1,
      lines: mapIndexed((l: Line, j: number) => ({ ...l, entryId: i + 1, lineNo: j + 1 }), e.lines),
    }),
    inEntryOrder(entries)
  ) as NumberedEntry[]

const cents = (lines: readonly Line[]): bigint => reduce((acc: bigint, l: Line) => acc + l.amountCents, 0n, lines)

// I-4: the entries whose lines do not sum to zero, or that have fewer than
// two lines.
export const unbalanced = (entries: readonly Entry[]): Entry[] =>
  entries.filter((e) => e.lines.length < 2 || cents(e.lines) !== 0n)

const text = (v: string | number | bigint | null): string => (v === null ? '' : String(v))

// One line of the checksum text. ledger_run_checksum() in the migration gives
// the same text: keep the two in step.
export const canonicalLine = (e: NumberedEntry, l: NumberedLine): string =>
  join('|', [
    String(e.entryId),
    String(e.eventAt),
    e.sourceKind,
    e.sourceId,
    e.estimated ? '1' : '0',
    e.memo,
    String(l.lineNo),
    l.account,
    String(l.amountCents),
    text(l.registrationId),
    text(l.corporationId),
    text(l.counterpartyId),
    text(l.typeId),
    text(l.units),
  ])

export const checksum = (entries: readonly NumberedEntry[]): string =>
  createHash('sha256')
    .update(
      join(
        '\n',
        chain((e) => map((l) => canonicalLine(e, l), e.lines), entries)
      ),
      'utf8'
    )
    .digest('hex')

// The sum of each account over all lines, in cents. I-12 for a run: the sum
// of all accounts is zero.
export const trialBalance = (entries: readonly Entry[]): Record<string, bigint> =>
  reduce(
    (acc: Record<string, bigint>, l: Line) => {
      acc[l.account] = (acc[l.account] ?? 0n) + l.amountCents
      return acc
    },
    {},
    chain((e) => e.lines, entries)
  )

export const equationHolds = (balance: Record<string, bigint>): boolean =>
  reduce((acc: bigint, [, v]: [string, bigint]) => acc + v, 0n, toPairs(balance)) === 0n

export type Counts = { entries: number; lines: number; rows: number }

export const countsOf = (entries: readonly Entry[]): Counts => {
  const lines = sum(map((e: Entry) => e.lines.length, entries))
  return { entries: entries.length, lines, rows: entries.length + lines }
}

// I-14: a build writes only when all its rows fit the budget.
export const fitsBudget = (counts: Counts, budget: number): boolean => counts.rows <= budget

// The entries of each memo code, with their count, for the report.
export const memoCounts = (entries: readonly Entry[]): Record<string, number> =>
  map((es: Entry[]) => es.length, groupBy((e: Entry) => e.memo, [...entries]) as Record<string, Entry[]>)

// Batches of whole entries for the write: an entry and its lines go in the
// same batch, so that the deferred balance check of each request passes. A
// batch holds at most `maxLines` lines, or one entry when one entry has more.
export const batchesOf = (entries: readonly NumberedEntry[], maxLines: number): NumberedEntry[][] =>
  reduce(
    (acc: NumberedEntry[][], e: NumberedEntry) => {
      const current = acc[acc.length - 1]
      const used = current === undefined ? 0 : sum(map((x: NumberedEntry) => x.lines.length, current))
      if (current === undefined || (current.length > 0 && used + e.lines.length > maxLines)) acc.push([e])
      else current.push(e)
      return acc
    },
    [],
    entries
  )

// The rows of the two tables, as the database columns name them.
export const entryRow = (runId: number, e: NumberedEntry) => ({
  run_id: runId,
  entry_id: e.entryId,
  event_at: new Date(e.eventAt).toISOString(),
  source_kind: e.sourceKind,
  source_id: e.sourceId,
  estimated: e.estimated,
  memo: e.memo,
})

// amount_cents and units are strings: a bigint does not go into JSON, and
// Postgres reads a bigint from a JSON string.
export const lineRow = (runId: number, l: NumberedLine) => ({
  run_id: runId,
  entry_id: l.entryId,
  line_no: l.lineNo,
  account_code: l.account,
  amount_cents: String(l.amountCents),
  registration_id: l.registrationId,
  corporation_id: l.corporationId,
  counterparty_id: l.counterpartyId,
  type_id: l.typeId,
  units: l.units === null ? null : String(l.units),
})

export type Built = {
  entries: NumberedEntry[]
  counts: Counts
  checksum: string
  balance: Record<string, bigint>
  unbalanced: number
  equation: boolean
  memos: Record<string, number>
}

// The whole build of a list of entries, before any write.
export const build = (entries: readonly Entry[]): Built => {
  const numbered = numberEntries(entries)
  const balance = trialBalance(numbered)
  return {
    entries: numbered,
    counts: countsOf(numbered),
    checksum: checksum(numbered),
    balance,
    unbalanced: unbalanced(numbered).length,
    equation: equationHolds(balance),
    memos: memoCounts(numbered),
  }
}
