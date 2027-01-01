// The asset browser's reads (docs/asset-browser.md), on whatever client the
// caller passes — the cookie session in practice, so RLS scopes every row.
//
// Two speeds, on purpose (philihp 2027-01-01: "don't add values that need to
// be calculated ... those should be loaded on demand"):
//   - loadFolder: plain row reads and the process-cached SDE only. This is
//     what a folder opens with.
//   - loadFigures: the subtree walk and the prices, asked for after the rows
//     are on screen and drawn inside their own loading state.
import type { SupabaseClient } from '@supabase/supabase-js'
import { map, reverse, uniq } from 'ramda'

import { getSdeSystem } from '@/sdeSystems'
import { getSdeTypes, type SdeType } from '@/sdeTypes'
import { BLUEPRINT_CATEGORY_ID } from '@/utils/sdeCategories'

import { resolveLocations, type LocationRef } from '../../resolveLocations'
import { fetchPlace } from '../[locationId]/placeHeading'
import { fetchRootItems, SHIP_CATEGORY_ID, type Asset } from '../[locationId]/locationData'
import { kindOf } from '../../ship/memory/nativeVoice'
import { fetchLocationSummary, type SummaryRow } from '../locationSummary'
import {
  OFFICE_TYPE_ID,
  ROOT,
  STATION_RANK,
  UNKNOWN_PLACE_RANK,
  hangarKey,
  hangarLabel,
  hasHangars,
  structureRank,
  type Figures,
  type Folder,
  type FolderRef,
  type Row,
} from './model'

const JITA_MARKET = 'jita'

// ── places ─────────────────────────────────────────────────────────────────

type PlaceTally = { root: LocationRef; counts: Record<string, number>; stacks: number }

const tallyPlaces = (summary: SummaryRow[]): PlaceTally[] => [
  ...summary
    .reduce((acc, row) => {
      const id = String(row.location_id)
      const entry = acc.get(id) ?? { root: { id, type: row.location_type }, counts: {}, stacks: 0 }
      const stacks = Number(row.stacks)
      entry.counts[row.owner_id] = (entry.counts[row.owner_id] ?? 0) + stacks
      entry.stacks += stacks
      return acc.set(id, entry)
    }, new Map<string, PlaceTally>())
    .values(),
]

const addCounts = (a: Record<string, number>, b: Record<string, number>): Record<string, number> =>
  Object.entries(b).reduce((acc, [owner, n]) => ({ ...acc, [owner]: (acc[owner] ?? 0) + n }), a)

// The systems where the caller holds anything: the first column.
const loadRoot = async (supabase: SupabaseClient): Promise<Folder> => {
  const places = tallyPlaces(await fetchLocationSummary(supabase))
  const { systemIdFor, systemFor, nameFor } = await resolveLocations(
    map((p) => p.root, places),
    supabase
  )
  const bySystem = places.reduce((acc, place) => {
    const systemId = systemIdFor(place.root)
    // A place nothing can put in a system is listed at the top level itself.
    const key = systemId == null ? `place:${place.root.id}` : String(systemId)
    const prior = acc.get(key)
    return acc.set(key, {
      id: systemId == null ? place.root.id : String(systemId),
      name: systemId == null ? nameFor(place.root) : (systemFor(place.root) ?? `#${systemId}`),
      isSystem: systemId != null,
      counts: addCounts(prior?.counts ?? {}, place.counts),
      stacks: (prior?.stacks ?? 0) + place.stacks,
    })
  }, new Map<string, { id: string; name: string; isSystem: boolean; counts: Record<string, number>; stacks: number }>())
  const rows: Row[] = [...bySystem.values()].map((s) => ({
    key: s.id,
    kind: s.isSystem ? 'system' : 'place',
    target: { id: s.id },
    page: null,
    name: s.name,
    typeName: null,
    typeId: null,
    categoryId: null,
    isBlueprintCopy: false,
    ownerId: null,
    counts: s.counts,
    quantity: s.stacks,
    volume: null,
    sizeRank: null,
    isCurrentShip: false,
  }))
  return { ref: { id: ROOT }, kind: 'root', label: 'Systems', rows }
}

// The type of each player structure among `ids`, from our own corp's scan or
// the public directory.
const structureTypes = async (supabase: SupabaseClient, ids: number[]): Promise<Map<string, number>> => {
  if (ids.length === 0) return new Map()
  const [{ data: corp }, { data: universe }] = await Promise.all([
    supabase.from('corp_structure').select('structure_id, type_id').in('structure_id', ids),
    supabase.from('universe_structure').select('structure_id, type_id').in('structure_id', ids),
  ])
  return new Map(
    [...((universe ?? []) as Row2[]), ...((corp ?? []) as Row2[])]
      .filter((r) => r.type_id != null)
      .map((r) => [String(r.structure_id), Number(r.type_id)])
  )
}
type Row2 = { structure_id: number | string; type_id: number | string | null }

// A system: the stations and structures in it where the caller holds
// anything, then whatever floats in its space.
const loadSystem = async (supabase: SupabaseClient, systemId: number, label: string): Promise<Folder> => {
  const [summary, inSpace] = await Promise.all([
    fetchLocationSummary(supabase),
    loadItemRows(supabase, String(systemId)),
  ])
  const places = tallyPlaces(summary).filter((p) => p.root.id !== String(systemId))
  const { nameFor, systemIdFor } = await resolveLocations(
    map((p) => p.root, places),
    supabase
  )
  const here = places.filter((p) => systemIdFor(p.root) === systemId)
  const typeByStructure = await structureTypes(
    supabase,
    here.filter((p) => p.root.type !== 'station').map((p) => Number(p.root.id))
  )
  const types = await getSdeTypes([...typeByStructure.values()])
  const placeRows: Row[] = here.map((p) => {
    const typeId = typeByStructure.get(p.root.id) ?? null
    const typeName = typeId == null ? null : (types[typeId]?.name ?? null)
    return {
      key: p.root.id,
      kind: 'place',
      target: { id: p.root.id },
      page: null,
      name: nameFor(p.root),
      typeName,
      typeId,
      categoryId: typeId == null ? null : (types[typeId]?.categoryID ?? null),
      isBlueprintCopy: false,
      ownerId: null,
      counts: p.counts,
      quantity: p.stacks,
      volume: null,
      sizeRank:
        p.root.type === 'station' ? STATION_RANK : typeId == null ? UNKNOWN_PLACE_RANK : structureRank(typeName),
      isCurrentShip: false,
    }
  })
  return { ref: { id: String(systemId) }, kind: 'system', label, rows: [...placeRows, ...inSpace] }
}

// ── items ──────────────────────────────────────────────────────────────────

const stackSize = (a: Pick<Asset, 'is_singleton' | 'quantity'>): number =>
  a.is_singleton ? 1 : Math.max(1, Number(a.quantity ?? 1))

// ESI stores the string "None" for a singleton nobody named.
const givenName = (name: string | null): string | null => (name && name !== 'None' ? name : null)

const itemRow = (a: Asset, type: SdeType | undefined, currentShips: Set<string>): Row => {
  const id = String(a.item_id)
  const categoryId = type?.categoryID ?? null
  const typeName = type?.name ?? `#${a.type_id}`
  const custom = givenName(a.name)
  const isShip = Boolean(a.is_singleton) && categoryId === SHIP_CATEGORY_ID
  const isBlueprint = categoryId === BLUEPRINT_CATEGORY_ID
  // A container (the SDE files them under Celestial, by group name) or a
  // corporation's Office opens as a folder. Any other singleton — a module,
  // a drone, a deployable — keeps the page of its own it always had, where
  // its memory is read (itemHref's rule).
  const isContainer =
    Boolean(a.is_singleton) && (Number(a.type_id) === OFFICE_TYPE_ID || (type != null && kindOf(type) === 'container'))
  const page = !a.is_singleton || isShip || isContainer ? null : isBlueprint ? `/blueprint/${id}` : `/asset/${id}`
  return {
    key: id,
    kind: isShip ? 'ship' : isContainer ? 'container' : 'item',
    target: isShip || isContainer ? { id } : null,
    page,
    name: custom ?? typeName,
    typeName: custom ? typeName : null,
    typeId: Number(a.type_id),
    categoryId,
    isBlueprintCopy: Boolean(a.is_blueprint_copy),
    ownerId: a.owner_id,
    counts: null,
    quantity: stackSize(a),
    volume: type?.volume == null ? null : type.volume * stackSize(a),
    sizeRank: null,
    isCurrentShip: currentShips.has(id),
  }
}

const loadItemRows = async (supabase: SupabaseClient, parentId: string, hangar?: string | null): Promise<Row[]> => {
  const { rootItems, currentShipItemIds } = await fetchRootItems(supabase, parentId, null, null)
  const shown = hangar == null ? rootItems : rootItems.filter((a) => hangarKey(a.location_flag) === hangar)
  const types = await getSdeTypes(uniq(shown.map((a) => Number(a.type_id))))
  return shown.map((a) => itemRow(a, types[Number(a.type_id)], currentShipItemIds))
}

type SelfItem = { item_id: string; type_id: number; name: string | null; location_flag: string | null }

// Is this id one of the caller's items, and what is it? Both hangars at once;
// an item lives in exactly one.
const fetchItems = async (supabase: SupabaseClient, ids: string[]): Promise<Map<string, SelfItem>> => {
  if (ids.length === 0) return new Map()
  const [{ data: characterItems }, { data: corpItems }] = await Promise.all([
    supabase.from('character_asset').select('item_id, type_id, name, location_flag').in('item_id', ids),
    supabase.from('corp_asset').select('item_id, type_id, location_flag').in('item_id', ids),
  ])
  return new Map(
    [
      ...((characterItems ?? []) as Array<Omit<SelfItem, 'type_id'> & { type_id: number | string }>),
      ...((corpItems ?? []) as Array<Omit<SelfItem, 'type_id' | 'name'> & { type_id: number | string }>).map((r) => ({
        ...r,
        name: null,
      })),
    ].map((r) => [String(r.item_id), { ...r, item_id: String(r.item_id), type_id: Number(r.type_id) }])
  )
}

// A ship's or an Office's contents, one row per hangar.
const hangarRows = (parentId: string, items: Row[], flags: Map<string, string | null>): Row[] =>
  [
    ...items
      .reduce((acc, row) => {
        const key = hangarKey(flags.get(row.key) ?? null)
        const prior = acc.get(key)
        return acc.set(key, {
          counts: prior?.counts ?? {},
          quantity: (prior?.quantity ?? 0) + 1,
          volume: (prior?.volume ?? 0) + (row.volume ?? 0),
        })
      }, new Map<string, { counts: Record<string, number>; quantity: number; volume: number }>())
      .entries(),
  ].map(([key, h]) => ({
    key: `h:${key}`,
    kind: 'hangar',
    target: { id: parentId, hangar: key },
    page: null,
    name: hangarLabel(key),
    typeName: null,
    typeId: null,
    categoryId: null,
    isBlueprintCopy: false,
    ownerId: null,
    counts: null,
    quantity: h.quantity,
    volume: h.volume,
    sizeRank: null,
    isCurrentShip: false,
  }))

// A station, a structure, a container, a ship, an Office, or one hangar of a
// ship or an Office.
const loadItemsFolder = async (supabase: SupabaseClient, ref: FolderRef): Promise<Folder> => {
  const [{ rootItems, currentShipItemIds }, selves] = await Promise.all([
    fetchRootItems(supabase, ref.id, null, null),
    fetchItems(supabase, [ref.id]),
  ])
  const self = selves.get(ref.id) ?? null
  const typeIds = uniq([...rootItems.map((a) => Number(a.type_id)), ...(self ? [self.type_id] : [])])
  const types = await getSdeTypes(typeIds)
  const selfType = self ? types[self.type_id] : undefined
  const splits = self != null && hasHangars(selfType?.categoryID ?? null, self.type_id, SHIP_CATEGORY_ID)

  const label = self
    ? (givenName(self.name) ?? selfType?.name ?? `#${self.type_id}`)
    : (await fetchPlace(supabase, ref.id, null, rootItems[0]?.location_type ?? null)).heading

  if (splits && ref.hangar) {
    const rows = rootItems
      .filter((a) => hangarKey(a.location_flag) === ref.hangar)
      .map((a) => itemRow(a, types[Number(a.type_id)], currentShipItemIds))
    return { ref, kind: 'hangar', label: hangarLabel(ref.hangar), rows }
  }
  const rows = rootItems.map((a) => itemRow(a, types[Number(a.type_id)], currentShipItemIds))
  if (splits) {
    const flags = new Map(rootItems.map((a) => [String(a.item_id), a.location_flag]))
    return { ref: { id: ref.id }, kind: 'item', label, rows: hangarRows(ref.id, rows, flags) }
  }
  return { ref: { id: ref.id }, kind: self ? 'item' : 'place', label, rows }
}

export const loadFolder = async (supabase: SupabaseClient, ref: FolderRef): Promise<Folder> => {
  if (ref.id === ROOT) return loadRoot(supabase)
  const system = /^3\d{7}$/.test(ref.id) ? await getSdeSystem(Number(ref.id)) : null
  if (system) return loadSystem(supabase, system.systemID, system.name)
  return loadItemsFolder(supabase, ref)
}

// ── the slow half ──────────────────────────────────────────────────────────

type Line = { item_id: number | string; type_id: number | string; quantity: number | string; items: number | string }

// Jita split of each type from our own hourly capture, the mean of best bid
// and best ask where both exist.
const jitaPrices = async (supabase: SupabaseClient, typeIds: number[]): Promise<Map<number, number>> => {
  if (typeIds.length === 0) return new Map()
  const { data, error } = await supabase
    .from('market_price')
    .select('type_id, sell_min, buy_max')
    .eq('market', JITA_MARKET)
    .in('type_id', typeIds)
  if (error) console.error(`[asset browser] prices failed: ${error.message}`)
  return new Map(
    ((data ?? []) as Array<{ type_id: number; sell_min: number | string | null; buy_max: number | string | null }>)
      .map((r) => {
        const sell = r.sell_min == null ? null : Number(r.sell_min)
        const buy = r.buy_max == null ? null : Number(r.buy_max)
        const split = sell != null && buy != null ? (sell + buy) / 2 : (sell ?? buy)
        return [Number(r.type_id), split] as const
      })
      .filter((e): e is readonly [number, number] => e[1] != null)
  )
}

// Value and contents for each row of a folder, keyed as loadFolder keys them.
// A hangar row sums the rows filed under it. Places and systems carry none:
// their value would walk a whole station, which is the appraisal's job.
export const loadFigures = async (supabase: SupabaseClient, ref: FolderRef): Promise<Figures> => {
  if (ref.id === ROOT) return {}
  const [{ data, error }, { rootItems }] = await Promise.all([
    supabase.rpc('asset_folder_lines', { parent: ref.id }),
    fetchRootItems(supabase, ref.id, null, null),
  ])
  if (error) {
    console.error(`[asset browser] folder lines failed: ${error.message}`)
    return {}
  }
  const lines = (data ?? []) as Line[]
  const prices = await jitaPrices(supabase, uniq(lines.map((l) => Number(l.type_id))))
  const byItem = lines.reduce((acc, line) => {
    const id = String(line.item_id)
    const price = prices.get(Number(line.type_id))
    const prior = acc.get(id) ?? { value: 0 as number | null, contents: -1, unpriced: 0 }
    return acc.set(id, {
      value: price == null ? prior.value : (prior.value ?? 0) + price * Number(line.quantity),
      contents: prior.contents + Number(line.items),
      unpriced: prior.unpriced + (price == null ? 1 : 0),
    })
  }, new Map<string, { value: number | null; contents: number; unpriced: number }>())

  const itemFigures: Figures = Object.fromEntries(
    [...byItem.entries()].map(([id, f]) => [id, { value: f.value, contents: Math.max(0, f.contents) }])
  )
  // Hangars: the sum of the rows filed under each. Only a ship or an Office
  // splits, but summing for every folder costs nothing and the client only
  // asks for the keys its rows have.
  const hangarFigures = rootItems.reduce((acc, a) => {
    const key = `h:${hangarKey(a.location_flag)}`
    const figure = itemFigures[String(a.item_id)]
    const prior = acc[key] ?? { value: 0, contents: 0 }
    return {
      ...acc,
      [key]: {
        value: (prior.value ?? 0) + (figure?.value ?? 0),
        contents: prior.contents + 1 + (figure?.contents ?? 0),
      },
    }
  }, {} as Figures)
  return { ...itemFigures, ...hangarFigures }
}

// ── the chain ──────────────────────────────────────────────────────────────

// Where a folder sits, from the systems list down: the columns the column view
// draws and the breadcrumb the other views show. Labels come with it so the
// breadcrumb needs none of the folders loaded.
export type ChainStep = { ref: FolderRef; label: string }

type AncestorRow = {
  item_id: number | string
  type_id: number | string
  name: string | null
  location_id: number | string | null
  location_type: string | null
}

export const loadChain = async (supabase: SupabaseClient, ref: FolderRef): Promise<ChainStep[]> => {
  const root: ChainStep = { ref: { id: ROOT }, label: 'Systems' }
  if (ref.id === ROOT) return [root]

  const system = /^3\d{7}$/.test(ref.id) ? await getSdeSystem(Number(ref.id)) : null
  if (system) return [root, { ref: { id: String(system.systemID) }, label: system.name }]

  const { data } = await supabase.rpc('asset_ancestors', { start_id: ref.id })
  const ancestors = reverse((data ?? []) as AncestorRow[])

  // Not an item: a station or structure.
  if (ancestors.length === 0) {
    const place = await fetchPlace(supabase, ref.id, null, null)
    const systemStep: ChainStep[] =
      place.systemId != null
        ? [{ ref: { id: String(place.systemId) }, label: place.systemName ?? `#${place.systemId}` }]
        : []
    return [root, ...systemStep, { ref: { id: ref.id }, label: place.heading }]
  }

  const outer = ancestors[0]
  const placeSteps: ChainStep[] = []
  if (outer.location_id != null) {
    const placeRef = { id: String(outer.location_id), type: outer.location_type }
    const resolved = await resolveLocations([placeRef], supabase)
    const systemId = resolved.systemIdFor(placeRef)
    if (systemId != null)
      placeSteps.push({ ref: { id: String(systemId) }, label: resolved.systemFor(placeRef) ?? `#${systemId}` })
    if (outer.location_type !== 'solar_system')
      placeSteps.push({ ref: { id: placeRef.id }, label: resolved.nameFor(placeRef) })
  }

  const ids = map((a: AncestorRow) => String(a.item_id), ancestors)
  const [items, types] = await Promise.all([
    fetchItems(supabase, ids),
    getSdeTypes(uniq(map((a: AncestorRow) => Number(a.type_id), ancestors))),
  ])
  // Each item, with a hangar step between a ship or an Office and the item
  // inside it.
  const itemSteps = ancestors.flatMap((a, i): ChainStep[] => {
    const id = String(a.item_id)
    const type = types[Number(a.type_id)]
    const step: ChainStep = { ref: { id }, label: givenName(a.name) ?? type?.name ?? `#${a.type_id}` }
    const child = ancestors[i + 1]
    const splits = hasHangars(type?.categoryID ?? null, Number(a.type_id), SHIP_CATEGORY_ID)
    if (!splits) return [step]
    const hangar = child ? hangarKey(items.get(String(child.item_id))?.location_flag ?? null) : ref.hangar
    return hangar ? [step, { ref: { id, hangar }, label: hangarLabel(hangar) }] : [step]
  })
  return [root, ...placeSteps, ...itemSteps]
}
