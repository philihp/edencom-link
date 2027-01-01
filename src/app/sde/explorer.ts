// Pure rules of the /sde explorer: table names in the URL, the columns of a
// page, and which fields point at another table. No I/O.
//
// A mirror table is sde_<stem>, where the stem is the snake_case of CCP's
// JSONL file name (mapSolarSystems.jsonl → map_solar_systems, see toStem in
// src/jobs/sdeMirror.js). The URL carries the file's own camelCase name, so
// /sde/mapSolarSystems reads sde_map_solar_systems.

import { has, includes, toPairs, uniq } from 'ramda'

export const PAGE_SIZE = 100

// map_solar_systems → mapSolarSystems
export const slugOfStem = (stem: string): string => stem.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase())

// mapSolarSystems → map_solar_systems. A snake_case slug passes through.
export const stemOfSlug = (slug: string): string => slug.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)

// sde_map_solar_systems → map_solar_systems
export const stemOfTable = (table: string): string => table.replace(/^sde_/, '')

// The top-level fields of a page of rows, in the order they first appear.
// `_key` is its own column, so the copy inside data is left out.
export const columnsOf = (rows: ReadonlyArray<Record<string, unknown>>): string[] =>
  uniq(rows.flatMap((row) => Object.keys(row))).filter((key) => key !== '_key')

// A field whose name says what it points at. Names not here fall through to
// the suffix rules in targetOf.
const FIELD_TARGET: Record<string, string> = {
  agentTypeID: 'agentTypes',
  ancestryID: 'ancestries',
  asteroidBeltIDs: 'mapAsteroidBelts',
  attributeCategoryID: 'dogmaAttributeCategories',
  bloodlineID: 'bloodlines',
  categoryID: 'categories',
  ceoID: 'npcCharacters',
  constellationID: 'mapConstellations',
  constellationIDs: 'mapConstellations',
  corporationID: 'npcCorporations',
  activityID: 'corporationActivities',
  mainActivityID: 'corporationActivities',
  secondaryActivityID: 'corporationActivities',
  divisionID: 'npcCorporationDivisions',
  effectID: 'dogmaEffects',
  enemyID: 'npcCorporations',
  factionID: 'factions',
  friendID: 'npcCorporations',
  graphicID: 'graphics',
  groupID: 'groups',
  iconID: 'icons',
  leaderID: 'npcCharacters',
  marketGroupID: 'marketGroups',
  metaGroupID: 'metaGroups',
  militiaCorporationID: 'npcCorporations',
  moonIDs: 'mapMoons',
  npcStationIDs: 'npcStations',
  operationID: 'stationOperations',
  ownerID: 'npcCorporations',
  parentGroupID: 'marketGroups',
  planetIDs: 'mapPlanets',
  raceID: 'races',
  regionID: 'mapRegions',
  skillID: 'types',
  skinID: 'skins',
  skinMaterialID: 'skinMaterials',
  solarSystemID: 'mapSolarSystems',
  solarSystemIDs: 'mapSolarSystems',
  starID: 'mapStars',
  stargateID: 'mapStargates',
  stargateIDs: 'mapStargates',
  stationID: 'npcStations',
  unitID: 'dogmaUnits',
}

// An id whose number alone says what it is (orbitID, locationID can name a
// system, a stargate or a station). 40M celestials are planets, moons, belts
// and stars alike, so they get no link.
const RANGES: ReadonlyArray<[number, number, string]> = [
  [10_000_000, 19_999_999, 'mapRegions'],
  [20_000_000, 29_999_999, 'mapConstellations'],
  [30_000_000, 39_999_999, 'mapSolarSystems'],
  [50_000_000, 59_999_999, 'mapStargates'],
  [60_000_000, 69_999_999, 'npcStations'],
]

const RANGED_FIELDS = ['orbitID', 'locationID']

const targetOfRange = (id: number): string | null => {
  const hit = RANGES.find(([lo, hi]) => id >= lo && id <= hi)
  return hit ? hit[2] : null
}

// The table slug that field `field` with value `id` points at, or null.
// `tables` is the set of slugs that exist, so a link never leads to a 404.
export const targetOf = (field: string, id: number, tables: ReadonlySet<string>): string | null => {
  const target = includes(field, RANGED_FIELDS)
    ? targetOfRange(id)
    : has(field, FIELD_TARGET)
      ? FIELD_TARGET[field]
      : field.endsWith('AttributeID')
        ? 'dogmaAttributes'
        : /TypeIDs?$/.test(field) || field === 'typeID'
          ? 'types'
          : null
  return target && tables.has(target) ? target : null
}

// The tables whose _key is a type id, so their key column links to the type.
const KEYED_BY_TYPE = [
  'blueprints',
  'compressibleTypes',
  'contrabandTypes',
  'controlTowerResources',
  'dynamicItemAttributes',
  'masteries',
  'typeBonus',
  'typeDogma',
  'typeMaterials',
]

export const keyTargetOf = (slug: string, tables: ReadonlySet<string>): string | null =>
  includes(slug, KEYED_BY_TYPE) && tables.has('types') ? 'types' : null

// A name in every client language ({ en, de, … }): shown as its English text.
export const englishOf = (value: Record<string, unknown>): string | null =>
  typeof value.en === 'string' && toPairs(value).every(([, v]) => typeof v === 'string') ? value.en : null

// A whole number in a URL hash or a query, or the text itself for a text key.
export const parseKey = (raw: string, numeric: boolean): number | string | null => {
  if (!numeric) return raw === '' ? null : raw
  return /^-?\d+$/.test(raw) ? Number(raw) : null
}

// The 1-based page number of ?page=, clamped to [1, pages].
export const pageOf = (raw: string | undefined, pages: number): number => {
  const n = Number(raw)
  return Number.isInteger(n) ? Math.min(Math.max(n, 1), Math.max(pages, 1)) : 1
}

// The 1-based page that holds the row with `before` rows ahead of it.
export const pageHolding = (before: number): number => Math.floor(before / PAGE_SIZE) + 1
