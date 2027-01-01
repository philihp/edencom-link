// The pieces both Posting Wrapped pages are drawn from: a bordered table, a
// bar chart as inline SVG, tables side by side. Server components, no script.
import type { ReactNode } from 'react'

import type { Counted, EmojiUse, WrappedTerm } from '@/wrapped/doc'

import styles from './wrapped.module.css'

export const num = (n: number): string => n.toLocaleString('en-US')
export const pct = (x: number): string => `${(100 * x).toFixed(1)}%`

export type Cell = { text: ReactNode; num?: boolean; tight?: boolean }
export const right = (text: ReactNode): Cell => ({ text, num: true })
export const left = (text: ReactNode): Cell => ({ text })

// A table, or nothing when it has no rows: a section with nothing to show is
// left out, as the static pages did.
export const Table = ({ head, rows }: { head: readonly string[]; rows: readonly (readonly Cell[])[] }) =>
  rows.length === 0 ? null : (
    <table className={styles.table}>
      <thead>
        <tr>
          {head.map((h, i) => (
            <th key={i} className={rows[0]?.[i]?.num ? styles.num : undefined}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, r) => (
          <tr key={r}>
            {row.map((cell, c) => (
              <td key={c} className={cell.num ? styles.num : cell.tight ? styles.tight : undefined}>
                {cell.text}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )

export const Section = ({ title, note, children }: { title: string; note?: string; children: ReactNode }) => (
  <section>
    <h2>{title}</h2>
    {note && <p className={styles.note}>{note}</p>}
    {children}
  </section>
)

export type Block = { title: string; show: boolean; body: ReactNode }

// Tables next to each other. Blocks with nothing in them are dropped, and so
// is the whole row when none is left.
export const SideBySide = ({ blocks }: { blocks: readonly Block[] }) => {
  const shown = blocks.filter((b) => b.show)
  return shown.length === 0 ? null : (
    <div className={styles.side}>
      {shown.map((b) => (
        <div key={b.title}>
          <h3>{b.title}</h3>
          {b.body}
        </div>
      ))}
    </div>
  )
}

// A bar chart with the value above each bar and its label below.
export const Bars = ({
  label,
  labels,
  values,
  barWidth,
  gap,
}: {
  label: string
  labels: readonly string[]
  values: readonly number[]
  barWidth: number
  gap: number
}) => {
  const max = Math.max(1, ...values)
  const step = barWidth + gap
  const fontSize = barWidth < 24 ? 10 : 12
  return (
    <svg className={styles.chart} width={values.length * step} height={200} role="img" aria-label={label}>
      {values.map((v, i) => {
        const h = Math.round((160 * v) / max)
        const x = gap / 2 + i * step
        const mid = x + barWidth / 2
        return (
          <g key={i}>
            <rect className={styles.bar} x={x} y={180 - h} width={barWidth} height={h} />
            {v > 0 && (
              <text x={mid} y={174 - h} textAnchor="middle" fontSize={fontSize} fill="currentColor">
                {v}
              </text>
            )}
            <text x={mid} y={196} textAnchor="middle" fontSize={fontSize} fill="currentColor">
              {labels[i] ?? ''}
            </text>
          </g>
        )
      })}
    </svg>
  )
}

export const CountedTable = ({ head, xs }: { head: readonly [string, string]; xs: readonly Counted[] }) => (
  <Table head={head} rows={xs.map(([w, n]) => [left(w), right(num(n))])} />
)

export const TermTable = ({ terms }: { terms: readonly WrappedTerm[] }) => (
  <Table
    head={['Said', 'Posts', 'Mostly in']}
    rows={terms.map((t) => [left(t.term), right(num(t.posts)), left(t.board)])}
  />
)

export const EmojiTable = ({ xs }: { xs: readonly EmojiUse[] }) => (
  <Table
    head={['Emoji', 'Times', 'Posts']}
    rows={xs.map((e) => [left(e.symbol), right(num(e.times)), right(num(e.posts))])}
  />
)

// A link out to the forum. The forum is members-only and the address of this
// page can carry a share token, so the forum is never told where the visitor
// came from.
export const Forum = ({ href, children }: { href: string; children: ReactNode }) =>
  /^https?:\/\//.test(href) ? (
    <a href={href} rel="noreferrer noopener nofollow">
      {children}
    </a>
  ) : (
    <>{children}</>
  )
