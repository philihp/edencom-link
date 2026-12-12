// The pure half of the front page map: where each system of the home regions
// sits. It runs once, in `pnpm run front-page-map` (src/frontPageMap.ts), and
// the result is stored in regionMap.json, so a page view never lays anything
// out (the owner's rule, 2026-12-12: "a statically arranged map").
//
// Every system starts at its real SDE position (the galaxy's x/z plane, north
// up), and a force pass then nudges the systems apart until each featured
// system has room for its bubble — the mercenary den map's method
// (src/app/mercenary-dens/graph.ts), with two sizes of node. A weak pull back
// to the start keeps the drawing recognisable as the region it is.
//
// No I/O and no randomness here: the same input gives the same map
// (test/frontPageRegionLayout.test.ts).
import { addIndex, filter, map, median, pipe, reduce, sortBy } from 'ramda'

// Radius of a featured system's bubble and of a plain system's dot, in the
// user units of the stored map. The page draws with the same numbers.
export const BUBBLE_R = 29
export const DOT_R = 3

// The length a plain gate settles at, and the longer one that leaves a gate
// out of a bubble visible beside it.
const TARGET_EDGE = 52
const TARGET_EDGE_BUBBLE = 86
// The least distance between two nodes' rims.
const GAP_BUBBLE = 14
const GAP_DOT = 14
const SPRING = 0.08
const ANCHOR = 0.012
const FORCE_PASSES = 400
const SEPARATION_PASSES = 120
const PAD = BUBBLE_R + 8

export type MapInput = {
  systemID: number
  name: string
  regionID: number
  // The galaxy-map plane: SDE x to the right, SDE z up.
  x: number
  z: number
  featured: boolean
}

export type MapNode = { systemID: number; name: string; regionID: number; x: number; y: number; featured: boolean }
export type RegionMap = {
  width: number
  height: number
  nodes: MapNode[]
  edges: [number, number][]
}

type Point = { x: number; y: number }

const mapIndexed = addIndex<any, any>(map)

const radiusOf = (featured: boolean): number => (featured ? BUBBLE_R : DOT_R)

const minDistance = (a: boolean, b: boolean): number => radiusOf(a) + radiusOf(b) + (a || b ? GAP_BUBBLE : GAP_DOT)

const targetEdge = (a: boolean, b: boolean): number => (a || b ? TARGET_EDGE_BUBBLE : TARGET_EDGE)

const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y)

// Which systems the map draws: every system of the home region, and from the
// other regions only those within `jumps` gates of a featured system (each
// hop staying inside the candidate regions). The rest of those regions is
// empty space that would only shrink the bubbles.
export const pickMapSystems = (
  candidates: { systemID: number; regionID: number }[],
  gates: [number, number][],
  featured: Set<number>,
  homeRegionID: number,
  jumps: number
): Set<number> => {
  const on = new Set(map((c) => c.systemID, candidates))
  const neighbours = reduce(
    (graph: Map<number, number[]>, [a, b]: [number, number]) => {
      if (!on.has(a) || !on.has(b)) return graph
      graph.set(a, [...(graph.get(a) ?? []), b])
      graph.set(b, [...(graph.get(b) ?? []), a])
      return graph
    },
    new Map(),
    gates
  )
  const walk = (frontier: number[], seen: Set<number>, depth: number): Set<number> => {
    if (depth <= 0 || frontier.length === 0) return seen
    const next = [...new Set(frontier.flatMap((id) => neighbours.get(id) ?? []))].filter((id) => !seen.has(id))
    next.forEach((id) => seen.add(id))
    return walk(next, seen, depth - 1)
  }
  const seeds = [...featured].filter((id) => on.has(id))
  const near = walk(seeds, new Set(seeds), jumps)
  return new Set(
    map(
      (c: { systemID: number }) => c.systemID,
      filter(
        (c: { systemID: number; regionID: number }) => c.regionID === homeRegionID || near.has(c.systemID),
        candidates
      )
    )
  )
}

// Each gate once, low id first, only between systems on the map, in id order.
// Systems the owner keeps off the public front page: no dot, no bubble, no
// gate and no row. The generator leaves them out of the layout, and the page
// drops them again from whatever map it is given.
export const HIDDEN_SYSTEM_IDS: ReadonlySet<number> = new Set([
  30000589, 30000590, 30000744, 30000806, 30002107, 30002116,
])

export const withoutSystems = (regionMap: RegionMap, hidden: ReadonlySet<number>): RegionMap => ({
  ...regionMap,
  nodes: filter((n: MapNode) => !hidden.has(n.systemID), regionMap.nodes),
  edges: filter(([a, b]: [number, number]) => !hidden.has(a) && !hidden.has(b), regionMap.edges),
})

export const distinctEdges = (edges: [number, number][], on: Set<number>): [number, number][] =>
  pipe(
    filter(([a, b]: [number, number]) => a !== b && on.has(a) && on.has(b)),
    map(([a, b]: [number, number]): [number, number] => (a < b ? [a, b] : [b, a])),
    reduce((seen: Map<string, [number, number]>, pair: [number, number]) => seen.set(pair.join('|'), pair), new Map()),
    (seen: Map<string, [number, number]>) => [...seen.values()],
    sortBy(([a, b]: [number, number]) => a * 1e9 + b)
  )(edges)

// One pass of the forces: a spring along each gate, a push between any two
// nodes closer than they may be, and the pull back to the start. A step is
// capped so no node jumps across the map.
const forcePass = (
  points: Point[],
  start: Point[],
  featured: boolean[],
  links: [number, number][],
  damp: number
): Point[] => {
  const forces = points.map(() => ({ x: 0, y: 0 }))
  points.forEach((a, i) =>
    points.slice(i + 1).forEach((b, offset) => {
      const j = i + 1 + offset
      const d = Math.max(distance(a, b), 0.01)
      const least = minDistance(featured[i], featured[j]) * 1.15
      if (d >= least) return
      const push = (least - d) * 0.5
      const ux = (b.x - a.x) / d
      const uy = (b.y - a.y) / d
      forces[i].x -= ux * push
      forces[i].y -= uy * push
      forces[j].x += ux * push
      forces[j].y += uy * push
    })
  )
  links.forEach(([i, j]) => {
    const d = Math.max(distance(points[i], points[j]), 0.01)
    const pull = (d - targetEdge(featured[i], featured[j])) * SPRING
    const ux = (points[j].x - points[i].x) / d
    const uy = (points[j].y - points[i].y) / d
    forces[i].x += ux * pull
    forces[i].y += uy * pull
    forces[j].x -= ux * pull
    forces[j].y -= uy * pull
  })
  return points.map((p, i) => {
    const fx = forces[i].x + (start[i].x - p.x) * ANCHOR
    const fy = forces[i].y + (start[i].y - p.y) * ANCHOR
    const length = Math.hypot(fx, fy)
    if (length < 1e-6) return p
    const step = Math.min(length * damp, BUBBLE_R / 2)
    return { x: p.x + (fx / length) * step, y: p.y + (fy / length) * step }
  })
}

// The last word on overlap: push apart every pair still too close. Two nodes
// on the very same point part along an angle made from their indexes.
const separatePass = (points: Point[], featured: boolean[]): Point[] => {
  const spread = points.map((p) => ({ ...p }))
  spread.forEach((a, i) =>
    spread.slice(i + 1).forEach((b, offset) => {
      const j = i + 1 + offset
      const least = minDistance(featured[i], featured[j])
      const d = distance(a, b)
      if (d >= least) return
      const angle = ((i * 7 + j * 13) % 360) * (Math.PI / 180)
      const ux = d === 0 ? Math.cos(angle) : (b.x - a.x) / d
      const uy = d === 0 ? Math.sin(angle) : (b.y - a.y) / d
      // A bubble moves less than a dot, so the bubbles keep their places.
      const share = featured[i] === featured[j] ? 0.5 : featured[i] ? 0.15 : 0.85
      const push = least - d
      a.x -= ux * push * share
      a.y -= uy * push * share
      b.x += ux * push * (1 - share)
      b.y += uy * push * (1 - share)
    })
  )
  return spread
}

const relax = (start: Point[], featured: boolean[], links: [number, number][]): Point[] => {
  const forced = reduce(
    (points: Point[], pass: number) => forcePass(points, start, featured, links, 0.9 * (1 - pass / FORCE_PASSES) + 0.1),
    start,
    Array.from({ length: FORCE_PASSES }, (_unused, pass) => pass)
  )
  return reduce((points: Point[]) => separatePass(points, featured), forced, Array.from({ length: SEPARATION_PASSES }))
}

// Lay out the systems.
export const layoutRegionMap = (systems: MapInput[], gates: [number, number][]): RegionMap => {
  const sorted = sortBy((s: MapInput) => s.systemID, systems)
  if (sorted.length === 0) return { width: PAD * 2, height: PAD * 2, nodes: [], edges: [] }
  const index = new Map(mapIndexed((s: MapInput, i: number) => [s.systemID, i], sorted) as [number, number][])
  const edges = distinctEdges(gates, new Set(index.keys()))
  const links = map(([a, b]: [number, number]): [number, number] => [index.get(a)!, index.get(b)!], edges)
  const featured = map((s: MapInput) => s.featured, sorted)

  // North up: the screen's y grows down, the galaxy's z grows north.
  const raw = map((s: MapInput): Point => ({ x: s.x, y: -s.z }), sorted)
  const lengths = filter(
    (d: number) => d > 0,
    map(([i, j]) => distance(raw[i], raw[j]), links)
  )
  const scale = lengths.length > 0 ? TARGET_EDGE / median(lengths) : 1
  const start = map((p: Point) => ({ x: p.x * scale, y: p.y * scale }), raw)
  const spread = relax(start, featured, links)

  const minX = Math.min(...spread.map((p) => p.x))
  const minY = Math.min(...spread.map((p) => p.y))
  const framed = map((p: Point) => ({ x: Math.round(p.x - minX + PAD), y: Math.round(p.y - minY + PAD) }), spread)
  const width = Math.max(...framed.map((p) => p.x)) + PAD
  const height = Math.max(...framed.map((p) => p.y)) + PAD

  const nodes = mapIndexed(
    (s: MapInput, i: number): MapNode => ({
      systemID: s.systemID,
      name: s.name,
      regionID: s.regionID,
      x: framed[i].x,
      y: framed[i].y,
      featured: s.featured,
    }),
    sorted
  ) as MapNode[]

  return { width, height, nodes, edges }
}
