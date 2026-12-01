// The ledger stage 4 lab (docs/ledger/stage-4.md; docs/ledger/lab.md
// "Stage 4"). Lab only: no migration, no job, no page.
//
//   pnpm run ledger-lab-stage4 -- setup [--dir lab/ledger-copy]   make the lab database and load a copy
//   pnpm run ledger-lab-stage4 -- measure [--dir lab/ledger-copy] print the stage 4 report
//
// `setup` is the stage 3 lab (src/ledger/labStage3.ts) in its own database:
// the stage 4 tables of the copy (assets, mining, blueprints) load into the
// schema ledger_lab with the rest. The same guard: the database is on this
// computer (C8) and its name starts with `ledger_` (LAB_STAGE4_DATABASE_URL,
// else `ledger_stage4` on the Supabase local stack).
//
// `measure` reads the copy as the lab account (ledger_group() and the stage 3
// ledger_sales() for the fees of each trade), reads the public SDE bills and
// the Jita price history from production with the ANON key (one page or 200
// probes at a time, with a pause, stopped on the first error, kept in
// <dir>/stage4-public.json so that a second run reads nothing), and runs the
// pure replay (src/ledger/replay.ts): FIFO and moving average, ways A and B.
// It prints totals and counts only; types by name, no character and no
// corporation.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

import { createClient } from '@supabase/supabase-js'
import {
  ascend,
  chain,
  descend,
  filter,
  groupBy,
  keys,
  map,
  reduce,
  sortWith,
  splitEvery,
  sum,
  take,
  toPairs,
  uniq,
  values,
} from 'ramda'

import { splitPrice } from '../app/industry/lift.ts'
import { formatCents } from './money.ts'
import {
  checkAll,
  poolUnitsOf,
  replay,
  type Method,
  type ReplayEvent,
  type ReplayResult,
  type Sale,
  type TypeTotals,
} from './replay.ts'
import {
  eventsOf,
  priceKey,
  probesOf,
  type Bill,
  type ContractRow,
  type Copy,
  type JobRow,
  type Lookups,
  type MiningRow,
  type OpeningRow,
  type TradeRow,
} from './replayEvents.ts'
import { LAB_USER, runSetup, setupSql, stage2Url } from './labStage2.ts'
import { stage3Extra } from './labStage3.ts'

const LOCAL_STAGE4 = 'postgresql://postgres:postgres@127.0.0.1:54322/ledger_stage4'
const PROBES_PER_CALL = 200
const PAUSE_MS = 300

const args = process.argv.slice(2)
const flag = (name: string): string | undefined => {
  const i = args.indexOf(name)
  return i === -1 ? undefined : args[i + 1]
}

// ── reading the lab ──────────────────────────────────────────────────────────

// One query as the lab account, its one JSON value parsed.
const queryJson = <T>(url: string, sql: string): T => {
  const out = execFileSync('psql', [url, '-X', '-At', '-v', 'ON_ERROR_STOP=1', '-c', sql], {
    encoding: 'utf8',
    maxBuffer: 1 << 30,
    env: { ...process.env, PGOPTIONS: `-c lab.uid=${LAB_USER}` },
  })
  return JSON.parse(out.trim() || 'null') as T
}

type GroupRow = { characterIds: number[]; registrationIds: string[]; corporationIds: number[] }

const GROUP_SQL = `
select json_build_object(
  'characterIds', (select coalesce(json_agg(g.character_id), '[]') from public.ledger_group() g where g.character_id is not null),
  'registrationIds', (select coalesce(json_agg(g.registration_id), '[]') from public.ledger_group() g where g.registration_id is not null),
  'corporationIds', (select coalesce(json_agg(g.corporation_id), '[]') from public.ledger_group() g where g.corporation_id is not null)
)`

const arrayOf = (ids: readonly (string | number)[], cast: string): string =>
  ids.length === 0
    ? `array[]::${cast}[]`
    : `array[${ids.map((id) => `'${String(id).replace(/'/g, "''")}'`).join(',')}]::${cast}[]`

// The trades with their fees: ledger_sales() of stage 3, in windows of at
// most 366 days, from the first trade to the day after the last.
const tradesOf = (url: string): TradeRow[] => {
  const span = queryJson<{ first: string | null; last: string | null }>(
    url,
    `select json_build_object('first', min(date)::date, 'last', max(date)::date + 1) from public.ledger_trade_link`
  )
  if (span.first === null || span.last === null) return []
  const DAY = 86_400_000
  const first = Date.parse(span.first)
  const last = Date.parse(span.last)
  const starts = map((n: number) => first + n * 180 * DAY, [...Array(Math.ceil((last - first) / (180 * DAY))).keys()])
  return chain((from: number) => {
    const to = Math.min(from + 180 * DAY, last)
    const day = (t: number) => new Date(t).toISOString().slice(0, 10)
    const doc = queryJson<{ truncated: boolean; trades: TradeRow[] }>(
      url,
      `select public.ledger_sales('${day(from)}', '${day(to)}')`
    )
    if (doc.truncated) throw new Error(`ledger_sales ${day(from)}..${day(to)} is truncated; use shorter windows`)
    return doc.trades
  }, starts)
}

// Each contract once (a contract can be in several tables of the copy), with
// its current status and its items. Only item exchanges and auctions that
// finished, with a party in the group (contractSide decides the rest).
// Each contract once (a contract can be in several tables of the copy), with
// its current status and its items, as typed tables with indexes. The copy
// keeps contracts as JSON documents; reading 1.5 million item documents in
// one query with a join on the JSON took minutes, so `setup` makes these.
export const CONTRACT_TABLES_SQL = `
create table ledger_lab.s4_contract as
select distinct on ((doc->>'contract_id')::bigint)
       (doc->>'contract_id')::bigint as contract_id,
       doc->>'type' as type,
       coalesce((doc->>'for_corporation')::boolean, false) as for_corporation,
       (doc->>'issuer_id')::bigint as issuer_id,
       (doc->>'issuer_corporation_id')::bigint as issuer_corporation_id,
       nullif((doc->>'acceptor_id')::bigint, 0) as acceptor_id,
       doc->>'price' as price,
       doc->>'reward' as reward,
       doc->>'date_accepted' as date_accepted,
       doc->>'date_completed' as date_completed
from (
  select doc, 1 as pref from ledger_lab.raw_corp_contract
  union all
  select doc, 2 from ledger_lab.raw_character_contract
) x
where doc->>'type' in ('item_exchange', 'auction')
order by (doc->>'contract_id')::bigint, pref;
alter table ledger_lab.s4_contract add primary key (contract_id);
create table ledger_lab.s4_contract_status as
select distinct on ((doc->>'contract_id')::bigint) (doc->>'contract_id')::bigint as contract_id, doc->>'status' as status
from (
  select doc from ledger_lab.raw_character_contract_status_over_time
  union all
  select doc from ledger_lab.raw_corp_contract_status_over_time
) s
where (doc->>'is_current')::boolean
order by (doc->>'contract_id')::bigint, (doc->>'valid_from')::timestamptz desc;
alter table ledger_lab.s4_contract_status add primary key (contract_id);
create table ledger_lab.s4_contract_item as
select distinct on ((doc->>'contract_id')::bigint, (doc->>'record_id')::bigint)
       (doc->>'contract_id')::bigint as contract_id, (doc->>'record_id')::bigint as record_id,
       (doc->>'type_id')::bigint as type_id, (doc->>'quantity')::bigint as quantity,
       (doc->>'is_included')::boolean as is_included
from (
  select doc from ledger_lab.raw_character_contract_item
  union all
  select doc from ledger_lab.raw_corp_contract_item
) i
order by (doc->>'contract_id')::bigint, (doc->>'record_id')::bigint;
alter table ledger_lab.s4_contract_item add primary key (contract_id, record_id);`

// The finished item exchanges and auctions with a party in the group
// (contractSide decides the rest).
const contractsSql = (g: GroupRow) => `
with c as (
  select c.*
  from ledger_lab.s4_contract c
  join ledger_lab.s4_contract_status st using (contract_id)
  where st.status = 'finished'
    and (c.issuer_id = any (${arrayOf(g.characterIds, 'bigint')})
      or c.issuer_corporation_id = any (${arrayOf(g.corporationIds, 'bigint')})
      or c.acceptor_id = any (${arrayOf([...g.characterIds, ...g.corporationIds], 'bigint')}))
)
select coalesce(json_agg(json_build_object(
  'contract_id', c.contract_id, 'type', c.type, 'status', 'finished',
  'for_corporation', c.for_corporation, 'issuer_id', c.issuer_id,
  'issuer_corporation_id', c.issuer_corporation_id, 'acceptor_id', c.acceptor_id,
  'price', c.price, 'reward', c.reward,
  'date_accepted', c.date_accepted, 'date_completed', c.date_completed,
  'items', coalesce((
    select json_agg(json_build_object('type_id', i.type_id, 'quantity', i.quantity, 'is_included', i.is_included)
                    order by i.record_id)
    from ledger_lab.s4_contract_item i where i.contract_id = c.contract_id
  ), '[]')
)), '[]')
from c`

// Each delivered manufacturing or reaction job once: the corporation's row
// when the corporation is in the group, else the character's.
const jobsSql = (corporationIds: readonly number[]) => `
select coalesce(json_agg(x), '[]') from (
  select distinct on ((doc->>'job_id')::bigint)
    (doc->>'job_id')::bigint as job_id,
    (doc->>'activity_id')::int as activity_id,
    doc->>'blueprint_id' as blueprint_id,
    (doc->>'blueprint_type_id')::bigint as blueprint_type_id,
    (doc->>'product_type_id')::bigint as product_type_id,
    (doc->>'runs')::int as runs,
    doc->>'cost' as cost,
    doc->>'status' as status,
    doc->>'start_date' as start_date,
    doc->>'end_date' as end_date,
    doc->>'completed_date' as completed_date
  from (
    select doc, 1 as pref from ledger_lab.raw_corp_industry_job_over_time
    where (doc->>'corporation_id')::bigint = any (${arrayOf(corporationIds, 'bigint')})
    union all
    select doc, 2 from ledger_lab.raw_character_industry_job_over_time
  ) j
  where doc->>'status' = 'delivered' and (doc->>'activity_id')::int in (1, 9, 11)
  order by (doc->>'job_id')::bigint, pref, (doc->>'valid_from')::timestamptz desc
) x`

// The ME of each blueprint item: its newest version, as /industry reads it.
const ME_SQL = `
select coalesce(json_object_agg(item_id, me), '{}') from (
  select distinct on (item_id) item_id, material_efficiency as me
  from (
    select item_id, material_efficiency, valid_until from ledger_lab.character_blueprint_over_time
    union all
    select item_id, material_efficiency, valid_until from ledger_lab.corp_blueprint_over_time
  ) b
  where material_efficiency is not null
  order by item_id, valid_until desc
) x`

const miningSql = (registrationIds: readonly string[]) => `
select coalesce(json_agg(m), '[]') from (
  select registration_id, date::text as date, solar_system_id, type_id, quantity
  from ledger_lab.character_mining
  where registration_id = any (${arrayOf(registrationIds, 'uuid')})
) m`

// The asset versions of the group's owners (no place and no name are in the copy).
const assetsCte = (g: GroupRow) => `
with v as (
  select registration_id::text as owner_key, type_id, coalesce(quantity, 1) as quantity, is_current, valid_from
  from ledger_lab.character_asset_version
  where registration_id = any (${arrayOf(g.registrationIds, 'uuid')})
  union all
  select corporation_id::text, type_id, coalesce(quantity, 1), is_current, valid_from
  from ledger_lab.corp_asset_version
  where corporation_id = any (${arrayOf(g.corporationIds, 'bigint')})
),
first_seen as (select owner_key, min(valid_from) as t0 from v group by owner_key)`

// Way B: the first snapshot of each owner, the rows its first asset run wrote
// (valid_from within an hour of the owner's first version).
const openingSql = (g: GroupRow) => `${assetsCte(g)}
select coalesce(json_agg(x), '[]') from (
  select v.owner_key, f.t0 as at, v.type_id, sum(v.quantity) as units
  from v join first_seen f using (owner_key)
  where v.valid_from < f.t0 + interval '1 hour'
  group by v.owner_key, f.t0, v.type_id
) x`

// The asset snapshot now: the current rows, summed by type.
const snapshotSql = (g: GroupRow) => `${assetsCte(g)}
select coalesce(json_object_agg(type_id, units), '{}') from (
  select type_id, sum(quantity) as units from v where is_current group by type_id
) x`

// Counts of the copy and the first day of each source, for the report.
const sizeSql = (g: GroupRow) => `
select json_build_object(
  'asset_versions', (select count(*) from ledger_lab.character_asset_version) + (select count(*) from ledger_lab.corp_asset_version),
  'first_asset', (select least((select min(valid_from) from ledger_lab.character_asset_version), (select min(valid_from) from ledger_lab.corp_asset_version))),
  'mining_rows', (select count(*) from ledger_lab.character_mining),
  'first_mining', (select min(date) from ledger_lab.character_mining),
  'blueprint_versions', (select count(*) from ledger_lab.character_blueprint_over_time) + (select count(*) from ledger_lab.corp_blueprint_over_time),
  'first_trade', (select min(date) from public.ledger_trade_link),
  'pi_export_tax', (select coalesce(sum(-amount), 0) from public.character_wallet_journal
                    where ref_type = 'planetary_export_tax' and registration_id = any (${arrayOf(g.registrationIds, 'uuid')}))
)`

// ── reading the public data (anon key) ──────────────────────────────────────

// hulls: the Chancellor-set ISK of the supercarrier and titan hulls
// (hull_price, world-readable). They sell by contract, so no Jita book prices
// them; the app lets this price win over the market, and so does the lab.
type PublicCache = {
  bills: Record<string, Bill[]>
  prices: Record<string, number | null>
  names: Record<string, string>
  hulls?: Record<string, number>
}

const anon = () => {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !key)
    throw new Error('NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY must be set for the public reads')
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

// Run the calls one after the other, with the pause; stop on the first error.
const inTurn = async <A, B>(items: readonly A[], call: (a: A) => Promise<B>): Promise<B[]> =>
  reduce(
    async (acc: Promise<B[]>, item: A) => {
      const done = await acc
      const result = await call(item)
      await sleep(PAUSE_MS)
      return [...done, result]
    },
    Promise.resolve([] as B[]),
    items
  )

const fetchBills = async (
  client: ReturnType<typeof anon>,
  blueprintTypeIds: number[]
): Promise<Record<string, Bill[]>> => {
  const pages = await inTurn(splitEvery(200, blueprintTypeIds), async (chunk) => {
    const { data, error } = await client
      .from('sde_blueprint_product')
      .select('blueprint_type_id, activity_id, product_type_id, product_quantity, materials')
      .in('blueprint_type_id', chunk)
    if (error) throw new Error(`sde_blueprint_product: ${error.message} — stopped`)
    return (data ?? []) as {
      blueprint_type_id: number
      activity_id: number
      product_type_id: number
      product_quantity: number
      materials: { typeID: number; quantity: number }[] | null
    }[]
  })
  const bills: Bill[] = map(
    (r) => ({
      blueprintTypeId: Number(r.blueprint_type_id),
      activityId: Number(r.activity_id),
      productTypeId: Number(r.product_type_id),
      productQuantity: Number(r.product_quantity),
      materials: map((m) => ({ typeID: Number(m.typeID), quantity: Number(m.quantity) }), r.materials ?? []),
    }),
    pages.flat()
  )
  const grouped = groupBy((b: Bill) => String(b.blueprintTypeId), bills) as Record<string, Bill[]>
  return Object.fromEntries(map((id: number) => [String(id), grouped[String(id)] ?? []], blueprintTypeIds))
}

type PriceAt = { type_id: number; as_of: string; buy_max: number | null; sell_min: number | null }

const fetchPrices = async (
  client: ReturnType<typeof anon>,
  probes: { type_id: number; as_of: string }[]
): Promise<Record<string, number | null>> => {
  const pages = await inTurn(splitEvery(PROBES_PER_CALL, probes), async (chunk) => {
    const { data, error } = await client.rpc('market_price_at', { market_id: 'jita', probes: chunk })
    if (error) throw new Error(`market_price_at: ${error.message} — stopped`)
    const answered = (data ?? []) as PriceAt[]
    const byKey = new Map(map((p) => [priceKey(Number(p.type_id), Date.parse(p.as_of)), p] as const, answered))
    return map((p) => {
      const key = priceKey(p.type_id, Date.parse(p.as_of))
      const found = byKey.get(key)
      const price =
        found === undefined
          ? null
          : splitPrice(
              found.buy_max == null ? null : Number(found.buy_max),
              found.sell_min == null ? null : Number(found.sell_min)
            )
      return [key, price] as [string, number | null]
    }, chunk)
  })
  return Object.fromEntries(pages.flat())
}

const fetchNames = async (client: ReturnType<typeof anon>, typeIds: number[]): Promise<Record<string, string>> => {
  const pages = await inTurn(splitEvery(500, typeIds), async (chunk) => {
    const { data, error } = await client.from('sde_named_type').select('type_id, name').in('type_id', chunk)
    if (error) throw new Error(`sde_named_type: ${error.message} — stopped`)
    return map((r: { type_id: number; name: string }) => [String(r.type_id), r.name] as [string, string], data ?? [])
  })
  return Object.fromEntries(pages.flat())
}

// The cache: what is not in it yet is read, then it is written back.
const publicData = async (
  file: string,
  copy: Copy,
  blueprintTypeIds: number[],
  typeIdsToName: () => number[]
): Promise<{ cache: PublicCache; reads: number }> => {
  const cache: PublicCache = existsSync(file)
    ? JSON.parse(readFileSync(file, 'utf8'))
    : { bills: {}, prices: {}, names: {} }
  const client = (() => {
    let made: ReturnType<typeof anon> | null = null
    return () => (made ??= anon())
  })()
  const missingBills = filter((id: number) => cache.bills[String(id)] === undefined, blueprintTypeIds)
  if (missingBills.length > 0) Object.assign(cache.bills, await fetchBills(client(), missingBills))
  const billsOf = (id: number) => cache.bills[String(id)] ?? []
  const probes = [...probesOf(copy, billsOf).entries()]
  type Probe = [string, { type_id: number; as_of: string }]
  const missingProbes = map(
    ([, p]: Probe) => p,
    filter(([key]: Probe) => !(key in cache.prices), probes)
  )
  if (missingProbes.length > 0) Object.assign(cache.prices, await fetchPrices(client(), missingProbes))
  const hullReads = cache.hulls === undefined ? 1 : 0
  if (cache.hulls === undefined) {
    const { data, error } = await client().from('hull_price').select('type_id, price')
    if (error) throw new Error(`hull_price: ${error.message} — stopped`)
    cache.hulls = Object.fromEntries(
      map((r: { type_id: number; price: number }) => [String(r.type_id), Number(r.price)], data ?? [])
    )
  }
  const missingNames = filter((id: number) => cache.names[String(id)] === undefined, typeIdsToName())
  if (missingNames.length > 0) Object.assign(cache.names, await fetchNames(client(), missingNames))
  writeFileSync(file, JSON.stringify(cache))
  return {
    cache,
    reads:
      hullReads +
      Math.ceil(missingBills.length / 200) +
      Math.ceil(missingProbes.length / PROBES_PER_CALL) +
      Math.ceil(missingNames.length / 500),
  }
}

// ── the report ─────────────────────────────────────────────────────────────

const isk = (cents: bigint): string => {
  const whole = Number(cents / 100n)
  return `${(whole / 1e6).toLocaleString('en-US', { maximumFractionDigits: 1, minimumFractionDigits: 1 })} M`
}
const pct = (part: number, whole: number): string => (whole === 0 ? '–' : `${((100 * part) / whole).toFixed(1)}%`)
const monthOf = (at: number): string => new Date(at).toISOString().slice(0, 7)

// The sales value of a sale (its revenue as a float) in each quality.
type Split = { value: number; known: number; estimate: number; unknown: number }
const splitOf = (s: Sale): Split => {
  const value = Number(s.revenue) / 100
  const u = s.units === 0 ? 1 : s.units
  return { value, known: (value * s.known) / u, estimate: (value * s.estimate) / u, unknown: (value * s.unknown) / u }
}
const addSplit = (a: Split, b: Split): Split => ({
  value: a.value + b.value,
  known: a.known + b.known,
  estimate: a.estimate + b.estimate,
  unknown: a.unknown + b.unknown,
})
const ZERO: Split = { value: 0, known: 0, estimate: 0, unknown: 0 }
const sold = (r: ReplayResult): Sale[] => filter((s: Sale) => s.reason === 'sell', r.sales)
const splitTotal = (sales: readonly Sale[]): Split => reduce((a, s: Sale) => addSplit(a, splitOf(s)), ZERO, sales)

const splitLine = (label: string, s: Split): string =>
  `| ${label} | ${(s.value / 1e9).toFixed(2)} B | ${pct(s.known, s.value)} | ${pct(s.estimate, s.value)} | ${pct(s.unknown, s.value)} |`

const knownCostSection = (runs: Record<string, ReplayResult>): string[] => {
  const months = uniq(map((s: Sale) => monthOf(s.at), sold(runs['B fifo']))).sort()
  const header = ['| Run | Sales value | Known | Estimate | Unknown |', '| :-- | --: | --: | --: | --: |']
  const totals = map((label: string) => splitLine(label, splitTotal(sold(runs[label]))), keys(runs))
  const byMonth = chain(
    (label: string) =>
      map(
        (m: string) =>
          splitLine(`${label} ${m}`, splitTotal(filter((s: Sale) => monthOf(s.at) === m, sold(runs[label])))),
        months
      ),
    ['A fifo', 'B fifo']
  )
  const byChannel = chain(
    (label: string) =>
      map(
        (source: string) =>
          splitLine(
            `${label} ${source}`,
            splitTotal(filter((s: Sale) => s.id.startsWith(`${source}:`), sold(runs[label])))
          ),
        ['market', 'contract']
      ),
    keys(runs)
  )
  return [
    '## Known cost',
    '',
    ...header,
    ...totals,
    '',
    '### By channel',
    '',
    ...header,
    ...byChannel,
    '',
    '### By month (FIFO)',
    '',
    ...header,
    ...byMonth,
    '',
  ]
}

type TypeRow = { typeId: number; value: number }
const valueByType = (r: ReplayResult): TypeRow[] =>
  sortWith(
    [descend((t: TypeRow) => t.value), ascend((t: TypeRow) => t.typeId)],
    map(
      ([k, sales]) => ({ typeId: Number(k), value: sum(map((s: Sale) => Number(s.revenue) / 100, sales ?? [])) }),
      toPairs(groupBy((s: Sale) => String(s.typeId), sold(r)))
    )
  )

// I-13: a type agrees when |replayed − snapshot| ≤ max(1, limit × moved).
export const agrees = (replayed: number, snapshot: number, moved: number, limit: number): boolean =>
  Math.abs(replayed - snapshot) <= Math.max(1, limit * moved)

const agreementSection = (
  runs: Record<string, ReplayResult>,
  snapshot: Record<string, number>,
  name: (typeId: number) => string
): string[] => {
  const ranked = valueByType(runs['B fifo'])
  const whole = sum(map((t: TypeRow) => t.value, ranked))
  const share = (way: 'A' | 'B', limit: number) => {
    const r = runs[`${way} fifo`]
    const pools = poolUnitsOf(r)
    const good = filter((t: TypeRow) => {
      const totals = r.types[String(t.typeId)]
      return agrees(pools.get(t.typeId) ?? 0, snapshot[String(t.typeId)] ?? 0, totals.unitsIn + totals.unitsOut, limit)
    }, ranked)
    return pct(sum(map((t: TypeRow) => t.value, good)), whole)
  }
  const top = take(50, ranked)
  const lines = map((t: TypeRow) => {
    const b = runs['B fifo'].types[String(t.typeId)]
    const a = runs['A fifo'].types[String(t.typeId)]
    const snap = snapshot[String(t.typeId)] ?? 0
    const moved = b.unitsIn + b.unitsOut
    return `| ${name(t.typeId)} | ${(t.value / 1e6).toFixed(1)} M | ${a.poolUnits} | ${b.poolUnits} | ${snap} | ${b.poolUnits - snap} | ${moved} | ${agrees(b.poolUnits, snap, moved, 0.02) ? 'yes' : 'no'} |`
  }, top)
  return [
    '## Unit agreement (I-13)',
    '',
    'Share of sales value in types that agree (FIFO; units do not depend on the method):',
    '',
    '| Limit | Way A | Way B |',
    '| :-- | --: | --: |',
    ...map((l: number) => `| ${l * 100}% | ${share('A', l)} | ${share('B', l)} |`, [0.01, 0.02, 0.05]),
    '',
    'The 50 types with most sales value (way B, limit 2%):',
    '',
    '| Type | Sales value | Replayed A | Replayed B | Snapshot | B − snapshot | Moved | Agrees |',
    '| :-- | --: | --: | --: | --: | --: | --: | :-- |',
    ...lines,
    '',
  ]
}

const cogs = (r: ReplayResult, pick: (s: Sale) => boolean = () => true): bigint =>
  reduce((a: bigint, s: Sale) => a + s.cost, 0n, filter(pick, sold(r)))

const methodSection = (runs: Record<string, ReplayResult>, name: (typeId: number) => string): string[] => {
  const months = uniq(map((s: Sale) => monthOf(s.at), sold(runs['B fifo']))).sort()
  const byType = (r: ReplayResult) =>
    reduce(
      (m: Map<number, bigint>, s: Sale) => m.set(s.typeId, (m.get(s.typeId) ?? 0n) + s.cost),
      new Map<number, bigint>(),
      sold(r)
    )
  const fifo = byType(runs['B fifo'])
  const average = byType(runs['B average'])
  const diffs = sortWith(
    [descend(([, d]: [number, bigint]) => (d < 0n ? -d : d)), ascend(([t]: [number, bigint]) => t)],
    map((t: number) => [t, (fifo.get(t) ?? 0n) - (average.get(t) ?? 0n)] as [number, bigint], [...fifo.keys()])
  )
  return [
    '## FIFO against moving average (cost of goods sold)',
    '',
    '| Way | FIFO | Moving average | Difference |',
    '| :-- | --: | --: | --: |',
    ...map(
      (w: string) => {
        const f = cogs(runs[`${w} fifo`])
        const a = cogs(runs[`${w} average`])
        return `| ${w} | ${isk(f)} | ${isk(a)} | ${isk(f - a)} |`
      },
      ['A', 'B']
    ),
    '',
    '### By month (way B)',
    '',
    '| Month | FIFO | Moving average | Difference |',
    '| :-- | --: | --: | --: |',
    ...map((m: string) => {
      const f = cogs(runs['B fifo'], (s) => monthOf(s.at) === m)
      const a = cogs(runs['B average'], (s) => monthOf(s.at) === m)
      return `| ${m} | ${isk(f)} | ${isk(a)} | ${isk(f - a)} |`
    }, months),
    '',
    '### The 20 types with the largest difference (way B)',
    '',
    '| Type | FIFO | Moving average | Difference |',
    '| :-- | --: | --: | --: |',
    ...map(
      ([t, d]: [number, bigint]) =>
        `| ${name(t)} | ${isk(fifo.get(t) ?? 0n)} | ${isk(average.get(t) ?? 0n)} | ${isk(d)} |`,
      take(20, diffs)
    ),
    '',
  ]
}

const marginSection = (runs: Record<string, ReplayResult>, name: (typeId: number) => string): string[] => {
  const top = take(20, valueByType(runs['B fifo']))
  const line = (t: TypeRow) => {
    const pick = (s: Sale) => s.typeId === t.typeId
    const sales = filter(pick, sold(runs['B fifo']))
    const net = reduce((a: bigint, s: Sale) => a + s.net, 0n, sales)
    const f = cogs(runs['B fifo'], pick)
    const a = cogs(runs['B average'], pick)
    const q = splitTotal(sales)
    const mark = q.known >= 0.995 * q.value ? '' : ` (estimate: ${pct(q.estimate + q.unknown, q.value)} not known)`
    return `| ${name(t.typeId)} | ${isk(net)} | ${isk(f)} | ${isk(net - f)} | ${isk(a)} | ${isk(net - a)} |${mark} |`
  }
  return [
    '## Margin sample (way B)',
    '',
    '| Type | Revenue net of fees | Cost FIFO | Margin FIFO | Cost average | Margin average | Note |',
    '| :-- | --: | --: | --: | --: | --: | :-- |',
    ...map(line, top),
    '',
  ]
}

// Where the unknown cost starts: the types whose units went out of an empty
// pool (a job input or a sale with no source), by their value.
const unsourcedSection = (runs: Record<string, ReplayResult>, name: (typeId: number) => string): string[] => {
  const rows = (label: string) =>
    sortWith(
      [descend(([, t]: [string, TypeTotals]) => t.unsourcedValue), ascend(([k]: [string, TypeTotals]) => Number(k))],
      toPairs(runs[label].types)
    )
  const total = (label: string) => sum(map(([, t]: [string, TypeTotals]) => t.unsourcedValue, rows(label)))
  return [
    '## Where the unknown cost starts',
    '',
    `Units out of an empty pool, at their Jita value (job input) or sale price: way A ${(total('A fifo') / 1e9).toFixed(1)} B ISK, way B ${(total('B fifo') / 1e9).toFixed(1)} B ISK.`,
    '',
    '| Type | Way A units | Way A value | Way B units | Way B value |',
    '| :-- | --: | --: | --: | --: |',
    ...map(
      ([k, t]: [string, TypeTotals]) => {
        const b = runs['B fifo'].types[k]
        return `| ${name(Number(k))} | ${t.unitsUnsourced} | ${(t.unsourcedValue / 1e9).toFixed(2)} B | ${b?.unitsUnsourced ?? 0} | ${((b?.unsourcedValue ?? 0) / 1e9).toFixed(2)} B |`
      },
      take(25, rows('A fifo'))
    ),
    '',
  ]
}

const runSection = (
  events: Record<string, ReplayEvent[]>,
  runs: Record<string, ReplayResult>,
  times: Record<string, number>,
  checksums: Record<string, boolean>
): string[] => {
  const kinds = toPairs(
    reduce(
      (acc: Record<string, number>, e: ReplayEvent) => ({
        ...acc,
        [`${e.source} ${e.kind}`]: (acc[`${e.source} ${e.kind}`] ?? 0) + 1,
      }),
      {},
      events.B
    )
  ).sort()
  return [
    '## Run',
    '',
    '| Events (way B) | Count |',
    '| :-- | --: |',
    ...map(([k, n]) => `| ${k} | ${n} |`, kinds),
    '',
    '| Run | Events | Time (ms) | Peak lots | Entries | Lines | Units check | Money check | I-6 |',
    '| :-- | --: | --: | --: | --: | --: | --: | --: | :-- |',
    ...map((label: string) => {
      const r = runs[label]
      const c = checkAll(r)
      return `| ${label} | ${r.events} | ${times[label].toFixed(0)} | ${r.peakLots} | ${r.entries} | ${r.lines} | ${c.units}/${c.types} | ${c.money}/${c.types} | ${checksums[label] ? 'same checksum' : 'DIFFERENT'} |`
    }, keys(runs)),
    '',
  ]
}

// ── commands ───────────────────────────────────────────────────────────────

const measure = async (url: string, dir: string) => {
  const started = performance.now()
  const group = queryJson<GroupRow>(url, GROUP_SQL)
  const copy: Copy = {
    group: { characterIds: map(Number, group.characterIds), corporationIds: map(Number, group.corporationIds) },
    trades: tradesOf(url),
    contracts: queryJson<ContractRow[]>(url, contractsSql(group)),
    jobs: queryJson<JobRow[]>(url, jobsSql(group.corporationIds)),
    mining: queryJson<MiningRow[]>(url, miningSql(group.registrationIds)),
    opening: queryJson<OpeningRow[]>(url, openingSql(group)),
  }
  const snapshot = queryJson<Record<string, number>>(url, snapshotSql(group))
  const size = queryJson<Record<string, unknown>>(url, sizeSql(group))
  const meOf = queryJson<Record<string, number>>(url, ME_SQL)
  const readMs = performance.now() - started

  const blueprintTypeIds = uniq(map((j: JobRow) => Number(j.blueprint_type_id), copy.jobs))
  const { cache, reads } = await publicData(resolve(dir, 'stage4-public.json'), copy, blueprintTypeIds, () =>
    uniq([
      ...map((t: { type_id: number }) => Number(t.type_id), copy.trades),
      ...map(Number, keys(snapshot)),
      ...chain((c: ContractRow) => map((i) => Number(i.type_id), c.items), copy.contracts),
      ...chain((j: JobRow) => (j.product_type_id === null ? [] : [Number(j.product_type_id)]), copy.jobs),
    ])
  )
  const lookups: Lookups = {
    priceOf: (typeId, at) => cache.hulls?.[String(typeId)] ?? cache.prices[priceKey(typeId, at)] ?? null,
    billsOf: (id) => cache.bills[String(id)] ?? [],
    meOf: (id) => meOf[id] ?? 0,
  }
  const name = (typeId: number) => cache.names[String(typeId)] ?? `#${typeId}`

  const events = { A: eventsOf(copy, lookups, 'A'), B: eventsOf(copy, lookups, 'B') }
  const labels = chain(
    (w: 'A' | 'B') => map((m: Method) => [`${w} ${m}`, w, m] as const, ['fifo', 'average'] as Method[]),
    ['A', 'B'] as const
  )
  const timed = map(([label, w, m]) => {
    const t0 = performance.now()
    const result = replay(events[w], m)
    const t1 = performance.now()
    const again = replay(events[w], m)
    return { label, result, ms: t1 - t0, same: again.checksum === result.checksum }
  }, labels)
  const runs = Object.fromEntries(map((t) => [t.label, t.result], timed)) as Record<string, ReplayResult>
  const times = Object.fromEntries(map((t) => [t.label, t.ms], timed))
  const checksums = Object.fromEntries(map((t) => [t.label, t.same], timed))

  const unpriced = filter((v) => v === null, values(cache.prices)).length
  const noBill = filter((j: JobRow) => (cache.bills[String(j.blueprint_type_id)] ?? []).length === 0, copy.jobs).length
  const report = [
    '# Ledger stage 4 — lab report',
    '',
    `Copy: ${copy.trades.length} trades, ${copy.contracts.length} item exchange or auction contracts, ${copy.jobs.length} delivered jobs (${noBill} with no SDE bill), ${copy.mining.length} mining rows, ${size.asset_versions} asset versions, ${size.blueprint_versions} blueprint versions.`,
    `Group: ${group.registrationIds.length} characters, ${group.corporationIds.length} corporations.`,
    `First trade ${String(size.first_trade).slice(0, 10)}, first asset version ${String(size.first_asset).slice(0, 10)}, first mining day ${String(size.first_mining).slice(0, 10)}.`,
    `Public reads this run: ${reads} calls; Jita probes ${keys(cache.prices).length} (${unpriced} with no price).`,
    `PI export tax in the copy (not replayed, the copy has no place): ${Number(size.pi_export_tax).toLocaleString('en-US')} ISK.`,
    `Lab reads ${readMs.toFixed(0)} ms.`,
    '',
    ...knownCostSection(runs),
    ...agreementSection(runs, snapshot, name),
    ...methodSection(runs, name),
    ...marginSection(runs, name),
    ...unsourcedSection(runs, name),
    ...runSection(events, runs, times, checksums),
    `Total measure time ${((performance.now() - started) / 1000).toFixed(1)} s.`,
    `Checksums: ${map((l: string) => `${l} ${runs[l].checksum.slice(0, 12)}`, keys(runs)).join(', ')}.`,
    `Gross sold (way B, FIFO): ${formatCents(reduce((a: bigint, s: Sale) => a + s.revenue, 0n, sold(runs['B fifo'])))} ISK.`,
    '',
  ].join('\n')
  console.log(report)
}

const stage4Url = (raw: string | undefined): string => stage2Url(raw ?? LOCAL_STAGE4)

const commands: Record<string, (url: string) => void | Promise<void>> = {
  setup: (url) => {
    const dir = flag('--dir') ?? 'lab/ledger-copy'
    const extra = stage3Extra(dir)
    runSetup(url, setupSql(dir, { shapes: extra.shapes, after: [...extra.after, CONTRACT_TABLES_SQL] }))
  },
  measure: (url) => measure(url, flag('--dir') ?? 'lab/ledger-copy'),
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const command = commands[args[0] ?? '']
  if (command === undefined) {
    console.error('usage: pnpm run ledger-lab-stage4 -- setup [--dir <copy>] | measure [--dir <copy>]')
    process.exit(1)
  }
  Promise.resolve(command(stage4Url(process.env.LAB_STAGE4_DATABASE_URL))).catch((e) => {
    console.error(e instanceof Error ? e.message : String(e))
    process.exit(1)
  })
}
