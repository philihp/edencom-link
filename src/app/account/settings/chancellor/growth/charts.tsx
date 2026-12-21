import { addIndex, map, reduce } from 'ramda'

import styles from './growth.module.css'

// Server-drawn SVG charts for the growth page: one series each, one axis, the
// hover card being the browser's own <title> tooltip.

export type Point = { label: string; value: number; title: string }

const W = 600
const H = 200
const LEFT = 48
const RIGHT = W - 4
const TOP = 8
const BASE = H - 26

const mapIndexed = addIndex<Point, React.ReactNode>(map)

/** A round top for the axis: 1, 2 or 5 times a power of ten. */
export const niceCeiling = (max: number) => {
  if (max <= 0) return 1
  const step = 10 ** Math.floor(Math.log10(max))
  return ([1, 2, 5, 10].find((m) => m * step >= max) ?? 10) * step
}

const fmt = (n: number) => n.toLocaleString('en-US')

const Frame = ({ top, points, children }: { top: number; points: Point[]; children: React.ReactNode }) => {
  const ticks = [0, top / 2, top]
  const x = (i: number) => LEFT + ((i + 0.5) * (RIGHT - LEFT)) / points.length
  const every = Math.max(1, Math.ceil(points.length / 4))
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className={styles.chart} role="img">
      {map(
        (t) => (
          <g key={t}>
            <line
              x1={LEFT}
              x2={RIGHT}
              y1={BASE - (t / top) * (BASE - TOP)}
              y2={BASE - (t / top) * (BASE - TOP)}
              className={styles.grid}
            />
            <text x={LEFT - 6} y={BASE - (t / top) * (BASE - TOP) + 5} textAnchor="end" className={styles.axis}>
              {fmt(t)}
            </text>
          </g>
        ),
        ticks
      )}
      {children}
      {mapIndexed(
        (p, i) =>
          (points.length - 1 - i) % every === 0 ? (
            <text
              key={p.label}
              x={i === points.length - 1 ? RIGHT : x(i)}
              y={H - 4}
              textAnchor={i === points.length - 1 ? 'end' : 'middle'}
              className={styles.axis}
            >
              {p.label}
            </text>
          ) : null,
        points
      )}
    </svg>
  )
}

export const BarChart = ({ points }: { points: Point[] }) => {
  const top = niceCeiling(reduce((m, p) => Math.max(m, p.value), 0, points))
  const slot = (RIGHT - LEFT) / points.length
  const width = Math.max(2, slot - 2)
  const y = (v: number) => BASE - (v / top) * (BASE - TOP)
  return (
    <Frame top={top} points={points}>
      {mapIndexed(
        (p, i) => (
          <g key={p.label}>
            <rect x={LEFT + i * slot + 1} y={TOP} width={slot - 2} height={BASE - TOP} className={styles.hit}>
              <title>{p.title}</title>
            </rect>
            {p.value > 0 && (
              <rect
                x={LEFT + i * slot + 1}
                y={y(p.value)}
                width={width}
                height={BASE - y(p.value)}
                rx={2}
                className={styles.bar}
              >
                <title>{p.title}</title>
              </rect>
            )}
          </g>
        ),
        points
      )}
    </Frame>
  )
}

export const LineChart = ({ points }: { points: Point[] }) => {
  const top = niceCeiling(reduce((m, p) => Math.max(m, p.value), 0, points))
  const slot = (RIGHT - LEFT) / points.length
  const x = (i: number) => LEFT + (i + 0.5) * slot
  const y = (v: number) => BASE - (v / top) * (BASE - TOP)
  const path = mapIndexed((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`, points).join(' ')
  const area = points.length ? `${path} L${x(points.length - 1).toFixed(1)},${BASE} L${x(0).toFixed(1)},${BASE} Z` : ''
  return (
    <Frame top={top} points={points}>
      <path d={area} className={styles.area} />
      <path d={path} className={styles.line} />
      {mapIndexed(
        (p, i) => (
          <g key={p.label}>
            <rect x={LEFT + i * slot} y={TOP} width={slot} height={BASE - TOP} className={styles.hit}>
              <title>{p.title}</title>
            </rect>
            <circle cx={x(i)} cy={y(p.value)} r={4} className={styles.dot} />
          </g>
        ),
        points
      )}
    </Frame>
  )
}

export const Meter = ({
  value,
  max,
  text,
  width = 6,
}: {
  value: number
  max: number
  text: string
  width?: number
}) => (
  <div className={styles.meter}>
    <div className={styles.track}>
      <div className={styles.fill} style={{ width: `${max ? (100 * value) / max : 0}%` }} />
    </div>
    <span className={styles.meterValue} style={{ minWidth: `${width}ch` }}>
      {text}
    </span>
  </div>
)
