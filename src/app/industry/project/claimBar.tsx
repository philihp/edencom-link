import { formatPercent } from './format'
import { share } from './progress'
import styles from './project.module.css'

// The large bar of a project with its parts cut into slices, one for each
// claimant (design section 6, "Overall progress"). A pointer over a slice,
// keyboard focus on it, or a tap shows a small card below the slice: the
// portrait, the name, and one line of numbers. CSS only (project.module.css),
// so the page gets no client script and a visitor's page stays a stored copy.
// A slice is a focusable span, not a button: the site's button styles (outline,
// hover colours) are not for a part of a bar.

export type BarSlice = {
  key: string
  part: 'delivered' | 'inBuild' | 'called'
  // In the units of the bar: ISK, or units.
  amount: number
  name: string
  // The portrait or the logo; null draws no image.
  image: string | null
  // The state of a slice that is not delivered ("in build", "called").
  tag?: string
}

type ClaimBarProps = {
  whole: number
  slices: readonly BarSlice[]
  format: (n: number) => string
  // What the whole bar says, for a screen reader.
  label: string
}

const PART_CLASS = { delivered: styles.delivered, inBuild: styles.inBuild, called: styles.called } as const

const percent = (part: number): string => `${(part * 100).toFixed(2)}%`

// The left edge of each slice as a part of the whole.
const starts = (slices: readonly BarSlice[]): number[] =>
  slices.reduce((acc: number[], s, i) => [...acc, i === 0 ? 0 : acc[i - 1] + slices[i - 1].amount], [])

export const ClaimBar = ({ whole, slices, format, label }: ClaimBarProps) => {
  const from = starts(slices)
  const filled = slices.reduce((n, s) => n + s.amount, 0)
  const full = share(filled, whole) > 0.9995
  return (
    <div className={`${styles.bar} ${styles.barLarge} ${styles.barSliced}`} role="group" aria-label={label}>
      {slices.map((s, i) => {
        const numbers = `${format(s.amount)} · ${formatPercent(share(s.amount, whole))}`
        const centre = share(from[i] + s.amount / 2, whole)
        return (
          <span
            key={s.key}
            role="img"
            tabIndex={0}
            className={`${styles.slice} ${PART_CLASS[s.part]} ${full && i === slices.length - 1 ? styles.sliceEnd : ''}`}
            style={{ width: percent(share(s.amount, whole)) }}
            aria-label={`${s.name}${s.tag ? `, ${s.tag}` : ''}, ${numbers}`}
          >
            <span
              className={styles.sliceCaret}
              style={{ left: `clamp(14px, ${percent(centre)}, calc(100% - 14px))` }}
              aria-hidden="true"
            />
            <span
              className={styles.sliceCard}
              style={{ left: `clamp(var(--card-half), ${percent(centre)}, calc(100% - var(--card-half)))` }}
              aria-hidden="true"
            >
              {s.image == null ? null : (
                <img className={styles.sliceImage} src={s.image} alt="" width={32} height={32} loading="lazy" />
              )}
              <span className={styles.sliceText}>
                <span className={styles.sliceName}>
                  {s.name}
                  {s.tag ? <span className={styles.tag}>{s.tag}</span> : null}
                </span>
                <span className={styles.sliceNumbers}>{numbers}</span>
              </span>
            </span>
          </span>
        )
      })}
    </div>
  )
}
