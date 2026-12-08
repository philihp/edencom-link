import { randomInt } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { forEach, map, prop, range, reduce, splitEvery, sum } from 'ramda'

import { character as fetchCharacter, isRoleDenial } from '../esi.js'
import { recordHeartbeat, sudoSupabase } from '../supabase.js'
import { refreshAccessToken } from '../tokenRefresh.js'
import { ranRecently } from './ranRecently.js'
import { reassemblyEvents } from './reassembly.js'
import { RECENT_RUN_MS } from './recentRun.js'
import { tenancyFromJobs } from './structureTenancy.js'

// Wraps one character/corp's worth of work with a start/end heartbeat pair so
// its duration can be attributed to that entity (see recordHeartbeat's
// characterId/corporationId/userId). A fresh runId per call keeps this pairing
// independent of any GITHUB_RUN_ID — every character/corp handled in a single
// job invocation gets its own row, whether that invocation loops over many
// (a GitHub Actions cron) or just one (a Vercel queue message dispatched for a
// single character). Runs fn even if the heartbeat write fails; always records
// the end heartbeat, success or failure, so a thrown error still has a duration.
//
// `skipReasonOf(e)` lets a caller classify some throws as *not failures*: return
// a reason string and the end row lands with ok=true and skipped_reason set,
// instead of ok=false. The error still propagates — forEachCorporation uses this
// for the in-game-role denial, where the corp must stay unclaimed so a later
// character can try, but nothing has actually gone wrong.
const withHeartbeat = async (tag, owner, fn, { skipReasonOf } = {}) => {
  const runId = randomInt(1, 2 ** 48)
  await recordHeartbeat(tag, 'start', { runId, ...owner })
  try {
    const result = await fn()
    await recordHeartbeat(tag, 'end', { runId, ...owner, ok: true })
    return result
  } catch (e) {
    const skippedReason = skipReasonOf?.(e) ?? null
    // Stamp the outcome on the end row (heartbeat.ok/error/skipped_reason) and
    // rethrow — the caller's catch still logs and skips to the next
    // character/corp as before.
    await recordHeartbeat(
      tag,
      'end',
      skippedReason !== null
        ? { runId, ...owner, ok: true, skippedReason }
        : { runId, ...owner, ok: false, error: e?.message ?? e }
    )
    throw e
  }
}

// Shared plumbing for the per-endpoint extract jobs. Every job follows the same
// shape: enumerate the tokens carrying the endpoint's ESI scope (optionally
// narrowed to specific registrations by `registrationIds`, e.g. a single character
// fanned out from the Vercel queue), refresh each token, and hand the fresh
// access token to the job's handler. A failing character/corp is logged and
// skipped so one bad token never aborts the rest of the run; a fatal lookup
// failure throws so callers — the CLI wrapper or the queue consumer — can decide
// how to surface it.

// The jobs' preferred stand-in for `for (const item of items) { await ... }`:
// runs `fn` once per item, strictly in order, awaiting each before starting the
// next (a later item's failure never races an earlier one's write). Built on
// ramda's `reduce` chaining promises rather than resolving them — the reducer
// only runs once the accumulator settles, so this is sequential, not
// `Promise.all` fanned out. A rejection from `fn` propagates out of the whole
// chain immediately (subsequent items don't run), exactly like a thrown error
// escaping a `for` loop; wrap `fn` in try/catch to isolate one item's failure
// from the rest, as most callers below do.
export const forEachSequential = (items, fn) =>
  reduce((settled, item) => settled.then(() => fn(item)), Promise.resolve(), items)

// Open new SCD versions through the table's `*_claim(p_rows)` function instead
// of a plain insert (migration 20260831043706_asset_handoff_claim.sql).
//
// The four snapshot tables index one open row per `item_id` across the *whole*
// table, because an EVE item_id names one object and one holder at a time — but
// each reconcile only ever looked up its own owner's rows. An item that changed
// hands therefore looked new to whoever received it, and its insert collided
// with the previous owner's still-open row, aborting that whole extract. The
// claim closes the open row for each incoming item_id whoever holds it and
// inserts the new versions in one transaction, so a handoff either lands on
// both sides or on neither.
//
// Chunked for the same reason the insert was: a large hangar's worth of new
// rows in one request overruns PostgREST. Each chunk is its own transaction,
// which is fine — a chunk only has to be atomic with respect to the items it
// carries. Returns the number of rows opened.
//
// Through writeWithSchemaRetry because the deploy that first ships one of these
// functions leaves a window where the migration has run but PostgREST still
// answers from a schema cache without it (PGRST202).
const CLAIM_CHUNK = 1000

export const claimRows = async (claimFn, rows) => {
  const opened = []
  await forEachSequential(splitEvery(CLAIM_CHUNK, rows), async (chunk) => {
    const { data, error } = await writeWithSchemaRetry(claimFn, () => sudoSupabase.rpc(claimFn, { p_rows: chunk }))
    if (error) throw error
    opened.push(Number(data ?? 0))
  })
  return sum(opened)
}

// Rebuild the /asset location rollup for whoever the extract just touched
// (migration 20260901031842_asset_location_summary_cache.sql).
//
// Throws rather than logging, deliberately. /asset reads
// asset_location_summary_cache directly and has no live fallback behind it — a
// fallback that fired on an empty read would fire for every account that
// genuinely owns nothing — so a reconcile that lands without rebuilding the
// rollup leaves that account's page silently wrong until the next cycle. The
// per-character and per-corp loops already catch and continue, so one failure
// does not kill the run; a failed heartbeat is the honest signal that this
// account's page is stale.
//
// Through writeWithSchemaRetry for the same reason claimRows is: the deploy
// that first ships one of these functions leaves a window where the migration
// has run but PostgREST still answers from a schema cache without it.
export const refreshAssetSummary = async (fn, params) => {
  const { error } = await writeWithSchemaRetry(fn, () => sudoSupabase.rpc(fn, params))
  if (error) throw error
}

// Load the registration id -> name / user_id maps once per run, shared by the
// token loops below. Throws on a lookup failure.
const loadCharacterMaps = async (tag) => {
  const { data: characters, error: charactersError } = await sudoSupabase
    .from('registration')
    .select('id, name, user_id')
  if (charactersError) {
    console.error(`[${tag}] character lookup failed:`, charactersError)
    throw charactersError
  }
  return {
    characterName: new Map((characters ?? []).map((c) => [c.id, c.name])),
    characterUserId: new Map((characters ?? []).map((c) => [c.id, c.user_id])),
  }
}

// The shared token loop: refresh each token, guard its refreshed scope with
// `hasScope(freshScope)`, and call `handler` with the token context (plus the
// fresh scope list, so a handler covering several endpoints can pick which to
// run per token). Each call is wrapped in a start/end heartbeat attributed to
// that character (job/registration_id/user_id), unless `heartbeat: false`. A
// failing token is logged and skipped so one bad token never aborts the rest.
// Answers { ran, skippedRecent }: characters handled (whatever the outcome)
// and characters stopped cold because this job had just run for them
// (ranRecently) — checked before the token refresh, so a stopped character
// costs one indexed read and nothing else, and writes no heartbeat.
const runTokenLoop = async (tag, tokens, { characterName, characterUserId, heartbeat }, hasScope, handler) => {
  const summary = { ran: 0, skippedRecent: 0 }
  await forEachSequential(tokens ?? [], async (tokenRow) => {
    const name = characterName.get(tokenRow.registration_id) ?? '?'
    const userId = characterUserId.get(tokenRow.registration_id) ?? null
    const ctx = `character=${name} (${tokenRow.registration_id}) token=${tokenRow.id}`
    const t0 = Date.now()
    try {
      if (heartbeat && (await ranRecently(tag, { registrationId: tokenRow.registration_id }))) {
        summary.skippedRecent += 1
        console.log(`[${tag}] ${ctx}: ran within the last ${RECENT_RUN_MS / 60000} minutes, not again`)
        return
      }
      summary.ran += 1
      const { access_token, characterID, scope: freshScope } = await refreshAccessToken(tokenRow)
      if (!hasScope(freshScope)) {
        console.error(`[${tag}] ${ctx}: refreshed token no longer carries the required scope, skipping`)
        return
      }
      const run = () =>
        handler({
          access_token,
          characterID,
          registration_id: tokenRow.registration_id,
          userId,
          name,
          ctx,
          scopes: freshScope,
        })
      if (heartbeat) {
        await withHeartbeat(tag, { registrationId: tokenRow.registration_id, userId }, run)
      } else {
        await run()
      }
    } catch (e) {
      const dt = Date.now() - t0
      console.error(`[${tag}] ${ctx}: FAILED after ${dt}ms name=${e?.name} message=${e?.message}\n${e?.stack ?? e}`)
    }
  })
  return summary
}

// Iterate the tokens that carry `scope`, calling handler once per token with
// { access_token, characterID, registration_id, userId, name, ctx, scopes }.
// `characterID` is the EVE character id from the token; `registration_id` is the
// registration uuid. Each call is wrapped in a start/end heartbeat attributed
// to that character (job/registration_id/user_id), unless `heartbeat: false` — set
// by forEachCorporation, which records its own corp-attributed heartbeat instead
// so a corp job doesn't get two rows (one bare-character, one per-corp) for
// the same unit of work.
export const forEachCharacter = async (tag, { scope, registrationIds, heartbeat = true }, handler) => {
  const { characterName, characterUserId } = await loadCharacterMaps(tag)

  let tokenQuery = sudoSupabase.from('token').select('id, registration_id, refresh_token').contains('scope', [scope])
  if (registrationIds) tokenQuery = tokenQuery.in('registration_id', registrationIds)
  const { data: tokens, error } = await tokenQuery
  if (error) {
    console.error(`[${tag}] token lookup failed:`, error)
    throw error
  }

  console.log(`[${tag}] found ${tokens?.length ?? 0} token(s) with ${scope}`)

  return runTokenLoop(tag, tokens, { characterName, characterUserId, heartbeat }, (s) => s.includes(scope), handler)
}

// Like forEachCharacter, but for a job that fronts several ESI endpoints with
// *different* scopes (see characterStatus.js). Selects every token carrying at
// least one of `scopes` (Postgres array overlap), and passes the token's fresh
// scope list to the handler as `scopes` so it can run only the endpoints that
// token is actually authorized for. One heartbeat per character, under `tag`.
export const forEachCharacterAnyScope = async (tag, { scopes, registrationIds, heartbeat = true }, handler) => {
  const { characterName, characterUserId } = await loadCharacterMaps(tag)

  let tokenQuery = sudoSupabase.from('token').select('id, registration_id, refresh_token').overlaps('scope', scopes)
  if (registrationIds) tokenQuery = tokenQuery.in('registration_id', registrationIds)
  const { data: tokens, error } = await tokenQuery
  if (error) {
    console.error(`[${tag}] token lookup failed:`, error)
    throw error
  }

  console.log(`[${tag}] found ${tokens?.length ?? 0} token(s) with any of [${scopes.join(', ')}]`)

  return runTokenLoop(
    tag,
    tokens,
    { characterName, characterUserId, heartbeat },
    (s) => scopes.some((scope) => s.includes(scope)),
    handler
  )
}

// Iterate the corporations reachable through tokens carrying `scope`, calling
// handler once per corporation with { access_token, corporation_id, registration_id,
// ctx }. Two characters in the same corp resolve to one handler call per run —
// unless the first one's call fails (most commonly a character that carries the
// OAuth scope but lacks the in-game role — director, accountant, etc — the corp
// endpoint itself requires), in which case the corp is left open for a later
// character to try, rather than being silently skipped for the rest of the run.
// Also keeps registration.corporation_id fresh — the corp tables' RLS policies
// key off it. Returns the set of corporation ids successfully handled. The
// handler call is wrapped in a start/end heartbeat attributed to the corp (and
// the character whose token authorized the pull, so "which user" is derivable
// too); the inner forEachCharacter's own per-character heartbeat is disabled to
// avoid a redundant second row for the same unit of work.
//
// A role denial is a **no-op, not a failure**: a pilot who isn't a director
// simply can't be asked for the corp's hangar, which is a fact about the pilot
// rather than a broken extract. Its heartbeat closes ok=true with a
// skipped_reason naming the character, so /jobs can say "not a director"
// instead of "✗ failed" (docs/jobs-page.md), and the corp is still left
// unclaimed so the next character in the group gets its turn.
// Remember (or forget) that this character was able to pull this corp endpoint.
// Observed capability, not a stated role: ESI never tells us which role the
// pilot holds, only whether the call was allowed, and that is exactly what the
// corp_structure_status fuel policy needs to gate on ("is a director of this
// corp"). Recording it here rather than in each job module keeps the fact
// wherever the role denial is already classified.
//
// Best-effort on purpose — a bookkeeping failure must not fail an extract that
// actually succeeded. The worst case is a director briefly losing sight of a
// fuel timer until the next run.
const recordCorpJobAccess = async (tag, registration_id, corporation_id, allowed) => {
  try {
    const { error } = allowed
      ? await sudoSupabase
          .from('corp_job_access')
          .upsert(
            { registration_id, corporation_id, job: tag, observed_at: new Date().toISOString() },
            { onConflict: 'registration_id,corporation_id,job' }
          )
      : await sudoSupabase
          .from('corp_job_access')
          .delete()
          .eq('registration_id', registration_id)
          .eq('corporation_id', corporation_id)
          .eq('job', tag)
    if (error) console.warn(`[${tag}] corp_job_access bookkeeping failed: ${error.message}`)
  } catch (e) {
    console.warn(`[${tag}] corp_job_access bookkeeping failed: ${e?.message ?? e}`)
  }
}

// Who builds where: structure_tenant (docs/sharing-layer/12-structure-share.md),
// the fact behind the "people with jobs here" share audience, recorded like
// corp_job_access above — at the end of a run, from the listing the run just
// fetched, best-effort. `owner` is `{ registration_id }` for a character's
// jobs or `{ corporation_id }` for a corporation's; the table's check
// constraint holds exactly one. Every structure the listing shows open jobs
// at is upserted with the count (tenancyFromJobs, the pure fold in
// structureTenancy.js), and every other row of this owner's is zeroed rather
// than deleted, so a returning tenant is an update and last_job_seen_at keeps
// saying when they were last here. A bookkeeping failure never fails an
// extract that actually succeeded; the worst case is tenancy one cycle stale.
export const recordStructureTenancy = async (tag, owner, jobs) => {
  try {
    const now = new Date().toISOString()
    const open = tenancyFromJobs(jobs)
    const rows = map(
      ([structure_id, open_jobs]) => ({ ...owner, structure_id, open_jobs, last_job_seen_at: now }),
      [...open.entries()]
    )

    if (rows.length > 0) {
      const { error } = await sudoSupabase
        .from('structure_tenant')
        .upsert(rows, { onConflict: 'owner_key,structure_id' })
      if (error) throw error
    }

    const column = owner.registration_id != null ? 'registration_id' : 'corporation_id'
    let stale = sudoSupabase
      .from('structure_tenant')
      .update({ open_jobs: 0 })
      .eq(column, owner[column])
      .gt('open_jobs', 0)
    if (rows.length > 0) stale = stale.not('structure_id', 'in', `(${[...open.keys()].join(',')})`)
    const { error } = await stale
    if (error) throw error
  } catch (e) {
    console.warn(`[${tag}] structure_tenant bookkeeping failed: ${e?.message ?? e}`)
  }
}

// Ship memory's reassembly step (docs/ship-memory.md "Reassembly"), run
// best-effort after each asset reconcile the way recordStructureTenancy runs
// after the job reconciles: a failure here never fails the extract. The pure
// fold is src/jobs/reassembly.js; this is the I/O around it.
//
// `changes` is what the reconcile saw: the item ids that vanished from the
// listing (with the row they had), the ids that made their debut, and the
// rows that changed (with their previous quantity). Two indexed probes, both
// almost always empty, decide whether there is anything to fold at all: the
// memories among the vanished ids, and the pending packs. A run with neither
// writes nothing.
//
// `owner` is `{ registration_id }` or `{ corporation_id }`, as the pack row
// and the heartbeat carry it.

const PROBE_CHUNK = 500
const LINEAGE_PROBE_TABLES = ['character_asset_version', 'corp_asset_version']

// item id → type id, for the vanished ids that hold a current memory.
const memoriesAmong = async (itemIds) => {
  const found = new Map()
  await forEachSequential(splitEvery(PROBE_CHUNK, itemIds), async (chunk) => {
    const { data, error } = await sudoSupabase.from('item_memory').select('item_id, type_id').in('item_id', chunk)
    if (error) throw error
    forEach((row) => found.set(Number(row.item_id), Number(row.type_id)), data ?? [])
  })
  return found
}

// Every pending pack, in the fold's shape. The table is tiny — a row needs a
// memory-bearing hull to have been repackaged — so one read is the whole set.
const pendingPacks = async () => {
  const { data, error } = await sudoSupabase
    .from('item_memory_pack')
    .select('id, item_id, type_id, registration_id, corporation_id, stack_item_id, location_id')
    .is('resolved_at', null)
    .limit(1000)
  if (error) throw error
  return map(
    (row) => ({
      id: Number(row.id),
      itemId: Number(row.item_id),
      typeId: Number(row.type_id),
      owner:
        row.registration_id != null
          ? { kind: 'character', id: String(row.registration_id) }
          : { kind: 'corporation', id: String(row.corporation_id) },
      stackItemId: row.stack_item_id == null ? null : Number(row.stack_item_id),
      locationId: row.location_id == null ? null : Number(row.location_id),
    }),
    data ?? []
  )
}

// An unpack is a hull with a *new* id: one with a closed row under any owner
// is a hull back from a trip (sold and bought back, lent and returned), and
// its own history, not a stack, is its past. One lookup per table on the
// (item_id, valid_until) index, for the handful of carries a run can have.
const isNewId = async (itemId) => {
  const hits = await Promise.all(
    map(async (table) => {
      const { data, error } = await sudoSupabase
        .from(table)
        .select('id')
        .eq('item_id', itemId)
        .eq('is_current', false)
        .limit(1)
      if (error) throw error
      return (data ?? []).length > 0
    }, LINEAGE_PROBE_TABLES)
  )
  return !hits.some(Boolean)
}

export const recordReassembly = async (tag, owner, changes, now) => {
  try {
    const { vanished, debuts, changed } = changes
    const memories = vanished.length > 0 ? await memoriesAmong(map(prop('itemId'), vanished)) : new Map()
    // An assembly is a changed row whose is_singleton turned true (EVE keeps
    // the packaged row's id, measured 2026-11-02) or, for a repackage and
    // reassembly inside one interval, a singleton debut.
    const anyAssembled =
      debuts.some((d) => d.isSingleton === true) ||
      changed.some((c) => c.isSingleton === true && c.previousSingleton === false)
    if (memories.size === 0 && !anyAssembled) return
    const packs = anyAssembled ? await pendingPacks() : []
    if (memories.size === 0 && packs.length === 0) return

    const ownerRef =
      owner.registration_id != null
        ? { kind: 'character', id: String(owner.registration_id) }
        : { kind: 'corporation', id: String(owner.corporation_id) }
    const events = reassemblyEvents({ owner: ownerRef, vanished, debuts, changed, memories, pendingPacks: packs, now })

    if (events.packs.length > 0) {
      const { error } = await sudoSupabase.from('item_memory_pack').insert(
        map(
          (p) => ({
            item_id: p.itemId,
            type_id: p.typeId,
            ...owner,
            stack_item_id: p.stackItemId,
            location_id: p.locationId,
            packed_at: p.packedAt,
          }),
          events.packs
        )
      )
      if (error) throw error
    }

    const carried = []
    await forEachSequential(events.carries, async (carry) => {
      // A debut with closed rows under any owner is a hull back from a trip,
      // not a new id. A flip's closed rows are its own stack versions.
      if (carry.via === 'debut' && !(await isNewId(carry.toItemId))) {
        console.log(
          `[${tag}] reassembly: item ${carry.toItemId} has a history of its own; not carrying ${carry.fromItemId}`
        )
        return
      }
      const { error } = await sudoSupabase.rpc('item_memory_carry', {
        p_from_item_id: carry.fromItemId,
        p_to_item_id: carry.toItemId,
        p_pack_id: carry.packId,
      })
      // One failed carry (a race with another run, a hull that gained a memory
      // meanwhile) leaves the others alone and the pack pending.
      if (error)
        console.warn(`[${tag}] reassembly: carry ${carry.fromItemId} → ${carry.toItemId} failed: ${error.message}`)
      else carried.push(carry)
    })

    if (events.packs.length > 0 || carried.length > 0 || events.ambiguous.length > 0) {
      const packed = map((p) => p.itemId, events.packs)
      const moved = map((c) => `${c.fromItemId}→${c.toItemId} (${c.rule})`, carried)
      const open = map((a) => `${a.toItemId}?[${a.candidates.join(',')}]`, events.ambiguous)
      console.log(
        `[${tag}] reassembly: packed ${packed.length} [${packed.join(',')}], carried ${moved.length} [${moved.join(' ')}], ambiguous ${open.length} [${open.join(' ')}]`
      )
    }
  } catch (e) {
    console.warn(`[${tag}] reassembly bookkeeping failed: ${e?.message ?? e}`)
  }
}

// How long a recorded role denial keeps a character from being asked for a
// corp endpoint again. A pilot who was not a director yesterday is not one
// today either; ESI told us so once, and asking every run only fills the
// heartbeat table with the same answer (176 wallet refusals a day before
// this). A week later the character is tried again, so a role granted in
// game is picked up without anyone re-linking a token.
const DENIAL_MEMORY_MS = 7 * 24 * 60 * 60 * 1000

// The (registration, corporation) pairs whose latest word from this job was a
// role denial younger than the memory. Read once per run; a failed read
// forgets nothing dangerous, it only asks ESI again.
const recentDenials = async (tag) => {
  try {
    const { data, error } = await sudoSupabase
      .from('heartbeat')
      .select('registration_id, corporation_id')
      .eq('job', tag)
      .not('skipped_reason', 'is', null)
      .gt('ended_at', new Date(Date.now() - DENIAL_MEMORY_MS).toISOString())
    if (error) throw error
    return new Set(map((h) => `${h.registration_id}|${h.corporation_id}`, data ?? []))
  } catch (e) {
    console.warn(`[${tag}] denial memory unavailable, asking ESI for every corp: ${e?.message ?? e}`)
    return new Set()
  }
}

// `recentRunMs` is the window of the five-minute rule for this job: a job
// that is scheduled every five minutes passes a shorter one, so that a
// scheduled run does not stop for the run before it.
export const forEachCorporation = async (tag, { scope, registrationIds, recentRunMs = RECENT_RUN_MS }, handler) => {
  const seenCorps = new Set()
  const summary = { ran: 0, skippedRecent: 0, seenCorps }
  const denied = await recentDenials(tag)
  await forEachCharacter(
    tag,
    { scope, registrationIds, heartbeat: false },
    async ({ access_token, characterID, registration_id, userId, name, ctx }) => {
      const info = await fetchCharacter(access_token, characterID)
      const corporation_id = info?.corporation_id
      if (!corporation_id) {
        console.error(`[${tag}] ${ctx}: character payload missing corporation_id`)
        return
      }
      const { error: charUpdateErr } = await sudoSupabase
        .from('registration')
        .update({ corporation_id })
        .eq('id', registration_id)
      if (charUpdateErr) {
        console.error(`[${tag}] ${ctx}: registration.corporation_id update failed: ${charUpdateErr.message}`)
      }
      if (seenCorps.has(corporation_id)) {
        console.log(`[${tag}] ${ctx}: corp ${corporation_id} already pulled this run, skipping`)
        return
      }
      // The corp was pulled, by any token, within the last five minutes: stop
      // cold, no heartbeat, and count it handled for this run.
      if (await ranRecently(tag, { corporationId: corporation_id }, recentRunMs)) {
        seenCorps.add(corporation_id)
        summary.skippedRecent += 1
        console.log(
          `[${tag}] ${ctx}: corp ${corporation_id} ran within the last ${recentRunMs / 60000} minutes, not again`
        )
        return
      }
      // A denial this job recorded for this character within the memory
      // stands; no request, no heartbeat, and the corp stays open for a
      // corpmate who holds the role.
      if (denied.has(`${registration_id}|${corporation_id}`)) {
        console.log(
          `[${tag}] ${ctx}: corp ${corporation_id} refused ${name} for lack of the role recently, not asking again yet`
        )
        return
      }
      const skipReasonOf = (e) =>
        isRoleDenial(e) ? `${name} doesn't hold the in-game role this corp endpoint requires` : null
      try {
        await withHeartbeat(
          tag,
          { registrationId: registration_id, corporationId: corporation_id, userId },
          () => handler({ access_token, corporation_id, registration_id, ctx }),
          { skipReasonOf }
        )
      } catch (e) {
        const skipped = skipReasonOf(e)
        if (skipped === null) throw e
        // Swallowed rather than rethrown: runTokenLoop's catch would log this
        // as FAILED, and it isn't. The corp stays out of seenCorps either way,
        // so a corpmate with the role still gets a turn this run.
        console.log(`[${tag}] ${ctx}: ${skipped} — recorded as a skip, not a failure`)
        await recordCorpJobAccess(tag, registration_id, corporation_id, false)
        return
      }
      // Only mark the corp as handled once the pull actually succeeds.
      seenCorps.add(corporation_id)
      summary.ran += 1
      await recordCorpJobAccess(tag, registration_id, corporation_id, true)
    }
  )
  return summary
}

// Drain an x-pages-paginated ESI endpoint. `fetchPage(page)` returns the
// [json, pagesHeader] tuple src/esi.js's paged wrappers produce. Pages 2..N are
// fetched strictly in order (ESI has no batch-by-page-numbers call), so this
// stays a sequential await chain over ramda's `range` rather than a `Promise.all`.
export const fetchAllPages = async (fetchPage) => {
  const [firstPage, pagesHeader] = await fetchPage(1)
  const totalPages = Math.max(1, Number.parseInt(pagesHeader, 10) || 1)
  const rest = []
  await forEachSequential(range(2, totalPages + 1), async (page) => {
    const [more] = await fetchPage(page)
    rest.push(...(more ?? []))
  })
  return [...(firstPage ?? []), ...rest]
}

// PostgREST answers from a cached schema, so a table it hasn't reloaded yet is
// simply absent — the write comes back as PGRST205, "Could not find the table
// 'public.<name>' in the schema cache". Two ways to land in that window:
//
//   * writing to a table the same run just minted (sde-mirror creating an
//     sde_* table for a JSONL file CCP added), and
//   * writing to any table while PostgREST is mid-reload, which minting one of
//     those tables triggers.
//
// Both are transient, so wait the reload out rather than failing the job. The
// workflow's own step retries don't cover this: they fire within a few seconds
// of each other and then give up. The backoff sums to ~15s.
//
// PGRST205 has a second, non-transient cause worth knowing when reading logs: a
// table that genuinely does not exist. `sheet_csv` produced this exact error for
// three weeks because its migration was recorded as applied but never ran (see
// 20260814000000_repair_sheet_csv.sql). No retry helps there — the ladder just
// runs out and the caller reports the same failure ~15s later.
//
// PGRST202 is the same situation for a *function* ("Could not find the function
// public.<name>"), which the claim RPCs land in for one window only: between
// the migration that creates them and PostgREST reloading. Retrying costs
// nothing and keeps the deploy that introduces a new RPC from failing a run.
const SCHEMA_CACHE_MISS = ['PGRST205', 'PGRST202']
const RELOAD_BACKOFF_MS = [500, 1000, 2000, 4000, 8000]

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// Run a PostgREST write, retrying while it reports a schema-cache miss, and
// return its final result unchanged so the caller keeps its own error message.
// `write` is a thunk (not a promise) because each attempt needs a fresh request.
export const writeWithSchemaRetry = async (label, write, attempt = 0) => {
  const result = await write()
  if (!SCHEMA_CACHE_MISS.includes(result.error?.code) || attempt >= RELOAD_BACKOFF_MS.length) return result
  const wait = RELOAD_BACKOFF_MS[attempt]
  console.log(`[schema-cache] ${label} not in PostgREST's schema cache yet, retrying in ${wait}ms`)
  await sleep(wait)
  return writeWithSchemaRetry(label, write, attempt + 1)
}

// Self-run a job when its module is invoked directly as a CLI
// (npm run <job> / the scheduled workflow). When the module is imported by the
// Next.js queue consumer instead, the top-level run must not fire.
export const cli = (moduleUrl, tag, run) => {
  if (process.argv[1] && fileURLToPath(moduleUrl) === process.argv[1]) {
    run().catch((e) => {
      console.error(`[${tag}] FAILED`, e)
      process.exit(1)
    })
  }
}
