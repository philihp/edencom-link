import { formatIskValue } from '../../../isk'
import { Freshness } from '../../../Freshness'
import industryStyles from '../../industry.module.css'
import { formatUnits } from '../format'
import {
  accessNotice,
  lastPullAt,
  notLinkedText,
  unitsOf,
  type CorporationAccess,
  type FreelanceJob,
  type NotLinkedRow,
} from '../freelance'
import { GrantNotice } from '../grantNotice'
import styles from '../project.module.css'
import { RefreshFreelance } from './refreshFreelance'

// The owner's view of the corporation's freelance jobs (design section 10,
// "Not linked"): when they were last read, the grant warning, and the active
// jobs with no project, each with the reason. Stage 3 of the design links no
// job yet, so every active job of the corporation is in this list.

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

// A job with no real target carries the largest count the extract stores.
const NO_TARGET = Number.MAX_SAFE_INTEGER

const progressText = (job: FreelanceJob): string => {
  const done = formatUnits(unitsOf(job.progressCurrent, job.submissionMultiplier))
  return job.progressDesired >= NO_TARGET
    ? `${done}, no target`
    : `${done} of ${formatUnits(unitsOf(job.progressDesired, job.submissionMultiplier))}`
}

const typeNameOf = (row: NotLinkedRow, names: Record<number, string>): string | null =>
  row.reason.kind === 'need' || row.reason.kind === 'no-need' ? (names[row.reason.typeId] ?? null) : null

export const FreelancePanel = ({ projectId, open, freelance, names }: FreelancePanelProps) => {
  const notice = accessNotice(freelance.access, freelance.corporationName)
  return (
    <section className={`${industryStyles.panel} ${industryStyles.listPanel}`}>
      <div className={industryStyles.panelHead}>
        <span className={industryStyles.panelTitle}>freelance jobs · not linked</span>
        <span>
          the active jobs of {freelance.corporationName} with no project ·{' '}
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
            : 'This corporation has no active freelance job that we can see. Make one in game for each component: Corporation, Projects, Deliver Item.'}
        </div>
      ) : (
        <div className={styles.scroll}>
          <div className={`${styles.row} ${styles.rowHead} ${styles.jobRow}`}>
            <span>job</span>
            <span>why it is not linked</span>
            <span className={styles.num}>delivered</span>
            <span className={styles.num}>reward per unit</span>
          </div>
          {freelance.rows.map((row) => (
            <div key={row.job.jobId} className={`${styles.row} ${styles.jobRow}`}>
              <span className={styles.componentName}>{row.job.name}</span>
              <span className={row.reason.kind === 'need' ? undefined : industryStyles.soft}>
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
            </div>
          ))}
        </div>
      )}
      <div className={industryStyles.panelFoot}>
        <span>
          Read each hour while the project is open. The link from a job to a component, and the deliveries, come with
          the next stage.
        </span>
      </div>
    </section>
  )
}
