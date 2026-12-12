// The pure half of the front page: from the stored map and the latest cost
// indices, the headline number, the bars of each bubble and the list of
// the busiest systems. No I/O (test/frontPageModel.test.ts).
import { ascend, descend, filter, map, sortWith, take } from 'ramda'

import type { RegionMap } from './regionLayout'

// Home: C-J6MT, Insmother.
export const HOME_SYSTEM_ID = 30000772
export const LIST_ROWS = 9

export type SystemIndexes = { manufacturing: number | null; reaction: number | null }
export type IndexTable = Record<number, SystemIndexes>

// The tallest a bar may be, and the height an index of 10% gets: C-J6MT's
// 9.45% stands well above a 1% system, and a 20% outlier does not leave the
// bubble.
const BAR_MAX = 20
const BAR_MIN = 1.5
const BAR_PER_INDEX = 150

export const barHeight = (index: number | null): number =>
  index == null ? 0 : Math.round(Math.min(BAR_MAX, Math.max(BAR_MIN, index * BAR_PER_INDEX)) * 10) / 10

// "9.45%".
export const formatPercent = (index: number | null): string => (index == null ? '—' : `${(index * 100).toFixed(2)}%`)

export const featuredSystemIDs = (regionMap: RegionMap): number[] =>
  map(
    (n: { systemID: number }) => n.systemID,
    filter((n: { featured: boolean }) => n.featured, regionMap.nodes)
  )

export type ListRow = { systemID: number; name: string } & SystemIndexes

// The combined index of a system: manufacturing plus reaction, a missing one
// counting as nothing.
export const combined = (indexes: SystemIndexes | undefined): number =>
  (indexes?.manufacturing ?? 0) + (indexes?.reaction ?? 0)

// The list under the map (the owner's rule, 2026-12-12): the featured systems
// with the highest combined index averaged over the daily highs of the last
// 90 days (`ranking`), highest first, then by name. A system the ranking does
// not cover ranks by its current figures. Each row shows the current figures.
export const busiestSystems = (
  regionMap: RegionMap,
  indexes: IndexTable,
  ranking: IndexTable,
  limit: number = LIST_ROWS
): ListRow[] => {
  const rows = regionMap.nodes
    .filter((n) => n.featured)
    .map((n): ListRow & { score: number } => ({
      systemID: n.systemID,
      name: n.name,
      manufacturing: indexes[n.systemID]?.manufacturing ?? null,
      reaction: indexes[n.systemID]?.reaction ?? null,
      score: combined(ranking[n.systemID] ?? indexes[n.systemID]),
    }))
    .filter((row) => row.score > 0)
  return map(
    ({ score: _score, ...row }: ListRow & { score: number }): ListRow => row,
    take(
      limit,
      sortWith([descend((row: ListRow & { score: number }) => row.score), ascend((row: ListRow) => row.name)], rows)
    )
  )
}

// The points of a sparkline `width` × `height`, in the draw order. The
// vertical range is at least `minRange` (one percentage point), centred on the
// data, so a flat index draws flat in the middle and a tiny wobble does not
// fill the box.
export const sparklinePoints = (values: number[], width: number, height: number, minRange = 0.01, pad = 2): string => {
  if (values.length < 2) return ''
  const low = Math.min(...values)
  const high = Math.max(...values)
  const mid = (low + high) / 2
  const [min, max] = high - low < minRange ? [mid - minRange / 2, mid + minRange / 2] : [low, high]
  const step = width / (values.length - 1)
  return values
    .map((v, i) => `${(i * step).toFixed(1)},${(pad + (1 - (v - min) / (max - min)) * (height - pad * 2)).toFixed(1)}`)
    .join(' ')
}
