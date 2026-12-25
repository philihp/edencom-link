// ledger-build: one full build of the stored ledger run of one group (ledger
// stage 5, docs/ledger/stage-5.md "The build"; docs/ledger/plan.md layer 4).
// Run by hand: no cron, no workflow, until gate 5.
//
//   pnpm run ledger-build -- --user <uuid> --dry-run        read, compute, print; write nothing
//   pnpm run ledger-build -- --user <uuid> [--budget N]     write a new run, then check it
//   pnpm run ledger-build -- --activate <run id>            make a checked run the active run
//
// The run kind of stage 5 is `receivable`: the contract-sale rule of
// src/ledger/receivable.ts (customer deposits, advance sales, gifts, and,
// from rule version 3, capital contracts whose payment was not found). The
// SDE group of each offered type comes from sde_published_type. A build
// is not incremental: it reads all of the group's zero-price contracts and
// its player donations, folds them in event order, and writes a NEW run with
// status `building`. ledger_run_check() then checks it in the database and
// sets it `checked`. Activation is a separate call (I-10): the owner or the
// gate review makes it.
//
// Load (guard C2): reads are keyset pages of at most 1,000 rows, each an
// equality on the owner (a registration or a corporation) and a range on the
// key, with a pause after each page; prices go 200 probes to a call. The
// write stops before it starts when the rows are above the budget (I-14).
// The job writes ONLY to ledger_run, ledger_entry and ledger_line (guard C1;
// .github/scripts/check-ledger-sources.mjs); it counts the rows of the five
// wallet tables of the group before and after the write (I-1).
import { setTimeout as sleep } from 'node:timers/promises'

import { chain, groupBy, map, splitEvery, uniqBy } from 'ramda'

import { splitPrice } from '../app/industry/lift.ts'
import { batchesOf, build, entryRow, fitsBudget, lineRow } from '../ledger/build.ts'
import { formatCents } from '../ledger/money.ts'
import {
  RULE_VERSION,
  WINDOWS,
  groupOf,
  offeredTypeIds,
  mayBeZeroPriceSale,
  priceProbes,
  contractSales,
  depositCheck,
  toContract,
  toDonation,
  totalsOf,
} from '../ledger/receivable.ts'
import { parallelReport } from '../ledger/parallelReport.ts'
import { priceKey } from '../ledger/replayEvents.ts'
import { sudoSupabase } from '../supabase.js'
import { cli } from './lib.js'

const TAG = 'ledger-build'
const PAGE = 1000
const PAUSE_MS = 200
const PROBES_PER_CALL = 200
const IDS_PER_CALL = 200
const LINES_PER_BATCH = 1000
// The lab count of rule version 2 (972 rows, 2026-12-03) plus 20%
// (docs/ledger/measurements.md "Stage 5, rule version 2"). Above it the job
// writes nothing and reports (I-14).
export const DEFAULT_BUDGET = 1167

const db = sudoSupabase

const rowsOf = ({ data, error }, what) => {
  if (error) throw new Error(`${what}: ${error.message} — stopped`)
  return data ?? []
}

// Keyset pages: `query(last)` gives one page after the key `last`; the page
// is in key order. Tail-recursive, as CLAUDE.md asks.
const pages = async (query, keyOf, what, last = null, acc = []) => {
  const rows = rowsOf(await query(last), what)
  acc.push(...rows)
  await sleep(PAUSE_MS)
  return rows.length < PAGE ? acc : pages(query, keyOf, what, keyOf(rows[rows.length - 1]), acc)
}

// One call after the other, with the pause.
const inTurn = async (items, call) => {
  const acc = []
  await items.reduce(async (prev, item) => {
    await prev
    acc.push(await call(item))
    await sleep(PAUSE_MS)
  }, Promise.resolve())
  return acc
}

// ── the group (as ledger_group() reads it for the caller) ──────────────────

const readGroup = async (userId) => {
  const registrations = rowsOf(
    await db.from('registration').select('id, character_id, corporation_id').eq('user_id', userId),
    'registration'
  )
  const ids = map((r) => r.id, registrations)
  const access =
    ids.length === 0
      ? []
      : rowsOf(
          await db
            .from('corp_job_access')
            .select('registration_id, corporation_id')
            .eq('job', 'corp-structures')
            .in('registration_id', ids),
          'corp_job_access'
        )
  const corpOf = new Map(map((r) => [r.id, r.corporation_id], registrations))
  const corporations = [
    ...new Set(
      map(
        (a) => Number(a.corporation_id),
        access.filter(
          (a) =>
            corpOf.get(a.registration_id) != null && Number(corpOf.get(a.registration_id)) === Number(a.corporation_id)
        )
      )
    ),
  ]
  const rows = [
    ...map((r) => ({ registration_id: r.id, character_id: r.character_id, corporation_id: null }), registrations),
    ...map((c) => ({ registration_id: null, character_id: null, corporation_id: c }), corporations),
  ]
  return { rows, registrationIds: ids, corporationIds: corporations }
}

// ── the sources (reads only) ───────────────────────────────────────────────

const CONTRACT_COLUMNS =
  'contract_id, type, for_corporation, issuer_id, issuer_corporation_id, acceptor_id, price, reward, date_accepted, date_completed'

const ownerSides = (g) => [
  ...map((id) => ({ kind: 'character', column: 'registration_id', id }), g.registrationIds),
  ...map((id) => ({ kind: 'corp', column: 'corporation_id', id }), g.corporationIds),
]

const readContractFacts = (owner) =>
  pages(
    (last) => {
      const q = db
        .from(`${owner.kind}_contract`)
        .select(CONTRACT_COLUMNS)
        .eq(owner.column, owner.id)
        .eq('type', 'item_exchange')
        .order('contract_id')
        .limit(PAGE)
      return last === null ? q : q.gt('contract_id', last)
    },
    (r) => r.contract_id,
    `${owner.kind}_contract`
  )

const readStatuses = async (owner, contractIds) =>
  chain(
    (rows) => rows,
    await inTurn(splitEvery(IDS_PER_CALL, contractIds), async (chunk) =>
      rowsOf(
        await db
          .from(`${owner.kind}_contract_status`)
          .select('contract_id, status')
          .eq(owner.column, owner.id)
          .in('contract_id', chunk),
        `${owner.kind}_contract_status`
      )
    )
  )

const readItems = async (owner, contractIds) =>
  chain(
    (rows) => rows,
    await inTurn(splitEvery(IDS_PER_CALL, contractIds), async (chunk) =>
      rowsOf(
        await db
          .from(`${owner.kind}_contract_item`)
          .select('contract_id, type_id, quantity, is_included')
          .eq(owner.column, owner.id)
          .in('contract_id', chunk)
          .limit(100000),
        `${owner.kind}_contract_item`
      )
    )
  )

// The zero-price contracts to an outsider, with their status and items.
const readContracts = async (g, group) => {
  const perOwner = await inTurn(ownerSides(g), async (owner) => {
    const facts = (await readContractFacts(owner)).filter(mayBeZeroPriceSale(group))
    const ids = map((r) => r.contract_id, facts)
    const status = new Map(map((s) => [Number(s.contract_id), s.status], await readStatuses(owner, ids)))
    const finished = facts.filter((r) => status.get(Number(r.contract_id)) === 'finished')
    const items = groupBy(
      (i) => String(i.contract_id),
      await readItems(
        owner,
        map((r) => r.contract_id, finished)
      )
    )
    return map((r) => toContract(r, 'finished', items[String(r.contract_id)] ?? []), finished)
  })
  // A contract can be in a character table and a corporation table; the facts
  // are the same, so the first is kept.
  return uniqBy((c) => c.contractId, perOwner.flat())
}

const DIVISIONS = [1, 2, 3, 4, 5, 6, 7]

const readDonationsOf = (table, filters, what) =>
  pages(
    (last) => {
      const q = filters(
        db
          .from(table)
          .select(
            `${table === 'corp_wallet_journal' ? 'corporation_id, division' : 'registration_id'}, entry_id, date, amount, first_party_id`
          )
      )
        .eq('ref_type', 'player_donation')
        .gt('amount', 0)
        .order('entry_id')
        .limit(PAGE)
      return last === null ? q : q.gt('entry_id', last)
    },
    (r) => r.entry_id,
    what
  )

const readDonations = async (g) => {
  const characters = await inTurn(g.registrationIds, (id) =>
    readDonationsOf('character_wallet_journal', (q) => q.eq('registration_id', id), 'character_wallet_journal')
  )
  const corporations = await inTurn(
    chain((c) => map((d) => [c, d], DIVISIONS), g.corporationIds),
    ([c, d]) =>
      readDonationsOf('corp_wallet_journal', (q) => q.eq('corporation_id', c).eq('division', d), 'corp_wallet_journal')
  )
  return [...characters.flat(), ...corporations.flat()].map(toDonation).filter((d) => d !== null)
}

// asOf: the newest journal row of the group, so that a rebuild of the same
// sources releases the same deposits (I-6).
const readAsOf = async (g) => {
  const newest = await inTurn(ownerSides(g), async (owner) =>
    rowsOf(
      await db
        .from(owner.kind === 'character' ? 'character_wallet_journal' : 'corp_wallet_journal')
        .select('date')
        .eq(owner.column, owner.id)
        .order('date', { ascending: false })
        .limit(1),
      'newest journal row'
    )
  )
  const dates = map((r) => Date.parse(r.date), newest.flat())
  return dates.length === 0 ? 0 : Math.max(...dates)
}

// The SDE group of each offered type, for the capital window of rule 3.
const readTypeGroups = async (typeIds) => {
  const answers = await inTurn(splitEvery(IDS_PER_CALL, typeIds), async (chunk) =>
    rowsOf(await db.from('sde_published_type').select('type_id, group_id').in('type_id', chunk), 'sde_published_type')
  )
  return new Map(map((r) => [Number(r.type_id), Number(r.group_id)], answers.flat()))
}

const readPrices = async (probes) => {
  const answers = await inTurn(splitEvery(PROBES_PER_CALL, probes), async (chunk) =>
    rowsOf(await db.rpc('market_price_at', { market_id: 'jita', probes: chunk }), 'market_price_at')
  )
  const at = new Map(
    map((p) => {
      const price = splitPrice(
        p.buy_max == null ? null : Number(p.buy_max),
        p.sell_min == null ? null : Number(p.sell_min)
      )
      return [priceKey(Number(p.type_id), Date.parse(p.as_of)), { price, exact: p.exact !== false }]
    }, answers.flat())
  )
  const hulls = new Map(
    map(
      (h) => [Number(h.type_id), Number(h.price)],
      rowsOf(await db.from('hull_price').select('type_id, price'), 'hull_price')
    )
  )
  return { at, hulls }
}

// ── I-1: the five wallet tables of the group are not touched ───────────────

const SOURCE_COUNTS = [
  ['character_wallet', 'registration_id'],
  ['character_wallet_journal', 'registration_id'],
  ['character_wallet_transaction', 'registration_id'],
  ['corp_wallet_journal', 'corporation_id'],
  ['corp_wallet_transaction', 'corporation_id'],
]

const sourceCounts = async (g) =>
  Object.fromEntries(
    await inTurn(SOURCE_COUNTS, async ([table, column]) => {
      const ids = column === 'registration_id' ? g.registrationIds : g.corporationIds
      if (ids.length === 0) return [table, 0]
      const { count, error } = await db.from(table).select('*', { count: 'exact', head: true }).in(column, ids)
      if (error) throw new Error(`${table} count: ${error.message} — stopped`)
      return [table, count]
    })
  )

// ── the write (the three ledger tables only) ───────────────────────────────

const insertRun = async (userId, params, built, marks) =>
  rowsOf(
    await db
      .from('ledger_run')
      .insert({
        user_id: userId,
        kind: 'receivable',
        params,
        rule_version: RULE_VERSION,
        source_marks: marks,
        entry_count: built.counts.entries,
        line_count: built.counts.lines,
        checksum: built.checksum,
      })
      .select('id'),
    'ledger_run insert'
  )[0].id

// Entries, then their lines, one batch at a time: the lines of an entry go in
// one request, so the deferred balance check of that request passes.
const writeBatch = async (runId, batch) => {
  rowsOf(await db.from('ledger_entry').insert(map((e) => entryRow(runId, e), batch)), 'ledger_entry insert')

  rowsOf(
    await db.from('ledger_line').insert(chain((e) => map((l) => lineRow(runId, l), e.lines), batch)),
    'ledger_line insert'
  )
}

// ── the report ─────────────────────────────────────────────────────────────

const centsText = (o) => JSON.parse(JSON.stringify(o, (_k, v) => (typeof v === 'bigint' ? formatCents(v) : v)))

const args = process.argv.slice(2)
const flag = (name) => {
  const i = args.indexOf(name)
  return i === -1 ? undefined : args[i + 1]
}

// The rule's three numbers, as the run's params store them.
export const windowParams = {
  deposit_days: WINDOWS.depositDays,
  capital_days: WINDOWS.capitalDays,
  hold_min_isk: formatCents(WINDOWS.holdMinCents),
}

export const runLedgerBuild = async ({ userId, dryRun = false, budget = DEFAULT_BUDGET } = {}) => {
  if (!userId) throw new Error('--user <account uuid> is required')
  const started = Date.now()
  const g = await readGroup(userId)
  const group = groupOf(g.rows)
  const contracts = await readContracts(g, group)
  const donations = await readDonations(g)
  const asOf = await readAsOf(g)
  const prices = await readPrices(priceProbes(group, contracts))
  const typeGroups = await readTypeGroups(offeredTypeIds(group, contracts))
  const result = contractSales({ group, contracts, donations, prices, asOf, typeGroups, windows: WINDOWS })
  const built = build(result.entries)
  const check = depositCheck(result.entries, result.open)
  const report = {
    group: { characters: g.registrationIds.length, corporations: g.corporationIds.length },
    read: {
      contracts: contracts.length,
      donations: donations.length,
      priceProbes: prices.at.size,
      typeGroups: typeGroups.size,
    },
    asOf: new Date(asOf).toISOString(),
    counts: built.counts,
    budget,
    memos: built.memos,
    totals: totalsOf(result),
    checks: { I4: built.unbalanced === 0, I12: built.equation, deposit: check },
    checksum: built.checksum,
    // Gate 5: the rule beside /market's payment match (stage-5.md).
    parallel: parallelReport({ groupRows: g.rows, contracts, donations, result }),
  }
  if (dryRun) {
    console.log(JSON.stringify({ job: TAG, dryRun: true, ...centsText(report), ms: Date.now() - started }))
    return report
  }
  if (!fitsBudget(built.counts, budget)) {
    console.log(JSON.stringify({ job: TAG, stoppedAtBudget: true, ...centsText(report) }))
    throw new Error(`I-14: ${built.counts.rows} rows is above the budget of ${budget}; nothing written`)
  }
  if (built.unbalanced > 0 || !check.ok) throw new Error('the build failed its own checks; nothing written')

  const before = await sourceCounts(g)
  const marks = {
    as_of: new Date(asOf).toISOString(),
    newest_contract_id: contracts.reduce((m, c) => Math.max(m, c.contractId), 0),
    newest_donation_at: donations.reduce((m, d) => (d.date > m ? d.date : m), ''),
  }
  const runId = await insertRun(userId, { as_of: marks.as_of, ...windowParams }, built, marks)
  await inTurn(batchesOf(built.entries, LINES_PER_BATCH), (batch) => writeBatch(runId, batch))
  const checks = rowsOf(await db.rpc('ledger_run_check', { p_run_id: runId }), 'ledger_run_check')
  const after = await sourceCounts(g)
  const i1 = JSON.stringify(before) === JSON.stringify(after)
  console.log(
    JSON.stringify({
      job: TAG,
      runId,
      ...centsText(report),
      databaseChecks: checks,
      I1: { ok: i1, before, after },
      ms: Date.now() - started,
    })
  )
  if (!i1) throw new Error('I-1: a wallet table changed during the build — stop (plan.md stop conditions)')
  return { ...report, runId, databaseChecks: checks }
}

export const activateRun = async (runId) => {
  const answer = rowsOf(await db.rpc('ledger_run_activate', { p_run_id: runId }), 'ledger_run_activate')
  console.log(JSON.stringify({ job: TAG, activate: answer }))
  return answer
}

cli(import.meta.url, TAG, () =>
  flag('--activate') !== undefined
    ? activateRun(Number(flag('--activate')))
    : runLedgerBuild({
        userId: flag('--user'),
        dryRun: args.includes('--dry-run'),
        budget: flag('--budget') === undefined ? DEFAULT_BUDGET : Number(flag('--budget')),
      })
)
