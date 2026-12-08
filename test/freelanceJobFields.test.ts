// The pure rules of the corp-freelance-jobs extract
// (src/jobs/freelanceJobFields.js): where a cursor listing ends, what a job's
// payload becomes in the table, and which jobs a run asks ESI about again.
//
// What is pinned is what would be wrong and quiet: a listing that never ends,
// a job with an item group read as a job with an item type, a count that
// Postgres refuses, and a participant row written again on every run.
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  affiliationRows,
  changedParticipants,
  countOf,
  deliveryOf,
  detailFields,
  lastById,
  listingChanged,
  listingFields,
  needsDetail,
  needsParticipants,
  nextCursor,
  planFetches,
  pullUnits,
  sameMoment,
  staleAffiliations,
} from '../src/jobs/freelanceJobFields.js'

const SEEN_AT = '2026-12-01T07:00:00.000Z'
const CORPORATION = 98000001

// ── The end of a listing ────────────────────────────────────────────────────

test('a full page with a new cursor goes on to the next page', () => {
  assert.equal(nextCursor({ count: 100, limit: 100, cursor: { after: 'b' }, after: 'a' }), 'b')
})

test('a short page ends the listing', () => {
  assert.equal(nextCursor({ count: 47, limit: 100, cursor: { after: 'b' }, after: 'a' }), null)
  assert.equal(nextCursor({ count: 0, limit: 100, cursor: undefined, after: 'a' }), null)
})

test('a cursor that is absent or did not move ends the listing', () => {
  assert.equal(nextCursor({ count: 100, limit: 100, cursor: undefined, after: 'a' }), null)
  assert.equal(nextCursor({ count: 100, limit: 100, cursor: { after: '' }, after: 'a' }), null)
  assert.equal(nextCursor({ count: 100, limit: 100, cursor: { after: 'a' }, after: 'a' }), null)
})

test('a job listed on two pages is kept once, as it was last seen', () => {
  const jobs = lastById([
    { id: 'a', state: 'Active', progress: { current: 1 } },
    { id: 'b', state: 'Active' },
    { id: 'a', state: 'Completed', progress: { current: 2 } },
  ])
  assert.equal(jobs.length, 2)
  assert.equal(jobs.find((j: { id: string }) => j.id === 'a').state, 'Completed')
})

// ── The listing columns ─────────────────────────────────────────────────────

const LISTED = {
  id: 'dadee125-fafe-4c76-ae3e-ccc570c02cb4',
  name: 'Capital Armor Plates',
  state: 'Active',
  last_modified: '2026-12-01T06:13:47.924Z',
  progress: { current: 120, desired: 500 },
  reward: { initial: 50000000, remaining: 43983910.5 },
}

test('maps a listed job to its columns', () => {
  assert.deepEqual(listingFields(CORPORATION, SEEN_AT)(LISTED), {
    job_id: LISTED.id,
    corporation_id: CORPORATION,
    name: 'Capital Armor Plates',
    state: 'Active',
    progress_current: 120,
    progress_desired: 500,
    reward_initial: 50000000,
    reward_remaining: 43983910.5,
    last_modified: '2026-12-01T06:13:47.924Z',
    observed_at: SEEN_AT,
  })
})

test('a job with no reward keeps null, not zero', () => {
  const row = listingFields(CORPORATION, SEEN_AT)({ ...LISTED, reward: undefined })
  assert.equal(row.reward_initial, null)
  assert.equal(row.reward_remaining, null)
})

test('a count that JSON cannot hold exactly is cut to an exact integer', () => {
  // The desired progress of a job with no real target, as JSON.parse reads it.
  assert.equal(countOf(JSON.parse('999999999999999999')), Number.MAX_SAFE_INTEGER)
  assert.equal(countOf(12.9), 12)
  assert.equal(countOf(-4), 0)
  assert.equal(countOf(undefined), 0)
  assert.equal(countOf('not a number'), 0)
})

test('two spellings of one moment are the same moment', () => {
  assert.equal(sameMoment('2026-12-01T06:09:50.97Z', '2026-12-01T06:09:50.97+00:00'), true)
  assert.equal(sameMoment('2026-12-01T06:09:50.97Z', '2026-12-01T06:09:50.971+00:00'), false)
  assert.equal(sameMoment(null, '2026-12-01T06:09:50.97Z'), false)
  assert.equal(sameMoment(undefined, undefined), false)
})

// ── The detail columns ──────────────────────────────────────────────────────

// The shape of a real DeliverItem job (2026-12-01), with the ids changed.
const delivery = (itemValues: unknown[], officeValues: unknown[]) => ({
  version: 1,
  method: 'DeliverItem',
  parameters: {
    corporation_item_delivery: {
      corporation_item_delivery: {
        item_type: { values: itemValues },
        corporation_office_location: { values: officeValues },
      },
    },
  },
})

test('reads the item type and the offices of a delivery job', () => {
  assert.deepEqual(
    deliveryOf(
      delivery(
        [{ value_type: 'item_type', values: ['21017'] }],
        [
          { value_type: 'station', values: ['60010309', '60014698'] },
          { value_type: 'structure', values: ['1032715081490'] },
        ]
      )
    ),
    {
      method: 'DeliverItem',
      itemTypeIds: [21017],
      itemGroupIds: [],
      officeLocationIds: [60010309, 60014698, 1032715081490],
    }
  )
})

test('an item group is never read as an item type', () => {
  const read = deliveryOf(delivery([{ value_type: 'item_group', values: ['457'] }], []))
  assert.deepEqual(read.itemTypeIds, [])
  assert.deepEqual(read.itemGroupIds, [457])
})

test('a job with types and a group keeps both lists, each id once', () => {
  const read = deliveryOf(
    delivery(
      [
        { value_type: 'item_type', values: ['21017', '21019', '21017'] },
        { value_type: 'item_group', values: ['457'] },
      ],
      []
    )
  )
  assert.deepEqual(read.itemTypeIds, [21017, 21019])
  assert.deepEqual(read.itemGroupIds, [457])
})

test('a job that is not a delivery has a method and no ids', () => {
  const read = deliveryOf({
    version: 1,
    method: 'MineOre',
    parameters: {
      location: { matcher: { values: [{ value_type: 'region', values: ['10000069'] }] } },
      ore: { matcher: { values: [] } },
    },
  })
  assert.deepEqual(read, { method: 'MineOre', itemTypeIds: [], itemGroupIds: [], officeLocationIds: [] })
})

test('a configuration that is absent or odd reads as nothing', () => {
  assert.deepEqual(deliveryOf(undefined), { method: null, itemTypeIds: [], itemGroupIds: [], officeLocationIds: [] })
  assert.deepEqual(deliveryOf(delivery([{ value_type: 'item_type', values: ['x', '1.5'] }], [{}])).itemTypeIds, [])
})

const DETAIL = {
  ...LISTED,
  last_modified: '2026-12-01T06:20:09.106Z',
  details: {
    description: 'Plates for the Keepstar',
    career: 'Industrialist',
    created: '2026-11-27T22:09:54.41Z',
    expires: '2026-12-04T22:00:00Z',
    creator: { character: { id: 2117690774, name: 'A Pilot' }, corporation: { id: CORPORATION, name: 'A Corp' } },
  },
  configuration: delivery(
    [{ value_type: 'item_type', values: ['21017'] }],
    [{ value_type: 'structure', values: ['1032715081490'] }]
  ),
  contribution: { max_committed_participants: 10000, reward_per_contribution: 220, submission_multiplier: 1 },
  access_and_visibility: { acl_protected: true },
}

test('maps a detail to its columns, stamped with the listing it answers', () => {
  assert.deepEqual(detailFields(DETAIL, LISTED.last_modified), {
    method: 'DeliverItem',
    item_type_ids: [21017],
    item_group_ids: [],
    office_location_ids: [1032715081490],
    submission_multiplier: 1,
    reward_per_contribution: 220,
    participant_limit: 10000,
    acl_protected: true,
    creator_character_id: 2117690774,
    creator_name: 'A Pilot',
    created_at: '2026-11-27T22:09:54.41Z',
    expires_at: '2026-12-04T22:00:00Z',
    finished_at: null,
    // The listing's moment, not the detail's own later one.
    detail_modified: LISTED.last_modified,
  })
})

test('a detail carries no listing column, so it cannot move the progress back', () => {
  const row = detailFields(DETAIL, LISTED.last_modified) as Record<string, unknown>
  assert.equal('progress_current' in row, false)
  assert.equal('state' in row, false)
  assert.equal('last_modified' in row, false)
})

// ── What a run asks about again ─────────────────────────────────────────────

const stored = (over: Record<string, unknown> = {}) => ({
  job_id: LISTED.id,
  state: 'Active',
  progress_current: 120,
  last_modified: '2026-12-01T06:13:47.924+00:00',
  detail_modified: '2026-12-01T06:13:47.924+00:00',
  participants_modified: '2026-12-01T06:13:47.924+00:00',
  ...over,
})

test('a job with no change is not written and its detail is not read', () => {
  assert.equal(listingChanged(stored(), LISTED), false)
  assert.equal(needsDetail(stored(), LISTED), false)
})

test('a new job, a moved job and a changed state are written', () => {
  assert.equal(listingChanged(undefined, LISTED), true)
  assert.equal(listingChanged(stored({ last_modified: '2026-12-01T05:00:00+00:00' }), LISTED), true)
  assert.equal(listingChanged(stored({ state: 'Closed' }), LISTED), true)
  assert.equal(listingChanged(stored({ progress_current: 119 }), LISTED), true)
})

test('the detail is read for a new job and for a job that moved', () => {
  assert.equal(needsDetail(undefined, LISTED), true)
  assert.equal(needsDetail(stored({ detail_modified: null }), LISTED), true)
  assert.equal(needsDetail(stored({ detail_modified: '2026-12-01T05:00:00+00:00' }), LISTED), true)
})

test('a deleted job is asked about no more', () => {
  const deleted = { ...LISTED, state: 'Deleted' }
  assert.equal(needsDetail(undefined, deleted), false)
  assert.equal(needsParticipants(undefined, deleted), false)
})

test('the participants of an active job are read on every run', () => {
  assert.equal(needsParticipants(stored(), LISTED), true)
})

test('the participants of a finished job are read once after its last change', () => {
  const finished = { ...LISTED, state: 'Completed' }
  assert.equal(needsParticipants(stored({ participants_modified: null }), finished), true)
  assert.equal(needsParticipants(stored({ participants_modified: '2026-12-01T05:00:00+00:00' }), finished), true)
  assert.equal(needsParticipants(stored(), finished), false)
})

test('the budget keeps the active jobs, then the jobs that changed last', () => {
  const listed = [
    { id: 'old-closed', state: 'Closed', last_modified: '2026-01-01T00:00:00Z' },
    { id: 'new-closed', state: 'Closed', last_modified: '2026-11-01T00:00:00Z' },
    { id: 'old-active', state: 'Active', last_modified: '2026-02-01T00:00:00Z' },
    { id: 'new-active', state: 'Active', last_modified: '2026-12-01T00:00:00Z' },
    { id: 'gone', state: 'Deleted', last_modified: '2026-12-01T01:00:00Z' },
  ]
  const ids = (budget: number) => planFetches(needsDetail, {}, listed, budget).map((j: { id: string }) => j.id)
  assert.deepEqual(ids(3), ['new-active', 'old-active', 'new-closed'])
  assert.deepEqual(ids(10), ['new-active', 'old-active', 'new-closed', 'old-closed'])
  assert.deepEqual(ids(0), [])
})

test('the plan leaves out a job whose detail is current', () => {
  const listed = [LISTED, { ...LISTED, id: 'other' }]
  const plan = planFetches(needsDetail, { [LISTED.id]: stored() }, listed, 10)
  assert.deepEqual(
    plan.map((j: { id: string }) => j.id),
    ['other']
  )
})

// ── Participants ────────────────────────────────────────────────────────────

const KEY = { job_id: LISTED.id, corporation_id: CORPORATION, observedAt: SEEN_AT }

test('a new participant is written', () => {
  assert.deepEqual(
    changedParticipants(KEY, {}, [{ id: 90000001, name: 'A Pilot', state: 'Committed', contributed: 0 }]),
    [
      {
        job_id: LISTED.id,
        character_id: 90000001,
        corporation_id: CORPORATION,
        name: 'A Pilot',
        state: 'Committed',
        contributed: 0,
        observed_at: SEEN_AT,
      },
    ]
  )
})

test('a participant with no change is not written', () => {
  // Postgres answers a bigint as a number here, and can answer it as text.
  const storedRows = {
    90000001: { character_id: 90000001, name: 'A Pilot', state: 'Committed', contributed: '40' },
    90000002: { character_id: 90000002, name: 'B Pilot', state: 'Committed', contributed: 7 },
  }
  const fetched = [
    { id: 90000001, name: 'A Pilot', state: 'Committed', contributed: 40 },
    { id: 90000002, name: 'B Pilot', state: 'Committed', contributed: 7 },
  ]
  assert.deepEqual(changedParticipants(KEY, storedRows, fetched), [])
})

test('a delivery, a resignation and a new name are each a change', () => {
  const storedRows = {
    1: { character_id: 1, name: 'A', state: 'Committed', contributed: 40 },
    2: { character_id: 2, name: 'B', state: 'Committed', contributed: 7 },
    3: { character_id: 3, name: 'C', state: 'Committed', contributed: 0 },
    4: { character_id: 4, name: 'D', state: 'Committed', contributed: 0 },
  }
  const fetched = [
    { id: 1, name: 'A', state: 'Committed', contributed: 55 },
    { id: 2, name: 'B', state: 'Resigned', contributed: 7 },
    { id: 3, name: 'C the Second', state: 'Committed', contributed: 0 },
    { id: 4, name: 'D', state: 'Committed', contributed: 0 },
  ]
  assert.deepEqual(
    changedParticipants(KEY, storedRows, fetched).map((r: { character_id: number }) => r.character_id),
    [1, 2, 3]
  )
})

test('a participant listed two times is written once, as last seen', () => {
  const rows = changedParticipants(KEY, {}, [
    { id: 1, name: 'A', state: 'Committed', contributed: 10 },
    { id: 1, name: 'A', state: 'Committed', contributed: 12 },
  ])
  assert.equal(rows.length, 1)
  assert.equal(rows[0].contributed, 12)
})

// ── Which corporations a run pulls ──────────────────────────────────────────

test('one unit for each corporation with an open project, owned by its oldest project', () => {
  const projects = [
    { corporation_id: 98000001, user_id: 'first-owner' },
    { corporation_id: 98000002, user_id: 'other-owner' },
    { corporation_id: 98000001, user_id: 'second-owner' },
    { corporation_id: null, user_id: 'no-corporation' },
  ]
  const scoped = new Map([
    [98000001, ['reg-a', 'reg-b']],
    [98000003, ['reg-c']],
  ])
  assert.deepEqual(pullUnits(projects, scoped), [
    { corporationId: 98000001, userId: 'first-owner', registrationIds: ['reg-a', 'reg-b'] },
    // No character holds the scope there: the public listing is all there is.
    { corporationId: 98000002, userId: 'other-owner', registrationIds: [] },
  ])
})

test('a corporation with no open project is never pulled', () => {
  assert.deepEqual(pullUnits([], new Map([[98000003, ['reg-c']]])), [])
})

test('a corporation id that arrives as text still finds its characters', () => {
  const units = pullUnits([{ corporation_id: '98000001', user_id: 'owner' }], new Map([[98000001, ['reg-a']]]))
  assert.deepEqual(units, [{ corporationId: 98000001, userId: 'owner', registrationIds: ['reg-a'] }])
})

// ── Whose corporation a run asks ESI about ──────────────────────────────────

test('a pilot with no affiliation row, or one a day old, is asked about; a fresh one is not', () => {
  const now = Date.parse('2026-12-08T04:30:00.000Z')
  const stored = [
    { character_id: 11, corporation_id: 500, resolved_at: '2026-12-08T03:00:00.000Z' },
    { character_id: '12', corporation_id: 500, resolved_at: '2026-12-07T04:29:00.000Z' },
  ]
  // 11 is fresh, 12 is a day old, 13 is not known. An id listed twice is asked once.
  assert.deepEqual(staleAffiliations([11, 12, '13', 13], stored, now), [12, 13])
  assert.deepEqual(staleAffiliations([], stored, now), [])
  // A row with a date that does not parse is read again.
  assert.deepEqual(staleAffiliations([14], [{ character_id: 14, corporation_id: 1, resolved_at: null }], now), [14])
})

test('an affiliation answer becomes rows; an entry with no corporation is dropped', () => {
  assert.deepEqual(
    affiliationRows([{ character_id: 11, corporation_id: 500, alliance_id: 9 }, { character_id: 12 }, null], SEEN_AT),
    [{ character_id: 11, corporation_id: 500, resolved_at: SEEN_AT }]
  )
  assert.deepEqual(affiliationRows(undefined, SEEN_AT), [])
})
