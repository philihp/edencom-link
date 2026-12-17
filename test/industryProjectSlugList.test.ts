// The slugs of an industry project (src/app/industry/project/slugList.ts).
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  orderSlugs,
  SLUG_SLOTS,
  SLUG_USE_INTERVAL_MS,
  slugSlots,
  useIsStale,
  usedAgo,
} from '../src/app/industry/project/slugList.ts'

const at = (day: number, hour = 0) => new Date(Date.UTC(2026, 11, day, hour)).toISOString()
const slug = (name: string, created: string, used: string) => ({ slug: name, createdAt: created, lastUsedAt: used })

test('orderSlugs puts the most recently used first, then the newest', () => {
  const slugs = [
    slug('old', at(1), at(10)),
    slug('newer-same-use', at(5), at(10)),
    slug('fresh', at(12), at(12)),
    slug('stale', at(2), at(3)),
  ]
  assert.deepEqual(
    orderSlugs(slugs).map((s) => s.slug),
    ['fresh', 'newer-same-use', 'old', 'stale']
  )
})

test('slugSlots pads to the slots and marks nothing to push off below them', () => {
  const view = slugSlots([slug('a', at(1), at(2)), slug('b', at(3), at(3))], 'b')
  assert.equal(view.empty, SLUG_SLOTS - 2)
  assert.deepEqual(
    view.rows.map((r) => [r.slug, r.canonical, r.next]),
    [
      ['b', true, false],
      ['a', false, false],
    ]
  )
})

test('slugSlots marks the last one when the slots are full', () => {
  const five = [1, 2, 3, 4, 5].map((d) => slug(`s${d}`, at(d), at(d)))
  const view = slugSlots(five, 's5')
  assert.equal(view.empty, 0)
  assert.deepEqual(
    view.rows.filter((r) => r.next).map((r) => r.slug),
    ['s1']
  )
})

test('slugSlots shows every slug past the slots', () => {
  const many = Array.from({ length: 30 }, (_, i) => slug(`s${i}`, at(1, i % 24), at(2, i % 24)))
  const view = slugSlots(many, null)
  assert.equal(view.rows.length, 30)
  assert.equal(view.empty, 0)
  assert.equal(view.rows.filter((r) => r.next).length, 1)
  assert.equal(view.rows.at(-1)?.next, true)
})

test('useIsStale stamps once an interval', () => {
  assert.equal(useIsStale(undefined, 1000), true)
  assert.equal(useIsStale(1000, 1000 + SLUG_USE_INTERVAL_MS - 1), false)
  assert.equal(useIsStale(1000, 1000 + SLUG_USE_INTERVAL_MS), true)
})

test('usedAgo is short', () => {
  const now = Date.parse(at(17, 12))
  assert.equal(usedAgo(at(17, 12), now), 'now')
  assert.equal(usedAgo(at(17, 9), now), '3 h ago')
  assert.equal(usedAgo(at(15, 12), now), '2 d ago')
  assert.equal(usedAgo(new Date(Date.UTC(2026, 9, 1)).toISOString(), now), '2026-10-01')
})
