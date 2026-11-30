'use client'

import { sankey, sankeyJustify, sankeyLinkHorizontal, type SankeyGraph, type SankeyNode } from 'd3-sankey'
import { useMemo, useState } from 'react'

import { type Flow, type FlowLink, type FlowNode } from './flow'
import styles from './industry.module.css'
import { formatCompactIsk } from './lift'
import { TIER_ORDER, type ShownTier } from './tiers'

// The industry flow Sankey (docs/industry-flow/design.md section 2): the
// layout comes from d3-sankey, drawn as plain SVG in the lift chart's marks.
// Hover on a link or a node reads its ISK and, for a link, the biggest types
// in it; a click on a job node scopes the job list under it. The SVG keeps a
// fixed 1100×380 coordinate space and stretches to its container, like the
// lift chart.

const W = 1100
const H = 380
const LABEL_GAP = 6
const NODE_WIDTH = 10
const NODE_PADDING = 14

type Node = FlowNode & { order: number }
type Link = FlowLink
type Laid = SankeyGraph<Node, Link>
type LaidNode = SankeyNode<Node, Link>

// Sources and sinks in a fixed order; tiers in the order material climbs.
const FIXED_ORDER: readonly string[] = [
  'src:stock',
  'src:own',
  'src:pi',
  'src:fees',
  'src:lift',
  'job:reaction',
  'job:manufacturing',
  'dst:fedback',
  'dst:kept',
  'dst:running',
  'dst:loss',
]

const orderOf = (id: string): number => {
  const fixed = FIXED_ORDER.indexOf(id)
  if (fixed >= 0) return fixed
  const tier = TIER_ORDER.indexOf(id.slice(id.indexOf(':') + 1) as ShownTier)
  return tier >= 0 ? tier : TIER_ORDER.length
}

const nodeClass = (n: FlowNode): string =>
  n.id === 'src:lift'
    ? styles.flowNodeGain
    : n.id === 'dst:loss' || n.id === 'src:fees'
      ? styles.flowNodeLoss
      : n.kind === 'job'
        ? styles.flowNodeJob
        : styles.flowNode

const linkClass = (l: { source: unknown; target: unknown }): string => {
  const source = (l.source as LaidNode).id
  const target = (l.target as LaidNode).id
  if (source === 'src:lift') return styles.flowLinkGain
  // The install fee is a cost, so it takes the loss colour too.
  if (target === 'dst:loss' || source === 'src:fees') return styles.flowLinkLoss
  if (source === 'src:own' || target === 'dst:fedback') return styles.flowLinkFeedback
  if (source === 'src:pi') return styles.flowLinkPi
  return styles.flowLink
}

type Hover = { kind: 'link'; index: number } | { kind: 'node'; id: string }

type FlowChartProps = {
  flow: Flow
  typeNames: Readonly<Record<number, string>>
  focus: string | null
  onFocus: (nodeId: string) => void
}

export const FlowChart = ({ flow, typeNames, focus, onFocus }: FlowChartProps) => {
  const [hover, setHover] = useState<Hover | null>(null)

  // d3-sankey writes its layout onto the objects it is given, so it gets
  // copies.
  const laid = useMemo((): Laid | null => {
    if (flow.links.length === 0) return null
    const layout = sankey<Node, Link>()
      .nodeId((n) => n.id)
      .nodeAlign(sankeyJustify)
      .nodeWidth(NODE_WIDTH)
      .nodePadding(NODE_PADDING)
      .nodeSort((a, b) => a.order - b.order)
      .extent([
        [1, 8],
        [W - 1, H - 8],
      ])
    return layout({
      nodes: flow.nodes.map((n) => ({ ...n, order: orderOf(n.id) })),
      links: flow.links.map((l) => ({ ...l })),
    })
  }, [flow])

  if (!laid) {
    return (
      <div className={styles.flowEmpty}>No priced manufacturing or reaction jobs were installed in this window.</div>
    )
  }

  const path = sankeyLinkHorizontal<Node, Link>()
  const nodeValue = (n: LaidNode) => n.value ?? 0

  const card = (() => {
    if (!hover) return null
    if (hover.kind === 'link') {
      const l = laid.links[hover.index]
      if (!l) return null
      const s = l.source as LaidNode
      const t = l.target as LaidNode
      return {
        x: ((s.x1 ?? 0) + (t.x0 ?? 0)) / 2,
        title: `${s.label} → ${t.label}`,
        value: l.value,
        types: l.types,
        foot: null,
      }
    }
    const n = laid.nodes.find((x) => x.id === hover.id)
    if (!n) return null
    return {
      x: ((n.x0 ?? 0) + (n.x1 ?? 0)) / 2,
      title: n.label,
      value: nodeValue(n),
      types: [],
      foot: n.kind === 'job' ? `${n.jobIds.length} jobs · click to list them` : null,
    }
  })()

  return (
    <div className={styles.plot}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className={styles.flowChart}
        role="img"
        aria-label="Value into and out of industry jobs"
        onMouseLeave={() => setHover(null)}
      >
        <g>
          {laid.links.map((l, i) => (
            <path
              key={i}
              d={path(l) ?? undefined}
              className={linkClass(l)}
              strokeWidth={Math.max(1, l.width ?? 1)}
              strokeOpacity={hover?.kind === 'link' && hover.index === i ? 0.55 : undefined}
              onMouseEnter={() => setHover({ kind: 'link', index: i })}
            />
          ))}
        </g>
        <g>
          {laid.nodes.map((n) => {
            const x0 = n.x0 ?? 0
            const x1 = n.x1 ?? 0
            const y0 = n.y0 ?? 0
            const y1 = n.y1 ?? 0
            const leftHalf = x0 < W / 2
            const isJob = n.kind === 'job'
            return (
              <g
                key={n.id}
                onMouseEnter={() => setHover({ kind: 'node', id: n.id })}
                onClick={isJob ? () => onFocus(n.id) : undefined}
                className={isJob ? styles.flowClickable : undefined}
              >
                <rect
                  x={x0}
                  y={y0}
                  width={x1 - x0}
                  height={Math.max(1, y1 - y0)}
                  className={`${nodeClass(n)} ${focus === n.id ? styles.flowNodeFocus : ''}`}
                />
                <text
                  x={leftHalf ? x1 + LABEL_GAP : x0 - LABEL_GAP}
                  y={(y0 + y1) / 2}
                  dy="0.35em"
                  textAnchor={leftHalf ? 'start' : 'end'}
                  className={styles.flowLabel}
                >
                  {n.label} <tspan className={styles.flowLabelValue}>{formatCompactIsk(nodeValue(n))}</tspan>
                </text>
              </g>
            )
          })}
        </g>
      </svg>
      {card && (
        <div
          className={styles.card}
          style={{
            left: `calc(14px + (100% - 28px) * ${(card.x / W).toFixed(4)})`,
            transform: card.x / W > 0.6 ? 'translateX(calc(-100% - 14px))' : 'translateX(14px)',
          }}
        >
          <div className={styles.cardHead}>
            <span className={styles.cardMoment}>{card.title}</span>
            <span>
              <span className={styles.cardRate}>{formatCompactIsk(card.value)}</span>{' '}
              <span className={styles.cardUnit}>ISK</span>
            </span>
          </div>
          {card.types.length > 0 && (
            <div className={styles.cardJobs}>
              {card.types.map((t) => (
                <div key={t.typeId} className={styles.cardJob}>
                  <span className={styles.cardProduct}>{typeNames[t.typeId] ?? `#${t.typeId}`}</span>
                  <span className={styles.cardJobRate}>{formatCompactIsk(t.value)}</span>
                </div>
              ))}
            </div>
          )}
          {card.foot && <div className={styles.cardFoot}>{card.foot}</div>}
        </div>
      )}
    </div>
  )
}
