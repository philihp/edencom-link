import { formatPercent, formatUnits } from './format'
import { share, type Parts } from './progress'
import styles from './project.module.css'

// The four-part bar of a need or of a whole project: delivered, in build,
// called, and the open rest as the bare track. A part with no units draws
// nothing. The numbers are beside the bar wherever it is used; the label says
// them for a screen reader.

const width = (part: number, whole: number): { width: string } => ({
  width: `${(share(part, whole) * 100).toFixed(2)}%`,
})

const SEGMENTS = [
  { key: 'delivered', className: styles.delivered },
  { key: 'inBuild', className: styles.inBuild },
  { key: 'called', className: styles.called },
] as const

export const barLabel = (parts: Parts): string =>
  `${formatUnits(parts.delivered)} of ${formatUnits(parts.whole)} delivered, ` +
  `${formatUnits(parts.inBuild)} in build, ${formatUnits(parts.called)} called, ${formatUnits(parts.open)} open`

export const ProgressBar = ({ parts, large = false }: { parts: Parts; large?: boolean }) => (
  <div className={large ? `${styles.bar} ${styles.barLarge}` : styles.bar} role="img" aria-label={barLabel(parts)}>
    {SEGMENTS.filter((s) => parts[s.key] > 0).map((s) => (
      <span key={s.key} className={s.className} style={width(parts[s.key], parts.whole)} />
    ))}
  </div>
)

const KEYS = [
  { key: 'delivered', label: 'delivered', className: styles.delivered },
  { key: 'inBuild', label: 'in build', className: styles.inBuild },
  { key: 'called', label: 'called', className: styles.called },
  { key: 'open', label: 'open', className: styles.swatchOpen },
] as const

// The legend of the overall bar: the units and the percent of each part.
export const ProgressLegend = ({ parts }: { parts: Parts }) => (
  <div className={styles.legend}>
    {KEYS.map((k) => (
      <span key={k.key} className={styles.key}>
        <span className={`${styles.swatch} ${k.className}`} />
        {k.label} <span className={styles.num}>{formatUnits(parts[k.key])}</span>
        <span>({formatPercent(share(parts[k.key], parts.whole))})</span>
      </span>
    ))}
  </div>
)
