// Unit coverage for /api/character/status: the parameters, the clone jump
// timer and the shape of each character in the answer.
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  DEFAULT_SKILL_IDS,
  buildResponse,
  corsHeaders,
  lookupIds,
  nextCloneJumpAt,
  parseSkillsParam,
  tokenOf,
  type Inputs,
} from '../src/app/api/character/status/model.ts'

test('parseSkillsParam: absent or blank gives the default list', () => {
  assert.deepEqual(parseSkillsParam(null), { ok: true, skillIds: [...DEFAULT_SKILL_IDS] })
  assert.deepEqual(parseSkillsParam('  '), { ok: true, skillIds: [...DEFAULT_SKILL_IDS] })
})

test('parseSkillsParam: a list of ids, duplicates removed', () => {
  assert.deepEqual(parseSkillsParam('81032, 33399,81032'), { ok: true, skillIds: [81032, 33399] })
})

test('parseSkillsParam: refuses anything that is not an id', () => {
  assert.equal(parseSkillsParam('81032,abc').ok, false)
  assert.equal(parseSkillsParam('0').ok, false)
  assert.equal(parseSkillsParam('-5').ok, false)
  assert.equal(parseSkillsParam('1,,2').ok, false)
  assert.equal(parseSkillsParam(Array.from({ length: 101 }, (_, i) => i + 1).join(',')).ok, false)
})

test('tokenOf: bearer header first, then the query', () => {
  assert.equal(tokenOf('Bearer abc', 'xyz'), 'abc')
  assert.equal(tokenOf('bearer  abc ', null), 'abc')
  assert.equal(tokenOf(null, ' xyz '), 'xyz')
  assert.equal(tokenOf('Basic abc', 'xyz'), 'xyz')
  assert.equal(tokenOf(null, ''), undefined)
  assert.equal(tokenOf(null, null), undefined)
})

test('nextCloneJumpAt: 24 h less one hour per Infomorph Synchronizing level', () => {
  assert.equal(nextCloneJumpAt('2026-12-24T10:00:00Z', null), '2026-12-25T10:00:00.000Z')
  assert.equal(nextCloneJumpAt('2026-12-24T10:00:00Z', 0), '2026-12-25T10:00:00.000Z')
  assert.equal(nextCloneJumpAt('2026-12-24T10:00:00Z', 5), '2026-12-25T05:00:00.000Z')
  assert.equal(nextCloneJumpAt(null, 5), null)
  assert.equal(nextCloneJumpAt('not a date', 5), null)
})

const names: Inputs['names'] = {
  system: (id) => ({ 30000001: 'C-J6MT', 30000002: 'Jita' })[id] ?? null,
  type: (id) => ({ 81032: 'Upwell Hauler', 33399: 'Infomorph Synchronizing', 28844: 'Rhea' })[id] ?? null,
  location: (id, type) => (type === 'station' ? ({ 60003760: 'Jita IV - Moon 4' }[id] ?? null) : null),
}

const input = (over: Partial<Inputs> = {}): Inputs => ({
  registrations: [
    { id: 'reg-a', character_id: '9001', name: 'Pilot A', corporation_id: '98000001' },
    { id: 'reg-b', character_id: 9002, name: 'Pilot B' },
  ],
  locations: [
    {
      registration_id: 'reg-a',
      solar_system_id: '30000002',
      station_id: '60003760',
      structure_id: null,
      recorded_at: '2026-12-24T20:00:00Z',
    },
  ],
  clones: [
    {
      registration_id: 'reg-a',
      jump_clone_id: null,
      is_home: true,
      location_id: 60003760,
      location_type: 'station',
      name: null,
      implants: [],
      system_id: 30000002,
    },
    {
      registration_id: 'reg-a',
      jump_clone_id: '77',
      is_home: false,
      location_id: '1040000000001',
      location_type: 'structure',
      name: 'cyno',
      implants: [33393],
      system_id: '30000001',
    },
  ],
  cloneStates: [
    {
      registration_id: 'reg-a',
      last_clone_jump_date: '2026-12-24T10:00:00Z',
      last_station_change_date: null,
      recorded_at: '2026-12-24T20:01:00Z',
    },
  ],
  ships: [
    {
      registration_id: 'reg-a',
      ship_item_id: '1000',
      ship_type_id: 28844,
      ship_name: 'Big Box',
      valid_until: '2026-12-24T20:02:00Z',
    },
  ],
  skills: [{ registration_id: 'reg-a', skill_id: '33399', active_skill_level: 4, trained_skill_level: 5 }],
  skillsPulledAt: { 'reg-a': '2026-12-24T20:03:00Z', 'reg-b': null },
  skillIds: [81032, 33399],
  names,
  ...over,
})

test('buildResponse: a pulled character', () => {
  const body = buildResponse(input(), new Date('2026-12-25T00:00:00Z'))
  assert.equal(body.generated_at, '2026-12-25T00:00:00.000Z')
  const [a] = body.characters
  assert.equal(a.character_id, 9001)
  assert.equal(a.corporation_id, 98000001)
  assert.deepEqual(a.position, {
    system_id: 30000002,
    system_name: 'Jita',
    docked: { location_id: 60003760, location_type: 'station', location_name: 'Jita IV - Moon 4' },
    pulled_at: '2026-12-24T20:00:00Z',
  })
  assert.deepEqual(a.ship, {
    item_id: 1000,
    type_id: 28844,
    type_name: 'Rhea',
    name: 'Big Box',
    pulled_at: '2026-12-24T20:02:00Z',
  })
  assert.deepEqual(a.clones?.home, {
    location_id: 60003760,
    location_type: 'station',
    location_name: 'Jita IV - Moon 4',
    system_id: 30000002,
    system_name: 'Jita',
  })
  assert.deepEqual(a.clones?.jump_clones, [
    {
      jump_clone_id: 77,
      name: 'cyno',
      location_id: 1040000000001,
      location_type: 'structure',
      location_name: null,
      system_id: 30000001,
      system_name: 'C-J6MT',
      implant_type_ids: [33393],
    },
  ])
  // Active level 4 of Infomorph Synchronizing: 20 h after the last jump.
  assert.equal(a.clones?.next_clone_jump_at, '2026-12-25T06:00:00.000Z')
  assert.equal(a.clones?.pulled_at, '2026-12-24T20:01:00Z')
  // Pulled, so an untrained skill is level 0, not unknown.
  assert.deepEqual(a.skills, {
    pulled_at: '2026-12-24T20:03:00Z',
    list: [
      { skill_id: 81032, name: 'Upwell Hauler', active_level: 0, trained_level: 0 },
      { skill_id: 33399, name: 'Infomorph Synchronizing', active_level: 4, trained_level: 5 },
    ],
  })
})

test('buildResponse: a character never pulled has nulls, not zeros', () => {
  const [, b] = buildResponse(input(), new Date('2026-12-25T00:00:00Z')).characters
  assert.equal(b.character_id, 9002)
  assert.equal(b.corporation_id, null)
  assert.equal(b.position, null)
  assert.equal(b.ship, null)
  assert.equal(b.clones, null)
  assert.deepEqual(b.skills.list[0], {
    skill_id: 81032,
    name: 'Upwell Hauler',
    active_level: null,
    trained_level: null,
  })
})

test('buildResponse: in space with no dock', () => {
  const [a] = buildResponse(
    input({
      locations: [
        { registration_id: 'reg-a', solar_system_id: 30000001, station_id: null, structure_id: null, recorded_at: 't' },
      ],
    }),
    new Date()
  ).characters
  assert.equal(a.position?.docked, null)
  assert.equal(a.position?.system_name, 'C-J6MT')
})

test('lookupIds: every system, type and place named once', () => {
  const ids = lookupIds(input())
  assert.deepEqual(ids.systemIds, [30000002, 30000001])
  assert.deepEqual(ids.typeIds, [81032, 33399, 28844])
  assert.deepEqual(ids.locationRefs, [
    { id: '60003760', type: 'station' },
    { id: '1040000000001', type: 'structure' },
    { id: '60003760', type: 'station' },
  ])
})

test('corsHeaders: the Mission Control site may read with its session cookie', () => {
  const h = corsHeaders('https://mc2.edencom.link')
  assert.equal(h['Access-Control-Allow-Origin'], 'https://mc2.edencom.link')
  assert.equal(h['Access-Control-Allow-Credentials'], 'true')
  assert.equal(h.Vary, 'Origin')
})

test('corsHeaders: every other origin gets * and no credentials', () => {
  for (const origin of [
    null,
    'https://evil.example',
    'https://mc2.edencom.link.evil.example',
    'http://mc2.edencom.link',
  ]) {
    const h = corsHeaders(origin)
    assert.equal(h['Access-Control-Allow-Origin'], '*')
    assert.equal(h['Access-Control-Allow-Credentials'], undefined)
  }
})
