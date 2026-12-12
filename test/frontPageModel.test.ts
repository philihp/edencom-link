// The front page's numbers: the pure half (src/app/home/model.ts).
import assert from 'node:assert/strict'
import test from 'node:test'

import { barHeight, busiestSystems, combined, formatPercent, sparklinePoints } from '../src/app/home/model.ts'
import type { RegionMap } from '../src/app/home/regionLayout.ts'

const node = (systemID: number, name: string, featured = true) => ({
  systemID,
  name,
  regionID: 1,
  x: 0,
  y: 0,
  featured,
})

const map: RegionMap = {
  width: 100,
  height: 100,
  edges: [],
  nodes: [node(1, 'HOME'), node(2, 'BBB'), node(3, 'AAA'), node(4, 'DEAR'), node(5, 'DOT', false), node(6, 'NONE')],
}

test('busiest: highest 90-day combined first, ties by name, home included, never a dot', () => {
  const indexes = {
    1: { manufacturing: 0.0945, reaction: 0.05 },
    2: { manufacturing: 0.02, reaction: 0.01 },
    3: { manufacturing: 0.02, reaction: null },
    4: { manufacturing: 0.12, reaction: 0.01 },
    5: { manufacturing: 0.5, reaction: 0.5 },
    6: { manufacturing: null, reaction: null },
  }
  // The ranking puts BBB above HOME although today HOME is higher; DEAR has
  // no ranking and ranks by today.
  const ranking = {
    1: { manufacturing: 0.05, reaction: 0.05 },
    2: { manufacturing: 0.2, reaction: 0.01 },
    3: { manufacturing: 0.01, reaction: null },
    5: { manufacturing: 0.9, reaction: 0.9 },
  }
  const rows = busiestSystems(map, indexes, ranking)
  assert.deepEqual(
    rows.map((r) => r.name),
    ['BBB', 'DEAR', 'HOME', 'AAA']
  )
  // A row shows today's figures, not the ranking's.
  assert.deepEqual(rows[0], { systemID: 2, name: 'BBB', manufacturing: 0.02, reaction: 0.01 })
})

test('busiest stops at the limit; ties go by name', () => {
  const same = { manufacturing: 0.01, reaction: 0.01 }
  const rows = busiestSystems(map, {}, { 2: same, 3: same, 4: same }, 2)
  assert.deepEqual(
    rows.map((r) => r.name),
    ['AAA', 'BBB']
  )
})

test('combined counts a missing index as nothing', () => {
  assert.equal(combined({ manufacturing: 0.01, reaction: null }), 0.01)
  assert.equal(combined(undefined), 0)
})

test('bars: none for no figure, a sliver for a tiny index, capped for an outlier', () => {
  assert.equal(barHeight(null), 0)
  assert.equal(barHeight(0.0001), 1.5)
  assert.equal(barHeight(0.0945), 14.2)
  assert.equal(barHeight(0.5), 20)
})

test('percent', () => {
  assert.equal(formatPercent(0.0945), '9.45%')
  assert.equal(formatPercent(null), '—')
})

test('a flat sparkline sits in the middle; a short one draws nothing', () => {
  assert.equal(sparklinePoints([0.02, 0.02, 0.02], 84, 22), '0.0,11.0 42.0,11.0 84.0,11.0')
  assert.equal(sparklinePoints([0.02], 84, 22), '')
  assert.equal(sparklinePoints([0, 0.1], 10, 22), '0.0,20.0 10.0,2.0')
})
