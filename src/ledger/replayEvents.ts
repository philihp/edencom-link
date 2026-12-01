// Copied rows to replay events (docs/ledger/stage-4.md "Events that change
// the pool"). Pure: the lab runner (src/ledger/labStage4.ts) reads the rows
// and the public prices, and gives them here.
//
// Every ISK value goes through toCents (src/ledger/money.ts). A Jita price is
// a float (the split of two book prices); it is used only to estimate opening
// stock, to divide a contract price over its items, and to weight the quality
// of a job's output.
import { chain, filter, map, reduce, sum } from 'ramda'

import { materialQuantity } from '../app/industry/lift.ts'
import { toCents, type Isk } from './money.ts'
import type { InEvent, JobInput, OriginClass, OutEvent, ReplayEvent } from './replay.ts'

const HOUR = 3_600_000

// The Jita price lookup: the split at the hour of `at`, or null.
export type PriceOf = (typeId: number, at: number) => number | null

// The probe key of a price: the type and the hour.
export const hourOf = (at: number): number => Math.floor(at / HOUR) * HOUR
export const priceKey = (typeId: number, at: number): string => `${typeId}@${new Date(hourOf(at)).toISOString()}`

const cents = (value: Isk): bigint => toCents(value) ?? 0n

// An ISK price per unit (float) to cents for `units`, half up.
export const valueCents = (price: number | null, units: number): bigint =>
  price === null || !Number.isFinite(price) || price <= 0 ? 0n : BigInt(Math.round(price * 100)) * BigInt(units)

// Divide `total` cents over the weights, by the largest remainder, so that the
// parts add up to the total. With no weight above zero, divide equally.
export const allocate = (total: bigint, weights: readonly bigint[]): bigint[] => {
  if (weights.length === 0) return []
  const usable = weights.some((w) => w > 0n) ? weights : map(() => 1n, weights)
  const whole = reduce((a: bigint, w: bigint) => a + (w > 0n ? w : 0n), 0n, usable)
  const parts = map((w: bigint) => (w > 0n ? (total * w) / whole : 0n), usable)
  const rest = total - reduce((a: bigint, p: bigint) => a + p, 0n, parts)
  // The remainders, largest first (index breaks a tie): each takes one cent.
  const order = [...usable.keys()].sort((a, b) => {
    const ra = usable[a] > 0n ? (total * usable[a]) % whole : -1n
    const rb = usable[b] > 0n ? (total * usable[b]) % whole : -1n
    return ra === rb ? a - b : ra > rb ? -1 : 1
  })
  const step = rest >= 0n ? 1n : -1n
  const extra = new Set(order.slice(0, Number(rest >= 0n ? rest : -rest)))
  return map((i: number) => parts[i] + (extra.has(i) ? step : 0n), [...usable.keys()])
}

// ── market ─────────────────────────────────────────────────────────────────

// One trade of ledger_sales() (stage 3), as its JSON gives it.
export type TradeRow = {
  wallet_key: string
  transaction_id: number | string
  side: 'buy' | 'sell'
  date: string
  type_id: number
  quantity: number
  unit_price: Isk
  sales_tax: Isk
  broker_fee: Isk
  fee_basis: string
}

// A buy: in at quantity × unit price, plus the broker fee of the trade when
// stage 3 gives one. A sell: out, with its revenue net of both fees.
export const tradeEvent = (t: TradeRow): InEvent | OutEvent => {
  const gross = BigInt(t.quantity) * cents(t.unit_price)
  const brokerFee = t.fee_basis === 'order' ? cents(t.broker_fee) : 0n
  const base = {
    source: 'market' as const,
    id: `market:${t.wallet_key}:${t.transaction_id}`,
    at: Date.parse(t.date),
    typeId: Number(t.type_id),
    units: Number(t.quantity),
  }
  if (t.side === 'buy') return { ...base, kind: 'in', cost: gross + brokerFee, basis: 'record' }
  return {
    ...base,
    kind: 'out',
    reason: 'sell',
    revenue: gross,
    net: gross - cents(t.sales_tax) - brokerFee,
  }
}

// ── contracts ──────────────────────────────────────────────────────────────

export type Group = { characterIds: readonly number[]; corporationIds: readonly number[] }

export type ContractItem = { type_id: number; quantity: number; is_included: boolean }

export type ContractRow = {
  contract_id: number | string
  type: string
  status: string | null
  for_corporation: boolean
  issuer_id: number
  issuer_corporation_id: number
  acceptor_id: number | null
  price: Isk
  reward: Isk
  date_accepted: string | null
  date_completed: string | null
  items: readonly ContractItem[]
}

export type ContractSide = 'bought' | 'sold' | 'internal' | 'outside' | 'not_done'

const inGroup = (group: Group, id: number | null): boolean =>
  id !== null && (group.characterIds.includes(Number(id)) || group.corporationIds.includes(Number(id)))

// Which side of a contract the group is on. Only an item exchange or an
// auction that finished moves goods for ISK.
export const contractSide = (group: Group, c: ContractRow): ContractSide => {
  if ((c.type !== 'item_exchange' && c.type !== 'auction') || c.status !== 'finished') return 'not_done'
  const issuer = c.for_corporation ? inGroup(group, c.issuer_corporation_id) : inGroup(group, c.issuer_id)
  const acceptor = inGroup(group, c.acceptor_id)
  if (issuer && acceptor) return 'internal'
  if (issuer) return 'sold'
  if (acceptor) return 'bought'
  return 'outside'
}

// The items of one direction, with the ISK that pays for them divided over
// them by their Jita value at the contract's time.
const itemEvents = (
  c: ContractRow,
  at: number,
  items: readonly ContractItem[],
  isk: bigint,
  direction: 'in' | 'out',
  priceOf: PriceOf
): (InEvent | OutEvent)[] => {
  if (items.length === 0) return []
  const shares = allocate(
    isk,
    map((i: ContractItem) => valueCents(priceOf(Number(i.type_id), at), Number(i.quantity)), items)
  )
  return items.map((item, n) => {
    const base = {
      source: 'contract' as const,
      id: `contract:${c.contract_id}:${direction}:${n}`,
      at,
      typeId: Number(item.type_id),
      units: Number(item.quantity),
    }
    if (direction === 'in') return { ...base, kind: 'in' as const, cost: shares[n], basis: 'record' as const }
    return {
      ...base,
      kind: 'out' as const,
      reason: isk > 0n ? ('sell' as const) : ('give' as const),
      revenue: shares[n],
      net: shares[n],
    }
  })
}

// The issuer gives the included items and gets the price; the acceptor gives
// the items asked for (not included) and gets the reward.
export const contractEvents =
  (group: Group, priceOf: PriceOf) =>
  (c: ContractRow): (InEvent | OutEvent)[] => {
    const side = contractSide(group, c)
    const when = c.date_completed ?? c.date_accepted
    if ((side !== 'sold' && side !== 'bought') || when === null) return []
    const at = Date.parse(when)
    const included = filter((i: ContractItem) => i.is_included && Number(i.quantity) > 0, c.items)
    const asked = filter((i: ContractItem) => !i.is_included && Number(i.quantity) > 0, c.items)
    const price = cents(c.price)
    const reward = cents(c.reward)
    return side === 'sold'
      ? [...itemEvents(c, at, included, price, 'out', priceOf), ...itemEvents(c, at, asked, reward, 'in', priceOf)]
      : [...itemEvents(c, at, included, price, 'in', priceOf), ...itemEvents(c, at, asked, reward, 'out', priceOf)]
  }

// ── industry jobs ──────────────────────────────────────────────────────────

export type JobRow = {
  job_id: number | string
  activity_id: number
  blueprint_id: number | string
  blueprint_type_id: number
  product_type_id: number | null
  runs: number
  cost: Isk
  status: string
  start_date: string
  end_date: string
  completed_date: string | null
}

// One blueprint activity of the SDE (sde_blueprint_product).
export type Bill = {
  blueprintTypeId: number
  activityId: number
  productTypeId: number
  productQuantity: number
  materials: readonly { typeID: number; quantity: number }[]
}

// ESI reports a reaction as activity 9 (src/app/industry/lift.ts); the SDE
// files it under 11.
export const jobFamily = (activityId: number): 'manufacturing' | 'reaction' | null =>
  activityId === 1 ? 'manufacturing' : activityId === 9 || activityId === 11 ? 'reaction' : null

export const billFor = (bills: readonly Bill[], activityId: number): Bill | undefined => {
  const family = jobFamily(activityId)
  const wanted = family === 'manufacturing' ? 1 : 11
  return family === null ? undefined : bills.find((b) => b.activityId === wanted)
}

// A delivered manufacturing or reaction job: its inputs out at install, its
// output in at delivery. The bill is the one /industry uses: the SDE base
// quantities, the game's rounding, the blueprint's ME, no structure bonus.
export const jobEvents =
  (billsOf: (blueprintTypeId: number) => readonly Bill[], meOf: (blueprintId: string) => number, priceOf: PriceOf) =>
  (j: JobRow): ReplayEvent[] => {
    const bill = billFor(billsOf(Number(j.blueprint_type_id)), Number(j.activity_id))
    if (j.status !== 'delivered' || bill === undefined) return []
    const start = Date.parse(j.start_date)
    const delivered = Date.parse(j.completed_date ?? j.end_date)
    const runs = Number(j.runs)
    const me = jobFamily(Number(j.activity_id)) === 'manufacturing' ? meOf(String(j.blueprint_id)) : 0
    const inputs: JobInput[] = map(
      (m) => ({
        typeId: Number(m.typeID),
        units: materialQuantity(Number(m.quantity), runs, me),
        weight: priceOf(Number(m.typeID), start),
      }),
      bill.materials
    )
    const id = `job:${j.job_id}`
    return [
      { kind: 'consume', source: 'job', id: `${id}:a`, at: start, job: id, inputs },
      {
        kind: 'produce',
        source: 'job',
        id: `${id}:b`,
        at: delivered,
        job: id,
        typeId: Number(j.product_type_id ?? bill.productTypeId),
        units: runs * Number(bill.productQuantity),
        fee: cents(j.cost),
      },
    ]
  }

// ── own production and opening stock ───────────────────────────────────────

export type MiningRow = {
  registration_id: string
  date: string
  solar_system_id: number
  type_id: number
  quantity: number
}

// Mined units come in at zero cost, as own production, at the start of the day.
export const miningEvent = (m: MiningRow): InEvent => ({
  kind: 'in',
  source: 'mining',
  id: `mining:${m.registration_id}:${m.date}:${m.solar_system_id}:${m.type_id}`,
  at: Date.parse(`${m.date.slice(0, 10)}T00:00:00Z`),
  typeId: Number(m.type_id),
  units: Number(m.quantity),
  cost: 0n,
  basis: 'own',
})

// One type of one owner's first asset snapshot (way B).
export type OpeningRow = { owner_key: string; at: string; type_id: number; units: number }

export const openingEvent =
  (priceOf: PriceOf) =>
  (o: OpeningRow): InEvent => {
    const at = Date.parse(o.at)
    return {
      kind: 'in',
      source: 'opening',
      id: `opening:${o.owner_key}:${o.type_id}`,
      at,
      typeId: Number(o.type_id),
      units: Number(o.units),
      cost: valueCents(priceOf(Number(o.type_id), at), Number(o.units)),
      basis: 'estimate',
    }
  }

// ── all of it ──────────────────────────────────────────────────────────────

export type Copy = {
  group: Group
  trades: readonly TradeRow[]
  contracts: readonly ContractRow[]
  jobs: readonly JobRow[]
  mining: readonly MiningRow[]
  opening: readonly OpeningRow[]
}

export type Lookups = {
  priceOf: PriceOf
  billsOf: (blueprintTypeId: number) => readonly Bill[]
  meOf: (blueprintId: string) => number
}

// Way A: no opening stock. Way B: the first asset snapshot of each owner.
export const eventsOf = (copy: Copy, lookups: Lookups, way: 'A' | 'B'): ReplayEvent[] => [
  ...(way === 'B' ? map(openingEvent(lookups.priceOf), copy.opening) : []),
  ...map(miningEvent, copy.mining),
  ...map(tradeEvent, copy.trades),
  ...chain(contractEvents(copy.group, lookups.priceOf), copy.contracts),
  ...chain(jobEvents(lookups.billsOf, lookups.meOf, lookups.priceOf), copy.jobs),
]

// The probes the copy needs from the public Jita history: contract items at
// their time, opening stock at its snapshot, job inputs at install.
export const probesOf = (
  copy: Copy,
  billsOf: (blueprintTypeId: number) => readonly Bill[]
): Map<string, { type_id: number; as_of: string }> => {
  const probes = new Map<string, { type_id: number; as_of: string }>()
  const add = (typeId: number, at: number) => {
    probes.set(priceKey(typeId, at), { type_id: typeId, as_of: new Date(hourOf(at)).toISOString() })
  }
  copy.contracts.forEach((c) => {
    const side = contractSide(copy.group, c)
    const when = c.date_completed ?? c.date_accepted
    if ((side === 'sold' || side === 'bought') && when !== null)
      c.items.forEach((i) => add(Number(i.type_id), Date.parse(when)))
  })
  copy.opening.forEach((o) => add(Number(o.type_id), Date.parse(o.at)))
  copy.jobs.forEach((j) => {
    const bill = billFor(billsOf(Number(j.blueprint_type_id)), Number(j.activity_id))
    if (j.status === 'delivered' && bill) bill.materials.forEach((m) => add(Number(m.typeID), Date.parse(j.start_date)))
  })
  return probes
}

export const totalUnits = (rows: readonly { units: number }[]): number => sum(map((r) => r.units, rows))

// ── way C: unknown origin at the Jita split ────────────────────────────────

// The time found of units that went out of an empty pool: the newest arrival
// of the type in the group's assets (a stack's first version, or a version
// whose quantity grew) at or before `at`, else `at` itself. `arrivals` is
// sorted, oldest first.
export const foundAt = (arrivals: readonly number[], at: number): { at: number; rule: 'asset' | 'event' } => {
  const last = (lo: number, hi: number): number => {
    if (lo >= hi) return lo - 1
    const mid = (lo + hi) >> 1
    return arrivals[mid] <= at ? last(mid + 1, hi) : last(lo, mid)
  }
  const i = last(0, arrivals.length)
  return i >= 0 ? { at: arrivals[i], rule: 'asset' } : { at, rule: 'event' }
}

// The class of a type for the COGS split of way C, from its SDE group and
// category: raw minerals (group 18); other raw inputs (ice products with the
// isotopes, moon materials, gas and fullerenes raw or compressed, planetary
// resources and commodities, ore); all other types.
const MINERAL_GROUP = 18
const RAW_GROUPS = new Set([423, 427, 711, 4168])
const RAW_CATEGORIES = new Set([25, 42, 43])
export const originClass = (groupId: number | null, categoryId: number | null): OriginClass =>
  groupId === MINERAL_GROUP
    ? 'mineral'
    : (groupId !== null && RAW_GROUPS.has(groupId)) || (categoryId !== null && RAW_CATEGORIES.has(categoryId))
      ? 'raw'
      : 'other'
