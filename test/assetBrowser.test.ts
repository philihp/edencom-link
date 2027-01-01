// The asset browser's pure rules (src/app/asset/browser/model.ts,
// docs/asset-browser.md): hangars, the structure size ladder, the sort with
// containers before ships before loose stacks, favourites, addresses.
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  STATION_RANK,
  OTHER_STRUCTURE_RANK,
  compactIsk,
  hangarKey,
  hangarLabel,
  hasHangars,
  parseFavorites,
  parseSort,
  refHref,
  refKey,
  shownQuantity,
  sortHangars,
  sortRows,
  sortString,
  structureRank,
  toggleFavorite,
  visibleFor,
  type Row,
} from '../src/app/asset/browser/model.ts'

const row = (over: Partial<Row> & Pick<Row, 'key' | 'kind' | 'name'>): Row => ({
  target: over.kind === 'item' ? null : { id: over.key },
  page: null,
  typeName: null,
  typeId: null,
  categoryId: null,
  isBlueprintCopy: false,
  ownerId: null,
  counts: null,
  quantity: 1,
  volume: null,
  sizeRank: null,
  isCurrentShip: false,
  ...over,
})

const names = (rows: Row[]) => rows.map((r) => r.name)

test('every fitting slot is one Fitted hangar, every fighter tube the fighter bay', () => {
  assert.equal(hangarKey('HiSlot0'), 'Fitted')
  assert.equal(hangarKey('RigSlot2'), 'Fitted')
  assert.equal(hangarKey('SubSystemSlot3'), 'Fitted')
  assert.equal(hangarKey('FighterTube4'), 'FighterBay')
  assert.equal(hangarKey('Cargo'), 'Cargo')
  assert.equal(hangarKey(null), 'Unknown')
})

test('hangar labels read as the game names them', () => {
  assert.equal(hangarLabel('CorpSAG3'), 'Division 3')
  assert.equal(hangarLabel('DroneBay'), 'Drone Bay')
  assert.equal(hangarLabel('SpecializedFuelBay'), 'Fuel Bay')
  assert.equal(hangarLabel('ShipHangar'), 'Ship Maintenance Bay')
})

test('a ship and an Office split into hangars, a container does not', () => {
  assert.equal(hasHangars(6, 587, 6), true)
  assert.equal(hasHangars(2, 27, 6), true)
  assert.equal(hasHangars(2, 3465, 6), false)
})

test('structures sort by the ladder, faction hulls with their base hull', () => {
  const order = ['Athanor', 'Keepstar', 'Metenox Moon Drill', "'Moreau' Fortizar", 'Raitaru', 'Sotiyo']
  const ranked = [...order].sort((a, b) => structureRank(a) - structureRank(b))
  assert.deepEqual(ranked, ['Keepstar', 'Sotiyo', "'Moreau' Fortizar", 'Raitaru', 'Athanor', 'Metenox Moon Drill'])
  assert.equal(structureRank('Metenox Moon Drill'), OTHER_STRUCTURE_RANK)
  assert.ok(OTHER_STRUCTURE_RANK < STATION_RANK)
})

test('a station lists containers first, then ships, then loose stacks', () => {
  const rows = [
    row({ key: '1', kind: 'item', name: 'Tritanium', quantity: 5 }),
    row({ key: '2', kind: 'ship', name: 'Rifter' }),
    row({ key: '3', kind: 'container', name: 'Zeta Can' }),
    row({ key: '4', kind: 'container', name: 'Alpha Can' }),
    row({ key: '5', kind: 'ship', name: 'Atron' }),
  ]
  assert.deepEqual(names(sortRows(rows, { key: 'name', dir: 'asc' })), [
    'Alpha Can',
    'Zeta Can',
    'Atron',
    'Rifter',
    'Tritanium',
  ])
  // Descending flips within each group, never the groups.
  assert.deepEqual(names(sortRows(rows, { key: 'name', dir: 'desc' })), [
    'Zeta Can',
    'Alpha Can',
    'Rifter',
    'Atron',
    'Tritanium',
  ])
})

test('a row still waiting on its value sorts last whichever way the column runs', () => {
  const rows = [
    row({ key: 'a', kind: 'item', name: 'A' }),
    row({ key: 'b', kind: 'item', name: 'B' }),
    row({ key: 'c', kind: 'item', name: 'C' }),
  ]
  const figures = { a: { value: 10, contents: 0 }, c: { value: 30, contents: 0 } }
  assert.deepEqual(names(sortRows(rows, { key: 'value', dir: 'desc' }, figures)), ['C', 'A', 'B'])
  assert.deepEqual(names(sortRows(rows, { key: 'value', dir: 'asc' }, figures)), ['A', 'C', 'B'])
})

test('value per m³ divides the value of a row by the room it takes', () => {
  const rows = [
    row({ key: 'dense', kind: 'item', name: 'Dense', volume: 1 }),
    row({ key: 'bulky', kind: 'item', name: 'Bulky', volume: 100 }),
  ]
  const figures = { dense: { value: 50, contents: 0 }, bulky: { value: 1000, contents: 0 } }
  assert.deepEqual(names(sortRows(rows, { key: 'density', dir: 'desc' }, figures)), ['Dense', 'Bulky'])
})

test('places sort by size, the biggest first', () => {
  const rows = [
    row({ key: 's', kind: 'place', name: 'NPC Station', sizeRank: STATION_RANK }),
    row({ key: 'r', kind: 'place', name: 'My Raitaru', sizeRank: structureRank('Raitaru') }),
    row({ key: 'k', kind: 'place', name: 'Home Keepstar', sizeRank: structureRank('Keepstar') }),
  ]
  assert.deepEqual(names(sortRows(rows, { key: 'size', dir: 'asc' })), ['Home Keepstar', 'My Raitaru', 'NPC Station'])
})

test('hangars keep their own order: fitting first', () => {
  const hangar = (key: string) =>
    row({ key: `h:${key}`, kind: 'hangar', name: hangarLabel(key), target: { id: '9', hangar: key } })
  assert.deepEqual(
    names(sortHangars([hangar('Cargo'), hangar('SpecializedFuelBay'), hangar('Fitted'), hangar('DroneBay')])),
    ['Fitted', 'Cargo', 'Drone Bay', 'Fuel Bay']
  )
})

test('the owner filter narrows places by their counts and items by their owner', () => {
  const place = row({ key: 'p', kind: 'place', name: 'P', counts: { a: 3, b: 2 }, quantity: 5 })
  const item = row({ key: 'i', kind: 'item', name: 'I', ownerId: 'a' })
  assert.equal(visibleFor('b')(place), true)
  assert.equal(visibleFor('c')(place), false)
  assert.equal(visibleFor('b')(item), false)
  assert.equal(visibleFor('')(item), true)
  assert.equal(shownQuantity(place, 'a'), 3)
  assert.equal(shownQuantity(place, ''), 5)
})

test('an address holds the folder and its hangar', () => {
  assert.equal(refHref({ id: 'root' }), '/asset')
  assert.equal(refHref({ id: '123' }), '/asset/123')
  assert.equal(refHref({ id: '123', hangar: 'Cargo' }), '/asset/123?hangar=Cargo')
  assert.notEqual(refKey({ id: '123' }), refKey({ id: '123', hangar: 'Cargo' }))
})

test('favourites round-trip, refuse junk, and toggle', () => {
  const one = { ref: { id: '60003760', hangar: null }, label: 'Jita 4-4' }
  assert.deepEqual(parseFavorites(JSON.stringify([one, { ref: { id: 'x' }, label: 'bad' }, 7])), [one])
  assert.equal(parseFavorites('not json'), undefined)
  assert.deepEqual(toggleFavorite([], one), [one])
  assert.deepEqual(toggleFavorite([one], { ref: { id: '60003760' }, label: 'again' }), [])
})

test('the sort round-trips through storage', () => {
  assert.deepEqual(parseSort(sortString({ key: 'density', dir: 'desc' })), { key: 'density', dir: 'desc' })
  assert.equal(parseSort('price:up'), undefined)
})

test('compact ISK', () => {
  assert.equal(compactIsk(1_234_567_890), '1.23b')
  assert.equal(compactIsk(950), '950')
  assert.equal(compactIsk(null), '')
})
