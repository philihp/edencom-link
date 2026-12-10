import { Fragment } from 'react'

import { formatIskValue } from '../../../isk'
import industryStyles from '../../industry.module.css'
import { contributorShare, contributorTotals, corporationText, eveWhoHref, type Contributor } from '../contributors'
import { formatIskShort, formatPercent, formatUnits } from '../format'
import styles from '../project.module.css'
import { thanksMarkText, type ThanksMark } from '../thanks'

// Who delivered what to the linked jobs of a project (design section 6,
// "Contributors"): one row for each character, the largest value first. It
// comes from the corporation's pull, so a pilot with no account here is in it
// by name.

type ContributorsPanelProps = {
  contributors: readonly Contributor[]
  // The viewer's own characters with a delivery, by their own names. They
  // show below the viewer's row; no other viewer gets them.
  ownCharacters: readonly Contributor[]
  // Type names of the needs.
  names: Record<number, string>
  // The project has a linked job. With none, nobody can have delivered.
  hasJobs: boolean
  // The last pull was a manager's, so it gave names. The public listing
  // gives none.
  namesRead: boolean
  // The state of the thank-you mail of each pilot that has one, by EVE
  // character id, for the owner; null for any other viewer.
  marks: Readonly<Record<number, ThanksMark>> | null
}

const markClass = (mark: ThanksMark): string =>
  mark === 'sent' ? styles.tagGood : mark === 'failed' ? styles.tagWarn : ''

const MARK_TITLE: Record<ThanksMark, string> = {
  sent: 'The thank-you EVE mail went to this pilot.',
  waiting: 'The thank-you EVE mail is in the queue. It goes out in ten minutes or less.',
  failed:
    'EVE refused the thank-you mail (for example, this pilot charges for mail from strangers). It is not sent again.',
}

// A row names this many components, then "+ n more".
const LINES = 3

const emptyText = (hasJobs: boolean, namesRead: boolean): string =>
  !hasJobs
    ? 'No freelance job is linked to this project yet, so there is no delivery to show.'
    : namesRead
      ? 'No pilot signed up for a linked job yet.'
      : 'The names of the pilots come only with a pull by a character with the Project Manager or Director role. The delivered units above are counted without them.'

// The account's characters below its row: only when they tell more than the
// row does (an alt delivered, or more than one character did).
const ownBelow = (c: Contributor, own: readonly Contributor[]): Contributor[] => {
  const delivered = own.filter((o) => !o.signedUpOnly)
  return c.yours && (delivered.length > 1 || delivered.some((o) => o.characterId !== c.characterId)) ? delivered : []
}

export const ContributorsPanel = ({
  contributors,
  ownCharacters,
  names,
  hasJobs,
  namesRead,
  marks,
}: ContributorsPanelProps) => {
  const totals = contributorTotals(contributors)
  return (
    <section className={`${industryStyles.panel} ${industryStyles.listPanel}`}>
      <div className={industryStyles.panelHead}>
        <span className={industryStyles.panelTitle}>contributors</span>
        {contributors.length === 0 ? null : (
          <span>
            {formatUnits(totals.units)} units, {formatIskShort(totals.isk)} at Jita split
          </span>
        )}
      </div>
      {contributors.length === 0 ? (
        <div className={styles.empty}>{emptyText(hasJobs, namesRead)}</div>
      ) : (
        <div className={styles.scroll}>
          <div className={`${styles.row} ${styles.rowHead} ${styles.contributorRow}`}>
            <span>pilot</span>
            <span className={styles.corporationCell}>corporation</span>
            <span>delivered</span>
            <span className={styles.num}>units</span>
            <span className={styles.num}>value</span>
            <span className={styles.num}>share</span>
          </div>
          {contributors.map((c) => (
            <Fragment key={c.characterId}>
              <div className={`${styles.row} ${styles.contributorRow}`}>
                <span className={styles.component}>
                  <a
                    className={styles.portraitLink}
                    href={eveWhoHref(c.characterId)}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={`${c.name} on EVE Who`}
                    aria-label={`${c.name} on EVE Who`}
                  >
                    <img
                      className={styles.portrait}
                      src={`https://images.evetech.net/characters/${c.characterId}/portrait?size=64`}
                      alt=""
                      width={28}
                      height={28}
                      loading="lazy"
                    />
                  </a>
                  <span className={styles.componentName}>{c.name}</span>
                  {c.yours ? <span className={`${styles.tag} ${styles.tagGood}`}>yours</span> : null}
                  {marks?.[c.characterId] ? (
                    <span
                      className={`${styles.tag} ${markClass(marks[c.characterId])}`}
                      title={MARK_TITLE[marks[c.characterId]]}
                    >
                      {thanksMarkText(marks[c.characterId])}
                    </span>
                  ) : null}
                </span>
                {c.corporation == null ? (
                  <span
                    className={`${styles.corporationCell} ${styles.corporationNone} ${industryStyles.faint}`}
                    title="No pull read the corporation of this pilot yet."
                  >
                    —
                  </span>
                ) : (
                  <span className={`${styles.component} ${styles.corporationCell}`}>
                    <img
                      className={styles.portraitSmall}
                      src={`https://images.evetech.net/corporations/${c.corporation.corporationId}/logo?size=32`}
                      alt=""
                      width={20}
                      height={20}
                      loading="lazy"
                    />
                    <span className={styles.componentName}>{corporationText(c.corporation)}</span>
                  </span>
                )}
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
              {ownBelow(c, ownCharacters).map((o) => (
                <div key={o.characterId} className={`${styles.row} ${styles.contributorRow} ${styles.ownCharacterRow}`}>
                  <span className={styles.component}>
                    <img
                      className={styles.portraitSmall}
                      src={`https://images.evetech.net/characters/${o.characterId}/portrait?size=32`}
                      alt=""
                      width={20}
                      height={20}
                      loading="lazy"
                    />
                    <span className={styles.componentName}>{o.name}</span>
                  </span>
                  <span className={styles.corporationCell} />
                  <span>
                    {o.lines
                      .slice(0, LINES)
                      .map((l) => `${formatUnits(l.units)} × ${names[l.typeId] ?? `#${l.typeId}`}`)
                      .join(', ') + (o.lines.length > LINES ? `, + ${o.lines.length - LINES} more` : '')}
                  </span>
                  <span className={styles.num}>{formatUnits(o.units)}</span>
                  <span className={styles.num}>{formatIskShort(o.isk)}</span>
                  <span className={styles.num} />
                </div>
              ))}
            </Fragment>
          ))}
        </div>
      )}
    </section>
  )
}
