// Unit coverage for the industry flow Sankey's pure seams:
// src/app/industry/tiers.ts (the tier of a type) and src/app/industry/flow.ts
// (the fold over jobs). The gate for the Sankey is that every job node
// balances and that the lifts add up to "value added" less "value lost".
import assert from 'node:assert/strict'
import test from 'node:test'

import { buildFlow, flowJobs, type FlowJob, type FlowLink } from '../src/app/industry/flow.ts'
import { mergeTier, tierOf, type ShownTier } from '../src/app/industry/tiers.ts'

test('tierOf reads the reaction groups by name', () => {
  assert.equal(tierOf({ categoryID: 4, groupID: 428, groupName: 'Intermediate Materials' }), 'intermediate')
  assert.equal(tierOf({ categoryID: 4, groupID: 429, groupName: 'Composite' }), 'composite')
  assert.equal(tierOf({ categoryID: 4, groupID: 974, groupName: 'Hybrid Polymers' }), 'hybrid')
  assert.equal(tierOf({ categoryID: 4, groupID: 712, groupName: 'Biochemical Material' }), 'biochemical')
})

test('tierOf: raw, PI, components and final products', () => {
  assert.equal(tierOf({ categoryID: 4, groupID: 18, groupName: 'Mineral' }), 'raw')
  assert.equal(tierOf({ categoryID: 4, groupID: 427, groupName: 'Moon Materials' }), 'raw')
  assert.equal(tierOf({ categoryID: 25, groupID: 462, groupName: 'Veldspar' }), 'raw')
  assert.equal(tierOf({ categoryID: 2, groupID: 711, groupName: 'Harvestable Cloud' }), 'raw')
  assert.equal(tierOf({ categoryID: 43, groupID: 1034, groupName: 'Refined Commodities - Tier 2' }), 'pi')
  assert.equal(tierOf({ categoryID: 42, groupID: 1032, groupName: 'Planet Solid - Raw Resource' }), 'pi')
  assert.equal(tierOf({ categoryID: 17, groupID: 334, groupName: 'Construction Components' }), 'advancedComponent')
  assert.equal(
    tierOf({ categoryID: 17, groupID: 873, groupName: 'Capital Construction Components' }),
    'capitalComponent'
  )
  assert.equal(tierOf({ categoryID: 4, groupID: 1136, groupName: 'Fuel Block' }), 'final')
  assert.equal(tierOf({ categoryID: 6, groupID: 25, groupName: 'Frigate' }), 'final')
  assert.equal(tierOf({ categoryID: 7, groupID: 1, groupName: null }), 'final')
})

test('mergeTier merges only what the view asks for', () => {
  const none = { components: false, reactions: false }
  const both = { components: true, reactions: true }
  assert.equal(mergeTier('capitalComponent', none), 'capitalComponent')
  assert.equal(mergeTier('capitalComponent', both), 'component')
  assert.equal(mergeTier('advancedComponent', both), 'component')
  assert.equal(mergeTier('intermediate', both), 'compositeReactions')
  assert.equal(mergeTier('composite', both), 'compositeReactions')
  assert.equal(mergeTier('hybrid', both), 'hybrid')
})

// Types for the fixtures.
const MOON = 1
const INTERMEDIATE = 2
const COMPOSITE = 3
const COMPONENT = 4
const TIERS: Record<number, ShownTier> = {
  [MOON]: 'raw',
  [INTERMEDIATE]: 'intermediate',
  [COMPOSITE]: 'composite',
  [COMPONENT]: 'advancedComponent',
}
const tier = (typeId: number) => TIERS[typeId] ?? 'final'

const DAY = 86_400_000
const T0 = 100 * DAY
const T1 = 130 * DAY

const job = (over: Partial<FlowJob> & Pick<FlowJob, 'id'>): FlowJob => ({
  family: 'reaction',
  status: 'delivered',
  start: T0 + DAY,
  end: T0 + 2 * DAY,
  ...over,
})

// Moon goo → intermediate (lift +50) → composite (lift −20), the
// composite still running at the window's end.
const CHAIN: FlowJob[] = [
  job({ id: 'a', flow: { fee: 10, inputs: [[MOON, 100, 1000]], output: [INTERMEDIATE, 40, 1060] } }),
  job({
    id: 'b',
    start: T0 + 3 * DAY,
    end: T1 + DAY,
    status: 'active',
    flow: { fee: 5, inputs: [[INTERMEDIATE, 20, 600]], output: [COMPOSITE, 10, 585] },
  }),
]

const value = (links: FlowLink[], source: string, target: string) =>
  links.find((l) => l.source === source && l.target === target)?.value ?? 0

const close = (actual: number, expected: number) =>
  assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} ≠ ${expected}`)

test('flowJobs keeps priced jobs installed in the window that produced', () => {
  const jobs: FlowJob[] = [
    job({ id: 'in', flow: CHAIN[0].flow }),
    job({ id: 'before', start: T0 - DAY, flow: CHAIN[0].flow }),
    job({ id: 'cancelled', status: 'cancelled', flow: CHAIN[0].flow }),
    job({ id: 'unpriced', flow: null }),
    job({ id: 'research', family: 'research', flow: CHAIN[0].flow }),
  ]
  assert.deepEqual(
    flowJobs(jobs, T0, T1).map((j) => j.id),
    ['in']
  )
})

test('every job node balances, and the lifts add up', () => {
  const flow = buildFlow(CHAIN, T0, T1, tier)
  const into = (id: string) => flow.links.filter((l) => l.target === id).reduce((s, l) => s + l.value, 0)
  const outOf = (id: string) => flow.links.filter((l) => l.source === id).reduce((s, l) => s + l.value, 0)
  close(into('job:reaction'), outOf('job:reaction'))
  close(flow.lift, 50 - 20)
  close(value(flow.links, 'src:lift', 'job:reaction') - value(flow.links, 'job:reaction', 'dst:loss'), flow.lift)
  close(flow.fees, 15)
  close(flow.inputs, 1600)
  close(flow.outputs, 1645)
  assert.equal(flow.jobCount, 2)
})

test('the feedback: an intermediate made and consumed in the window', () => {
  const flow = buildFlow(CHAIN, T0, T1, tier)
  // 40 made, 20 consumed: all 20 consumed came from our own job …
  close(value(flow.links, 'src:own', 'in:intermediate'), 600)
  close(value(flow.links, 'src:stock', 'in:intermediate'), 0)
  // … and half of the 40 made went back into a job.
  close(value(flow.links, 'out:intermediate', 'dst:fedback'), 530)
  close(value(flow.links, 'out:intermediate', 'dst:kept'), 530)
  // The moon goo came from stock.
  close(value(flow.links, 'src:stock', 'in:raw'), 1000)
  // The composite is still running at the window's end.
  close(value(flow.links, 'out:composite', 'dst:running'), 585)
  assert.equal(value(flow.links, 'out:composite', 'dst:kept'), 0)
})

test('a running producer feeds nothing back', () => {
  const running: FlowJob[] = [
    { ...CHAIN[0], end: T1 + DAY, status: 'active' },
    { ...CHAIN[1], end: T1 - DAY, status: 'delivered' },
  ]
  const flow = buildFlow(running, T0, T1, tier)
  close(value(flow.links, 'src:stock', 'in:intermediate'), 600)
  close(value(flow.links, 'src:own', 'in:intermediate'), 0)
  close(value(flow.links, 'out:intermediate', 'dst:running'), 1060)
})

test('nodes carry labels and the job ids of a job node', () => {
  const flow = buildFlow(CHAIN, T0, T1, tier)
  const reactions = flow.nodes.find((n) => n.id === 'job:reaction')
  assert.equal(reactions?.label, 'reactions')
  assert.deepEqual(reactions?.jobIds, ['a', 'b'])
  assert.equal(flow.nodes.find((n) => n.id === 'in:raw')?.label, 'raw')
  assert.equal(flow.nodes.find((n) => n.id === 'dst:fedback')?.kind, 'sink')
})

test('link types list the biggest first', () => {
  const flow = buildFlow(
    [
      job({
        id: 'm',
        family: 'manufacturing',
        flow: {
          fee: 0,
          inputs: [
            [COMPOSITE, 1, 100],
            [INTERMEDIATE, 1, 300],
          ],
          output: [COMPONENT, 1, 500],
        },
      }),
    ],
    T0,
    T1,
    (t) => (t === COMPONENT ? 'advancedComponent' : 'compositeReactions')
  )
  const link = flow.links.find((l) => l.source === 'in:compositeReactions' && l.target === 'job:manufacturing')
  assert.deepEqual(
    link?.types.map((t) => t.typeId),
    [INTERMEDIATE, COMPOSITE]
  )
})

test('an empty window gives an empty flow', () => {
  const flow = buildFlow(CHAIN, T1 + DAY, T1 + 2 * DAY, tier)
  assert.deepEqual(flow.nodes, [])
  assert.deepEqual(flow.links, [])
  assert.equal(flow.jobCount, 0)
})
