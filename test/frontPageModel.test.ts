// The front page's numbers: the pure half (src/app/home/model.ts).
import assert from 'node:assert/strict'
import test from 'node:test'

import { barHeight, cheaperThanHome, formatPercent, sparklinePoints } from '../src/app/home/model.ts'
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

test('cheaper than home: below home, cheapest first, ties by name, never home or a dot', () => {
  const rows = cheaperThanHome(
    map,
    {
      1: { manufacturing: 0.0945, reaction: 0.05 },
      2: { manufacturing: 0.02, reaction: 0.01 },
      3: { manufacturing: 0.02, reaction: null },
      4: { manufacturing: 0.12, reaction: 0.01 },
      5: { manufacturing: 0.001, reaction: 0.001 },
      6: { manufacturing: null, reaction: 0.001 },
    },
    1
  )
  assert.deepEqual(
    rows.map((r) => r.name),
    ['AAA', 'BBB']
  )
  assert.equal(rows[0].reaction, null)
})

test('cheaper than home stops at the limit', () => {
  const rows = cheaperThanHome(
    map,
    { 2: { manufacturing: 0.01, reaction: 0 }, 3: { manufacturing: 0.02, reaction: 0 } },
    1,
    1
  )
  assert.deepEqual(
    rows.map((r) => r.name),
    ['BBB']
  )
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
