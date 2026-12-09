// The value timeline of an industry project (docs/industry-project/design.md
// section 6, "Timeline"; the owner's rule, 2026-12-03): how the delivered
// value of the project grew, from the progress history of its linked
// freelance jobs (corp_freelance_job_progress).
//
// The value is the one the overall bar shows: over the components that
// pilots build, the delivered units of each, never more than the need, times
// today's Jita split of the type. So the last point of the timeline is the
// delivered part of the bar. It is a step function: the value changes at a
// delivery and holds between two.
//
// Pure: no I/O. The page feeds it the stored bill, the linked jobs, the
// history rows and the prices.
import { ascend, filter, map, reduce, sortWith, sum } from 'ramda'

import { unitsOf } from './freelance.ts'

// One row of the history: at `at` (ms) the job had this progress.
export type ProgressPoint = { jobId: string; at: number; progress: number }

// A linked job: the need it fills, and how much progress one unit counts.
export type TimelineJob = { typeId: number; multiplier: number | null }

export type TimelineNeed = {
  typeId: number
  quantity: number
  // The Jita split of one unit, or null when the market has no price.
  price: number | null
}

// The project at one moment: the delivered value and the delivered units.
export type ValuePoint = { t: number; isk: number; units: number }

const byTime = sortWith<ProgressPoint>([ascend((p) => p.at)])

type Sweep = {
  unitsByJob: Record<string, number>
  unitsByType: Record<number, number>
  out: ValuePoint[]
}

const totals = (
  needs: readonly TimelineNeed[],
  unitsByType: Record<number, number>
): { isk: number; units: number } => {
  const delivered = map((n) => ({ n, units: Math.min(Math.max(0, unitsByType[n.typeId] ?? 0), n.quantity) }), needs)
  return {
    isk: sum(map((d) => d.units * (d.n.price ?? 0), delivered)),
    units: sum(map((d) => d.units, delivered)),
  }
}

// The delivered value after each change of a linked job's progress, oldest
// first, one point for each moment. A history row of a job that the project
// does not hold is skipped. The accumulator's `out` is push-mutated: a spread
// for each point is quadratic over a long history.
export const valueTimeline = (
  needs: readonly TimelineNeed[],
  jobs: Readonly<Record<string, TimelineJob>>,
  points: readonly ProgressPoint[]
): ValuePoint[] => {
  const held = filter((p: ProgressPoint) => jobs[p.jobId] != null, points)
  return reduce(
    (state: Sweep, p: ProgressPoint): Sweep => {
      const job = jobs[p.jobId]
      const units = unitsOf(p.progress, job.multiplier)
      const before = state.unitsByJob[p.jobId] ?? 0
      const unitsByJob = { ...state.unitsByJob, [p.jobId]: units }
      const unitsByType = { ...state.unitsByType, [job.typeId]: (state.unitsByType[job.typeId] ?? 0) + units - before }
      const point: ValuePoint = { t: p.at, ...totals(needs, unitsByType) }
      const last = state.out.at(-1)
      if (last && last.t === p.at) state.out[state.out.length - 1] = point
      else state.out.push(point)
      return { unitsByJob, unitsByType, out: state.out }
    },
    { unitsByJob: {}, unitsByType: {}, out: [] },
    byTime(held)
  ).out
}

// The timeline with the units in hand now (delivered or allocated by hand) as
// its last point, so that its end meets the overall bar. Stock allocated by
// hand has no delivery in the history, so it shows as one step at `at`.
export const withInHand = (
  points: readonly ValuePoint[],
  needs: readonly TimelineNeed[],
  inHand: Readonly<Record<number, number>>,
  at: number
): ValuePoint[] => {
  const now = totals(needs, inHand)
  const last = points.at(-1)
  const same = last == null ? now.units === 0 : last.isk === now.isk && last.units === now.units
  return same ? [...points] : [...points, { t: Math.max(at, last?.t ?? at), ...now }]
}

// The timeline over a window, for a chart: it starts at zero at `start` (the
// day the project was made, or the first delivery when that came first) and
// ends at `end` (now) with the last value, so the line spans the plot.
export const framedTimeline = (points: readonly ValuePoint[], start: number, end: number): ValuePoint[] => {
  if (points.length === 0) return []
  const from = Math.min(start, points[0].t)
  const to = Math.max(end, points[points.length - 1].t)
  const last = points[points.length - 1]
  return [
    ...(points[0].t > from ? [{ t: from, isk: 0, units: 0 }] : []),
    ...points,
    ...(last.t < to ? [{ t: to, isk: last.isk, units: last.units }] : []),
  ]
}

// The point in effect at a moment: the last one at or before it, or null
// before the first.
export const pointAt = (points: readonly ValuePoint[], t: number): ValuePoint | null =>
  reduce((found: ValuePoint | null, p: ValuePoint) => (p.t <= t ? p : found), null, points)

// The SVG path of the step line through the points, given the two scales:
// flat to the next moment, then straight up (or down) to its value.
export const stepPath = (
  points: readonly ValuePoint[],
  x: (t: number) => number,
  y: (p: ValuePoint) => number
): string =>
  points
    .map((p, i) => (i === 0 ? `M${x(p.t).toFixed(1)} ${y(p).toFixed(1)}` : `H${x(p.t).toFixed(1)} V${y(p).toFixed(1)}`))
    .join(' ')
