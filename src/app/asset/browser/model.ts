// The asset browser's pure rules (docs/asset-browser.md): what a folder is,
// how a ship's or an Office's contents split into hangars, the order rows sort
// in, and the structure size ladder. No I/O, so it is unit-tested; relative
// imports with extensions because the test runner is plain Node.
import { ascend, descend, sortWith } from 'ramda'

// A folder the browser can open. `id` is a solar system, a station or
// structure, or an item that holds others (a container, a ship, an Office);
// `hangar` narrows a ship or Office to one of its hangars. The systems list
// itself is ROOT.
export type FolderRef = { id: string; hangar?: string | null }

export const ROOT = 'root'
export const rootRef: FolderRef = { id: ROOT }

export type FolderKind = 'root' | 'system' | 'place' | 'item' | 'hangar'

export type RowKind = 'system' | 'place' | 'container' | 'ship' | 'hangar' | 'item'

// One line of a folder. Everything here comes from plain row reads and the
// cached SDE; the figures that need a walk or a price (value, contents) arrive
// later as Figures, keyed by `key`.
export type Row = {
  key: string
  kind: RowKind
  // What opening the row shows, or null for a plain stack.
  target: FolderRef | null
  // A page of its own, for a singleton that is not a folder (a blueprint, a
  // fitted module): itemHref's rule.
  page: string | null
  name: string
  // The type, shown faint after a custom name.
  typeName: string | null
  typeId: number | null
  categoryId: number | null
  isBlueprintCopy: boolean
  ownerId: string | null
  // Stacks per owner, for a system or a place (the owner filter narrows it).
  counts: Record<string, number> | null
  // How many: a stack's quantity, 1 for a singleton, a place's stack count.
  quantity: number
  // m³ the row itself takes up (unit volume × stack size), null when unknown.
  volume: number | null
  // Structure size order, smaller is bigger (structureRank); null otherwise.
  sizeRank: number | null
  isCurrentShip: boolean
}

export type Folder = {
  ref: FolderRef
  kind: FolderKind
  label: string
  rows: Row[]
  // The read failed; shown as such, and read again the next time it opens.
  failed?: boolean
}

// What the slow read adds to a row: the value of it and everything in it, at
// the Jita split, and how many items are inside it.
export type Figure = { value: number | null; contents: number }
export type Figures = Record<string, Figure>

export const refKey = (ref: FolderRef): string => (ref.hangar ? `${ref.id}~${ref.hangar}` : ref.id)

export const sameRef = (a: FolderRef, b: FolderRef): boolean => refKey(a) === refKey(b)

export const refHref = (ref: FolderRef): string =>
  ref.id === ROOT ? '/asset' : `/asset/${ref.id}${ref.hangar ? `?hangar=${encodeURIComponent(ref.hangar)}` : ''}`

// ── hangars ────────────────────────────────────────────────────────────────

// invTypes.typeID of the Office item a corporation's hangar divisions hang off.
export const OFFICE_TYPE_ID = 27

const SLOT = /^(HiSlot|MedSlot|LoSlot|RigSlot|SubSystemSlot|ServiceSlot)\d+$/
const FIGHTER = /^FighterTube\d+$/
const DIVISION = /^CorpSAG([1-7])$/

// The hangar a location flag puts an item in, inside a ship or an Office:
// every fitting slot is one "Fitted" hangar, every fighter tube the fighter
// bay, and every other flag its own hangar.
export const hangarKey = (flag: string | null): string => {
  if (flag == null) return 'Unknown'
  if (SLOT.test(flag)) return 'Fitted'
  if (FIGHTER.test(flag)) return 'FighterBay'
  return flag
}

const NAMED: Record<string, string> = {
  Fitted: 'Fitted',
  Cargo: 'Cargo',
  DroneBay: 'Drone Bay',
  FighterBay: 'Fighter Bay',
  ShipHangar: 'Ship Maintenance Bay',
  FleetHangar: 'Fleet Hangar',
  Hangar: 'Hangar',
  CorpDeliveries: 'Deliveries',
  Implant: 'Implants',
  Unknown: 'Unknown',
}

// CamelCase to words: "SpecializedFuelBay" → "Fuel Bay".
const words = (flag: string): string =>
  flag
    .replace(/^Specialized/, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .trim()

export const hangarLabel = (key: string): string => {
  const division = DIVISION.exec(key)
  if (division) return `Division ${division[1]}`
  return NAMED[key] ?? words(key)
}

// The order hangars list in: fitting first, then the holds a pilot opens most,
// then the rest by name.
const HANGAR_ORDER = ['Fitted', 'Cargo', 'DroneBay', 'FighterBay', 'FleetHangar', 'ShipHangar']

export const hangarRank = (key: string): number => {
  const i = HANGAR_ORDER.indexOf(key)
  if (i >= 0) return i
  const division = DIVISION.exec(key)
  return division ? 10 + Number(division[1]) : 100
}

// Does this item split into hangars? A ship does, and a corporation's Office.
export const hasHangars = (categoryId: number | null, typeId: number | null, shipCategoryId: number): boolean =>
  categoryId === shipCategoryId || typeId === OFFICE_TYPE_ID

// ── structure size ─────────────────────────────────────────────────────────

// philihp 2027-01-01: structures in space sort by size, this ladder first,
// then the rest. Faction hulls ("'Moreau' Fortizar", "Upwell Palatine
// Keepstar") take their base hull's place, so the match is on the last word.
export const STRUCTURE_LADDER = [
  'Keepstar',
  'Sotiyo',
  'Fortizar',
  'Azbel',
  'Tatara',
  'Astrahus',
  'Raitaru',
  'Athanor',
] as const

// Any other structure (a Metenox, an Ansiblex) after the ladder, an NPC
// station after every structure, and a place nothing names last.
export const OTHER_STRUCTURE_RANK = STRUCTURE_LADDER.length
export const STATION_RANK = STRUCTURE_LADDER.length + 1
export const UNKNOWN_PLACE_RANK = STRUCTURE_LADDER.length + 2

export const structureRank = (typeName: string | null): number => {
  if (typeName == null) return OTHER_STRUCTURE_RANK
  const i = STRUCTURE_LADDER.findIndex((hull) => typeName === hull || typeName.endsWith(` ${hull}`))
  return i >= 0 ? i : OTHER_STRUCTURE_RANK
}

// ── sorting ────────────────────────────────────────────────────────────────

export type SortKey = 'name' | 'count' | 'value' | 'volume' | 'density' | 'size'
export type SortDir = 'asc' | 'desc'
export type Sort = { key: SortKey; dir: SortDir }

export const SORT_KEYS: readonly SortKey[] = ['name', 'count', 'value', 'volume', 'density', 'size']

export const SORT_LABEL: Record<SortKey, string> = {
  name: 'Name',
  count: 'Count',
  value: 'Value',
  volume: 'Volume (m³)',
  density: 'ISK/m³',
  size: 'Size',
}

// The direction a column starts in when first picked: names A→Z, sizes
// biggest first, every figure biggest first.
export const firstDir = (key: SortKey): SortDir => (key === 'name' || key === 'size' ? 'asc' : 'desc')

export const parseSort = (raw: string): Sort | undefined => {
  const [key, dir] = raw.split(':')
  return SORT_KEYS.includes(key as SortKey) && (dir === 'asc' || dir === 'desc')
    ? { key: key as SortKey, dir }
    : undefined
}

export const sortString = (sort: Sort): string => `${sort.key}:${sort.dir}`

// How many a row is: a folder's item count once its figures are in, else its
// quantity.
export const countOf = (row: Row, figure: Figure | undefined): number =>
  row.kind === 'container' || row.kind === 'ship' || row.kind === 'hangar' ? (figure?.contents ?? 0) : row.quantity

export const densityOf = (row: Row, figure: Figure | undefined): number | null =>
  figure?.value == null || row.volume == null || row.volume <= 0 ? null : figure.value / row.volume

// philihp 2027-01-01: in a station, every container first, then every ship,
// then the loose stacks; the sort orders within each group. Hangars keep their
// own order, places their size order under the size sort.
const GROUP: Record<RowKind, number> = { hangar: 0, system: 0, place: 0, container: 1, ship: 2, item: 3 }

// Missing figures sort last whichever way the column runs, so a row still
// waiting on its value never jumps to the top.
const MISSING_LAST = Number.NEGATIVE_INFINITY

const metric =
  (key: SortKey, figures: Figures) =>
  (row: Row): number => {
    const figure = figures[row.key]
    if (key === 'count') return countOf(row, figure)
    if (key === 'value') return figure?.value ?? MISSING_LAST
    if (key === 'volume') return row.volume ?? MISSING_LAST
    if (key === 'density') return densityOf(row, figure) ?? MISSING_LAST
    return 0
  }

const nameOf = (row: Row): string => row.name.toLocaleLowerCase('en')

export const sortRows = (rows: Row[], sort: Sort, figures: Figures = {}): Row[] => {
  const group = ascend((row: Row) => GROUP[row.kind])
  const byName = ascend(nameOf)
  if (sort.key === 'name') return sortWith([group, sort.dir === 'asc' ? byName : descend(nameOf)], rows)
  if (sort.key === 'size') {
    const rank = (row: Row): number => row.sizeRank ?? (row.kind === 'hangar' ? 0 : UNKNOWN_PLACE_RANK)
    return sortWith([group, sort.dir === 'asc' ? ascend(rank) : descend(rank), byName], rows)
  }
  // Missing values stay last in both directions: flip only the rows that have one.
  const value = metric(sort.key, figures)
  const present = (row: Row) => (value(row) === MISSING_LAST ? 1 : 0)
  const ord = (row: Row): number => value(row)
  return sortWith([group, ascend(present), sort.dir === 'asc' ? ascend(ord) : descend(ord), byName], rows)
}

// A hangar's rows keep their own order whatever the sort: fitting first.
export const sortHangars = (rows: Row[]): Row[] =>
  sortWith([ascend((row: Row) => hangarRank(row.target?.hangar ?? '')), ascend(nameOf)], rows)

// ── the owner filter ───────────────────────────────────────────────────────

export const visibleFor =
  (ownerId: string) =>
  (row: Row): boolean => {
    if (ownerId === '') return true
    if (row.counts) return (row.counts[ownerId] ?? 0) > 0
    return row.ownerId == null || row.ownerId === ownerId
  }

export const shownQuantity = (row: Row, ownerId: string): number =>
  row.counts && ownerId !== '' ? (row.counts[ownerId] ?? 0) : row.quantity

// ── favourites ─────────────────────────────────────────────────────────────

export type Favorite = { ref: FolderRef; label: string }

export const FAVORITES_LIMIT = 24

export const parseFavorites = (raw: string): Favorite[] | undefined => {
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return undefined
    return parsed
      .filter(
        (f): f is Favorite =>
          f != null &&
          typeof f === 'object' &&
          typeof (f as Favorite).label === 'string' &&
          typeof (f as Favorite).ref?.id === 'string' &&
          /^\d+$/.test((f as Favorite).ref.id)
      )
      .slice(0, FAVORITES_LIMIT)
      .map((f) => ({ ref: { id: f.ref.id, hangar: f.ref.hangar ?? null }, label: f.label }))
  } catch {
    return undefined
  }
}

export const toggleFavorite = (favorites: Favorite[], favorite: Favorite): Favorite[] =>
  favorites.some((f) => sameRef(f.ref, favorite.ref))
    ? favorites.filter((f) => !sameRef(f.ref, favorite.ref))
    : [...favorites, favorite].slice(0, FAVORITES_LIMIT)

// ── compact figures ────────────────────────────────────────────────────────

export const compactIsk = (isk: number | null): string => {
  if (isk == null) return ''
  const abs = Math.abs(isk)
  const [div, unit] =
    abs >= 1e12 ? [1e12, 't'] : abs >= 1e9 ? [1e9, 'b'] : abs >= 1e6 ? [1e6, 'm'] : abs >= 1e3 ? [1e3, 'k'] : [1, '']
  return `${Number((isk / div).toPrecision(3))}${unit}`
}

export const formatVolume = (m3: number | null): string =>
  m3 == null ? '' : m3.toLocaleString('en-US', { maximumFractionDigits: m3 < 10 ? 2 : 0 })
