// The inventory replay of ledger stage 4 (docs/ledger/stage-4.md "The
// replay"). Lab only: no page, job or table reads it.
//
// Events in, in event-time order; pools of units and cost out, for one of two
// methods:
//
//   fifo     the pool of a type is a list of lots (units, cost, quality). A
//            unit that goes out takes the oldest lot.
//   average  the pool of a type is one count of units and one cost. A unit
//            that comes in changes the average; a unit that goes out takes it.
//
// The pool is for the group: a move between two wallets of the group is no
// event, so the caller gives no event for it.
//
// Money is integer cents (src/ledger/money.ts). When k of the n units of a lot
// (or of an average pool) with cost C go out, they take round(C × k / n)
// cents and the lot keeps the rest, so no cent is made or lost (the Money
// check). A unit that goes out of an empty pool has an UNKNOWN cost: it is
// counted, it takes no cent, and the pool never goes below zero (the Units
// check).
//
// Each unit carries a quality: the share of it whose cost is `known` (from
// the record, or own production at its recorded cost), `estimate` (opening
// stock at the Jita split) or `unknown`. The quality of a job's output is
// that of its inputs, weighted by their Jita value at the install hour.
// Quality is a share for the report, never money, so it is a float.
//
// Way C (docs/ledger/stage-4.md "Way C"): the replay can take a `fill`
// lookup. When units go out of an empty pool and the lookup gives a price for
// the type, those units first go into the pool at that price (the Jita split
// at the time they were found), with the quality `estimate`, and then go out
// at that cost. The lot also carries the estimated cost by the class of the
// type that was filled (`parts`), so that the cost of a job's output and of a
// sale can say how much of it is an estimate and of which class. The lookup
// must be pure (a table read); then the replay is pure too.
//
// Pure: the same events give the same result and the same checksum (I-6).
// The state inside one run is mutated in place (the accepted exception of
// CLAUDE.md for large accumulators); nothing outside the call sees it.
import { createHash } from 'node:crypto'

import { ascend, keys, map, reduce, sortBy, sortWith, toPairs, until } from 'ramda'

export type Method = 'fifo' | 'average'

// The order of sources inside one second (docs/ledger/stage-4.md: "two events
// with the same time are put in order by source and id").
export const SOURCES = ['opening', 'mining', 'market', 'contract', 'job'] as const
export type Source = (typeof SOURCES)[number]

// record: the cost is in the record. own: own production at its recorded
// cost (zero for mining). estimate: opening stock at the Jita split.
export type Basis = 'record' | 'own' | 'estimate'

export type InEvent = {
  kind: 'in'
  source: Source
  id: string
  at: number
  typeId: number
  units: number
  cost: bigint
  basis: Basis
}

// sell: a sale (market or contract), with its revenue and its revenue net of
// fees. give: out with no ISK (a contract at zero price to an outsider).
export type OutEvent = {
  kind: 'out'
  source: Source
  id: string
  at: number
  typeId: number
  units: number
  reason: 'sell' | 'give'
  revenue: bigint
  net: bigint
}

// A job takes its inputs when it is installed, and delivers its output later.
// `weight` is the Jita split of one input unit at the install hour (null when
// the market has no price); it weights the quality of the output.
export type JobInput = { typeId: number; units: number; weight: number | null }
export type ConsumeEvent = { kind: 'consume'; source: 'job'; id: string; at: number; job: string; inputs: JobInput[] }
export type ProduceEvent = {
  kind: 'produce'
  source: 'job'
  id: string
  at: number
  job: string
  typeId: number
  units: number
  fee: bigint
}

export type ReplayEvent = InEvent | OutEvent | ConsumeEvent | ProduceEvent

export type Quality = { known: number; estimate: number; unknown: number }

// Way C: the class of a filled type, and the estimated cost (cents, a float)
// of each class inside a lot, a job or a sale.
export const ORIGIN_CLASSES = ['mineral', 'raw', 'other'] as const
export type OriginClass = (typeof ORIGIN_CLASSES)[number]
// `opening` is the estimated cost of opening stock (an `estimate` in event).
export type Parts = { opening: number; mineral: number; raw: number; other: number }
const NO_PARTS: Parts = { opening: 0, mineral: 0, raw: 0, other: 0 }
const addParts = (a: Parts, b: Parts): Parts => ({
  opening: a.opening + b.opening,
  mineral: a.mineral + b.mineral,
  raw: a.raw + b.raw,
  other: a.other + b.other,
})
const scaleParts = (p: Parts, f: number): Parts => ({
  opening: p.opening * f,
  mineral: p.mineral * f,
  raw: p.raw * f,
  other: p.other * f,
})

// The way C lookup: the Jita split (ISK a unit) of units of a type that went
// out of an empty pool at `at`, the class of the type, and the rule that set
// the time found. Null: no price, the units stay unknown.
export type Filled = { price: number; cls: OriginClass; rule: string }
export type Fill = (typeId: number, at: number) => Filled | null

type Lot = { units: number; cost: bigint; quality: Quality; parts: Parts }

// What went out in one take: the cost and the units of each quality.
type Taken = { cost: bigint; known: number; estimate: number; unknown: number; parts: Parts; slices: number }

export type Sale = {
  id: string
  at: number
  typeId: number
  units: number
  reason: 'sell' | 'give'
  revenue: bigint
  net: bigint
  cost: bigint
  known: number
  estimate: number
  unknown: number
  // Way C: the estimated cost (cents, a float) inside `cost`, by class.
  parts: Parts
}

export type TypeTotals = {
  unitsIn: number
  unitsOut: number
  // Units that went out of an empty pool (unknown cost, no cent).
  unitsUnsourced: number
  // Those units at their Jita value (a job input) or their sale price (a
  // sale), in ISK: where the unknown cost starts. A float, for the report.
  unsourcedValue: number
  // Way C: units put in by the fill, and their cost.
  unitsFilled: number
  costFilled: bigint
  costIn: bigint
  costSold: bigint
  costGiven: bigint
  costConsumed: bigint
  poolUnits: number
  poolCost: bigint
}

export type ReplayResult = {
  method: Method
  sales: Sale[]
  types: Record<string, TypeTotals>
  events: number
  // A stored run: one entry for each event, and one line for each lot or
  // pool it touches plus its counter line (docs/ledger/stage-4.md "Run").
  entries: number
  lines: number
  peakLots: number
  // Way C: how many fills each rule of the time found gave, and their cost.
  fillRules: Record<string, { fills: number; cost: bigint }>
  checksum: string
}

const KNOWN: Quality = { known: 1, estimate: 0, unknown: 0 }
const qualityOf = (basis: Basis): Quality => (basis === 'estimate' ? { known: 0, estimate: 1, unknown: 0 } : KNOWN)

// round(cost × k / n), half up, for cost ≥ 0 and 0 < k ≤ n.
export const shareOf = (cost: bigint, k: number, n: number): bigint =>
  k >= n ? cost : (cost * BigInt(k) * 2n + BigInt(n)) / (2n * BigInt(n))

// The event order: time, then source, then id, then consume before produce.
const sourceRank = (e: ReplayEvent): number => SOURCES.indexOf(e.source)
export const inEventOrder = (events: readonly ReplayEvent[]): ReplayEvent[] =>
  sortWith<ReplayEvent>([ascend((e) => e.at), ascend(sourceRank), ascend((e) => e.id)], events)

// ── pools ──────────────────────────────────────────────────────────────────

type FifoPool = { lots: Lot[]; head: number }
type AveragePool = { units: number; cost: bigint; quality: Quality; parts: Parts }

type State = {
  fifo: Map<number, FifoPool>
  average: Map<number, AveragePool>
  types: Map<number, TypeTotals>
  jobs: Map<string, { cost: bigint; known: number; estimate: number; unknown: number; weight: number; parts: Parts }>
  sales: Sale[]
  fill: Fill | null
  fillRules: Map<string, { fills: number; cost: bigint }>
  lines: number
  lots: number
  peakLots: number
}

const emptyTotals = (): TypeTotals => ({
  unitsIn: 0,
  unitsOut: 0,
  unitsUnsourced: 0,
  unsourcedValue: 0,
  unitsFilled: 0,
  costFilled: 0n,
  costIn: 0n,
  costSold: 0n,
  costGiven: 0n,
  costConsumed: 0n,
  poolUnits: 0,
  poolCost: 0n,
})

const totalsOf = (state: State, typeId: number): TypeTotals => {
  const seen = state.types.get(typeId)
  if (seen) return seen
  const fresh = emptyTotals()
  state.types.set(typeId, fresh)
  return fresh
}

const blend = (a: Quality, aUnits: number, b: Quality, bUnits: number): Quality => {
  const units = aUnits + bUnits
  if (units === 0) return b
  return {
    known: (a.known * aUnits + b.known * bUnits) / units,
    estimate: (a.estimate * aUnits + b.estimate * bUnits) / units,
    unknown: (a.unknown * aUnits + b.unknown * bUnits) / units,
  }
}

const putIn = (
  state: State,
  method: Method,
  typeId: number,
  units: number,
  cost: bigint,
  quality: Quality,
  parts: Parts = NO_PARTS
) => {
  const totals = totalsOf(state, typeId)
  totals.unitsIn += units
  totals.costIn += cost
  totals.poolUnits += units
  totals.poolCost += cost
  state.lines += 1
  if (method === 'fifo') {
    const pool = state.fifo.get(typeId) ?? { lots: [], head: 0 }
    pool.lots.push({ units, cost, quality, parts })
    state.fifo.set(typeId, pool)
    state.lots += 1
  } else {
    const pool = state.average.get(typeId)
    if (pool === undefined || pool.units === 0) state.lots += 1
    state.average.set(
      typeId,
      pool === undefined
        ? { units, cost, quality, parts }
        : {
            units: pool.units + units,
            cost: pool.cost + cost,
            quality: blend(pool.quality, pool.units, quality, units),
            parts: addParts(pool.parts, parts),
          }
    )
  }
  state.peakLots = Math.max(state.peakLots, state.lots)
}

const noneTaken = (): Taken => ({ cost: 0n, known: 0, estimate: 0, unknown: 0, parts: NO_PARTS, slices: 0 })

const addTaken = (taken: Taken, cost: bigint, units: number, quality: Quality, parts: Parts): Taken => ({
  cost: taken.cost + cost,
  known: taken.known + units * quality.known,
  estimate: taken.estimate + units * quality.estimate,
  unknown: taken.unknown + units * quality.unknown,
  parts: addParts(taken.parts, parts),
  slices: taken.slices + 1,
})

// Take `units` from the oldest lots. Iterative (until), so that a sale that
// eats many lots does not grow the stack.
const takeFifo = (state: State, pool: FifoPool, units: number): { taken: Taken; short: number } => {
  const done = until(
    (s: { left: number; taken: Taken }) => s.left === 0 || pool.head >= pool.lots.length,
    (s: { left: number; taken: Taken }) => {
      const lot = pool.lots[pool.head]
      if (lot.units <= s.left) {
        pool.head += 1
        state.lots -= 1
        return {
          left: s.left - lot.units,
          taken: addTaken(s.taken, lot.cost, lot.units, lot.quality, lot.parts),
        }
      }
      const cost = shareOf(lot.cost, s.left, lot.units)
      const f = s.left / lot.units
      pool.lots[pool.head] = {
        units: lot.units - s.left,
        cost: lot.cost - cost,
        quality: lot.quality,
        parts: scaleParts(lot.parts, 1 - f),
      }
      return { left: 0, taken: addTaken(s.taken, cost, s.left, lot.quality, scaleParts(lot.parts, f)) }
    },
    { left: units, taken: noneTaken() }
  )
  // Drop the lots already taken, now and then, so the array does not grow.
  if (pool.head > 256 && pool.head * 2 > pool.lots.length) {
    pool.lots = pool.lots.slice(pool.head)
    pool.head = 0
  }
  return { taken: done.taken, short: done.left }
}

const takeAverage = (state: State, typeId: number, units: number): { taken: Taken; short: number } => {
  const pool = state.average.get(typeId)
  if (pool === undefined || pool.units === 0) return { taken: noneTaken(), short: units }
  const k = Math.min(units, pool.units)
  const cost = shareOf(pool.cost, k, pool.units)
  const f = k / pool.units
  state.average.set(typeId, {
    units: pool.units - k,
    cost: pool.cost - cost,
    quality: pool.quality,
    parts: k === pool.units ? NO_PARTS : scaleParts(pool.parts, 1 - f),
  })
  if (pool.units === k) state.lots -= 1
  return { taken: addTaken(noneTaken(), cost, k, pool.quality, scaleParts(pool.parts, f)), short: units - k }
}

const takeFrom = (state: State, method: Method, typeId: number, units: number) =>
  method === 'fifo'
    ? takeFifo(state, state.fifo.get(typeId) ?? { lots: [], head: 0 }, units)
    : takeAverage(state, typeId, units)

const ESTIMATE: Quality = { known: 0, estimate: 1, unknown: 0 }

// Way C: put the short units in at the price the fill gives, then take them.
// With no fill or no price, the take stays short.
const fillShort = (
  state: State,
  method: Method,
  typeId: number,
  at: number,
  first: { taken: Taken; short: number }
): { taken: Taken; short: number } => {
  const filled = first.short > 0 && state.fill !== null ? state.fill(typeId, at) : null
  if (filled === null || !Number.isFinite(filled.price) || filled.price <= 0) return first
  const cost = BigInt(Math.round(filled.price * 100)) * BigInt(first.short)
  const parts = { ...NO_PARTS, [filled.cls]: Number(cost) }
  putIn(state, method, typeId, first.short, cost, ESTIMATE, parts)
  const totals = totalsOf(state, typeId)
  totals.unitsFilled += first.short
  totals.costFilled += cost
  const seen = state.fillRules.get(filled.rule) ?? { fills: 0, cost: 0n }
  state.fillRules.set(filled.rule, { fills: seen.fills + 1, cost: seen.cost + cost })
  const second = takeFrom(state, method, typeId, first.short)
  const t = second.taken
  return {
    taken: {
      cost: first.taken.cost + t.cost,
      known: first.taken.known + t.known,
      estimate: first.taken.estimate + t.estimate,
      unknown: first.taken.unknown + t.unknown,
      parts: addParts(first.taken.parts, t.parts),
      slices: first.taken.slices + t.slices,
    },
    short: second.short,
  }
}

// Take units out of the pool of a type. A short take (empty pool) is filled
// (way C) or unknown.
const takeOut = (
  state: State,
  method: Method,
  typeId: number,
  units: number,
  unitValue: number | null,
  at: number
): Taken => {
  const { taken, short } = fillShort(state, method, typeId, at, takeFrom(state, method, typeId, units))
  const totals = totalsOf(state, typeId)
  totals.unitsOut += units
  totals.unitsUnsourced += short
  totals.unsourcedValue += short * (unitValue ?? 0)
  totals.poolUnits -= units - short
  totals.poolCost -= taken.cost
  state.lines += Math.max(1, taken.slices)
  return { ...taken, unknown: taken.unknown + short }
}

// ── events ─────────────────────────────────────────────────────────────────

const applyIn = (state: State, method: Method, e: InEvent) => {
  const parts = e.basis === 'estimate' ? { ...NO_PARTS, opening: Number(e.cost) } : NO_PARTS
  putIn(state, method, e.typeId, e.units, e.cost, qualityOf(e.basis), parts)
  state.lines += 1
}

const applyOut = (state: State, method: Method, e: OutEvent) => {
  const taken = takeOut(state, method, e.typeId, e.units, e.units > 0 ? Number(e.revenue) / 100 / e.units : null, e.at)
  const totals = totalsOf(state, e.typeId)
  if (e.reason === 'sell') totals.costSold += taken.cost
  else totals.costGiven += taken.cost
  state.sales.push({
    id: e.id,
    at: e.at,
    typeId: e.typeId,
    units: e.units,
    reason: e.reason,
    revenue: e.revenue,
    net: e.net,
    cost: taken.cost,
    known: taken.known,
    estimate: taken.estimate,
    unknown: taken.unknown,
    parts: taken.parts,
  })
  state.lines += 1
}

const applyConsume = (state: State, method: Method, e: ConsumeEvent) => {
  const job = reduce(
    (acc, input: JobInput) => {
      const taken = takeOut(state, method, input.typeId, input.units, input.weight, e.at)
      totalsOf(state, input.typeId).costConsumed += taken.cost
      // Weight each unit by its Jita value; with no price, by one.
      const w = input.weight !== null && input.weight > 0 ? input.weight : 1
      return {
        cost: acc.cost + taken.cost,
        known: acc.known + w * taken.known,
        estimate: acc.estimate + w * taken.estimate,
        unknown: acc.unknown + w * taken.unknown,
        weight: acc.weight + w * input.units,
        parts: addParts(acc.parts, taken.parts),
      }
    },
    { cost: 0n, known: 0, estimate: 0, unknown: 0, weight: 0, parts: NO_PARTS },
    e.inputs
  )
  state.jobs.set(e.job, job)
  state.lines += 1
}

const applyProduce = (state: State, method: Method, e: ProduceEvent) => {
  const job = state.jobs.get(e.job)
  // A produce with no consume (its inputs were never taken) has unknown inputs.
  const quality: Quality =
    job === undefined || job.weight === 0
      ? { known: 0, estimate: 0, unknown: 1 }
      : { known: job.known / job.weight, estimate: job.estimate / job.weight, unknown: job.unknown / job.weight }
  putIn(state, method, e.typeId, e.units, (job?.cost ?? 0n) + e.fee, quality, job?.parts ?? NO_PARTS)
  state.jobs.delete(e.job)
  state.lines += 1
}

const applyEvent =
  (method: Method) =>
  (state: State, e: ReplayEvent): State => {
    if (e.kind === 'in') applyIn(state, method, e)
    else if (e.kind === 'out') applyOut(state, method, e)
    else if (e.kind === 'consume') applyConsume(state, method, e)
    else applyProduce(state, method, e)
    return state
  }

// ── result ─────────────────────────────────────────────────────────────────

// JSON with BigInt as text, keys in a fixed order: the input of the checksum.
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, v) => (typeof v === 'bigint' ? v.toString() : v))

const typesRecord = (types: Map<number, TypeTotals>): Record<string, TypeTotals> =>
  Object.fromEntries(
    map(
      (id: number) => [String(id), types.get(id) as TypeTotals],
      sortBy((n) => n, [...types.keys()])
    )
  )

export const checksumOf = (result: Pick<ReplayResult, 'method' | 'sales' | 'types'>): string =>
  createHash('sha256')
    .update(canonical([result.method, result.sales, toPairs(result.types)]))
    .digest('hex')

// The replay: events in any order (they are sorted here), one method, and
// for way C a fill lookup.
export const replay = (events: readonly ReplayEvent[], method: Method, fill: Fill | null = null): ReplayResult => {
  const ordered = inEventOrder(events)
  const state = reduce(
    applyEvent(method),
    {
      fifo: new Map(),
      average: new Map(),
      types: new Map(),
      jobs: new Map(),
      sales: [],
      lines: 0,
      lots: 0,
      peakLots: 0,
      fill,
      fillRules: new Map(),
    } as State,
    ordered
  )
  const types = typesRecord(state.types)
  const base = { method, sales: state.sales, types }
  return {
    ...base,
    events: ordered.length,
    entries: ordered.length,
    lines: state.lines,
    peakLots: state.peakLots,
    fillRules: Object.fromEntries(sortBy(([k]) => k, [...state.fillRules.entries()])),
    checksum: checksumOf(base),
  }
}

// ── checks ─────────────────────────────────────────────────────────────────

// Units: in − (out − unsourced) = pool, and the pool is never below zero.
export const unitsHold = (t: TypeTotals): boolean =>
  t.unitsIn - (t.unitsOut - t.unitsUnsourced) === t.poolUnits && t.poolUnits >= 0

// Money: cost in = sold + given + consumed + left in the pool, to the cent.
export const moneyHolds = (t: TypeTotals): boolean =>
  t.costIn === t.costSold + t.costGiven + t.costConsumed + t.poolCost && t.poolCost >= 0n

export type CheckCount = { types: number; units: number; money: number }

export const checkAll = (result: ReplayResult): CheckCount => {
  const all = map((k: string) => result.types[k], keys(result.types))
  return {
    types: all.length,
    units: all.filter(unitsHold).length,
    money: all.filter(moneyHolds).length,
  }
}

// The pool units of each type at the end, for the unit agreement (I-13).
export const poolUnitsOf = (result: ReplayResult): Map<number, number> =>
  new Map(map(([k, t]: [string, TypeTotals]) => [Number(k), t.poolUnits] as [number, number], toPairs(result.types)))
