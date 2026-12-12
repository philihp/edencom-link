// The front page map's layout: the pure half (src/app/home/regionLayout.ts).
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  BUBBLE_R,
  distinctEdges,
  layoutRegionMap,
  pickMapSystems,
  withoutSystems,
  type MapInput,
} from '../src/app/home/regionLayout.ts'

const AU = 1.5e11
const sys = (systemID: number, x: number, z: number, featured = false, regionID = 1): MapInput => ({
  systemID,
  name: `S${systemID}`,
  regionID,
  x: x * AU,
  z: z * AU,
  featured,
})

test('each gate once, low id first, only between systems on the map', () => {
  assert.deepEqual(
    distinctEdges(
      [
        [2, 1],
        [1, 2],
        [3, 9],
        [3, 3],
        [2, 3],
      ],
      new Set([1, 2, 3])
    ),
    [
      [1, 2],
      [2, 3],
    ]
  )
})

test('the home region whole, the others only near a featured system', () => {
  // 1-2-3 in region 1 (home); 3-10-11-12 in region 2, 10 featured.
  const candidates = [
    { systemID: 1, regionID: 1 },
    { systemID: 2, regionID: 1 },
    { systemID: 3, regionID: 1 },
    { systemID: 10, regionID: 2 },
    { systemID: 11, regionID: 2 },
    { systemID: 12, regionID: 2 },
    { systemID: 13, regionID: 2 },
  ]
  const gates: [number, number][] = [
    [1, 2],
    [2, 3],
    [3, 10],
    [10, 11],
    [11, 12],
    [12, 13],
  ]
  assert.deepEqual(
    [...pickMapSystems(candidates, gates, new Set([10]), 1, 2)].sort((a, b) => a - b),
    [1, 2, 3, 10, 11, 12]
  )
  assert.deepEqual(
    [...pickMapSystems(candidates, gates, new Set(), 1, 2)].sort((a, b) => a - b),
    [1, 2, 3]
  )
})

test('north is up and east is right', () => {
  const map = layoutRegionMap(
    [sys(1, 0, 0), sys(2, 0, 10), sys(3, 10, 0)],
    [
      [1, 2],
      [1, 3],
    ]
  )
  const at = Object.fromEntries(map.nodes.map((n) => [n.systemID, n]))
  assert.ok(at[2].y < at[1].y, 'the system to the north is higher')
  assert.ok(at[3].x > at[1].x, 'the system to the east is to the right')
})

test('bubbles do not overlap, and the drawing frames them', () => {
  const map = layoutRegionMap(
    [sys(1, 0, 0, true), sys(2, 0.1, 0, true), sys(3, 0, 0.1, true), sys(4, 0, 0)],
    [
      [1, 2],
      [2, 3],
      [3, 4],
    ]
  )
  const bubbles = map.nodes.filter((n) => n.featured)
  bubbles.forEach((a, i) =>
    bubbles.slice(i + 1).forEach((b) => assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= 2 * BUBBLE_R))
  )
  map.nodes.forEach((n) => {
    assert.ok(n.x >= BUBBLE_R && n.x <= map.width - BUBBLE_R)
    assert.ok(n.y >= BUBBLE_R && n.y <= map.height - BUBBLE_R)
  })
})

test('the same input gives the same map', () => {
  const input = [sys(1, 0, 0, true), sys(2, 1, 1), sys(3, 2, 0, true), sys(4, 1, -1)]
  const gates: [number, number][] = [
    [1, 2],
    [2, 3],
    [3, 4],
    [4, 1],
  ]
  assert.deepEqual(layoutRegionMap(input, gates), layoutRegionMap([...input].reverse(), gates))
})

test('no systems is an empty map', () => {
  assert.deepEqual(layoutRegionMap([], []).nodes, [])
})

test('withoutSystems drops the hidden systems and every gate that touches them', () => {
  const regionMap = {
    width: 10,
    height: 10,
    nodes: [1, 2, 3].map((systemID) => ({ systemID, name: `S${systemID}`, regionID: 1, x: 0, y: 0, featured: true })),
    edges: [
      [1, 2],
      [2, 3],
    ] as [number, number][],
  }
  const out = withoutSystems(regionMap, new Set([2]))
  assert.deepEqual(
    out.nodes.map((n) => n.systemID),
    [1, 3]
  )
  assert.deepEqual(out.edges, [])
})
