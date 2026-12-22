import Link from 'next/link'
import { countBy, descend, filter, groupBy, map, sortWith, sum } from 'ramda'
import type { ReactNode } from 'react'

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
import type { ThanksView } from '../loadThanks'
import { billMaterialCost, COMPONENT_ME, materialCost, materialsHint, type NeedCost, type Recipe } from '../materials'
import { billValue, needParts, overallProgress, share, type NeedCounts } from '../progress'
import { barLabel, ProgressBar, ProgressLegend } from '../progressBar'
import styles from '../project.module.css'
import { revokeProjectShare, saveProjectShare } from '../shareActions'
import { projectPath } from '../slug'
import { inHand } from '../stock'
import { framedTimeline, valueTimeline, withInHand, type ProgressPoint, type TimelineNeed } from '../timeline'
import { ContributorsPanel } from './contributorsPanel'
import { FreelancePanel, type FreelanceView } from './freelancePanel'
import { LinkButton } from './linkButton'
import { DescriptionControl } from './descriptionControl'
import { ProjectControls } from './projectControls'
import { ProjectDescription } from './projectDescription'
import { callShares, needCallState, needCallsOf, notAccepted, overallCallShares, type CallShare } from '../calls'
import { ClaimBar, type BarSlice } from '../claimBar'
import type { ProjectCall } from '../loadCalls'
import { CallControl, type CallJob } from './callControl'
import { claimSlices } from '../slices'
import type { ProjectSlug } from '../slugList'
import { SlugControl } from './slugControl'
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
  // Every slug of the project, for the owner's slug list; absent for others.
  slugs?: readonly ProjectSlug[]
  // The freelance jobs that the project holds, with the need each fills.
  linked: readonly LinkedJob[]
  // Who signed up for those jobs and what each delivered.
  participants: readonly Participant[]
  // The calls of the project, each under its claimant (design section 7).
  calls: readonly ProjectCall[]
  // The progress history of those jobs, for the timeline.
  history: readonly ProgressPoint[]
  // The EVE ids of the viewer's own characters.
  ownCharacterIds: readonly number[]
  // The rows of the viewer's own characters, by their own names: the account
  // sees them below its row. `participants` has them under the claimant.
  ownParticipants: readonly Participant[]
  // The moment the page was made (ms): the right end of the timeline.
  now: number
  // The other freelance jobs of the project's corporation, for the owner;
  // null for a project with no corporation.
  freelance: FreelanceView | null
  // The units of stock that the project holds, by type (A of section 6).
  allocated: Readonly<Record<number, number>>
  // The stock panel (the stacks behind those units and the free stock), for
  // the owner; null for any other viewer. The page gives it as a slot, since
  // its read is the slow one and the panel comes in when that is done.
  stockPanel: ReactNode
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

// The tag that says how many jobs a component has. One job is the usual
// case, so it has no tag (the owner's rule, 2026-12-08).
const jobCount = (n: number): string | null => (n === 0 ? 'no job' : n === 1 ? null : `${formatUnits(n)} jobs`)

// The mark of a component row that opens: it points right while the jobs are
// folded and down while they show (the style turns it).
const Caret = () => (
  <svg className={styles.caret} viewBox="0 0 12 12" width="9" height="9" aria-hidden="true">
    <path d="M4.25 2 8.25 6l-4 4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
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
  slugs = [],
  linked,
  participants,
  calls,
  history,
  ownCharacterIds,
  ownParticipants,
  now,
  freelance,
  allocated,
  stockPanel,
  share: shareData,
  thanks,
}: ProjectViewProps) => {
  const delivered = deliveredByType(linked)
  const jobsByType = groupBy((l: LinkedJob) => String(l.typeId), [...linked])
  const jobsById = Object.fromEntries(
    map(
      (l): [string, { typeId: number; multiplier: number | null }] => [
        l.job.jobId,
        { typeId: l.typeId, multiplier: l.job.submissionMultiplier },
      ],
      linked
    )
  )
  const contributors = contributorRows(participants, jobsById, prices, new Set(ownCharacterIds))
  const delivering = filter((c) => !c.signedUpOnly, contributors).length
  const ownCharacters = contributorRows(ownParticipants, jobsById, prices, new Set(ownCharacterIds))
  const own = new Set(ownCharacterIds)
  // Units of a type that a claimant's characters delivered: C of a call.
  const deliveredOf =
    (typeId: number) =>
    (claimantId: number): number =>
      contributors.find((c) => c.characterId === claimantId)?.lines.find((l) => l.typeId === typeId)?.units ?? 0
  const ownDelivered = (typeId: number): number =>
    sum(map((c) => c.lines.find((l) => l.typeId === typeId)?.units ?? 0, ownCharacters))
  const signedUpByJob = countBy((p: Participant) => p.jobId, [...participants])
  const ownJobIds = new Set(map((p) => p.jobId, ownParticipants))
  // A signed-in viewer with a character can call, while the project is open.
  const canCall = signedIn && ownCharacterIds.length > 0 && project.status === 'open'

  const rows = map((need) => {
    const inHandUnits = inHand(delivered[need.typeId] ?? 0, allocated[need.typeId] ?? 0)
    const callState = needCallState(
      need.quantity,
      inHandUnits,
      needCallsOf(calls, need.typeId, deliveredOf(need.typeId))
    )
    const counts: NeedCounts = {
      quantity: need.quantity,
      buildable: need.buildable,
      inHand: inHandUnits,
      locked: callState.locked,
      tentative: callState.tentative,
      price: prices[need.typeId] ?? null,
    }
    const recipe = need.buildable ? recipes[need.typeId] : undefined
    const jobs = jobsByType[String(need.typeId)] ?? []
    const activeJobs = filter((l: LinkedJob) => isActive(l.job), jobs)
    const parts = needParts(counts)
    const ownCall = callState.calls.find((c) => own.has(c.claimantId))
    return {
      need,
      counts,
      callState,
      shares: callShares(callState, parts),
      // The viewer's call control, when a job takes this component now.
      call:
        canCall && activeJobs.length > 0
          ? {
              quantity: ownCall?.quantity ?? 0,
              inBuild: ownCall?.locked ?? 0,
              max: ownDelivered(need.typeId) + (ownCall?.locked ?? 0) + callState.open,
              jobs: map(
                (l): CallJob => ({
                  name: l.job.name,
                  signedUp: signedUpByJob[l.job.jobId] ?? 0,
                  limit: l.job.participantLimit ?? null,
                  accepted: ownJobIds.has(l.job.jobId),
                }),
                activeJobs
              ),
            }
          : null,
      materials: recipe ? materialCost(recipe, need.quantity, prices, project.assumption) : null,
      parts,
      name: names[need.typeId] ?? `#${need.typeId}`,
      jobs,
      remaining: remainingRewardOf(jobs),
    }
  }, project.needs)
  const counts = map((r) => r.counts, rows)

  const overall = overallProgress(counts)
  const byValue = overall.by === 'value'
  const write = byValue ? formatIskShort : formatUnits
  const value = billValue(counts)
  const fromMaterials = billMaterialCost(
    map((r): NeedCost => ({ quantity: r.need.quantity, price: r.counts.price, materials: r.materials }), rows)
  )
  const productName = names[project.productTypeId] ?? `#${project.productTypeId}`
  const built = rows.filter((r) => r.need.buildable).length
  const bought = rows.length - built
  const noJob = rows.filter((r) => r.jobs.length === 0).length

  const timelineNeeds = map(
    (r): TimelineNeed => ({ typeId: r.need.typeId, quantity: r.need.quantity, price: r.counts.price }),
    rows
  )
  const timeline = framedTimeline(
    withInHand(
      valueTimeline(timelineNeeds, jobsById, history),
      timelineNeeds,
      Object.fromEntries(map((r): [number, number] => [r.need.typeId, r.counts.inHand], rows)),
      now
    ),
    Date.parse(project.createdAt),
    now
  )

  // The delivered part of the large bar, one slice for each claimant; the
  // rest (stock by hand, deliveries with no names) is the corporation's.
  const barSlices = map(
    (s): BarSlice =>
      s.kind === 'pilot'
        ? {
            key: `pilot-${s.characterId}`,
            part: 'delivered',
            amount: s.amount,
            name: s.name,
            image: `https://images.evetech.net/characters/${s.characterId}/portrait?size=64`,
          }
        : s.kind === 'more'
          ? {
              key: 'more',
              part: 'delivered',
              amount: s.amount,
              name: `${formatUnits(s.count)} more pilots`,
              image: null,
            }
          : {
              key: 'rest',
              part: 'delivered',
              amount: s.amount,
              name: corporationName ?? 'Stock',
              image:
                project.corporationId == null
                  ? null
                  : `https://images.evetech.net/corporations/${project.corporationId}/logo?size=64`,
            },
    claimSlices(contributors, overall.by, overall.parts.delivered, overall.parts.whole)
  )
  // The in-build part and the called part, one slice for each claimant with
  // a call, the largest first.
  const callTotals = overallCallShares(
    map((r) => ({ shares: r.shares, weight: byValue ? (r.counts.price ?? 0) : 1 }), rows)
  )
  const callSlices = (part: 'inBuild' | 'called', tag: string): BarSlice[] =>
    map(
      (c): BarSlice => ({
        key: `${part}-${c.claimantId}`,
        part,
        amount: c[part],
        name: c.name,
        image: `https://images.evetech.net/characters/${c.claimantId}/portrait?size=64`,
        tag,
      }),
      sortWith<CallShare>(
        [descend((c) => c[part])],
        filter((c: CallShare) => c[part] > 0, callTotals)
      )
    )
  const allSlices = [...barSlices, ...callSlices('inBuild', 'in build'), ...callSlices('called', 'called')]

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
              urlPath={projectPath(project)}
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

      <ProjectDescription text={project.description} />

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
            <ClaimBar
              whole={overall.parts.whole}
              slices={allSlices}
              format={write}
              label={barLabel(overall.parts, write)}
            />
            <ProgressLegend parts={overall.parts} format={write} />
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
        </div>
        {timeline.length === 0 ? (
          <div className={styles.empty}>No delivery to a linked job yet.</div>
        ) : (
          <ValueTimelineChart points={timeline} whole={overall.parts.whole} by={overall.by} />
        )}
      </section>

      <section className={`${industryStyles.panel} ${industryStyles.listPanel}`}>
        <div className={industryStyles.panelHead}>
          <span className={industryStyles.panelTitle}>components</span>
        </div>
        <div className={styles.scroll}>
          <div className={`${styles.row} ${styles.rowHead} ${styles.needRow}`}>
            <span className={styles.component}>
              <span className={styles.caretSlot} />
              component
            </span>
            <span className={styles.num}>build cost</span>
            <span>progress</span>
            <span className={styles.num}>remaining</span>
          </div>
          {rows.map(({ need, materials, parts, name, jobs, remaining, callState, call }) => {
            const jobTag = jobCount(jobs.length)
            const needRow = (
              <div className={`${styles.row} ${styles.needRow}`}>
                <span className={styles.component}>
                  <span className={styles.caretSlot}>{jobs.length === 0 ? null : <Caret />}</span>
                  <TypeIcon id={need.typeId} size={24} />
                  <span className={styles.componentName}>{name}</span>
                  {jobTag == null ? null : <span className={styles.tag}>{jobTag}</span>}
                  {callState.overBuilt > 0 ? (
                    <span className={`${styles.tag} ${styles.tagWarn}`}>
                      over-built by {formatUnits(callState.overBuilt)}
                    </span>
                  ) : null}
                  {call ? <CallControl projectId={project.id} typeId={need.typeId} name={name} {...call} /> : null}
                </span>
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
                  <span className={`${styles.num} ${styles.progressCount}`}>
                    {formatUnits(parts.delivered)} of {formatUnits(need.quantity)}
                  </span>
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
                  <div
                    key={l.job.jobId}
                    className={`${styles.row} ${styles.linkedRow} ${isOwner ? styles.linkedRowOwner : ''}`}
                  >
                    <span className={styles.linkedName}>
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
                    {isOwner ? (
                      <span className={styles.linkedAction}>
                        <LinkButton projectId={project.id} jobId={l.job.jobId} verb="unlink" />
                      </span>
                    ) : null}
                    {canCall && isActive(l.job) && !ownJobIds.has(l.job.jobId) ? (
                      <div role="status" className={styles.jobNotice}>
                        {notAccepted({
                          signedUp: signedUpByJob[l.job.jobId] ?? 0,
                          limit: l.job.participantLimit ?? null,
                        })}
                      </div>
                    ) : null}
                  </div>
                ))}
                {callState.calls.map((c) => (
                  <div
                    key={c.claimantId}
                    className={`${styles.row} ${styles.linkedRow} ${styles.callRow} ${isOwner ? styles.linkedRowOwner : ''}`}
                  >
                    <span className={styles.linkedName}>
                      <img
                        className={styles.portraitSmall}
                        src={`https://images.evetech.net/characters/${c.claimantId}/portrait?size=32`}
                        alt=""
                        width={20}
                        height={20}
                        loading="lazy"
                      />
                      <span className={styles.componentName}>{c.name}</span>
                      {own.has(c.claimantId) ? <span className={`${styles.tag} ${styles.tagGood}`}>yours</span> : null}
                      {c.locked > 0 ? <span className={styles.tag}>in build {formatUnits(c.locked)}</span> : null}
                      {c.pushedOut ? (
                        <span className={`${styles.tag} ${styles.tagWarn}`}>
                          only {formatUnits(callState.open)} still open
                        </span>
                      ) : null}
                    </span>
                    <span className={`${styles.num} ${c.pushedOut ? styles.struck : ''}`}>
                      {formatUnits(c.quantity)}
                    </span>
                    <span className={styles.num}>
                      {c.delivered > 0 ? `${formatUnits(Math.min(c.delivered, c.quantity))} delivered` : 'called'}
                    </span>
                    {isOwner ? <span className={styles.linkedAction} /> : null}
                  </div>
                ))}
              </details>
            )
          })}
        </div>
      </section>

      <ContributorsPanel
        contributors={contributors}
        ownCharacters={ownCharacters}
        names={names}
        hasJobs={linked.length > 0}
        namesRead={isOwner ? freelance?.access.kind === 'manager' : true}
        marks={thanks?.marks ?? null}
      />

      {isOwner && freelance ? (
        <FreelancePanel projectId={project.id} open={project.status === 'open'} freelance={freelance} names={names} />
      ) : null}

      {isOwner ? stockPanel : null}

      {isOwner ? (
        <section className={`${industryStyles.panel} ${industryStyles.listPanel}`}>
          <div className={industryStyles.panelHead}>
            <span className={industryStyles.panelTitle}>this project</span>
          </div>
          <ProjectControls projectId={project.id} name={project.name} status={project.status} />
          <SlugControl projectId={project.id} name={project.name} slug={project.slug} slugs={slugs} now={now} />
          <DescriptionControl projectId={project.id} description={project.description ?? null} />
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
