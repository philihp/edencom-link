import { BUBBLE_R, DOT_R, type RegionMap } from './regionLayout'
import { barHeight, formatPercent, HOME_SYSTEM_ID, type IndexTable } from './model'
import styles from './home.module.css'

const BAR_W = 8
const BAR_GAP = 2

// The stored map (regionMap.json) with today's bars: every system a dot, a
// featured system a bubble with its manufacturing and reaction index, home
// ringed. Pure SVG, drawn on the server; it scales to the panel's width.
export const RegionMapView = ({ map, indexes }: { map: RegionMap; indexes: IndexTable }) => {
  const at = new Map(map.nodes.map((n) => [n.systemID, n]))
  const dots = map.nodes.filter((n) => !n.featured)
  const bubbles = map.nodes.filter((n) => n.featured)
  return (
    <svg
      className={styles.map}
      viewBox={`0 0 ${map.width} ${map.height}`}
      role="img"
      aria-label="Stargate map of Insmother and its neighbours; each featured system shows its manufacturing and reaction index"
    >
      <g className={styles.gates}>
        {map.edges.map(([from, to]) => {
          const a = at.get(from)
          const b = at.get(to)
          if (!a || !b) return null
          return <line key={`${from}-${to}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
        })}
      </g>
      <g className={styles.dots}>
        {dots.map((n) => (
          <circle key={n.systemID} cx={n.x} cy={n.y} r={DOT_R}>
            <title>{n.name}</title>
          </circle>
        ))}
      </g>
      {bubbles.map((n) => {
        const { manufacturing = null, reaction = null } = indexes[n.systemID] ?? {}
        const m = barHeight(manufacturing)
        const r = barHeight(reaction)
        const base = n.y + 19
        return (
          <g key={n.systemID} className={styles.bubble}>
            <title>{`${n.name}: manufacturing ${formatPercent(manufacturing)}, reaction ${formatPercent(reaction)}`}</title>
            <circle
              cx={n.x}
              cy={n.y}
              r={BUBBLE_R}
              className={n.systemID === HOME_SYSTEM_ID ? styles.bubbleHome : styles.bubbleRim}
            />
            <text x={n.x} y={n.y - 9} textAnchor="middle" className={styles.bubbleName}>
              {n.name}
            </text>
            {m > 0 ? (
              <rect
                x={n.x - BAR_W - BAR_GAP / 2}
                y={base - m}
                width={BAR_W}
                height={m}
                rx={1.5}
                className={styles.barManufacturing}
              />
            ) : null}
            {r > 0 ? (
              <rect
                x={n.x + BAR_GAP / 2}
                y={base - r}
                width={BAR_W}
                height={r}
                rx={1.5}
                className={styles.barReaction}
              />
            ) : null}
          </g>
        )
      })}
    </svg>
  )
}
