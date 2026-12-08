import Link from 'next/link'
import { filter, groupBy, map } from 'ramda'

import { ShareDialog } from '../../../asset/shareDialog'
import type { ShareDialogData } from '../../../asset/shareData'
import { formatIskValue } from '../../../isk'
import { TypeIcon } from '../../../typeIcon'
import industryStyles from '../../industry.module.css'
import { ASSUMPTION_LABEL, formatReduction, structureReduction } from '../bill'
import { contributorRows, type Participant } from '../contributors'
import { formatDay, formatIskShort, formatPercent, formatUnits, unpricedNote } from '../format'
import { deliveredByType, deliveredUnits, isActive, remainingRewardOf, targetUnits, type LinkedJob } from '../freelance'
import type { Project } from '../load'
import type { StockView } from '../loadStock'
import type { ThanksView } from '../loadThanks'
import { billMaterialCost, COMPONENT_ME, materialCost, materialsHint, type NeedCost, type Recipe } from '../materials'
import { billValue, costToBuy, needParts, overallProgress, share, type NeedCounts } from '../progress'
import { barLabel, ProgressBar, ProgressLegend } from '../progressBar'
import styles from '../project.module.css'
import { revokeProjectShare, saveProjectShare } from '../shareActions'
import { inHand } from '../stock'
import { framedTimeline, valueTimeline, type ProgressPoint, type TimelineNeed } from '../timeline'
import { ContributorsPanel } from './contributorsPanel'
import { FreelancePanel, type FreelanceView } from './freelancePanel'
import { LinkButton } from './linkButton'
import { ProjectControls } from './projectControls'
import { StockPanel } from './stockPanel'
import { ThanksControl } from './thanksControl'
import { ValueTimelineChart } from './valueTimelineChart'

// One project as a page: the identity strip, the overall bar weighted by
// value with the product image, the number tiles, the value timeline, the
// component rows with their freelance jobs, the contributors, and the
// owner's controls. Plain data in, so the page that loads it decides who the
// viewer is: the owner, or a visitor of a shared project (design section 8),
// who gets no control, no stock panel and no list of the other jobs. Stage 5 of the design: the freelance jobs that the project holds
// fill its needs, and so does the stock that the project holds (in hand is the
// larger of the two). Each component shows its build cost: the cost of its
// raw materials for one unit (the owner's rule, 2026-12-07). The freelance
// jobs of a component are folded under its row until the row is opened, and
// the row shows the need, the build cost, the progress and the reward that
// its jobs have left (the owner's rule, 2026-12-08). Nothing is in build
// and nothing is called yet; those parts of the bars come with the later
// stages.

type ProjectViewProps = {
  project: Project
  // Type names of the product and of every need.
  names: Record<number, string>
  // The Jita split of each need and of each input of a component; a type
  // with no bid and no ask is absent.
  prices: Record<number, number>
  // The blueprint that makes each component, for the cost of its raw
  // materials; a need that nothing makes is absent.
  recipes: Readonly<Record<number, Recipe>>
  // The altcorp's name, or null for a project with no corporation.
  corporationName: string | null
  // The viewer made the project, so the controls show.
  isOwner: boolean
  // The viewer has an account here, so the link to their own projects shows.
  signedIn: boolean
  // The freelance jobs that the project holds, with the need each fills.
  linked: readonly LinkedJob[]
  // Who signed up for those jobs and what each delivered.
  participants: readonly Participant[]
  // The progress history of those jobs, for the timeline.
  history: readonly ProgressPoint[]
  // The EVE ids of the viewer's own characters.
  ownCharacterIds: readonly number[]
  // The moment the page was made (ms): the right end of the timeline.
  now: number
  // The other freelance jobs of the project's corporation, for the owner;
  // null for a project with no corporation.
  freelance: FreelanceView | null
  // The units of stock that the project holds, by type (A of section 6).
  allocated: Readonly<Record<number, number>>
  // The stacks behind those units and the free stock, for the owner; null
  // for any other viewer.
  stock: StockView | null
  // The share dialog's data, for the owner; null for any other viewer.
  share: ShareDialogData | null
  // The thank-you mail: its switch, its sender and the state of each pilot's
  // mail, for the owner; null for any other viewer.
  thanks: ThanksView | null
}

const SHARE_HINT =
  'Whoever you share with can see this project: its bill, its freelance jobs, and the pilots who delivered with what ' +
  'each delivered. They do not see your stock or where it is. A project is public from the start; the link of the ' +
  'page is the link to give to a pilot.'

const jobCount = (n: number): string => (n === 0 ? 'no job' : n === 1 ? '1 job' : `${formatUnits(n)} jobs`)

// The mark of a component row that opens: it points up while the jobs are
// folded and down while they show (the style turns it).
const Caret = () => (
  <svg className={styles.caret} viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
    <path d="M2.5 7.75 6 4.25l3.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
  </svg>
)

const remainingHint = (jobs: readonly LinkedJob[]): string =>
  jobs.length === 0
    ? 'No freelance job is linked to this component.'
    : 'The reward ISK that pilots can still earn from the active freelance jobs of this component.'

const jobProgress = (l: LinkedJob): string => {
  const target = targetUnits(l.job)
  return target == null
    ? `${formatUnits(deliveredUnits(l.job))}, no target`
    : `${formatUnits(deliveredUnits(l.job))} of ${formatUnits(target)}`
}

export const ProjectView = ({
  project,
  names,
  prices,
  recipes,
  corporationName,
  isOwner,
  signedIn,
  linked,
  participants,
  history,
  ownCharacterIds,
  now,
  freelance,
  allocated,
  stock,
  share: shareData,
  thanks,
}: ProjectViewProps) => {
  const delivered = deliveredByType(linked)
  const jobsByType = groupBy((l: LinkedJob) => String(l.typeId), [...linked])
  const rows = map((need) => {
    const counts: NeedCounts = {
      quantity: need.quantity,
      buildable: need.buildable,
      inHand: inHand(delivered[need.typeId] ?? 0, allocated[need.typeId] ?? 0),
      locked: 0,
      tentative: 0,
      price: prices[need.typeId] ?? null,
    }
    const recipe = need.buildable ? recipes[need.typeId] : undefined
    const jobs = jobsByType[String(need.typeId)] ?? []
    return {
      need,
      counts,
      materials: recipe ? materialCost(recipe, need.quantity, prices, project.assumption) : null,
      parts: needParts(counts),
      name: names[need.typeId] ?? `#${need.typeId}`,
      jobs,
      remaining: remainingRewardOf(jobs),
    }
  }, project.needs)
  const counts = map((r) => r.counts, rows)

  const overall = overallProgress(counts)
  const byValue = overall.by === 'value'
  const write = byValue ? formatIskShort : formatUnits
  const toBuy = costToBuy(counts)
  const value = billValue(counts)
  const fromMaterials = billMaterialCost(
    map((r): NeedCost => ({ quantity: r.need.quantity, price: r.counts.price, materials: r.materials }), rows)
  )
  const productName = names[project.productTypeId] ?? `#${project.productTypeId}`
  const built = rows.filter((r) => r.need.buildable).length
  const bought = rows.length - built
  const noJob = rows.filter((r) => r.jobs.length === 0).length

  const jobsById = Object.fromEntries(
    map(
      (l): [string, { typeId: number; multiplier: number | null }] => [
        l.job.jobId,
        { typeId: l.typeId, multiplier: l.job.submissionMultiplier },
      ],
      linked
    )
  )
  const timeline = framedTimeline(
    valueTimeline(
      map(
        (r): TimelineNeed => ({
          typeId: r.need.typeId,
          quantity: r.need.quantity,
          buildable: r.need.buildable,
          price: r.counts.price,
        }),
        rows
      ),
      jobsById,
      history
    ),
    Date.parse(project.createdAt),
    now
  )

  // Stock that no pilot delivered is in the bar and not in the timeline.
  const fromStock = rows.some((r) => (allocated[r.need.typeId] ?? 0) > (delivered[r.need.typeId] ?? 0))

  const contributors = contributorRows(participants, jobsById, prices, new Set(ownCharacterIds))
  const delivering = filter((c) => !c.signedUpOnly, contributors).length

  return (
    <>
      <div className={industryStyles.header}>
        <div>
          <h1 className={industryStyles.title}>{project.name}</h1>
          <div className={industryStyles.subtitle}>
            {productName} Blueprint · ME {project.materialEfficiency} · one run in {ASSUMPTION_LABEL} (
            <span className={industryStyles.mono}>{formatReduction(structureReduction(project.assumption))}</span>) ·{' '}
            {corporationName == null ? 'no corporation for freelance jobs' : `freelance jobs from ${corporationName}`} ·
            made {formatDay(project.createdAt)}
            {project.status === 'done' ? ' · done' : ''}
          </div>
        </div>
        <div className={industryStyles.headerRight}>
          {isOwner && shareData ? (
            <ShareDialog
              subjectLabel="project"
              urlPath={`/industry/project/${project.id}`}
              data={shareData}
              save={saveProjectShare.bind(null, project.id)}
              revoke={revokeProjectShare.bind(null, project.id)}
              hint={SHARE_HINT}
            />
          ) : null}
          {signedIn ? (
            <span className={industryStyles.headerLinks}>
              <Link href="/industry/project">&laquo; {isOwner ? 'projects' : 'your projects'}</Link>
            </span>
          ) : null}
        </div>
      </div>

      <section className={industryStyles.panel}>
        <div className={styles.overall}>
          <div className={styles.overallBody}>
            <div className={styles.headline}>
              <span className={styles.percent}>
                {formatPercent(share(overall.parts.delivered, overall.parts.whole))}
              </span>
              <span className={industryStyles.soft}>
                {byValue ? (
                  <>
                    <span className={industryStyles.mono}>{formatIskShort(overall.parts.delivered)}</span> of{' '}
                    <span className={industryStyles.mono}>{formatIskShort(overall.parts.whole)}</span> delivered, by
                    value at Jita split ·{' '}
                  </>
                ) : null}
                <span className={industryStyles.mono}>{formatUnits(overall.units.delivered)}</span> of{' '}
                <span className={industryStyles.mono}>{formatUnits(overall.units.whole)}</span> units
                {byValue ? '' : ' delivered'}
              </span>
            </div>
            <ProgressBar parts={overall.parts} large format={write} />
            <ProgressLegend parts={overall.parts} format={write} />
            <div className={styles.toBuy}>
              To buy the <span className={industryStyles.mono}>{formatUnits(toBuy.units)}</span> units that nobody
              builds: <span className={industryStyles.mono}>{formatIskShort(toBuy.isk)}</span> at Jita split
              {unpricedNote(toBuy.unpriced) ? ` (${unpricedNote(toBuy.unpriced)})` : ''}.{' '}
              {byValue
                ? 'In the bar each unit counts for the Jita split of its type today.'
                : 'No component has a price, so the bar counts units.'}{' '}
              It holds the components that pilots build{bought > 0 ? ', not the materials that are bought' : ''}.
              {overall.unpriced > 0
                ? ` ${overall.unpriced === 1 ? '1 component has' : `${formatUnits(overall.unpriced)} components have`} no price and ${overall.unpriced === 1 ? 'is' : 'are'} not in the bar.`
                : ''}
            </div>
          </div>
          <div className={styles.productImage}>
            <TypeIcon id={project.productTypeId} size={112} prefer="render" />
          </div>
        </div>
      </section>

      <div className={styles.stats}>
        {byValue ? (
          <div className={styles.stat}>
            <div className={styles.statKey}>value delivered</div>
            <div className={styles.statValue}>{formatIskShort(overall.parts.delivered)}</div>
            <div className={styles.statNote}>of {formatIskShort(overall.parts.whole)}</div>
          </div>
        ) : null}
        <div className={styles.stat}>
          <div className={styles.statKey}>units delivered</div>
          <div className={styles.statValue}>{formatUnits(overall.units.delivered)}</div>
          <div className={styles.statNote}>
            of {formatUnits(overall.units.whole)} · {formatUnits(overall.units.open)} open
          </div>
        </div>
        <div className={styles.stat}>
          <div className={styles.statKey}>freelance jobs</div>
          <div className={styles.statValue}>{formatUnits(linked.length)}</div>
          <div className={styles.statNote}>
            {noJob === 0
              ? 'every need has a job'
              : `${formatUnits(noJob)} of ${formatUnits(rows.length)} needs have no job`}
          </div>
        </div>
        <div className={styles.stat}>
          <div className={styles.statKey}>contributors</div>
          <div className={styles.statValue}>{formatUnits(delivering)}</div>
          <div className={styles.statNote}>
            {contributors.length === delivering
              ? 'pilots with a delivery'
              : `and ${formatUnits(contributors.length - delivering)} signed up only`}
          </div>
        </div>
        <div className={styles.stat}>
          <div className={styles.statKey}>bill value</div>
          <div className={styles.statValue}>{formatIskShort(value.isk)}</div>
          <div className={styles.statNote}>
            {unpricedNote(value.unpriced) ??
              (bought === 0 ? 'every need at Jita split' : 'with the materials that are bought')}
          </div>
        </div>
        <div className={styles.stat}>
          <div className={styles.statKey}>build cost</div>
          <div className={styles.statValue}>{formatIskShort(fromMaterials.isk)}</div>
          <div className={styles.statNote}>
            {unpricedNote(fromMaterials.unpriced) ?? `to build every component, at ME ${COMPONENT_ME}`}
          </div>
        </div>
      </div>

      <section className={industryStyles.panel}>
        <div className={industryStyles.panelHead}>
          <span className={industryStyles.panelTitle}>timeline</span>
          <span>
            {byValue
              ? "the delivered value over time, at today's Jita split; the top of the chart is the full bar"
              : 'the delivered units over time; the top of the chart is the full bar'}
          </span>
        </div>
        {timeline.length === 0 ? (
          <div className={styles.empty}>
            No delivery to a linked job yet. The line starts at the first delivery and steps up with each one.
          </div>
        ) : (
          <ValueTimelineChart points={timeline} whole={overall.parts.whole} by={overall.by} />
        )}
        <div className={industryStyles.panelFoot}>
          <span>
            One step for each change that a pull saw, so the time of a delivery is right to within one pull. Every point
            uses today&apos;s prices, so the line shows deliveries, not price changes.
            {fromStock
              ? ' Stock that you allocated and that no pilot delivered is in the bar and not in the line.'
              : ''}
          </span>
        </div>
      </section>

      <section className={industryStyles.panel}>
        <div className={industryStyles.panelHead}>
          <span className={industryStyles.panelTitle}>components</span>
          <span>the stored bill of one run; open a component to see the freelance jobs that fill it</span>
        </div>
        <div className={styles.scroll}>
          <div className={`${styles.row} ${styles.rowHead} ${styles.needRow}`}>
            <span className={styles.component}>
              <span className={styles.caretSlot} />
              component
            </span>
            <span className={styles.num}>need</span>
            <span className={styles.num}>build cost</span>
            <span>progress</span>
            <span className={styles.num}>remaining</span>
          </div>
          {rows.map(({ need, materials, parts, name, jobs, remaining }) => {
            const needRow = (
              <div className={`${styles.row} ${styles.needRow}`}>
                <span className={styles.component}>
                  <span className={styles.caretSlot}>{jobs.length === 0 ? null : <Caret />}</span>
                  <TypeIcon id={need.typeId} size={24} />
                  <span className={styles.componentName}>{name}</span>
                  {need.buildable ? null : <span className={styles.tag}>bought, not built</span>}
                  <span className={styles.tag}>{jobCount(jobs.length)}</span>
                </span>
                <span className={styles.num}>{formatUnits(need.quantity)}</span>
                <span className={styles.num} title={materials ? materialsHint(materials, names) : undefined}>
                  {materials == null ? (
                    <span className={industryStyles.faint}>—</span>
                  ) : materials.each == null ? (
                    <span className={industryStyles.faint}>no price</span>
                  ) : (
                    `${materials.unpriced > 0 ? '≥ ' : ''}${formatIskValue(materials.each)}`
                  )}
                </span>
                <span className={styles.progressCell} title={barLabel(parts)}>
                  <ProgressBar parts={parts} />
                  <span className={`${styles.num} ${styles.progressCount}`}>{formatUnits(parts.delivered)}</span>
                </span>
                <span className={styles.num} title={remainingHint(jobs)}>
                  {jobs.length === 0 ? <span className={industryStyles.faint}>—</span> : formatIskValue(remaining)}
                </span>
              </div>
            )
            // A component with no job has nothing to open, so it is a plain
            // row. The jobs of the others are folded until the row is opened.
            return jobs.length === 0 ? (
              <div key={need.typeId} className={styles.needGroup}>
                {needRow}
              </div>
            ) : (
              <details key={need.typeId} className={styles.needGroup}>
                <summary className={styles.needSummary}>{needRow}</summary>
                {jobs.map((l) => (
                  <div key={l.job.jobId} className={`${styles.row} ${styles.linkedRow}`}>
                    <span className={styles.linkedName}>
                      <span className={industryStyles.faint}>freelance job</span>
                      <span className={styles.componentName}>{l.job.name}</span>
                      {l.source === 'manual' ? <span className={styles.tag}>linked by hand</span> : null}
                      {isActive(l.job) ? null : <span className={styles.tag}>{l.job.state.toLowerCase()}</span>}
                    </span>
                    <span className={styles.num}>{jobProgress(l)}</span>
                    <span className={styles.num}>
                      {l.job.rewardPerContribution == null ? (
                        <span className={industryStyles.faint}>—</span>
                      ) : (
                        `${formatIskValue(l.job.rewardPerContribution)} per unit`
                      )}
                    </span>
                    <span className={styles.linkedAction}>
                      {isOwner ? <LinkButton projectId={project.id} jobId={l.job.jobId} verb="unlink" /> : null}
                    </span>
                  </div>
                ))}
              </details>
            )
          })}
        </div>
        <div className={industryStyles.panelFoot}>
          <span>
            Progress counts what the linked freelance jobs took in, or the stock that the project holds when that is
            more; never more than the need. The number beside the bar is the units in hand. Builds in progress and calls
            come in the next stages.
          </span>
          <span>
            Remaining: the reward ISK that pilots can still earn from the active freelance jobs of the component, as EVE
            reports it.
          </span>
          <span>
            Build cost: what the inputs of the component&apos;s blueprint cost for one unit, at today&apos;s Jita split,
            with a blueprint at ME {COMPONENT_ME} in {ASSUMPTION_LABEL}. No job fee. A guide for the reward of a
            freelance job; point at a price to see the inputs.
          </span>
        </div>
      </section>

      <ContributorsPanel
        contributors={contributors}
        names={names}
        hasJobs={linked.length > 0}
        namesRead={isOwner ? freelance?.access.kind === 'manager' : true}
        marks={thanks?.marks ?? null}
      />

      {isOwner && freelance ? (
        <FreelancePanel projectId={project.id} open={project.status === 'open'} freelance={freelance} names={names} />
      ) : null}

      {isOwner && stock ? (
        <StockPanel
          projectId={project.id}
          open={project.status === 'open'}
          hasCorporation={project.corporationId != null}
          stock={stock}
          names={names}
        />
      ) : null}

      {isOwner ? (
        <section className={`${industryStyles.panel} ${industryStyles.listPanel}`}>
          <div className={industryStyles.panelHead}>
            <span className={industryStyles.panelTitle}>this project</span>
            <span>only you see these controls</span>
          </div>
          <ProjectControls projectId={project.id} name={project.name} status={project.status} />
          {thanks ? (
            <ThanksControl
              projectId={project.id}
              on={thanks.on}
              senderName={thanks.senderName}
              corporationName={corporationName}
              isPublic={shareData?.share?.isPublic ?? false}
            />
          ) : null}
        </section>
      ) : null}
    </>
  )
}
