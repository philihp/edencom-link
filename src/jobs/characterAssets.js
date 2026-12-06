import { filter, forEach, identity, juxt, map, pipe, prop, reduce, splitEvery } from 'ramda'

import { assets, assetNames } from '../esi.js'
import { sudoSupabase } from '../supabase.js'
import {
  claimRows,
  cli,
  fetchAllPages,
  forEachCharacter,
  forEachSequential,
  recordReassembly,
  refreshAssetSummary,
} from './lib.js'
import { recordAssetValue } from './assetValues.js'
import { recordProjectStock } from './projectStock.js'

const TAG = 'character-assets'
const SCOPE = 'esi-assets.read_assets.v1'

// GET /characters/{id}/assets/ → character_asset_version (SCD type 2), plus
// POST /characters/{id}/assets/names/ for the player-assigned names of singleton
// items fetched in the same pull.

// The tracked attributes that define a version of an item. Two sightings with
// the same signature are the "same" row; any difference opens a new SCD row.
// `name` is an explicit arg for fetched ESI rows, whose player-assigned name
// lives in a separate lookup Map rather than on the row.
const signature = (a, name = a.name ?? null) =>
  JSON.stringify([
    Number(a.type_id),
    a.location_id == null ? null : Number(a.location_id),
    a.location_flag ?? null,
    a.location_type ?? null,
    a.quantity == null ? null : Number(a.quantity),
    a.is_singleton ?? null,
    !!a.is_blueprint_copy,
    name,
  ])

// ESI only names singleton items (assembled ships, containers). Resolve them in
// chunks (the names endpoint caps at 1000 ids) into a Map item_id → name. Best
// effort: a failed chunk just leaves those items unnamed this run.
//
// ESI returns the literal string "None" for singletons with no player-assigned
// name (e.g. blueprints), so treat that sentinel as "no name" rather than text.
const fetchNames = async (access_token, characterID, fetched) => {
  const ids = map(pipe(prop('item_id'), Number), filter(prop('is_singleton'), fetched))
  const names = new Map()
  await forEachSequential(splitEvery(1000, ids), async (part) => {
    try {
      const rows = await assetNames(access_token, characterID, part)
      forEach((r) => names.set(Number(r.item_id), r.name && r.name !== 'None' ? r.name : null), rows ?? [])
    } catch (e) {
      console.error(`[${TAG}] assetNames failed for ${characterID}: ${e?.message}`)
    }
  })
  return names
}

// PostgREST caps a single select; page through every open row so a large
// hangar doesn't silently truncate the "current" set. Reading a truncated set
// makes the un-read items look new, so they'd be re-inserted and collide with
// their existing current row on character_asset_version_current_item_idx.
// Each page is folded into a compact item_id → { id, sig, … } map as it
// arrives and then discarded — the classify step only ever compares
// signatures, so holding every current row's full 10 columns just multiplied
// peak memory. The four facts kept beside the signature (type, place,
// quantity, singleton) are what the reassembly step needs of a row that
// vanished or changed, so it never re-reads them.
const PAGE = 1000

// The few facts of a row the reassembly fold reads (src/jobs/reassembly.js).
const shapeOf = (a) => ({
  itemId: Number(a.item_id),
  typeId: Number(a.type_id),
  locationId: a.location_id == null ? null : Number(a.location_id),
  quantity: a.quantity == null ? 1 : Number(a.quantity),
  isSingleton: a.is_singleton ?? null,
})

const fetchCurrentByItem = async (registration_id) => {
  const cols =
    'id, item_id, type_id, location_id, location_flag, location_type, quantity, is_singleton, is_blueprint_copy, name'
  const byItem = new Map()
  const fetchPage = async (from) => {
    const { data, error } = await sudoSupabase
      .from('character_asset_over_time')
      .select(cols)
      .eq('registration_id', registration_id)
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

// Reconcile the freshly fetched assets against the character's current (open)
// rows: unchanged items are left alone, changed items have their old row
// closed and a new one inserted, and vanished items are closed. A close
// stamps valid_until with this run's clock, so a closed row says when the
// extract saw the item gone or changed; an open row's valid_until is its
// debut and carries no meaning, and "when was this last seen" is answered by
// the character's character-assets heartbeat instead. Until 2026-10 every
// unchanged row had its valid_until moved forward each run — ~200 index-
// writing updates per real change on a table where almost nothing changes —
// and that touch was the table's whole write load.
// `names` is the player-assigned-name Map from fetchNames, applied here per
// item instead of pre-merged onto a full copy of the fetched array.
const reconcile = async (registration_id, fetched, names) => {
  const currentByItem = await fetchCurrentByItem(registration_id)

  // ESI can return the same item twice across pages if assets shift mid-fetch;
  // collapse to one entry per item so we never queue two inserts for it.
  const fetchedByItem = new Map(map(juxt([pipe(prop('item_id'), Number), identity]), fetched))

  const now = new Date().toISOString()

  // Classify each fetched item against its current row: unchanged (no write),
  // changed (close + insert), or new (insert only). Built with a plain local
  // accumulator mutated via push — a character can hold tens of thousands of
  // items, and rebuilding immutable arrays on every iteration here would turn
  // an O(n) pass into O(n²). The debuts and the changed rows (with the
  // quantity they had) are kept for the reassembly step, which reads them
  // and nothing else of the listing.
  const { unchanged, closeIds, inserts, debuts, changed } = reduce(
    (acc, a) => {
      const itemId = Number(a.item_id)
      const name = names.get(itemId) ?? null
      const cur = currentByItem.get(itemId)
      if (cur && cur.sig === signature(a, name)) {
        acc.unchanged += 1
      } else {
        if (cur) {
          acc.closeIds.push(cur.id)
          acc.changed.push({ ...shapeOf(a), previousQuantity: cur.quantity, previousSingleton: cur.isSingleton })
        } else acc.debuts.push(shapeOf(a))
        // valid_from is left to its `default now()` so it marks this version's debut.
        acc.inserts.push({
          item_id: a.item_id,
          registration_id,
          type_id: a.type_id,
          location_id: a.location_id ?? null,
          location_flag: a.location_flag ?? null,
          location_type: a.location_type ?? null,
          quantity: a.quantity ?? null,
          is_singleton: a.is_singleton ?? null,
          is_blueprint_copy: !!a.is_blueprint_copy,
          valid_until: now,
          name,
        })
      }
      return acc
    },
    { unchanged: 0, closeIds: [], inserts: [], debuts: [], changed: [] },
    [...fetchedByItem.values()]
  )

  // Anything still open but not seen this run has left the character's assets.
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
  // item we are taking over, stamping it with the same clock (the rows carry
  // it as valid_until), so a ship and what was aboard it close on one instant.
  await forEachSequential(splitEvery(200, allCloseIds), async (ids) => {
    const { error: closeErr } = await sudoSupabase
      .from('character_asset_version')
      .update({ is_current: false, valid_until: now })
      .in('id', ids)
    if (closeErr) throw closeErr
  })
  // Open the new versions through the claim function: it also closes any open
  // row for these item_ids under a *different* owner, which is what an item
  // changing hands looks like and what a plain insert collided with.
  const opened = await claimRows('character_asset_claim', inserts)

  return { unchanged, opened, closed: allCloseIds.length, changes: { vanished, debuts, changed }, reconciledAt: now }
}

export const runCharacterAssets = ({ registrationIds } = {}) =>
  forEachCharacter(
    TAG,
    { scope: SCOPE, registrationIds },
    async ({ access_token, characterID, registration_id, userId, ctx }) => {
      const t0 = Date.now()
      const fetched = await fetchAllPages((page) => assets(access_token, characterID, page))
      const names = await fetchNames(access_token, characterID, fetched)
      const { unchanged, opened, closed, changes, reconciledAt } = await reconcile(registration_id, fetched, names)

      // /asset reads a rollup of the container walk rather than recomputing it,
      // so the reconcile is only half done until that rollup agrees with it.
      await refreshAssetSummary('refresh_asset_location_summary_cache', { p_user_id: userId })

      // A repackaged hull's memory follows it into the hull assembled from it
      // (docs/ship-memory.md "Reassembly"); best-effort, after the claim has
      // opened the debut rows the carry writes against.
      await recordReassembly(TAG, { registration_id }, changes, reconciledAt)

      // Today's point on the /asset valuation chart (docs/asset-valuation.md);
      // best-effort, after the claim so it values what this run saw.
      await recordAssetValue(TAG, { registration_id })

      // A stack that an industry project holds, in this character's hangar,
      // is followed to its place (docs/industry-project/design.md, "Stock");
      // best-effort, after the claim.
      await recordProjectStock(TAG, { registration_id })

      const dt = Date.now() - t0
      console.log(
        `[${TAG}] ${ctx}: ${fetched.length} asset(s); ${unchanged} unchanged, ${opened} opened, ${closed} closed in ${dt}ms`
      )
    }
  )

cli(import.meta.url, TAG, runCharacterAssets)
