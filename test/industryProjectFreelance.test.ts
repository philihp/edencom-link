// The pure rules the project pages apply to freelance jobs
// (src/app/industry/project/freelance.ts): units, why a job is not linked,
// and what the last pulls say about our access to a corporation.
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  accessNotice,
  corporationAccess,
  lastPullAt,
  notLinkedReason,
  notLinkedRows,
  notLinkedText,
  unitsOf,
  type Beat,
  type FreelanceJob,
} from '../src/app/industry/project/freelance.ts'

const job = (over: Partial<FreelanceJob> = {}): FreelanceJob => ({
  jobId: 'a',
  name: 'Capital Armor Plates',
  state: 'Active',
  method: 'DeliverItem',
  itemTypeIds: [21017],
  itemGroupIds: [],
  officeLocationIds: [1032715081490],
  progressCurrent: 120,
  progressDesired: 500,
  submissionMultiplier: 1,
  rewardPerContribution: 220,
  expiresAt: null,
  lastModified: '2026-12-01T06:13:47.924+00:00',
  ...over,
})

const NEEDS = new Set([21017, 21019])

// ── Units ───────────────────────────────────────────────────────────────────

test('progress is units when the multiplier is 1, absent or not usable', () => {
  assert.equal(unitsOf(120, 1), 120)
  assert.equal(unitsOf(120, null), 120)
  assert.equal(unitsOf(120, 0), 120)
})

test('a multiplier divides progress into whole units', () => {
  assert.equal(unitsOf(120, 1.5), 80)
  assert.equal(unitsOf(100, 3), 33)
})

// ── Why a job is not linked ─────────────────────────────────────────────────

test('a delivery of one type on the bill can be linked', () => {
  assert.deepEqual(notLinkedReason(job(), NEEDS), { kind: 'need', typeId: 21017 })
})

test('a delivery of one type that is not on the bill has no need', () => {
  assert.deepEqual(notLinkedReason(job({ itemTypeIds: [34] }), NEEDS), { kind: 'no-need', typeId: 34 })
})

test('an item group cannot be linked, with a type beside it or not', () => {
  assert.deepEqual(notLinkedReason(job({ itemTypeIds: [], itemGroupIds: [457] }), NEEDS), { kind: 'item-group' })
  assert.deepEqual(notLinkedReason(job({ itemGroupIds: [457] }), NEEDS), { kind: 'item-group' })
})

test('several types cannot be linked, even when each is on the bill', () => {
  assert.deepEqual(notLinkedReason(job({ itemTypeIds: [21017, 21019] }), NEEDS), { kind: 'several-types', count: 2 })
})

test('a job that is not a delivery, or whose detail is not read, says so', () => {
  assert.deepEqual(notLinkedReason(job({ method: 'MineOre', itemTypeIds: [] }), NEEDS), {
    kind: 'not-delivery',
    method: 'MineOre',
  })
  assert.deepEqual(notLinkedReason(job({ method: null, itemTypeIds: [] }), NEEDS), { kind: 'no-detail' })
  assert.deepEqual(notLinkedReason(job({ itemTypeIds: [] }), NEEDS), { kind: 'no-type' })
})

test('each reason reads as a sentence that names the type', () => {
  assert.match(notLinkedText({ kind: 'need', typeId: 21017 }, 'Capital Armor Plates'), /Capital Armor Plates/)
  assert.match(notLinkedText({ kind: 'no-need', typeId: 34 }, null), /#34/)
  assert.match(notLinkedText({ kind: 'item-group' }, null), /item group/)
  assert.match(notLinkedText({ kind: 'several-types', count: 3 }, null), /3 item types/)
  assert.match(notLinkedText({ kind: 'not-delivery', method: 'MineOre' }, null), /MineOre/)
})

test('the list holds the active jobs only, the ones that can be linked first', () => {
  const rows = notLinkedRows(
    [
      job({ jobId: 'z', name: 'Zydrine buyback', itemTypeIds: [39] }),
      job({ jobId: 'done', name: 'Finished plates', state: 'Completed' }),
      job({ jobId: 'p', name: 'plates' }),
      job({ jobId: 'g', name: 'Any ore', itemTypeIds: [], itemGroupIds: [457] }),
    ],
    NEEDS
  )
  assert.deepEqual(
    rows.map((r) => r.job.jobId),
    ['p', 'g', 'z']
  )
})

// ── Access ──────────────────────────────────────────────────────────────────

const beat = (over: Partial<Beat> = {}): Beat => ({
  registrationId: 'reg-a',
  endedAt: '2026-12-01T07:16:30Z',
  ok: true,
  error: null,
  skippedReason: null,
  ...over,
})
const publicBeat = (endedAt: string): Beat => beat({ registrationId: null, endedAt })

test('a good pull with a character is manager access, and there is no warning', () => {
  const access = corporationAccess(true, [beat()])
  assert.deepEqual(access, { kind: 'manager', at: '2026-12-01T07:16:30Z' })
  assert.equal(accessNotice(access, 'A Corp'), null)
  assert.equal(lastPullAt(access), '2026-12-01T07:16:30Z')
})

test('a corpmate on another account can be the manager: no grant here, no warning', () => {
  assert.equal(corporationAccess(false, [beat({ registrationId: 'reg-of-a-corpmate' })]).kind, 'manager')
})

test('no pull and no grant warns at once', () => {
  const access = corporationAccess(false, [])
  assert.deepEqual(access, { kind: 'no-grant', at: null })
  assert.match(accessNotice(access, 'A Corp') ?? '', /no character of yours in it grants/)
  assert.equal(lastPullAt(access), null)
})

test('a grant and no pull yet is not a warning', () => {
  const access = corporationAccess(true, [])
  assert.deepEqual(access, { kind: 'pending' })
  assert.equal(accessNotice(access, 'A Corp'), null)
})

test('public pulls with no grant: the warning, and the time of the public pull', () => {
  const access = corporationAccess(false, [publicBeat('2026-12-01T07:16:30Z')])
  assert.deepEqual(access, { kind: 'no-grant', at: '2026-12-01T07:16:30Z' })
})

test('a refusal for the role is named, and does not count as a pull', () => {
  const reason = "A Pilot doesn't hold the in-game role this corp endpoint requires"
  const access = corporationAccess(true, [
    beat({ skippedReason: reason, endedAt: '2026-12-01T06:16:00Z' }),
    publicBeat('2026-12-01T07:16:30Z'),
  ])
  assert.deepEqual(access, { kind: 'refused', at: '2026-12-01T07:16:30Z', reason })
  assert.match(accessNotice(access, 'A Corp') ?? '', /Project Manager or Director/)
})

test('a failed pull with a token is named with its error', () => {
  const access = corporationAccess(true, [
    beat({ ok: false, error: 'ESI 502', endedAt: '2026-12-01T07:16:10Z' }),
    publicBeat('2026-12-01T07:16:30Z'),
  ])
  assert.deepEqual(access, { kind: 'failed', at: '2026-12-01T07:16:30Z', error: 'ESI 502' })
})

test('an old manager pull does not hide that the newest pull is public', () => {
  // The manager left last week; since then every run reads the public listing.
  const access = corporationAccess(false, [
    beat({ endedAt: '2026-11-24T07:16:30Z' }),
    publicBeat('2026-12-01T07:16:30Z'),
  ])
  assert.equal(access.kind, 'no-grant')
})

test('a manager pull after a refusal of another character is manager access', () => {
  const access = corporationAccess(true, [
    beat({ registrationId: 'reg-b', skippedReason: 'no role', endedAt: '2026-11-30T07:16:00Z' }),
    beat({ registrationId: 'reg-a', endedAt: '2026-12-01T07:16:30Z' }),
  ])
  assert.equal(access.kind, 'manager')
})

test('a public pull with a grant and nothing recorded against it is a soft note', () => {
  const access = corporationAccess(true, [publicBeat('2026-12-01T07:16:30Z')])
  assert.deepEqual(access, { kind: 'public', at: '2026-12-01T07:16:30Z' })
  assert.match(accessNotice(access, 'A Corp') ?? '', /public jobs only/)
})
