import { formatIskValue } from '../../../isk'
import { Freshness } from '../../../Freshness'
import industryStyles from '../../industry.module.css'
import { formatUnits } from '../format'
import {
  accessNotice,
  canLink,
  deliveredUnits,
  isActive,
  lastPullAt,
  notLinkedText,
  targetUnits,
  type CorporationAccess,
  type FreelanceJob,
  type NotLinkedRow,
} from '../freelance'
import { GrantNotice } from '../grantNotice'
import styles from '../project.module.css'
import { LinkButton } from './linkButton'
import { RefreshFreelance } from './refreshFreelance'

// The owner's view of the corporation's other freelance jobs (design section
// 10, "Not linked"): when they were last read, the grant warning, and the
// jobs that this project does not hold, each with the reason and, where a
// link by hand is possible, the button that makes it.

export type FreelanceView = {
  corporationName: string
  access: CorporationAccess
  rows: NotLinkedRow[]
}

type FreelancePanelProps = {
  projectId: string
  open: boolean
  freelance: FreelanceView
  // Names of the item types the jobs take.
  names: Record<number, string>
}

const progressText = (job: FreelanceJob): string => {
  const done = formatUnits(deliveredUnits(job))
  const target = targetUnits(job)
  return target == null ? `${done}, no target` : `${done} of ${formatUnits(target)}`
}

const typeNameOf = (row: NotLinkedRow, names: Record<number, string>): string | null =>
  'typeId' in row.reason ? (names[row.reason.typeId] ?? null) : null

export const FreelancePanel = ({ projectId, open, freelance, names }: FreelancePanelProps) => {
  const notice = accessNotice(freelance.access, freelance.corporationName)
  return (
    <section className={`${industryStyles.panel} ${industryStyles.listPanel}`}>
      <div className={industryStyles.panelHead}>
        <span className={industryStyles.panelTitle}>freelance jobs · not linked</span>
        <span>
          the jobs of {freelance.corporationName} that this project does not hold ·{' '}
          <Freshness at={lastPullAt(freelance.access)} prefix="read" never="not read yet" />
        </span>
        <span className={industryStyles.spacer} />
        <RefreshFreelance projectId={projectId} open={open} />
      </div>
      {notice ? <GrantNotice text={notice} /> : null}
      {freelance.rows.length === 0 ? (
        <div className={styles.empty}>
          {lastPullAt(freelance.access) == null
            ? 'The freelance jobs of this corporation are not read yet. The first pull runs within the hour, or press refresh.'
            : 'This corporation has no other freelance job that we can see. Make one in game for each component: Corporation, Projects, Deliver Item.'}
        </div>
      ) : (
        <div className={styles.scroll}>
          <div className={`${styles.row} ${styles.rowHead} ${styles.jobRow}`}>
            <span>job</span>
            <span>why it is not linked</span>
            <span className={styles.num}>delivered</span>
            <span className={styles.num}>reward per unit</span>
            <span />
          </div>
          {freelance.rows.map((row) => (
            <div key={row.job.jobId} className={`${styles.row} ${styles.jobRow}`}>
              <span className={styles.component}>
                <span className={styles.componentName}>{row.job.name}</span>
                {isActive(row.job) ? null : <span className={styles.tag}>{row.job.state.toLowerCase()}</span>}
              </span>
              <span className={canLink(row.reason) ? undefined : industryStyles.soft}>
                {notLinkedText(row.reason, typeNameOf(row, names))}
              </span>
              <span className={styles.num}>{progressText(row.job)}</span>
              <span className={styles.num}>
                {row.job.rewardPerContribution == null ? (
                  <span className={industryStyles.faint}>—</span>
                ) : (
                  formatIskValue(row.job.rewardPerContribution)
                )}
              </span>
              <span className={styles.linkedAction}>
                {canLink(row.reason) ? (
                  <LinkButton
                    projectId={projectId}
                    jobId={row.job.jobId}
                    verb={row.reason.kind === 'elsewhere' ? 'move' : 'link'}
                  />
                ) : null}
              </span>
            </div>
          ))}
        </div>
      )}
      <div className={industryStyles.panelFoot}>
        <span>
          Read every 5 minutes while the project is open. After each pull a new active job for one item type is linked
          by itself to the oldest open project that still needs the item. A job that you took off stays off until you
          link it again.
        </span>
      </div>
    </section>
  )
}
