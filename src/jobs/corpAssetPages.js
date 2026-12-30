import { filter, identity, juxt, map, pipe, prop, range, reduce, reject, startsWith } from 'ramda'

// The pure half of the corp-assets stream (docs/corp-assets-stream.md), so the
// test suite can load it without a Supabase client. The writer is
// corpAssets.js: it sends each ESI page to corp_asset_stage and keeps none.

const itemId = pipe(prop('item_id'), Number)

// Drain an x-pages-paginated ESI endpoint one page at a time. `fetchPage(page)`
// returns the [json, pagesHeader] tuple of the paged wrappers in src/esi.js, and
// `step(acc, rows)` gives the next accumulator once the page is stored. It is
// fetchAllPages (lib.js) as a fold: page n + 1 is not requested before the step
// of page n settles, and nothing here keeps a page after its step.
export const foldPages = async (step, initial, fetchPage) => {
  const take = async (acc, page) => {
    const [rows, pagesHeader] = await fetchPage(page)
    return [await step(acc, rows ?? []), pagesHeader]
  }
  const [first, pagesHeader] = await take(initial, 1)
  const totalPages = Math.max(1, Number.parseInt(pagesHeader, 10) || 1)
  return reduce(
    (settled, page) => settled.then(async (acc) => (await take(acc, page))[0]),
    Promise.resolve(first),
    range(2, totalPages + 1)
  )
}

// One page as corp_asset_stage rows. `offset` is the number of rows that this
// run sent before the page, so `seq` is the place of the row in the listing. ESI
// can return one item on two pages if assets move during the pull; both rows are
// staged, and the reconcile takes the one with the higher seq.
export const stageRows = (runId, offset, page) =>
  page.map((a, i) => ({
    run_id: runId,
    seq: offset + i,
    item_id: a.item_id,
    type_id: a.type_id,
    location_id: a.location_id ?? null,
    location_flag: a.location_flag ?? null,
    location_type: a.location_type ?? null,
    quantity: a.quantity ?? null,
    is_singleton: a.is_singleton ?? null,
    is_blueprint_copy: !!a.is_blueprint_copy,
  }))

// Items fitted to an Upwell structure show up in corp assets with location_id
// equal to the structure_id and a RigSlotN location_flag.
const isRigSlot = (flag) => typeof flag === 'string' && startsWith('RigSlot', flag)

const lastBy = (key) =>
  pipe(
    map(juxt([key, identity])),
    (pairs) => new Map(pairs),
    (byKey) => [...byKey.values()]
  )

// The rigs seen so far, with the ones of the next page. `structureIds` is the
// set of the corporation's own structures: only rigs fitted to them are kept, so
// the list stays at a few rows for each structure. The later sighting of an item
// wins here too, also when that sighting is not a rig any more.
export const sightRigs = (structureIds, rigs, page) => {
  const latest = lastBy(itemId)(page)
  const seen = new Set(map(itemId, latest))
  const fitted = pipe(
    filter((a) => isRigSlot(a.location_flag) && structureIds.has(Number(a.location_id))),
    map((a) => ({
      item_id: itemId(a),
      structure_id: a.location_id,
      location_flag: a.location_flag,
      type_id: a.type_id,
    }))
  )(latest)
  return [...reject((rig) => seen.has(rig.item_id), rigs), ...fitted]
}

// The corp_structure_rig rows of a run. One slot holds one rig: if a rig was
// swapped during the pull and both were listed, the later one stands (two rows
// for one slot in one upsert is an error in Postgres).
export const rigRows = (corporation_id, updated_at, rigs) =>
  pipe(
    lastBy((rig) => `${rig.structure_id}|${rig.location_flag}`),
    map(({ structure_id, location_flag, type_id }) => ({
      structure_id,
      location_flag,
      type_id,
      corporation_id,
      updated_at,
    }))
  )(rigs)
