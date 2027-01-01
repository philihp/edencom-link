import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  columnsOf,
  englishOf,
  keyTargetOf,
  pageHolding,
  pageOf,
  parseKey,
  slugOfStem,
  stemOfSlug,
  stemOfTable,
  targetOf,
} from '../src/app/sde/explorer.ts'

const tables = new Set([
  'types',
  'groups',
  'mapSolarSystems',
  'mapStargates',
  'npcStations',
  'dogmaAttributes',
  'agentTypes',
  'typeDogma',
])

describe('sde explorer names', () => {
  it('turns a stem into the camelCase file name and back', () => {
    assert.equal(slugOfStem('map_solar_systems'), 'mapSolarSystems')
    assert.equal(stemOfSlug('mapSolarSystems'), 'map_solar_systems')
    assert.equal(stemOfSlug('types'), 'types')
    assert.equal(stemOfTable('sde_character_titles'), 'character_titles')
    assert.equal(slugOfStem(stemOfTable('sde_character_titles')), 'characterTitles')
  })
})

describe('columnsOf', () => {
  it('lists the fields in first-seen order without _key', () => {
    assert.deepEqual(
      columnsOf([
        { _key: 1, name: 'a' },
        { _key: 2, groupID: 3, name: 'b' },
      ]),
      ['name', 'groupID']
    )
  })
})

describe('targetOf', () => {
  it('links named fields to tables that exist', () => {
    assert.equal(targetOf('groupID', 18, tables), 'groups')
    assert.equal(targetOf('solarSystemID', 30000142, tables), 'mapSolarSystems')
    assert.equal(targetOf('categoryID', 6, tables), null)
  })
  it('follows the suffix rules', () => {
    assert.equal(targetOf('typeID', 34, tables), 'types')
    assert.equal(targetOf('materialTypeID', 34, tables), 'types')
    assert.equal(targetOf('agentTypeID', 2, tables), 'agentTypes')
    assert.equal(targetOf('rangeAttributeID', 54, tables), 'dogmaAttributes')
    assert.equal(targetOf('quantity', 5, tables), null)
  })
  it('reads an orbit or location id by its range', () => {
    assert.equal(targetOf('locationID', 30000142, tables), 'mapSolarSystems')
    assert.equal(targetOf('locationID', 60003760, tables), 'npcStations')
    assert.equal(targetOf('orbitID', 40009077, tables), null)
  })
})

describe('keyTargetOf', () => {
  it('links the key of a table keyed by type', () => {
    assert.equal(keyTargetOf('typeDogma', tables), 'types')
    assert.equal(keyTargetOf('groups', tables), null)
  })
})

describe('englishOf', () => {
  it('reads the English text of a name in every language', () => {
    assert.equal(englishOf({ en: 'Tanoo', de: 'Tanoo' }), 'Tanoo')
    assert.equal(englishOf({ en: 'x', time: 3 }), null)
    assert.equal(englishOf({ time: 3 }), null)
  })
})

describe('keys and pages', () => {
  it('parses a key', () => {
    assert.equal(parseKey('587', true), 587)
    assert.equal(parseKey('abc', true), null)
    assert.equal(parseKey('00851de7', false), '00851de7')
    assert.equal(parseKey('', false), null)
  })
  it('clamps the page', () => {
    assert.equal(pageOf(undefined, 5), 1)
    assert.equal(pageOf('3', 5), 3)
    assert.equal(pageOf('9', 5), 5)
    assert.equal(pageOf('0', 5), 1)
    assert.equal(pageOf('x', 5), 1)
  })
  it('finds the page that holds a row', () => {
    assert.equal(pageHolding(0), 1)
    assert.equal(pageHolding(99), 1)
    assert.equal(pageHolding(100), 2)
  })
})
