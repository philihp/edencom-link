// Reads for the stock panel of an industry project (docs/industry-project/
// design.md, section 10 "Stock"). Every read is on the owner's cookie session:
// RLS gives the stock rows of the caller's own projects and the asset stacks
// that the caller can read, and nothing of them goes to a share's audience.
import type { SupabaseClient } from '@supabase/supabase-js'
import { chain, filter, map, reduce, uniq } from 'ramda'

import { getSystemJumpGraph } from '@/sdeJumps'

import { resolveLocations, type LocationRef } from '../../resolveLocations'
import { readAll, type OwnCharacter, type Project } from './load'
import {
  homeSystems,
  jumpsFrom,
  stockPanel,
  stockSummary,
  type Holder,
  type NeedStock,
  type Place,
  type Stack,
  type StockRow,
  type StockSummary,
} from './stock'

const ASSETS_JOB = 'corp-assets'

type PlaceColumns = {
  corporation_id: number | string | null
  registration_id: string | null
  root_location_id: number | string | null
  root_location_type: string | null
  location_flag: string | null
  division_flag: string | null
}

type StockDbRow = PlaceColumns & {
  id: string
  project_id: string
  type_id: number | string
  item_id: number | string
  quantity: number | string
  status: 'held' | 'lost'
  source: 'auto' | 'manual'
  seen_at: string
}

type StackDbRow = PlaceColumns & {
  item_id: number | string
  type_id: number | string
  quantity: number | string
  allocated: number | string
}

const toHolder = (r: PlaceColumns): Holder =>
  r.registration_id != null
    ? { kind: 'character', registrationId: r.registration_id }
    : { kind: 'corporation', corporationId: Number(r.corporation_id) }

const toPlace = (r: PlaceColumns): Place => ({
  rootLocationId: r.root_location_id == null ? null : Number(r.root_location_id),
  rootLocationType: r.root_location_type,
  locationFlag: r.location_flag,
  divisionFlag: r.division_flag,
})

const STOCK_COLUMNS =
  'id, project_id, type_id, item_id, corporation_id, registration_id, quantity, root_location_id, ' +
  'root_location_type, location_flag, division_flag, seen_at, status, source'

// Every stock row of the caller's projects (RLS: the projects the caller
// owns).
export const loadOwnStock = async (supabase: SupabaseClient): Promise<StockRow[]> =>
  map(
    (r: StockDbRow): StockRow => ({
      ...toPlace(r),
      id: r.id,
      projectId: r.project_id,
      typeId: Number(r.type_id),
      itemId: Number(r.item_id),
      holder: toHolder(r),
      quantity: Number(r.quantity),
      status: r.status,
      source: r.source,
      seenAt: r.seen_at,
    }),
    await readAll<StockDbRow>('stock', (from, to) =>
      supabase.from('industry_project_stock').select(STOCK_COLUMNS).order('id').range(from, to).returns<StockDbRow[]>()
    )
  )

// The stacks of these item types that the corporation and these characters
// have now, each with its place and the units the caller's projects hold of
// it (industry_project_stock_stacks, under the caller's rights).
const loadStacks = async (
  supabase: SupabaseClient,
  corporationId: number | null,
  registrationIds: readonly string[],
  typeIds: readonly number[]
): Promise<Stack[]> => {
  if (typeIds.length === 0) return []
  const { data, error } = await supabase
    .rpc('industry_project_stock_stacks', {
      p_corporation_id: corporationId,
      p_registration_ids: [...registrationIds],
      p_type_ids: [...typeIds],
    })
    .returns<StackDbRow[]>()
  if (error) console.error(`[industry project] stacks failed: ${error.message}`)
  return map(
    (r: StackDbRow): Stack => ({
      ...toPlace(r),
      itemId: Number(r.item_id),
      typeId: Number(r.type_id),
      holder: toHolder(r),
      quantity: Number(r.quantity),
      allocated: Number(r.allocated),
    }),
    (data ?? []) as StackDbRow[]
  )
}

type AssetBeat = { ended_at: string; ok: boolean | null; skipped_reason: string | null }

// When the corporation's assets were last read: the newest good corp-assets
// run. The stacks and their places are as of that pull.
const loadAssetPullAt = async (supabase: SupabaseClient, corporationId: number | null): Promise<string | null> => {
  if (corporationId == null) return null
  const { data, error } = await supabase
    .rpc('latest_heartbeats')
    .eq('job', ASSETS_JOB)
    .eq('corporation_id', corporationId)
    .returns<AssetBeat[]>()
  if (error) console.error(`[industry project] asset heartbeats failed: ${error.message}`)
  const good = map(
    (b: AssetBeat) => b.ended_at,
    filter((b: AssetBeat) => b.ok === true && b.skipped_reason == null, (data ?? []) as AssetBeat[])
  )
  return reduce<string, string | null>(
    (newest, at) => (newest == null || Date.parse(at) > Date.parse(newest) ? at : newest),
    null,
    good
  )
}

// A delivery office of a freelance job is a station or a player structure;
// only the id says which.
const officeRef = (id: number): LocationRef => ({
  id: String(id),
  type: id >= 60_000_000 && id < 64_000_000 ? 'station' : 'item',
})

const placeRef = (place: Place): LocationRef[] =>
  place.rootLocationId == null ? [] : [{ id: String(place.rootLocationId), type: place.rootLocationType }]

export type StockView = {
  needs: NeedStock[]
  summary: StockSummary
  // Root place id → the name of the station, structure or system.
  placeNames: Record<number, string>
  // The characters of the caller that can hold a stack, by registration id.
  characters: Record<string, { characterId: number; name: string }>
  // When the corporation's assets were last read, or null.
  pulledAt: string | null
  // The caller's other open projects, with the types on the bill of each: a
  // row that was allocated by hand can move to one that needs its type.
  targets: Array<{ id: string; name: string; typeIds: number[] }>
}

export type StockViewInput = {
  project: Project
  // D by type: what the linked freelance jobs took in.
  delivered: Readonly<Record<number, number>>
  // The delivery offices of the linked jobs.
  officeLocationIds: readonly number[]
  // Every stock row of the caller's projects (loadOwnStock).
  rows: readonly StockRow[]
  characters: readonly OwnCharacter[]
  // The caller's projects.
  projects: readonly Project[]
}

// Everything the stock panel of one project shows.
export const loadStockView = async (supabase: SupabaseClient, input: StockViewInput): Promise<StockView> => {
  const { project, rows } = input
  const typeIds = map((n) => n.typeId, project.needs)
  const [stacks, pulledAt] = await Promise.all([
    loadStacks(
      supabase,
      project.corporationId,
      map((c) => c.registrationId, input.characters),
      typeIds
    ),
    loadAssetPullAt(supabase, project.corporationId),
  ])

  const offices = map(officeRef, uniq([...input.officeLocationIds]))
  const refs = [...offices, ...chain(placeRef, [...rows]), ...chain(placeRef, stacks)]
  const places = await resolveLocations(refs, supabase)
  const systemOf = Object.fromEntries(
    chain((ref: LocationRef): Array<[number, number]> => {
      const systemId = places.systemIdFor(ref)
      return systemId == null ? [] : [[Number(ref.id), systemId]]
    }, refs)
  )
  const officeSystems = uniq(
    chain((ref) => (systemOf[Number(ref.id)] == null ? [] : [systemOf[Number(ref.id)]]), offices)
  )

  const mine = filter((r: StockRow) => r.projectId === project.id, [...rows])
  const home = homeSystems(officeSystems, mine, systemOf)
  // The gate graph is read only when something is outside the home systems.
  const away = filter(
    (place: Place) => place.rootLocationId != null && !home.includes(systemOf[place.rootLocationId] ?? -1),
    [...mine, ...stacks]
  )
  const jumps =
    home.length > 0 && away.length > 0 ? jumpsFrom(await getSystemJumpGraph(), home) : new Map<number, number>()

  const needs = stockPanel({
    projectId: project.id,
    needs: project.needs,
    delivered: input.delivered,
    rows,
    stacks,
    systemOf,
    officeSystems,
    jumps,
    projectNames: Object.fromEntries(map((p): [string, string] => [p.id, p.name], input.projects)),
  })

  return {
    needs,
    summary: stockSummary(needs),
    placeNames: Object.fromEntries(map((ref): [number, string] => [Number(ref.id), places.nameFor(ref)], refs)),
    characters: Object.fromEntries(
      map(
        (c): [string, { characterId: number; name: string }] => [
          c.registrationId,
          { characterId: c.characterId, name: c.name },
        ],
        input.characters
      )
    ),
    pulledAt,
    targets: map(
      (p: Project) => ({ id: p.id, name: p.name, typeIds: map((n) => n.typeId, p.needs) }),
      filter((p: Project) => p.id !== project.id && p.status === 'open', [...input.projects])
    ),
  }
}
