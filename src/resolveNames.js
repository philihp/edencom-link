import { filter, isNil, map, pick, pipe, prop, propEq, reduce, reject, splitEvery, uniq, unnest } from 'ramda'

import { universeNames } from './esi.js'
import { sudoSupabase } from './supabase.js'

const LOOKBACK_MS = 30 * 24 * 60 * 60 * 1000
const BATCH_SIZE = 1000
const PAGE_SIZE = 1000

// id → Number(id), point-free.
const idToNumber = pipe(prop('id'), Number)

// Ids known to universe_name already, as a Set for O(1) membership checks.
const knownIdSet = pipe(map(idToNumber), (ids) => new Set(ids))

// Page an unfiltered (or coarsely filtered) select past PostgREST's max_rows
// (1000) cap until a short page signals the end (same pattern as
// src/app/market/page.tsx / src/app/structure/revenue/page.tsx). Every table
// read below grows past 1000 rows over time (corp_wallet_journal,
// corp_wallet_transaction, universe_name itself, …); an unpaged .select()
// silently truncates to an arbitrary first page, which can drop the very ids
// a resolver is looking for and leave their names unresolved forever.
const selectAllRows = async (build) => {
  const rows = []
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await build(from, from + PAGE_SIZE - 1)
    if (error) throw error
    if (!data || data.length === 0) break
    rows.push(...data)
    if (data.length < PAGE_SIZE) break
  }
  return rows
}

// The `known` universe_name lookup for a given set of candidate ids: chunk the
// ids themselves (BATCH_SIZE per .in() call, same cap as resolveAllIds) rather
// than range-paging the response, since each chunk's result can never exceed
// the chunk size.
const knownIdsAmong = async (ids) => {
  const known = []
  for (const batch of splitEvery(BATCH_SIZE, [...ids])) {
    const { data, error } = await sudoSupabase.from('universe_name').select('id').in('id', batch)
    if (error) throw error
    known.push(...(data ?? []))
  }
  return knownIdSet(known)
}

// The distinct positive ids one of the database's id-harvest functions answers
// (schema.sql, "One-statement id harvests"). Each returns a single bigint[], so
// PostgREST's max_rows cap cannot truncate it the way it would a set. They
// replaced selectAllRows walks whose OFFSET pages each re-read every row before
// them, among the database's largest Disk IO consumers.
const harvestIds = async (fn, args) => {
  const { data, error } = await sudoSupabase.rpc(fn, args)
  if (error) throw error
  return pipe(
    map(Number),
    filter((n) => Number.isFinite(n) && n > 0)
  )(data ?? [])
}

// A resolved id/name/category row, trimmed down to the universe_name upsert shape.
const toNameRow = pick(['id', 'name', 'category'])

// ESI /universe/names/ rejects the whole batch if any id is invalid, so bisect on failure
// until either the batch resolves or we narrow down to single bad ids we can drop.
export const resolveBatch = async (ids) => {
  if (ids.length === 0) return []
  try {
    return await universeNames(ids)
  } catch (e) {
    if (ids.length === 1) {
      console.warn(`[names] universe/names id=${ids[0]} failed: ${e?.message}`)
      return []
    }
    const mid = Math.floor(ids.length / 2)
    const [a, b] = await Promise.all([resolveBatch(ids.slice(0, mid)), resolveBatch(ids.slice(mid))])
    return [...a, ...b]
  }
}

// Resolve every id in BATCH_SIZE chunks (the names endpoint caps at 1000 ids per
// call) and flatten the results, one chunk at a time so we never hold more than
// one batch of in-flight requests. Shared by every resolve* function below.
export const resolveAllIds = (ids) =>
  reduce(
    (resolvedSoFar, batch) => resolvedSoFar.then(async (resolved) => [...resolved, ...(await resolveBatch(batch))]),
    Promise.resolve([]),
    splitEvery(BATCH_SIZE, ids)
  )

// Resolve and cache (in universe_name) the names of these ids that the cache
// does not hold yet. Answers the count of names written. For a job that knows
// exactly which few ids it needs (the corporations of the pilots of a
// freelance job), with no table walk.
export const resolveMissingNames = async (ids) => {
  const wanted = uniq(filter((id) => Number.isFinite(id) && id > 0, map(Number, ids)))
  if (wanted.length === 0) return 0
  const known = await knownIdsAmong(wanted)
  const resolved = await resolveAllIds(reject((id) => known.has(id), wanted))
  if (resolved.length === 0) return 0
  const { error } = await sudoSupabase.from('universe_name').upsert(map(toNameRow, resolved), { onConflict: 'id' })
  if (error) throw error
  return resolved.length
}

// Resolve and cache (in universe_name) the name of every party seen in the corp wallet journal over
// the last 30 days that we don't already have a name for. The UI reads universe_name to show who paid
// each unaccounted industry tax instead of a raw id. Cheap to run often: it only resolves ids missing
// from universe_name, so steady-state runs resolve nothing.
export const resolveCorpJournalNames = async () => {
  const cutoff = new Date(Date.now() - LOOKBACK_MS).toISOString()
  const ids = new Set(await harvestIds('corp_journal_party_ids', { p_since: cutoff }))

  const knownIds = await knownIdsAmong(ids)

  const toResolve = reject((id) => knownIds.has(id), [...ids])
  console.log(`[names] corp journal: ${ids.size} unknown id(s) seen in last 30d, ${toResolve.length} to resolve`)
  if (toResolve.length === 0) return

  const resolved = await resolveAllIds(toResolve)

  if (resolved.length === 0) {
    console.log('[names] no names resolved')
    return
  }

  const rows = map(toNameRow, resolved)
  const { error: upErr } = await sudoSupabase.from('universe_name').upsert(rows, { onConflict: 'id' })
  if (upErr) throw upErr

  const characterCount = filter(propEq('character', 'category'), rows).length
  console.log(`[names] upserted ${rows.length} name(s) (${characterCount} character)`)
}

// Resolve and cache (in universe_name) the name of every corporation the other
// extracts have seen — as a seller in corp_wallet_transaction (the market page
// labels corp sales by corp name), as a character affiliation, or as a structure
// owner. Only resolves missing ids, so steady-state runs do nothing.
export const resolveKnownCorpNames = async () => {
  const sources = [
    ['corp_wallet_transaction', 'corporation_id', 'transaction_id'],
    ['character_affiliation', 'corporation_id', 'character_id'],
    ['corp_structure', 'corporation_id', 'structure_id'],
  ]
  const ids = new Set()
  for (const [table, column, pk] of sources) {
    const rows = await selectAllRows((from, to) =>
      sudoSupabase.from(table).select(column).order(pk, { ascending: true }).range(from, to)
    )
    for (const row of rows) {
      const id = Number(row[column])
      if (Number.isFinite(id) && id > 0) ids.add(id)
    }
  }
  if (ids.size === 0) return

  const knownIds = await knownIdsAmong(ids)
  const toResolve = reject((id) => knownIds.has(id), [...ids])
  console.log(`[names] corporations: ${toResolve.length} to resolve`)
  if (toResolve.length === 0) return

  const resolved = await resolveAllIds(toResolve)
  if (resolved.length === 0) return

  const rows = map(toNameRow, resolved)
  const { error: upErr } = await sudoSupabase.from('universe_name').upsert(rows, { onConflict: 'id' })
  if (upErr) throw upErr
  console.log(`[names] upserted ${rows.length} corp name(s)`)
}

// The market page reads trades back this far (twice its longest window; see
// LOOKBACK_DAYS in src/app/market/windows.ts). A counterparty of an older
// trade is not shown, so the resolver does not look further back.
const TRADE_LOOKBACK_MS = 180 * 24 * 60 * 60 * 1000

// The two wallet transaction tables. client_id is the other side of each
// trade: a character, a player corporation or an NPC corporation.
const TRADE_TABLES = ['character_wallet_transaction', 'corp_wallet_transaction']

// Positive client_id values of one table's rows since `cutoff`. Newest
// transaction ids first: the recent rows come at the start of the primary key
// scan, so each page does not first walk over the old rows.
const tradeClientIds = (cutoff) => (table) =>
  selectAllRows((from, to) =>
    sudoSupabase
      .from(table)
      .select('client_id')
      .gte('date', cutoff)
      .order('transaction_id', { ascending: false })
      .range(from, to)
  ).then(
    pipe(
      map(pipe(prop('client_id'), Number)),
      filter((n) => Number.isFinite(n) && n > 0)
    )
  )

// Positive party ids of the finished trade contracts, accepted since `cutoff`.
// The market page shows a finished item exchange or auction as a trade
// (src/app/market/contracts.ts), and its counterparty is the issuer, the
// issuer's corporation or the acceptor. trade_contract_party_ids() reads both
// contract views and deduplicates in one statement: paging the rows here meant
// one OFFSET request per 1,000 contracts, each re-running the whole join, and
// was one of the database's two largest Disk IO consumers (schema.sql).
const contractPartyIds = (cutoff) => harvestIds('trade_contract_party_ids', { p_since: cutoff })

// Resolve and cache (in universe_name) the name of every counterparty of a
// market trade in the last 180 days: the buyer of each sale and the seller of
// each purchase, from both wallet transaction tables, and the parties of each
// finished item exchange or auction contract. The market page reads
// universe_name to name them. Only resolves missing ids, so steady-state runs
// do nothing.
export const resolveTradeCounterpartyNames = async () => {
  const cutoff = new Date(Date.now() - TRADE_LOOKBACK_MS).toISOString()
  const perSource = await Promise.all([...map(tradeClientIds(cutoff), TRADE_TABLES), contractPartyIds(cutoff)])
  const ids = new Set(unnest(perSource))
  if (ids.size === 0) return

  const knownIds = await knownIdsAmong(ids)
  const toResolve = reject((id) => knownIds.has(id), [...ids])
  console.log(`[names] trade counterparties: ${ids.size} seen in last 180d, ${toResolve.length} to resolve`)
  if (toResolve.length === 0) return

  const resolved = await resolveAllIds(toResolve)
  if (resolved.length === 0) return

  const rows = map(toNameRow, resolved)
  const { error: upErr } = await sudoSupabase.from('universe_name').upsert(rows, { onConflict: 'id' })
  if (upErr) throw upErr
  const characterCount = filter(propEq('character', 'category'), rows).length
  console.log(`[names] upserted ${rows.length} counterparty name(s) (${characterCount} character)`)
}

// Cache (in universe_name) the name of every NPC station that currently holds
// one of our assets. ESI marks those asset rows with location_type 'station',
// and their names resolve via universe/names (category 'station') — no docking
// token needed, unlike player Upwell structures (handled by the
// universe-structures job). Only resolves ids missing from universe_name, so
// steady-state runs do nothing. The assets page reads universe_name to label
// NPC station locations instead of a raw id.
export const resolveAssetStationNames = async () => {
  // The NPC stations live character asset rows sit in directly: the places of
  // the root items, the only rows whose location_type is 'station'.
  const ids = new Set(await harvestIds('asset_root_place_ids', { p_location_type: 'station' }))

  const known = await selectAllRows((from, to) =>
    sudoSupabase
      .from('universe_name')
      .select('id')
      .eq('category', 'station')
      .order('id', { ascending: true })
      .range(from, to)
  )
  const knownIds = knownIdSet(known)

  const toResolve = filter((n) => Number.isFinite(n) && n > 0 && !knownIds.has(n), [...ids])
  console.log(`[names] asset stations: ${toResolve.length} to resolve`)
  if (toResolve.length === 0) return

  const resolved = await resolveAllIds(toResolve)

  if (resolved.length === 0) {
    console.log('[names] no station names resolved')
    return
  }

  const rows = map(toNameRow, resolved)
  const { error: upErr } = await sudoSupabase.from('universe_name').upsert(rows, { onConflict: 'id' })
  if (upErr) throw upErr
  console.log(`[names] upserted ${rows.length} station name(s)`)
}

// Cache (in universe_name) the name of every solar system a character or corp
// asset is currently floating in directly (location_type 'solar_system' — no
// station/structure to resolve a name from otherwise). Only resolves ids
// missing from universe_name, so steady-state runs do nothing. The assets
// pages read universe_name to label these roots instead of falling back to a
// raw system_id.
export const resolveAssetSystemNames = async () => {
  const ids = new Set(
    await harvestIds('asset_root_place_ids', { p_location_type: 'solar_system', p_include_corp: true })
  )

  const known = await selectAllRows((from, to) =>
    sudoSupabase
      .from('universe_name')
      .select('id')
      .eq('category', 'solar_system')
      .order('id', { ascending: true })
      .range(from, to)
  )
  const knownIds = knownIdSet(known)

  const toResolve = filter((n) => Number.isFinite(n) && n > 0 && !knownIds.has(n), [...ids])
  console.log(`[names] asset systems: ${toResolve.length} to resolve`)
  if (toResolve.length === 0) return

  const resolved = await resolveAllIds(toResolve)

  if (resolved.length === 0) {
    console.log('[names] no asset system names resolved')
    return
  }

  const rows = map(toNameRow, resolved)
  const { error: upErr } = await sudoSupabase.from('universe_name').upsert(rows, { onConflict: 'id' })
  if (upErr) throw upErr
  console.log(`[names] upserted ${rows.length} asset system name(s)`)
}

// Cache (in universe_name) the name of every character who has installed a
// corp industry job. installer_id there is whichever corp member ran the
// job — not necessarily one of this app's linked characters — unlike
// character_industry_job, where installer is always the owning character and
// so needs no separate resolution. Only resolves ids missing from
// universe_name, so steady-state runs do nothing.
export const resolveCorpIndustryJobInstallerNames = async () => {
  const ids = new Set(await harvestIds('corp_industry_job_installer_ids'))

  const knownIds = await knownIdsAmong(ids)
  const toResolve = reject((id) => knownIds.has(id), [...ids])
  console.log(`[names] corp industry job installers: ${toResolve.length} to resolve`)
  if (toResolve.length === 0) return

  const resolved = await resolveAllIds(toResolve)
  if (resolved.length === 0) return

  const nameRows = map(toNameRow, resolved)
  const { error: upErr } = await sudoSupabase.from('universe_name').upsert(nameRows, { onConflict: 'id' })
  if (upErr) throw upErr
  console.log(`[names] upserted ${nameRows.length} installer name(s)`)
}

// Cache (in universe_name) the name of every solar system we currently have a
// corp structure in. Only resolves ids missing from universe_name, so
// steady-state runs do nothing. The structures page reads universe_name to label
// each tile's system instead of falling back to a raw system_id.
export const resolveCorpStructureSystemNames = async () => {
  const structures = await selectAllRows((from, to) =>
    sudoSupabase.from('corp_structure').select('system_id').order('structure_id', { ascending: true }).range(from, to)
  )

  const systemId = pipe(prop('system_id'), Number)
  const ids = new Set(map(systemId, reject(pipe(prop('system_id'), isNil), structures)))

  const known = await selectAllRows((from, to) =>
    sudoSupabase
      .from('universe_name')
      .select('id')
      .eq('category', 'solar_system')
      .order('id', { ascending: true })
      .range(from, to)
  )
  const knownIds = knownIdSet(known)

  const toResolve = filter((n) => Number.isFinite(n) && n > 0 && !knownIds.has(n), [...ids])
  console.log(`[names] corp structure systems: ${toResolve.length} to resolve`)
  if (toResolve.length === 0) return

  const resolved = await resolveAllIds(toResolve)

  if (resolved.length === 0) {
    console.log('[names] no system names resolved')
    return
  }

  const rows = map(toNameRow, resolved)
  const { error: upErr } = await sudoSupabase.from('universe_name').upsert(rows, { onConflict: 'id' })
  if (upErr) throw upErr
  console.log(`[names] upserted ${rows.length} system name(s)`)
}
