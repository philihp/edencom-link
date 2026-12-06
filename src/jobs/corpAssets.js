import { forEach, reduce, splitEvery } from 'ramda'

import { corpAssets } from '../esi.js'
import { sudoSupabase } from '../supabase.js'
import { STUB_STRUCTURE_ID_BASE } from './gezSheet.js'
import {
  claimRows,
  cli,
  fetchAllPages,
  forEachCorporation,
  forEachSequential,
  recordReassembly,
  refreshAssetSummary,
} from './lib.js'
import { recordAssetValue } from './assetValues.js'
import { recordProjectStock } from './projectStock.js'

const TAG = 'corp-assets'
export const SCOPE = 'esi-assets.read_corporation_assets.v1'

// GET /corporations/{id}/assets/ → corp_asset_version (SCD type 2) and
// corp_structure_rig. ESI has no dedicated structure-fitting endpoint; rigs come
// from this same assets pull as items whose location_id is one of our structures
// and whose location_flag is a RigSlot.

// Items fitted to an Upwell structure show up in corp assets with location_id
// equal to the structure_id and a RigSlotN location_flag.
const isRigSlot = (flag) => typeof flag === 'string' && flag.startsWith('RigSlot')

// The tracked attributes that define a version of a corp asset row. Two
// sightings with the same signature are the "same" row; any difference opens
// a new SCD row. Mirrors the per-character signature (minus `name`, which ESI
// doesn't expose for corp assets).
const signature = (a) =>
  JSON.stringify([
    Number(a.type_id),
    a.location_id == null ? null : Number(a.location_id),
    a.location_flag ?? null,
    a.location_type ?? null,
    a.quantity == null ? null : Number(a.quantity),
    a.is_singleton ?? null,
    !!a.is_blueprint_copy,
  ])

// PostgREST caps a single select; page through every open row so a large corp
// hangar doesn't silently truncate the "current" set. Each page is folded into
// a compact item_id → { id, sig } map as it arrives and then discarded — the
// classify step only ever compares signatures, so holding every current row's
// full columns just multiplied peak memory (see the character-assets twin).
// The four facts kept beside the signature are what the reassembly step
// needs of a row that vanished or changed.
const PAGE = 1000

// The few facts of a row the reassembly fold reads (src/jobs/reassembly.js).
const shapeOf = (a) => ({
  itemId: Number(a.item_id),
  typeId: Number(a.type_id),
  locationId: a.location_id == null ? null : Number(a.location_id),
  quantity: a.quantity == null ? 1 : Number(a.quantity),
  isSingleton: a.is_singleton ?? null,
})

const fetchCurrentByItem = async (corporation_id) => {
  const cols =
    'id, item_id, type_id, location_id, location_flag, location_type, quantity, is_singleton, is_blueprint_copy'
  const byItem = new Map()
  const fetchPage = async (from) => {
    const { data, error } = await sudoSupabase
      .from('corp_asset_over_time')
      .select(cols)
      .eq('corporation_id', corporation_id)
      .eq('is_current', true)
      .order('id', { ascending: true })
      .range(from, from + PAGE - 1)
    if (error) throw error
    const page = data ?? []
    forEach((c) => byItem.set(Number(c.item_id), { id: c.id, sig: signature(c), ...shapeOf(c) }), page)
    if (page.length === PAGE) await fetchPage(from + PAGE)
  }
  await fetchPage(0)
  return byItem
}

// Reconcile freshly fetched corp assets against the corp's current (open) rows
// in corp_asset_version, the same SCD-2 approach the character-assets job uses
// for per-character assets: unchanged items are left alone, changed items
// close their old row and open a new one, and vanished items are closed. A
// close stamps valid_until with this run's clock; an open row's valid_until
// is its debut, and "last seen" is the corp's corp-assets heartbeat (see the
// character twin for why the per-row touch went).
const reconcile = async (corporation_id, fetched) => {
  const currentByItem = await fetchCurrentByItem(corporation_id)
  // ESI can return the same item twice across pages if assets shift mid-fetch;
  // collapse to one entry per item so we never queue two inserts for it.
  const fetchedByItem = new Map(fetched.map((a) => [Number(a.item_id), a]))

  const now = new Date().toISOString()

  // Classify each fetched item against its current row: unchanged (no write),
  // changed (close + insert), or new (insert only). Built with a plain local
  // accumulator mutated via push — a corp can hold tens of thousands of items,
  // and rebuilding immutable arrays on every iteration here would turn an
  // O(n) pass into O(n²).
  const { unchanged, closeIds, inserts, debuts, changed } = reduce(
    (acc, a) => {
      const cur = currentByItem.get(Number(a.item_id))
      if (cur && cur.sig === signature(a)) {
        acc.unchanged += 1
      } else {
        if (cur) {
          acc.closeIds.push(cur.id)
          acc.changed.push({ ...shapeOf(a), previousQuantity: cur.quantity, previousSingleton: cur.isSingleton })
        } else acc.debuts.push(shapeOf(a))
        acc.inserts.push({
          item_id: a.item_id,
          corporation_id,
          type_id: a.type_id,
          location_id: a.location_id ?? null,
          location_flag: a.location_flag ?? null,
          location_type: a.location_type ?? null,
          quantity: a.quantity ?? null,
          is_singleton: a.is_singleton ?? null,
          is_blueprint_copy: !!a.is_blueprint_copy,
          valid_until: now,
        })
      }
      return acc
    },
    { unchanged: 0, closeIds: [], inserts: [], debuts: [], changed: [] },
    [...fetchedByItem.values()]
  )

  // Anything still open but not seen this run has left the corp's assets.
  const vanishedIds = []
  const vanished = []
  currentByItem.forEach((cur, itemId) => {
    if (!fetchedByItem.has(itemId)) {
      vanishedIds.push(cur.id)
      vanished.push({
        itemId,
        typeId: cur.typeId,
        locationId: cur.locationId,
        quantity: cur.quantity,
        isSingleton: cur.isSingleton,
      })
    }
  })
  const allCloseIds = [...closeIds, ...vanishedIds]

  // Close this owner's superseded and vanished rows, stamped with this run's
  // clock. The claim below handles the open row of any *other* owner whose
  // item we are taking over, stamping it with the same clock.
  await forEachSequential(splitEvery(200, allCloseIds), async (ids) => {
    const { error } = await sudoSupabase
      .from('corp_asset_version')
      .update({ is_current: false, valid_until: now })
      .in('id', ids)
    if (error) throw error
  })
  // Open the new versions through the claim function: it also closes any open
  // row for these item_ids under a *different* owner, which is what an item
  // changing hands looks like and what a plain insert collided with.
  const opened = await claimRows('corp_asset_claim', inserts)

  return { unchanged, opened, closed: allCloseIds.length, changes: { vanished, debuts, changed }, reconciledAt: now }
}

export const runCorpAssets = ({ registrationIds } = {}) =>
  forEachCorporation(TAG, { scope: SCOPE, registrationIds }, async ({ access_token, corporation_id, ctx }) => {
    const t0 = Date.now()

    // Our structures double as asset location_ids; only keep rigs fitted to them.
    const { data: ownStructures, error: ownErr } = await sudoSupabase
      .from('corp_structure')
      .select('structure_id')
      .eq('corporation_id', corporation_id)
    if (ownErr) throw ownErr
    const structureIds = new Set((ownStructures ?? []).map((s) => Number(s.structure_id)))

    const assets = await fetchAllPages((page) => corpAssets(access_token, corporation_id, page))
    const { unchanged, opened, closed, changes, reconciledAt } = await reconcile(corporation_id, assets)
    console.log(
      `[${TAG}] ${ctx}: corp ${corporation_id} ${assets.length} asset(s); ${unchanged} unchanged, ${opened} opened, ${closed} closed`
    )

    // A repackaged hull's memory follows it into the hull assembled from it
    // (docs/ship-memory.md "Reassembly"); best-effort, after the claim has
    // opened the debut rows the carry writes against.
    await recordReassembly(TAG, { corporation_id }, changes, reconciledAt)

    // Today's point on the /asset valuation chart (docs/asset-valuation.md);
    // best-effort, after the claim so it values what this run saw.
    await recordAssetValue(TAG, { corporation_id })

    // The stock of the industry projects follows the stacks this run saw
    // (docs/industry-project/design.md, "Stock"); best-effort, after the claim.
    await recordProjectStock(TAG, { corporation_id })

    // Corp assets sit in the same /asset rollup as the character ones, and a
    // corp's holdings show on the page of every account with a character in it
    // — not just the one whose token ran this job. The function fans out to all
    // of them.
    await refreshAssetSummary('refresh_asset_location_summary_cache_for_corporation', {
      p_corporation_id: corporation_id,
    })

    const now = new Date().toISOString()
    const rigRows = assets
      .filter((a) => isRigSlot(a.location_flag) && structureIds.has(Number(a.location_id)))
      .map((a) => ({
        structure_id: a.location_id,
        location_flag: a.location_flag,
        type_id: a.type_id,
        corporation_id,
        updated_at: now,
      }))

    // Replace this corp's rig rows wholesale so removed/swapped rigs don't linger
    // — all but the hand-imported stubs (importGezStructures.js), which no scan
    // will ever see.
    if (structureIds.size > 0) {
      const { error: delErr } = await sudoSupabase
        .from('corp_structure_rig')
        .delete()
        .eq('corporation_id', corporation_id)
        .lt('structure_id', STUB_STRUCTURE_ID_BASE)
      if (delErr) throw delErr
    }
    if (rigRows.length > 0) {
      const { error: rigErr } = await sudoSupabase
        .from('corp_structure_rig')
        .upsert(rigRows, { onConflict: 'structure_id,location_flag' })
      if (rigErr) throw rigErr
    }
    console.log(
      `[${TAG}] ${ctx}: corp ${corporation_id} stored ${rigRows.length} structure rig(s) in ${Date.now() - t0}ms`
    )
  })

cli(import.meta.url, TAG, runCorpAssets)
