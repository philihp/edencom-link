'use client'
// The value timeline of a project (design section 6, "Timeline"): how the
// delivered value grew, as a step line over a faint area. The marks and the
// classes are the lift chart's (industry.module.css), so the charts read as
// one family. The top of the axis is the value of every component that pilots
// build, so the height of the line is the overall bar at that moment. Hover
// reads a moment. Labels are UTC, so server and client agree.
import { useState } from 'react'
import { map, range } from 'ramda'

import { formatMoment, formatTick } from '../../chartTime'
import chart from '../../industry.module.css'
import { formatCompactIsk } from '../../lift'
import { formatPercent, formatUnits } from '../format'
import { pointAt, stepPath, type ValuePoint } from '../timeline'

const W = 1100
const H = 230
const PLOT_LEFT = 56
const PLOT_RIGHT = 1052
const PLOT_TOP = 10
const BASELINE = 196
const PLOT_WIDTH = PLOT_RIGHT - PLOT_LEFT
const PLOT_HEIGHT = BASELINE - PLOT_TOP
const X_TICKS = 6
const Y_STEPS = 4
const DAY = 86_400_000

type ValueTimelineChartProps = {
  // The framed timeline: from the start of the project to now.
  points: readonly ValuePoint[]
  // The top of the axis: every built component, in ISK or in units.
  whole: number
  // 'value': the line is ISK. 'units': no component has a price.
  by: 'value' | 'units'
}

const pad = (n: number): string => String(n).padStart(2, '0')

// An x label: the day, with the hour when the window is a few days.
const tickLabel = (t: number, span: number): string => {
  const d = new Date(t)
  return span < 3 * DAY
    ? `${formatTick(t, false)} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`
    : formatTick(t, span > 400 * DAY)
}

export const ValueTimelineChart = ({ points, whole, by }: ValueTimelineChartProps) => {
  const [hover, setHover] = useState<number | null>(null)

  const amount = (p: ValuePoint): number => (by === 'value' ? p.isk : p.units)
  const write = (n: number): string => (by === 'value' ? formatCompactIsk(n) : formatUnits(n))
  const t0 = points[0].t
  const t1 = points[points.length - 1].t
  const span = Math.max(1, t1 - t0)
  const top = Math.max(whole, ...map(amount, points), 1)
  const tx = (t: number): number => PLOT_LEFT + (PLOT_WIDTH * (t - t0)) / span
  const ty = (v: number): number => BASELINE - (PLOT_HEIGHT * v) / top

  const line = stepPath(points, tx, (p) => ty(amount(p)))
  const area = `${line} V${BASELINE} H${tx(t0).toFixed(1)} Z`

  const momentAt = (e: { clientX: number; currentTarget: Element }): number | null => {
    const r = e.currentTarget.getBoundingClientRect()
    const x = ((e.clientX - r.left) / r.width) * W
    return x < PLOT_LEFT - 8 || x > PLOT_RIGHT + 8
      ? null
      : t0 + (span * Math.min(PLOT_WIDTH, Math.max(0, x - PLOT_LEFT))) / PLOT_WIDTH
  }

  const hovered = hover == null ? null : pointAt(points, hover)
  const hoverX = hover == null ? 0 : tx(hover)
  const hoverFrac = (hoverX - PLOT_LEFT) / PLOT_WIDTH

  return (
    <div className={chart.plot}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className={chart.chart}
        role="img"
        aria-label={`Delivered ${by === 'value' ? 'value' : 'units'} of the project over time: ${write(amount(points[points.length - 1]))} of ${write(whole)} now`}
        onMouseMove={(e) => setHover(momentAt(e))}
        onMouseLeave={() => setHover(null)}
      >
        {map(
          (i) => (
            <g key={`y-${i}`}>
              <line
                x1={PLOT_LEFT}
                x2={PLOT_RIGHT}
                y1={ty((top * i) / Y_STEPS)}
                y2={ty((top * i) / Y_STEPS)}
                className={chart.gridLine}
              />
              <text x={PLOT_LEFT - 6} y={ty((top * i) / Y_STEPS) + 3.5} textAnchor="end" className={chart.axisLabel}>
                {i === 0 ? '0' : write((top * i) / Y_STEPS)}
              </text>
              <text x={PLOT_RIGHT + 6} y={ty((top * i) / Y_STEPS) + 3.5} textAnchor="start" className={chart.axisLabel}>
                {formatPercent(i / Y_STEPS)}
              </text>
            </g>
          ),
          range(0, Y_STEPS + 1)
        )}
        {map(
          (i) => (
            <g key={`x-${i}`}>
              <line
                x1={tx(t0 + (span * i) / X_TICKS)}
                x2={tx(t0 + (span * i) / X_TICKS)}
                y1={BASELINE}
                y2={BASELINE + 6}
                className={chart.axisTick}
              />
              <text
                x={tx(t0 + (span * i) / X_TICKS)}
                y={BASELINE + 22}
                textAnchor={i === X_TICKS ? 'end' : i === 0 ? 'start' : 'middle'}
                className={chart.axisLabel}
              >
                {tickLabel(t0 + (span * i) / X_TICKS, span)}
              </text>
            </g>
          ),
          range(0, X_TICKS + 1)
        )}
        <line x1={PLOT_LEFT} x2={PLOT_RIGHT} y1={BASELINE} y2={BASELINE} className={chart.axisTick} />
        <path d={area} className={chart.area} />
        <path d={line} className={chart.line} />
        {hovered != null && hover != null && (
          <g>
            <line x1={hoverX} x2={hoverX} y1={PLOT_TOP} y2={BASELINE} className={chart.hoverLine} />
            <circle cx={hoverX} cy={ty(amount(hovered))} r={3.5} className={chart.hoverDot} />
          </g>
        )}
      </svg>
      {hovered != null && hover != null && (
        <div
          className={chart.card}
          style={{
            left: `calc(14px + (100% - 28px) * ${(hoverX / W).toFixed(4)})`,
            transform: hoverFrac > 0.62 ? 'translateX(calc(-100% - 14px))' : 'translateX(14px)',
          }}
        >
          <div className={chart.cardHead}>
            <span className={chart.cardMoment}>{formatMoment(hover)}</span>
            <span>
              <span className={chart.cardRate}>{write(amount(hovered))}</span>{' '}
              <span className={chart.cardUnit}>{by === 'value' ? 'ISK' : 'units'}</span>
            </span>
          </div>
          <div className={chart.cardFamily}>
            {formatPercent(amount(hovered) / top)} of {write(whole)} delivered
          </div>
          <div className={chart.cardJobs}>
            <div className={chart.cardJob}>
              <span className={chart.cardProduct}>units delivered</span>
              <span>{formatUnits(hovered.units)}</span>
            </div>
            <div className={chart.cardJob}>
              <span className={chart.cardProduct}>last change</span>
              <span>{formatMoment(hovered.t)}</span>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
