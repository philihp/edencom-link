import { formatIskValue } from '../../../isk'
import industryStyles from '../../industry.module.css'
import { contributorShare, contributorTotals, type Contributor } from '../contributors'
import { formatIskShort, formatPercent, formatUnits } from '../format'
import styles from '../project.module.css'

// Who delivered what to the linked jobs of a project (design section 6,
// "Contributors"): one row for each character, the largest value first. It
// comes from the corporation's pull, so a pilot with no account here is in it
// by name.

type ContributorsPanelProps = {
  contributors: readonly Contributor[]
  // Type names of the needs.
  names: Record<number, string>
  // The project has a linked job. With none, nobody can have delivered.
  hasJobs: boolean
  // The last pull was a manager's, so it gave names. The public listing
  // gives none.
  namesRead: boolean
}

// A row names this many components, then "+ n more".
const LINES = 3

const emptyText = (hasJobs: boolean, namesRead: boolean): string =>
  !hasJobs
    ? 'No freelance job is linked to this project yet, so there is no delivery to show.'
    : namesRead
      ? 'No pilot signed up for a linked job yet.'
      : 'The names of the pilots come only with a pull by a character with the Project Manager or Director role. The delivered units above are counted without them.'

export const ContributorsPanel = ({ contributors, names, hasJobs, namesRead }: ContributorsPanelProps) => {
  const totals = contributorTotals(contributors)
  return (
    <section className={`${industryStyles.panel} ${industryStyles.listPanel}`}>
      <div className={industryStyles.panelHead}>
        <span className={industryStyles.panelTitle}>contributors</span>
        <span>
          {contributors.length === 0
            ? 'who delivered to the linked jobs'
            : `${formatUnits(totals.units)} units, ${formatIskShort(totals.isk)} at today's Jita split`}
        </span>
      </div>
      {contributors.length === 0 ? (
        <div className={styles.empty}>{emptyText(hasJobs, namesRead)}</div>
      ) : (
        <div className={styles.scroll}>
          <div className={`${styles.row} ${styles.rowHead} ${styles.contributorRow}`}>
            <span>pilot</span>
            <span>delivered</span>
            <span className={styles.num}>units</span>
            <span className={styles.num}>value</span>
            <span className={styles.num}>share</span>
          </div>
          {contributors.map((c) => (
            <div key={c.characterId} className={`${styles.row} ${styles.contributorRow}`}>
              <span className={styles.component}>
                <img
                  className={styles.portrait}
                  src={`https://images.evetech.net/characters/${c.characterId}/portrait?size=64`}
                  alt=""
                  width={28}
                  height={28}
                  loading="lazy"
                />
                <span className={styles.componentName}>{c.name}</span>
                {c.yours ? <span className={`${styles.tag} ${styles.tagGood}`}>yours</span> : null}
              </span>
              <span className={c.signedUpOnly ? industryStyles.faint : industryStyles.soft}>
                {c.signedUpOnly
                  ? 'signed up, nothing delivered yet'
                  : c.lines
                      .slice(0, LINES)
                      .map((l) => `${formatUnits(l.units)} × ${names[l.typeId] ?? `#${l.typeId}`}`)
                      .join(', ') + (c.lines.length > LINES ? `, + ${c.lines.length - LINES} more` : '')}
              </span>
              <span className={styles.num}>{c.signedUpOnly ? '—' : formatUnits(c.units)}</span>
              <span className={styles.num} title={c.signedUpOnly ? undefined : formatIskValue(c.isk)}>
                {c.signedUpOnly ? '—' : formatIskShort(c.isk)}
              </span>
              <span className={styles.num}>{c.signedUpOnly ? '—' : formatPercent(contributorShare(c, totals))}</span>
            </div>
          ))}
        </div>
      )}
      <div className={industryStyles.panelFoot}>
        <span>
          Every delivery to a linked job counts, with or without a call. A pilot can deliver more than the bar shows:
          the bar stops at the need.
        </span>
      </div>
    </section>
  )
}
