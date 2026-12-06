// The ledger stage 5 lab (docs/ledger/stage-5.md, protocol steps 2 and 3;
// docs/ledger/lab.md "Stage 5").
//
//   pnpm run ledger-lab-stage5 -- setup [--dir lab/ledger-copy]    make the lab database and load a copy
//   pnpm run ledger-lab-stage5 -- measure [--dir lab/ledger-copy]  build, write, check and report
//
// `setup` is the stage 2 lab (src/ledger/labStage2.ts) with the contract
// tables of the copy as typed tables (CONTRACT_TABLES_SQL of stage 4), a
// stand-in auth.users, and the stage 5 migration on top. The same guard: the
// database is on this computer (C8) and its name starts with `ledger_`
// (LAB_STAGE5_DATABASE_URL, else `ledger_stage5` on the Supabase local stack).
//
// `measure` does what the job (src/jobs/ledgerBuild.js) does, on the lab:
// it reads the group's contracts and player donations from the copy, the
// Jita prices from production with the ANON key (200 probes to a call, a
// pause, stopped on the first error, kept in <dir>/stage5-public.json), runs
// the contract-sale rule and the build twice, writes two runs, checks them
// in the database, activates one, changes to the other and back, reads
// ledger_books for 90 days, runs the parallel run against
// src/app/market/payments.ts, and looks for the advance payments of the
// zero-price contracts in every journal row of the group (four readings,
// "Advance payments" below; the acceptors' corporations come from public
// ESI /characters/affiliation/, kept in <dir>/stage5-affiliation.json). It
// prints totals and counts only: no character and no corporation name.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

import { createClient } from '@supabase/supabase-js'
import { chain, join, map, reverse, splitEvery, toPairs } from 'ramda'

import { splitPrice } from '../app/industry/lift.ts'
import { accountParties } from '../app/market/contracts.ts'
import type { ContractTradeRow } from '../app/market/contracts.ts'
import {
  characterWallet,
  corporationWallet,
  fromCharacterJournal,
  fromCorpJournal,
  giftWallet,
  isGift,
  matchPayments,
} from '../app/market/payments.ts'
import { build, type Built, type NumberedEntry } from './build.ts'
import { LAB_USER, runSetup, setupSql, stage2Url } from './labStage2.ts'
import { CONTRACT_TABLES_SQL } from './labStage4.ts'
import { formatCents, toCents } from './money.ts'
import { compare, type ContractMatches } from './parallelRun.ts'
import {
  ACCOUNT,
  DEPOSIT_DAYS,
  RULE_VERSION,
  completedAt,
  contractSales,
  depositCheck,
  groupOf,
  isZeroPriceSale,
  payeeKeys,
  priceProbes,
  toContract,
  toDonation,
  totalsOf,
  type Contract,
  type ContractDbRow,
  type Donation,
  type ItemDbRow,
  type JournalDbRow,
  type Prices,
} from './receivable.ts'
import { priceKey } from './replayEvents.ts'

const LOCAL_STAGE5 = 'postgresql://postgres:postgres@127.0.0.1:54322/ledger_stage5'
export const MIGRATION = 'supabase/migrations/20261201184116_ledger_run.sql'
export const DEPOSITS_MIGRATION = 'supabase/migrations/20261203162505_ledger_deposits.sql'
const PROBES_PER_CALL = 200
const PAUSE_MS = 300
// An account with no registration in the copy: the outsider of I-11.
const OUTSIDER = '00000000-0000-0000-0000-0000000000ff'

// pnpm 12 passes a literal `--` through; skip it.
const args = process.argv.slice(2).filter((a, i) => !(i === 0 && a === '--'))
const flag = (name: string): string | undefined => {
  const i = args.indexOf(name)
  return i === -1 ? undefined : args[i + 1]
}

// ── psql ────────────────────────────────────────────────────────────────────

// `asGroup`: the read runs as the role `authenticated` with lab.uid set, so
// RLS decides what it sees, as for a signed-in member.
const psqlText = (url: string, sql: string, uid: string = LAB_USER, asGroup = false): string =>
  execFileSync('psql', [url, '-X', '-At', '-v', 'ON_ERROR_STOP=1', '-c', sql], {
    encoding: 'utf8',
    maxBuffer: 1 << 30,
    env: { ...process.env, PGOPTIONS: `-c lab.uid=${uid}${asGroup ? ' -c role=authenticated' : ''}` },
  }).trim()

const queryJson = <T>(url: string, sql: string, uid?: string, asGroup = false): T =>
  JSON.parse(psqlText(url, sql, uid, asGroup) || 'null') as T

const psqlScript = (url: string, script: string) =>
  execFileSync('psql', [url, '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f', '-'], {
    input: script,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'inherit'],
  })

const timed = <T>(f: () => T): [T, number] => {
  const t0 = performance.now()
  const value = f()
  return [value, performance.now() - t0]
}

// ── reading the lab ─────────────────────────────────────────────────────────

type GroupRow = { registration_id: string | null; character_id: number | null; corporation_id: number | null }

const arrayOf = (ids: readonly (string | number)[], cast: string): string =>
  ids.length === 0
    ? `array[]::${cast}[]`
    : `array[${ids.map((id) => `'${String(id).replace(/'/g, "''")}'`).join(',')}]::${cast}[]`

const GROUP_SQL = `select coalesce(json_agg(g), '[]') from public.ledger_group() g`

type ContractJson = ContractDbRow & { status: string | null; items: ItemDbRow[] }

// The item exchanges the group issued (character, or the corporation for a
// for-corporation contract), with the current status and the items.
const contractsSql = (characterIds: number[], corporationIds: number[]) => `
select coalesce(json_agg(json_build_object(
  'contract_id', c.contract_id, 'type', c.type, 'for_corporation', c.for_corporation,
  'issuer_id', c.issuer_id, 'issuer_corporation_id', c.issuer_corporation_id, 'acceptor_id', c.acceptor_id,
  'price', c.price, 'reward', c.reward, 'date_accepted', c.date_accepted, 'date_completed', c.date_completed,
  'status', st.status,
  'items', coalesce((
    select json_agg(json_build_object('contract_id', i.contract_id, 'type_id', i.type_id, 'quantity', i.quantity,
                                      'is_included', i.is_included) order by i.record_id)
    from ledger_lab.s4_contract_item i where i.contract_id = c.contract_id), '[]')
) order by c.contract_id), '[]')
from ledger_lab.s4_contract c
left join ledger_lab.s4_contract_status st using (contract_id)
where c.type = 'item_exchange'
  and (c.issuer_id = any (${arrayOf(characterIds, 'bigint')})
    or c.issuer_corporation_id = any (${arrayOf(corporationIds, 'bigint')}))`

// Every player_donation of the group's wallets (the rule keeps money in from
// outside; payments.ts filters for itself).
const donationsSql = (registrationIds: string[], corporationIds: number[]) => `
select json_build_object(
  'character', (select coalesce(json_agg(j order by j.entry_id), '[]') from (
     select registration_id, entry_id, date, amount, first_party_id from public.character_wallet_journal
     where ref_type = 'player_donation' and registration_id = any (${arrayOf(registrationIds, 'uuid')})) j),
  'corporation', (select coalesce(json_agg(j order by j.entry_id), '[]') from (
     select corporation_id, division, entry_id, date, amount, first_party_id from public.corp_wallet_journal
     where ref_type = 'player_donation' and corporation_id = any (${arrayOf(corporationIds, 'bigint')})) j),
  'as_of', greatest(
     (select max(date) from public.character_wallet_journal where registration_id = any (${arrayOf(registrationIds, 'uuid')})),
     (select max(date) from public.corp_wallet_journal where corporation_id = any (${arrayOf(corporationIds, 'bigint')}))))`

// ── public prices (anon key, cached) ───────────────────────────────────────

type PublicCache = { prices: Record<string, { price: number | null; exact: boolean }>; hulls: Record<string, number> }

const anon = () => {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !key)
    throw new Error('NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY must be set for the public reads')
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

type PriceAt = {
  type_id: number
  as_of: string
  buy_max: number | null
  sell_min: number | null
  exact: boolean | null
}

const readPublic = async (
  dir: string,
  probes: { type_id: number; as_of: string }[]
): Promise<[PublicCache, number]> => {
  const file = resolve(dir, 'stage5-public.json')
  const cache: PublicCache = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { prices: {}, hulls: {} }
  const missing = probes.filter((p) => cache.prices[priceKey(p.type_id, Date.parse(p.as_of))] === undefined)
  const needHulls = Object.keys(cache.hulls).length === 0
  if (missing.length === 0 && !needHulls) return [cache, 0]
  const client = anon()
  const chunks = splitEvery(PROBES_PER_CALL, missing)
  await chunks.reduce(async (prev: Promise<void>, chunk) => {
    await prev
    const { data, error } = await client.rpc('market_price_at', { market_id: 'jita', probes: chunk })
    if (error) throw new Error(`market_price_at: ${error.message} — stopped`)
    const byKey = new Map(
      map((p: PriceAt) => [priceKey(Number(p.type_id), Date.parse(p.as_of)), p] as const, (data ?? []) as PriceAt[])
    )
    chunk.forEach((p) => {
      const key = priceKey(p.type_id, Date.parse(p.as_of))
      const found = byKey.get(key)
      cache.prices[key] =
        found === undefined
          ? { price: null, exact: true }
          : {
              price: splitPrice(
                found.buy_max == null ? null : Number(found.buy_max),
                found.sell_min == null ? null : Number(found.sell_min)
              ),
              exact: found.exact !== false,
            }
    })
    await sleep(PAUSE_MS)
  }, Promise.resolve())
  if (needHulls) {
    const { data, error } = await client.from('hull_price').select('type_id, price')
    if (error) throw new Error(`hull_price: ${error.message} — stopped`)
    cache.hulls = Object.fromEntries(
      map((h: { type_id: number; price: number }) => [String(h.type_id), Number(h.price)], data ?? [])
    )
  }
  writeFileSync(file, JSON.stringify(cache))
  return [cache, chunks.length + (needHulls ? 1 : 0)]
}

const pricesOf = (cache: PublicCache): Prices => ({
  at: new Map(toPairs(cache.prices)),
  hulls: new Map(map(([k, v]: [string, number]) => [Number(k), v] as [number, number], toPairs(cache.hulls))),
})

// ── writing a run (the lab only) ───────────────────────────────────────────

const csvField = (v: string | number | boolean | null): string => {
  if (v === null) return ''
  const s = String(v)
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

const writeCsv = (file: string, rows: (string | number | boolean | null)[][]) =>
  writeFileSync(
    file,
    join(
      '\n',
      map((r) => join(',', map(csvField, r)), rows)
    ) + '\n'
  )

// Writes one run as the job does (status building), in one transaction, and
// returns its id and the time of the write and of ledger_run_check().
const writeRun = (url: string, dir: string, built: Built, params: object, label: string) => {
  const id = Number(
    psqlText(
      url,
      `insert into public.ledger_run (user_id, kind, params, rule_version, entry_count, line_count, checksum)
       values ('${LAB_USER}', 'receivable', '${JSON.stringify(params)}', ${RULE_VERSION}, ${built.counts.entries}, ${built.counts.lines}, '${built.checksum}')
       returning id`
    ).split('\n')[0]
  )
  const entries = resolve(dir, `stage5-${label}-entries.csv`)
  const lines = resolve(dir, `stage5-${label}-lines.csv`)
  writeCsv(
    entries,
    map(
      (e: NumberedEntry) => [
        id,
        e.entryId,
        new Date(e.eventAt).toISOString(),
        e.sourceKind,
        e.sourceId,
        e.estimated,
        e.memo,
      ],
      built.entries
    )
  )
  writeCsv(
    lines,
    chain(
      (e: NumberedEntry) =>
        map(
          (l) => [
            id,
            l.entryId,
            l.lineNo,
            l.account,
            String(l.amountCents),
            l.registrationId,
            l.corporationId,
            l.counterpartyId,
            l.typeId,
            l.units === null ? null : String(l.units),
          ],
          e.lines
        ),
      built.entries
    )
  )
  const q = (p: string) => `'${p.replace(/'/g, "''")}'`
  const [, writeMs] = timed(() =>
    psqlScript(
      url,
      join('\n', [
        'begin;',
        `\\copy public.ledger_entry (run_id, entry_id, event_at, source_kind, source_id, estimated, memo) from ${q(entries)} with (format csv)`,
        `\\copy public.ledger_line (run_id, entry_id, line_no, account_code, amount_cents, registration_id, corporation_id, counterparty_id, type_id, units) from ${q(lines)} with (format csv)`,
        'commit;',
        '',
      ])
    )
  )
  const [checks, checkMs] = timed(() => queryJson<Record<string, any>>(url, `select public.ledger_run_check(${id})`))
  return { id, writeMs, checks, checkMs }
}

// ── advance payments (the lab only) ─────────────────────────────────────────

// Today's corporation of each acceptor, from public ESI (no token), one id to
// a call so that an id that is not a character fails alone. Kept in
// <dir>/stage5-affiliation.json.
const readAffiliation = async (dir: string, ids: readonly number[]): Promise<Record<string, number>> => {
  const file = resolve(dir, 'stage5-affiliation.json')
  const cache: { corporationOf: Record<string, number>; none: number[] } = existsSync(file)
    ? JSON.parse(readFileSync(file, 'utf8'))
    : { corporationOf: {}, none: [] }
  const missing = ids.filter((id) => cache.corporationOf[String(id)] === undefined && !cache.none.includes(id))
  await missing.reduce(async (prev: Promise<void>, id) => {
    await prev
    const response = await fetch('https://esi.evetech.net/latest/characters/affiliation/', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify([id]),
    })
    const body = response.ok ? ((await response.json()) as { character_id: number; corporation_id: number }[]) : []
    if (body.length === 1) cache.corporationOf[String(id)] = body[0].corporation_id
    else cache.none.push(id)
    await sleep(PAUSE_MS)
  }, Promise.resolve())
  writeFileSync(file, JSON.stringify(cache))
  return Object.fromEntries(
    ids.flatMap((id) => {
      const corp = cache.corporationOf[String(id)]
      return corp === undefined ? [] : [[String(id), corp]]
    })
  )
}

type PaymentRow = {
  registration_id: string | null
  corporation_id: number | null
  date: string
  ref_type: string
  amount: string
  first_party_id: number
}

// Every journal row of the group's wallets with money in from one of the
// payers.
const paymentsSql = (registrationIds: string[], corporationIds: number[], payers: number[]) => `
select coalesce(json_agg(j), '[]') from (
  select registration_id, null::bigint as corporation_id, date, ref_type, amount::text as amount, first_party_id
  from public.character_wallet_journal
  where registration_id = any (${arrayOf(registrationIds, 'uuid')}) and amount > 0
    and first_party_id = any (${arrayOf(payers, 'bigint')})
  union all
  select null, corporation_id, date, ref_type, amount::text, first_party_id
  from public.corp_wallet_journal
  where corporation_id = any (${arrayOf(corporationIds, 'bigint')}) and amount > 0
    and first_party_id = any (${arrayOf(payers, 'bigint')})
) j`

export type ReadingTotal = { contracts: number; rows: number; cents: bigint }
export type AdvanceSet = {
  label: string
  contracts: number
  estimateCents: bigint
  readings: Record<'A' | 'B' | 'C' | 'D', ReadingTotal>
  refTypes: Record<string, number>
}

// The capital ship contracts the owner named: completed 2026-07-15 to
// 2026-07-26 (UTC).
const CAPITALS = [Date.parse('2026-07-15T00:00:00Z'), Date.parse('2026-07-27T00:00:00Z')]
const DAY_MS = 86_400_000

const advanceReport = (
  group: ReturnType<typeof groupOf>,
  zeroPrice: readonly Contract[],
  affiliation: Record<string, number>,
  rows: readonly PaymentRow[],
  estimates: ReadonlyMap<number, bigint>
): AdvanceSet[] => {
  const perContract = map((c: Contract) => {
    const at = completedAt(c) as number
    const acceptor = c.acceptorId as number
    const acceptorCorp = affiliation[String(acceptor)]
    const payees = payeeKeys(group, c)
    const before = rows
      .filter((r) => Date.parse(r.date) <= at)
      .filter((r) => r.first_party_id === acceptor || (acceptorCorp !== undefined && r.first_party_id === acceptorCorp))
    const within = (r: PaymentRow) => at - Date.parse(r.date) <= DEPOSIT_DAYS * DAY_MS
    const toPayee = (r: PaymentRow) =>
      payees.has(r.registration_id !== null ? `r:${r.registration_id}` : `c:${r.corporation_id}`)
    const readings = {
      A: before.filter(
        (r) => r.ref_type === 'player_donation' && r.first_party_id === acceptor && toPayee(r) && within(r)
      ),
      B: before.filter((r) => r.first_party_id !== acceptor && toPayee(r) && within(r)),
      C: before.filter(within),
      D: before,
    }
    return { c, at, readings }
  }, zeroPrice)
  const setOf = (label: string, list: typeof perContract): AdvanceSet => ({
    label,
    contracts: list.length,
    estimateCents: list.reduce((sum, x) => sum + (estimates.get(x.c.contractId) ?? 0n), 0n),
    readings: Object.fromEntries(
      (['A', 'B', 'C', 'D'] as const).map((k) => [
        k,
        {
          contracts: list.filter((x) => x.readings[k].length > 0).length,
          rows: list.reduce((n, x) => n + x.readings[k].length, 0),
          cents: list.reduce((sum, x) => sum + x.readings[k].reduce((s2, r) => s2 + (toCents(r.amount) ?? 0n), 0n), 0n),
        },
      ])
    ) as AdvanceSet['readings'],
    refTypes: list.reduce((acc: Record<string, number>, x) => {
      x.readings.D.forEach((r) => {
        acc[r.ref_type] = (acc[r.ref_type] ?? 0) + 1
      })
      return acc
    }, {}),
  })
  const isCapital = (x: { at: number }) => x.at >= CAPITALS[0] && x.at < CAPITALS[1]
  return [
    setOf('All zero-price contracts', perContract),
    setOf('Capital ships (2026-07-15 to 2026-07-26)', perContract.filter(isCapital)),
    setOf(
      'The others',
      perContract.filter((x) => !isCapital(x))
    ),
  ]
}

// ── the report ──────────────────────────────────────────────────────────────

const isk = (cents: bigint): string => {
  const whole = formatCents(cents).replace(/\.\d\d$/, '')
  return `${Number(whole).toLocaleString('en-US')} ISK`
}

const measure = async (url: string, dir: string) => {
  const started = performance.now()
  const groupRows = queryJson<GroupRow[]>(url, GROUP_SQL)
  const group = groupOf(groupRows)
  const registrationIds = groupRows.filter((r) => r.registration_id !== null).map((r) => r.registration_id as string)
  const characterIds = groupRows.filter((r) => r.character_id !== null).map((r) => Number(r.character_id))
  const corporationIds = groupRows.filter((r) => r.registration_id === null).map((r) => Number(r.corporation_id))

  const [rawContracts, contractReadMs] = timed(() =>
    queryJson<ContractJson[]>(url, contractsSql(characterIds, corporationIds))
  )
  const contracts = map((c) => toContract(c, c.status, c.items), rawContracts)
  const [journal, donationReadMs] = timed(() =>
    queryJson<{ character: JournalDbRow[]; corporation: JournalDbRow[]; as_of: string }>(
      url,
      donationsSql(registrationIds, corporationIds)
    )
  )
  const donations = [...journal.character, ...journal.corporation]
    .map(toDonation)
    .filter((d): d is Donation => d !== null)
  const asOf = Date.parse(journal.as_of)

  const probes = priceProbes(group, contracts)
  const [cache, publicCalls] = await readPublic(dir, probes)
  const prices = pricesOf(cache)

  // Build twice; the second from the sources in the other order (I-6).
  const [result, foldMs] = timed(() =>
    contractSales({ group, contracts, donations, prices, asOf, depositDays: DEPOSIT_DAYS })
  )
  const [built, buildMs] = timed(() => build(result.entries))
  const again = build(
    contractSales({
      group,
      contracts: reverse(contracts),
      donations: reverse(donations),
      prices,
      asOf,
      depositDays: DEPOSIT_DAYS,
    }).entries
  )
  const check = depositCheck(result.entries, result.open)
  const totals = totalsOf(result)

  // Write, check, activate, change, go back.
  const params = { as_of: new Date(asOf).toISOString(), deposit_days: DEPOSIT_DAYS }
  const run1 = writeRun(url, dir, built, params, 'run1')
  const run2 = writeRun(url, dir, again, params, 'run2')
  const sizes = queryJson<Record<string, number>>(
    url,
    `select json_build_object('ledger_run', pg_total_relation_size('public.ledger_run'),
       'ledger_entry', pg_total_relation_size('public.ledger_entry'), 'ledger_line', pg_total_relation_size('public.ledger_line'))`
  )
  const activate = (id: number) =>
    queryJson<{ active: number; retired: number | null }>(url, `select public.ledger_run_activate(${id})`)
  const statusOf = () =>
    queryJson<Record<string, string>>(url, `select json_object_agg(id, status) from public.ledger_run`)
  const a1 = activate(run1.id)
  const a2 = activate(run2.id)
  const afterChange = statusOf()
  const a3 = activate(run1.id)
  const afterBack = statusOf()

  // ledger_books for 90 days as the group (authenticated, RLS), and I-12.
  const from = new Date(asOf - 90 * 86_400_000).toISOString()
  const to = new Date(asOf + 1000).toISOString()
  const booksSql = `select account_code, sum(amount) from public.ledger_books where date >= '${from}' and date < '${to}' group by account_code`
  const readMs = map(() => {
    const plan = psqlText(url, `explain (analyze, format json) ${booksSql}`, LAB_USER, true)
    return Number(JSON.parse(plan)[0]['Execution Time'])
  }, [1, 2, 3])
  const equation = (at: string) =>
    queryJson<{ kind: string; total: string }[]>(
      url,
      `select coalesce(json_agg(x), '[]') from (
         select a.kind, sum(b.amount)::text as total
         from public.ledger_books b join public.ledger_account a on a.code = b.account_code
         where b.date < '${at}'
         group by a.kind order by a.kind) x`,
      LAB_USER,
      true
    )
  const equationDates = ['2026-09-01T00:00:00Z', '2026-11-01T00:00:00Z', to]
  const equations = map((at) => {
    const kinds = equation(at)
    const sumCents = kinds.reduce((s, k) => s + (toCents(k.total) ?? 0n), 0n)
    return { at: at.slice(0, 10), sum: sumCents, kinds }
  }, equationDates)
  const runLines = queryJson<{ run: number; books: number }>(
    url,
    `select json_build_object('run', (select count(*) from public.ledger_line),
       'books', (select count(*) from public.ledger_books where source = 'run'))`,
    LAB_USER,
    true
  )
  const outsider = queryJson<Record<string, number>>(
    url,
    `select json_build_object('runs', (select count(*) from public.ledger_run),
       'entries', (select count(*) from public.ledger_entry), 'lines', (select count(*) from public.ledger_line),
       'books', (select count(*) from public.ledger_books))`,
    OUTSIDER,
    true
  )

  // The parallel run: payments.ts on the same contracts and journals.
  const ours = {
    characterIds: new Set(map(String, characterIds)),
    corporationIds: new Set(map(String, corporationIds)),
  }
  const parties = accountParties(characterIds, corporationIds)
  const tradeRows = map(
    (c) =>
      ({
        ...c,
        owner: { kind: 'character', registrationId: '' },
        title: null,
        start_location_id: null,
        seen_at: '',
      }) as unknown as ContractTradeRow,
    rawContracts
  )
  const gifts = tradeRows.filter(isGift(ours, parties))
  const characterIdOf = (registrationId: string) =>
    groupRows.find((r) => r.registration_id === registrationId)?.character_id ?? undefined
  const paymentDonations = [
    ...fromCharacterJournal(characterIdOf)(journal.character as any),
    ...fromCorpJournal(journal.corporation as any),
  ]
  const payments = matchPayments(gifts, paymentDonations)
  const walletOf = (d: Donation): string =>
    d.wallet.registrationId !== null
      ? characterWallet(characterIdOf(d.wallet.registrationId) ?? 0)
      : corporationWallet(d.wallet.corporationId)
  // The zero-price contracts of the rule: advance sales and gifts, with
  // their Jita estimate.
  const zeroPrice = contracts.filter(isZeroPriceSale(group))
  const estimateOf = new Map<number, bigint>([
    ...map((g) => [g.contractId, g.estimateCents] as [number, bigint], result.gifts),
    ...map(
      (c: Contract) =>
        [
          c.contractId,
          c.items
            .filter((i) => i.isIncluded && i.quantity > 0)
            .reduce(
              (sum, i) =>
                sum +
                BigInt(
                  Math.round(
                    (cache.hulls[String(i.typeId)] ??
                      cache.prices[priceKey(i.typeId, completedAt(c) as number)]?.price ??
                      0) * 100
                  )
                ) *
                  BigInt(i.quantity),
              0n
            ),
        ] as [number, bigint],
      zeroPrice.filter((c) => result.takenBy.has(c.contractId))
    ),
  ])
  const giftById = new Map(map((g) => [String(g.contract_id), g] as const, gifts))
  const contractIds = [...new Set([...estimateOf.keys(), ...map((g) => Number(g.contract_id), gifts)])].sort(
    (a, b) => a - b
  )
  const rows: ContractMatches[] = map((id) => {
    const taken = result.takenBy.get(id)
    const paid = payments.get(String(id))
    const gift = giftById.get(String(id))
    return {
      contractId: id,
      estimateCents: estimateOf.get(id) ?? 0n,
      rule:
        taken === undefined
          ? null
          : {
              wallet: walletOf(taken[0]),
              entryId: taken[0].entryId,
              amountCents: taken.reduce((sum, d) => sum + d.amountCents, 0n),
            },
      payments:
        paid === undefined || gift === undefined
          ? null
          : { wallet: giftWallet(gift) ?? '', entryId: paid.entry_id, amountCents: toCents(paid.amount) ?? 0n },
    }
  }, contractIds)
  const parallel = compare(rows)
  const onlyGift = contractIds.filter((id) => giftById.has(String(id)) && !estimateOf.has(id)).length
  const onlyRule = contractIds.filter((id) => !giftById.has(String(id)) && estimateOf.has(id)).length

  // Advance payments: every journal row of the group, money in, from the
  // acceptor of a zero-price contract or the acceptor's corporation, before
  // the contract completed.
  const acceptors = [...new Set(map((c) => c.acceptorId as number, zeroPrice))]
  const affiliation = await readAffiliation(dir, acceptors)
  const payers = [...new Set([...acceptors, ...map(Number, Object.values(affiliation))])]
  const [paymentRows, paymentReadMs] = timed(() =>
    queryJson<PaymentRow[]>(url, paymentsSql(registrationIds, corporationIds, payers))
  )
  const advance = advanceReport(group, zeroPrice, affiliation, paymentRows, estimateOf)

  const report = [
    '# Ledger stage 5 — lab report',
    '',
    `Group: ${registrationIds.length} characters, ${corporationIds.length} corporations. As of ${params.as_of} (newest journal row).`,
    `Read: ${rawContracts.length} item exchanges issued by the group (${contractReadMs.toFixed(0)} ms), ${journal.character.length + journal.corporation.length} player donations (${donationReadMs.toFixed(0)} ms), ${probes.length} price probes (${publicCalls} public calls this run), ${paymentRows.length} journal rows from acceptors and their corporations (${paymentReadMs.toFixed(0)} ms).`,
    `Fold ${foldMs.toFixed(0)} ms, build ${buildMs.toFixed(0)} ms.`,
    '',
    '## Counts',
    `Entries ${built.counts.entries}, lines ${built.counts.lines}, rows ${built.counts.rows}. Memos: ${JSON.stringify(built.memos)}.`,
    `Zero-price contracts to outsiders ${zeroPrice.length}: paid in advance ${totals.sales.count} (${isk(totals.sales.cents)} paid), gifts ${totals.gifts.count} (${isk(totals.gifts.estimateCents)} at the Jita split, not posted).`,
    `Deposits ${totals.count.deposited} (${isk(totals.deposited)}), taken by a contract ${totals.count.taken} (${isk(totals.taken)}), released ${totals.count.released} (${isk(totals.released)}), open ${totals.open.count} (${isk(totals.open.cents)}).`,
    `Revenue 4100 of the run: ${isk(-(built.balance[ACCOUNT.contractSales] ?? 0n))}; 4900 moved to 2200 and not back: ${isk(built.balance[ACCOUNT.otherIncome] ?? 0n)}; 2200 balance: ${isk(-(built.balance[ACCOUNT.customerDeposits] ?? 0n))}.`,
    `Bytes after two runs: ${JSON.stringify(sizes)}.`,
    '',
    '## Checks',
    `I-4: unbalanced entries in the build ${built.unbalanced}; database: ${JSON.stringify(run1.checks.balanced)}.`,
    `I-6: checksum ${built.checksum.slice(0, 16)}…; second build (sources in the other order) ${again.checksum === built.checksum ? 'same' : 'DIFFERENT'}; database checksums ${run1.checks.checksum?.ok && run2.checks.checksum?.ok ? 'agree with the build' : 'DIFFER'}.`,
    `ledger_run_check: run 1 ${run1.checks.ok ? 'ok' : 'FAILED'} (${run1.checkMs.toFixed(0)} ms), run 2 ${run2.checks.ok ? 'ok' : 'FAILED'}. Write of run 1 (one transaction, deferred balance trigger) ${run1.writeMs.toFixed(0)} ms.`,
    `I-10: activate run 1 ${JSON.stringify(a1)}; change to run 2 ${JSON.stringify(a2)} → ${JSON.stringify(afterChange)}; go back ${JSON.stringify(a3)} → ${JSON.stringify(afterBack)}.`,
    `I-11: the group reads ${runLines.run} lines of two runs and ${runLines.books} run lines in ledger_books (the active run); an outsider reads ${JSON.stringify(outsider)}.`,
    `I-12 over ledger_books (sum of all kinds, cents): ${map((e) => `${e.at} ${String(e.sum)}`, equations).join('; ')}.`,
    `I-12 by kind at ${equations[2].at}: ${JSON.stringify(equations[2].kinds)}.`,
    `I-14: rows ${built.counts.rows}; a budget of this count + 20% is ${Math.ceil(built.counts.rows * 1.2)}.`,
    `Deposit: ${JSON.stringify(check)}; database ${JSON.stringify(run1.checks.deposit)}; deposited − taken − released − open = ${String(totals.deposited - totals.taken - totals.released - totals.open.cents)} cents.`,
    `ledger_books, 90 days (${from.slice(0, 10)} to ${params.as_of.slice(0, 10)}), as the group: ${map((m) => `${m.toFixed(0)} ms`, readMs).join(', ')} (execution time, three reads).`,
    '',
    '## Parallel run with payments.ts',
    `Contracts: the rule ${estimateOf.size}, payments.ts gifts ${gifts.length}; payments.ts only ${onlyGift}; the rule only ${onlyRule}.`,
    ...map(
      ([k, v]) =>
        `- ${k}: ${v.count} contracts, estimate ${isk(v.estimateCents)}, paid by the rule's deposits ${isk(v.rulePaidCents)}, paid by the payments.ts match ${isk(v.paymentsPaidCents)}`,
      toPairs(parallel)
    ),
    '',
    '## Advance payments',
    `Acceptors ${acceptors.length}, of which ${Object.keys(affiliation).length} with a corporation from ESI affiliation (today's corporation, not the one at the time).`,
    'Readings (journal rows, money in, before the contract completed):',
    '- A (the rule): player_donation from the acceptor into the issuing character or its corporation, at most 90 days before.',
    "- B: as A, but from the acceptor's corporation, any ref_type.",
    "- C: any ref_type, from the acceptor or the acceptor's corporation, into any wallet of the group, at most 90 days before.",
    '- D: as C, at any time before the contract.',
    ...map(
      (set: AdvanceSet) =>
        `- ${set.label}: ${set.contracts} contracts, estimate ${isk(set.estimateCents)}. ${map(
          ([k, v]: [string, ReadingTotal]) => `${k} ${v.contracts} contracts, ${v.rows} rows, ${isk(v.cents)}`,
          toPairs(set.readings)
        ).join('; ')}. Ref types (D): ${JSON.stringify(set.refTypes)}.`,
      advance
    ),
    '',
    `Total ${((performance.now() - started) / 1000).toFixed(1)} s.`,
  ].join('\n')
  console.log(report)
}

const stage5Url = (raw: string | undefined): string => stage2Url(raw ?? LOCAL_STAGE5)

export const stage5After = [
  CONTRACT_TABLES_SQL,
  'create table if not exists auth.users (id uuid primary key);',
  `insert into auth.users values ('${LAB_USER}') on conflict do nothing;`,
  `\\i ${MIGRATION}`,
  `\\i ${DEPOSITS_MIGRATION}`,
]

const commands: Record<string, (url: string) => void | Promise<void>> = {
  setup: (url) => {
    const dir = flag('--dir') ?? 'lab/ledger-copy'
    if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`no copy at ${dir}`)
    runSetup(url, setupSql(dir, { shapes: [], after: stage5After }))
  },
  measure: (url) => measure(url, flag('--dir') ?? 'lab/ledger-copy'),
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const command = commands[args[0] ?? '']
  if (command === undefined) {
    console.error('usage: pnpm run ledger-lab-stage5 -- setup [--dir <copy>] | measure [--dir <copy>]')
    process.exit(1)
  }
  Promise.resolve(command(stage5Url(process.env.LAB_STAGE5_DATABASE_URL))).catch((e) => {
    console.error(e instanceof Error ? e.message : String(e))
    process.exit(1)
  })
}
