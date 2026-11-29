// The industry flow: value into our manufacturing and reaction jobs and out
// of them, by material tier, over a window (docs/industry-flow/design.md
// section 2). The Sankey on /industry draws what this returns.
//
// Columns, left to right:
//   sources   "from stock", "made by our jobs" (the feedback), "install fees"
//             and "value added" (a job's positive lift)
//   in tiers  what the jobs consumed, by tier
//   jobs      reactions, manufacturing
//   out tiers what the jobs made, by tier
//   sinks     "fed back into jobs", "kept", "still in a job" at the window's
//             end, and "value lost" (a job's negative lift)
//
// Each job node balances: materials + fee + lift = output. So the value that
// enters a job node and leaves it is the same, and the sum of the lifts is
// "value added" less "value lost".
//
// A job counts when it was installed in the window and did not produce
// nothing (cancelled, reverted). A job with an unpriced line carries no flow
// and is left out, the same as for the lift.
//
// The feedback is a flow of value, not a lot history: for each type, the
// units our finished jobs made in the window and the units our jobs consumed
// in the window overlap by min(made, consumed). That share of each consumer's
// line comes from "made by our jobs", and that share of each producer's
// output goes to "fed back into jobs". Both sides are valued at their own
// job's install-time price, so the two nodes can differ a little.
//
// Pure: no I/O, no Date.now().
import { reduce, sortBy } from 'ramda'

import { producedNothing, type LiftJob } from './lift.ts'
import { TIER_LABELS, type ShownTier } from './tiers.ts'

// [typeId, units, ISK] — compact, because the page ships one per material line.
export type FlowLine = readonly [number, number, number]

export type JobFlow = {
  fee: number
  inputs: readonly FlowLine[]
  output: FlowLine
}

export type FlowJob = {
  id: string
  family: 'manufacturing' | 'reaction' | 'research'
  status: string
  start: number
  end: number
  flow?: JobFlow | null
}

// A job as /industry ships it: the lift fields plus its flow lines.
export type IndustryJob = LiftJob & { flow: JobFlow | null }

export type FlowNodeKind = 'source' | 'inTier' | 'job' | 'outTier' | 'sink'

export type FlowNode = { id: string; label: string; kind: FlowNodeKind; jobIds: string[] }

export type FlowLink = {
  source: string
  target: string
  value: number
  // The biggest types in the link, by ISK.
  types: Array<{ typeId: number; value: number }>
}

export type Flow = {
  nodes: FlowNode[]
  links: FlowLink[]
  jobCount: number
  inputs: number
  outputs: number
  fees: number
  lift: number
}

const TOP_TYPES = 5
// A link under one ISK is rounding, not flow.
const MIN_LINK = 1

const SOURCE_LABELS: Readonly<Record<string, string>> = {
  'src:stock': 'from stock',
  'src:own': 'made by our jobs',
  'src:pi': 'planetary industry',
  'src:fees': 'install fees',
  'src:lift': 'value added',
}
const SINK_LABELS: Readonly<Record<string, string>> = {
  'dst:fedback': 'fed back into jobs',
  'dst:kept': 'kept',
  'dst:running': 'still in a job',
  'dst:loss': 'value lost',
}
const JOB_LABELS: Readonly<Record<string, string>> = {
  'job:reaction': 'reactions',
  'job:manufacturing': 'manufacturing',
}

const kindOf = (id: string): FlowNodeKind =>
  id.startsWith('src:')
    ? 'source'
    : id.startsWith('in:')
      ? 'inTier'
      : id.startsWith('job:')
        ? 'job'
        : id.startsWith('out:')
          ? 'outTier'
          : 'sink'

const labelOf = (id: string): string => {
  const kind = kindOf(id)
  if (kind === 'source') return SOURCE_LABELS[id] ?? id
  if (kind === 'sink') return SINK_LABELS[id] ?? id
  if (kind === 'job') return JOB_LABELS[id] ?? id
  const tier = id.slice(id.indexOf(':') + 1) as ShownTier
  return TIER_LABELS[tier] ?? tier
}

// The jobs the flow counts: installed in [t0, t1), produced something, priced.
export const flowJobs = <J extends FlowJob>(jobs: readonly J[], t0: number, t1: number): J[] =>
  jobs.filter(
    (j) => j.flow != null && j.family !== 'research' && !producedNothing(j.status) && j.start >= t0 && j.start < t1
  )

type LinkAcc = { value: number; types: Map<number, number> }

export const buildFlow = (
  jobs: readonly FlowJob[],
  t0: number,
  t1: number,
  tierOf: (typeId: number) => ShownTier,
  // Units of each PI type exported from our planets in the window (pi.ts).
  // What our jobs consumed of a type beyond what they made themselves comes
  // from "planetary industry" up to that many units, the rest from stock.
  piUnits: ReadonlyMap<number, number> = new Map()
): Flow => {
  const counted = flowJobs(jobs, t0, t1)
  // A job still running at the window's end has not delivered: its output is
  // "still in a job" and feeds nothing back.
  const running = (j: FlowJob) => j.end > t1

  // Units made (by finished jobs) and consumed, per type.
  const units = reduce(
    (acc: { made: Map<number, number>; used: Map<number, number> }, j: FlowJob) => {
      const flow = j.flow as JobFlow
      if (!running(j)) {
        const [typeId, qty] = flow.output
        acc.made.set(typeId, (acc.made.get(typeId) ?? 0) + qty)
      }
      flow.inputs.forEach(([typeId, qty]) => acc.used.set(typeId, (acc.used.get(typeId) ?? 0) + qty))
      return acc
    },
    { made: new Map(), used: new Map() },
    counted
  )
  const overlap = (typeId: number) => Math.min(units.made.get(typeId) ?? 0, units.used.get(typeId) ?? 0)
  const usedShare = (typeId: number) => {
    const used = units.used.get(typeId) ?? 0
    return used > 0 ? overlap(typeId) / used : 0
  }
  const piShare = (typeId: number) => {
    const used = units.used.get(typeId) ?? 0
    const left = used - overlap(typeId)
    return used > 0 ? Math.min(left, piUnits.get(typeId) ?? 0) / used : 0
  }
  const madeShare = (typeId: number) => {
    const made = units.made.get(typeId) ?? 0
    return made > 0 ? overlap(typeId) / made : 0
  }

  // Push-mutated accumulators, by the house rule for large folds.
  const links = new Map<string, LinkAcc>()
  const jobIds = new Map<string, string[]>()
  const add = (source: string, target: string, value: number, typeId?: number) => {
    if (!(value > 0)) return
    const key = `${source}→${target}`
    const acc = links.get(key) ?? { value: 0, types: new Map<number, number>() }
    acc.value += value
    if (typeId != null) acc.types.set(typeId, (acc.types.get(typeId) ?? 0) + value)
    links.set(key, acc)
  }

  const totals = reduce(
    (t: { inputs: number; outputs: number; fees: number; lift: number }, j: FlowJob) => {
      const flow = j.flow as JobFlow
      const job = `job:${j.family}`
      const ids = jobIds.get(job) ?? []
      ids.push(j.id)
      jobIds.set(job, ids)
      const inputs = flow.inputs.reduce((sum, [typeId, , value]) => {
        const tier = `in:${tierOf(typeId)}`
        const fed = value * usedShare(typeId)
        const planets = value * piShare(typeId)
        add('src:own', tier, fed, typeId)
        add('src:pi', tier, planets, typeId)
        add('src:stock', tier, value - fed - planets, typeId)
        add(tier, job, value, typeId)
        return sum + value
      }, 0)
      add('src:fees', job, flow.fee)
      const [outType, , outValue] = flow.output
      const lift = outValue - inputs - flow.fee
      if (lift > 0) add('src:lift', job, lift)
      else add(job, 'dst:loss', -lift)
      const outTier = `out:${tierOf(outType)}`
      add(job, outTier, outValue, outType)
      if (running(j)) add(outTier, 'dst:running', outValue, outType)
      else {
        const fed = outValue * madeShare(outType)
        add(outTier, 'dst:fedback', fed, outType)
        add(outTier, 'dst:kept', outValue - fed, outType)
      }
      t.inputs += inputs
      t.outputs += outValue
      t.fees += flow.fee
      t.lift += lift
      return t
    },
    { inputs: 0, outputs: 0, fees: 0, lift: 0 },
    counted
  )

  const flowLinks: FlowLink[] = [...links.entries()]
    .filter(([, acc]) => acc.value >= MIN_LINK)
    .map(([key, acc]) => {
      const [source, target] = key.split('→')
      return {
        source,
        target,
        value: acc.value,
        types: sortBy(
          (t: { typeId: number; value: number }) => -t.value,
          [...acc.types.entries()].map(([typeId, value]) => ({ typeId, value }))
        ).slice(0, TOP_TYPES),
      }
    })
  const ids = new Set(flowLinks.flatMap((l) => [l.source, l.target]))
  const nodes: FlowNode[] = [...ids].map((id) => ({
    id,
    label: labelOf(id),
    kind: kindOf(id),
    jobIds: jobIds.get(id) ?? [],
  }))

  return { nodes, links: flowLinks, jobCount: counted.length, ...totals }
}
