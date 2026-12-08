// The pure rules the project pages apply to freelance jobs
// (src/app/industry/project/freelance.ts): units, why a job is not linked,
// and what the last pulls say about our access to a corporation.
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  accessNotice,
  canLink,
  corporationAccess,
  deliveredByType,
  deliveredUnits,
  lastPullAt,
  notLinkedReason,
  notLinkedRows,
  notLinkedText,
  oneTypeOf,
  remainingReward,
  remainingRewardOf,
  targetUnits,
  unitsOf,
  type Beat,
  type FreelanceJob,
  type JobLinks,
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
  rewardRemaining: null,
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

test('the list holds the active jobs, the ones that can be linked first', () => {
  const rows = notLinkedRows(
    [
      job({ jobId: 'z', name: 'Zydrine buyback', itemTypeIds: [39] }),
      job({ jobId: 'done', name: 'Finished plates', state: 'Completed', progressCurrent: 0 }),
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

// ── Links ───────────────────────────────────────────────────────────────────

const links = (over: Partial<JobLinks> = {}): JobLinks => ({
  here: new Set(),
  elsewhere: new Map(),
  held: new Set(),
  ...over,
})

test('a job that this project holds is not in the list', () => {
  const rows = notLinkedRows(
    [job({ jobId: 'a' }), job({ jobId: 'b', name: 'second' })],
    NEEDS,
    links({ here: new Set(['a']) })
  )
  assert.deepEqual(
    rows.map((r) => r.job.jobId),
    ['b']
  )
})

test('a job that another project of the viewer holds says which one', () => {
  const where = links({ elsewhere: new Map([['a', { projectId: 'p2', projectName: 'Second Sotiyo' }]]) })
  const reason = notLinkedReason(job(), NEEDS, where)
  assert.deepEqual(reason, { kind: 'elsewhere', typeId: 21017, projectId: 'p2', projectName: 'Second Sotiyo' })
  assert.match(notLinkedText(reason, 'Capital Armor Plates'), /Second Sotiyo/)
})

test('a job that the owner took off a project is held', () => {
  assert.deepEqual(notLinkedReason(job(), NEEDS, links({ held: new Set(['a']) })), { kind: 'held', typeId: 21017 })
})

test('a job that is not active is listed only when a link would count units', () => {
  const closed = job({ jobId: 'c', state: 'Expired', progressCurrent: 40 })
  const empty = job({ jobId: 'e', state: 'Expired', progressCurrent: 0 })
  const other = job({ jobId: 'o', state: 'Expired', progressCurrent: 40, itemTypeIds: [34] })
  const rows = notLinkedRows([closed, empty, other], NEEDS)
  assert.deepEqual(
    rows.map((r) => [r.job.jobId, r.reason.kind]),
    [['c', 'closed']]
  )
})

test('only a job for one type on the bill can be linked by hand', () => {
  assert.equal(canLink({ kind: 'need', typeId: 1 }), true)
  assert.equal(canLink({ kind: 'held', typeId: 1 }), true)
  assert.equal(canLink({ kind: 'closed', typeId: 1 }), true)
  assert.equal(canLink({ kind: 'elsewhere', typeId: 1, projectId: 'p', projectName: 'n' }), true)
  assert.equal(canLink({ kind: 'no-need', typeId: 1 }), false)
  assert.equal(canLink({ kind: 'item-group' }), false)
  assert.equal(canLink({ kind: 'no-detail' }), false)
})

test('the one type of a job is named only for a delivery of exactly one type', () => {
  assert.equal(oneTypeOf(job()), 21017)
  assert.equal(oneTypeOf(job({ itemTypeIds: [21017, 21019] })), null)
  assert.equal(oneTypeOf(job({ itemGroupIds: [457] })), null)
  assert.equal(oneTypeOf(job({ method: null })), null)
})

test('the units of a job, and its target, follow the multiplier', () => {
  assert.equal(deliveredUnits(job({ progressCurrent: 120, submissionMultiplier: 2 })), 60)
  assert.equal(targetUnits(job({ progressDesired: 500, submissionMultiplier: 2 })), 250)
  assert.equal(targetUnits(job({ progressDesired: Number.MAX_SAFE_INTEGER })), null)
})

test('the delivered count of a need is the sum over its jobs', () => {
  assert.deepEqual(
    deliveredByType([
      { typeId: 21017, source: 'auto', job: job({ progressCurrent: 120 }) },
      { typeId: 21017, source: 'manual', job: job({ jobId: 'b', state: 'Expired', progressCurrent: 30 }) },
      { typeId: 21019, source: 'auto', job: job({ jobId: 'c', progressCurrent: 8, submissionMultiplier: 2 }) },
    ]),
    { 21017: 150, 21019: 4 }
  )
  assert.deepEqual(deliveredByType([]), {})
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
  // The grant is turned on in the request template, not on the registrations page.
  assert.match(accessNotice(access, 'A Corp') ?? '', /Tick it on the ESI Access page/)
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
  assert.match(accessNotice(access, 'A Corp') ?? '', /Tick it on the ESI Access page/)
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

test('remainingReward: the reward that a pilot can still earn from a job', () => {
  // EVE's own figure, when the job has one.
  assert.equal(remainingReward(job({ rewardRemaining: 13_189_800 })), 13_189_800)
  // Else the units not yet delivered at the reward for one unit.
  assert.equal(remainingReward(job()), (500 - 120) * 220)
  // More delivered than the target is not a negative reward.
  assert.equal(remainingReward(job({ progressCurrent: 600 })), 0)
  // No target, or no reward for one unit: not known, so 0.
  assert.equal(remainingReward(job({ progressDesired: Number.MAX_SAFE_INTEGER })), 0)
  assert.equal(remainingReward(job({ rewardPerContribution: null })), 0)
  // A job that is not active pays nothing more.
  assert.equal(remainingReward(job({ state: 'Closed', rewardRemaining: 5_000 })), 0)
  assert.equal(remainingReward(job({ state: 'Expired' })), 0)
})

test('remainingRewardOf: the sum over the jobs of one need', () => {
  const linked = [
    { typeId: 21017, source: 'auto' as const, job: job({ jobId: 'a', rewardRemaining: 1_000 }) },
    { typeId: 21017, source: 'manual' as const, job: job({ jobId: 'b', rewardRemaining: 250 }) },
    { typeId: 21017, source: 'auto' as const, job: job({ jobId: 'c', state: 'Closed', rewardRemaining: 9_999 }) },
  ]
  assert.equal(remainingRewardOf(linked), 1_250)
  assert.equal(remainingRewardOf([]), 0)
})
