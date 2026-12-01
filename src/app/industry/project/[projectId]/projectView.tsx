import Link from 'next/link'
import { map } from 'ramda'

import { formatIskValue } from '../../../isk'
import { TypeIcon } from '../../../typeIcon'
import industryStyles from '../../industry.module.css'
import { ASSUMPTION_LABEL, formatReduction, structureReduction } from '../bill'
import { formatDay, formatIskShort, formatPercent, formatUnits, unpricedNote } from '../format'
import type { Project } from '../load'
import { billValue, costToBuy, needParts, overallParts, share, type NeedCounts } from '../progress'
import { ProgressBar, ProgressLegend } from '../progressBar'
import styles from '../project.module.css'
import { FreelancePanel, type FreelanceView } from './freelancePanel'
import { ProjectControls } from './projectControls'

// One project as a page: the identity strip, the overall bar in units with
// the product image, the number tiles, the component rows, and the owner's
// controls. Plain data in, so the page that loads it decides who the viewer
// is. Stage 3 of the design: the corporation's freelance jobs are read and
// listed for the owner, but none is linked to a need yet, so nothing is
// delivered and every unit is open; the later stages fill the same bars.

type ProjectViewProps = {
  project: Project
  // Type names of the product and of every need.
  names: Record<number, string>
  // The Jita split of each need; a type with no bid and no ask is absent.
  prices: Record<number, number>
  // The altcorp's name, or null for a project with no corporation.
  corporationName: string | null
  // The viewer made the project, so the controls show.
  isOwner: boolean
  // The freelance jobs of the project's corporation, for the owner; null for
  // a project with no corporation.
  freelance: FreelanceView | null
}

export const ProjectView = ({ project, names, prices, corporationName, isOwner, freelance }: ProjectViewProps) => {
  const rows = map((need) => {
    const counts: NeedCounts = {
      quantity: need.quantity,
      buildable: need.buildable,
      inHand: 0,
      locked: 0,
      tentative: 0,
      price: prices[need.typeId] ?? null,
    }
    return { need, counts, parts: needParts(counts), name: names[need.typeId] ?? `#${need.typeId}` }
  }, project.needs)
  const counts = map((r) => r.counts, rows)

  const overall = overallParts(counts)
  const toBuy = costToBuy(counts)
  const value = billValue(counts)
  const productName = names[project.productTypeId] ?? `#${project.productTypeId}`
  const built = rows.filter((r) => r.need.buildable).length
  const bought = rows.length - built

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
          <span className={industryStyles.headerLinks}>
            <Link href="/industry/project">&laquo; projects</Link>
          </span>
        </div>
      </div>

      <section className={industryStyles.panel}>
        <div className={styles.overall}>
          <div className={styles.overallBody}>
            <div className={styles.headline}>
              <span className={styles.percent}>{formatPercent(share(overall.delivered, overall.whole))}</span>
              <span className={industryStyles.soft}>
                <span className={industryStyles.mono}>{formatUnits(overall.delivered)}</span> of{' '}
                <span className={industryStyles.mono}>{formatUnits(overall.whole)}</span> units delivered
              </span>
            </div>
            <ProgressBar parts={overall} large />
            <ProgressLegend parts={overall} />
            <div className={styles.toBuy}>
              To buy the <span className={industryStyles.mono}>{formatUnits(toBuy.units)}</span> units that nobody
              builds: <span className={industryStyles.mono}>{formatIskShort(toBuy.isk)}</span> at Jita split
              {unpricedNote(toBuy.unpriced) ? ` (${unpricedNote(toBuy.unpriced)})` : ''}. The bar counts the components
              that pilots build{bought > 0 ? ', not the materials that are bought' : ''}.
            </div>
          </div>
          <div className={styles.productImage}>
            <TypeIcon id={project.productTypeId} size={112} prefer="render" />
          </div>
        </div>
      </section>

      <div className={styles.stats}>
        <div className={styles.stat}>
          <div className={styles.statKey}>units delivered</div>
          <div className={styles.statValue}>{formatUnits(overall.delivered)}</div>
          <div className={styles.statNote}>of {formatUnits(overall.whole)}</div>
        </div>
        <div className={styles.stat}>
          <div className={styles.statKey}>units open</div>
          <div className={styles.statValue}>{formatUnits(overall.open)}</div>
          <div className={styles.statNote}>no pilot builds them yet</div>
        </div>
        <div className={styles.stat}>
          <div className={styles.statKey}>components</div>
          <div className={styles.statValue}>{formatUnits(built)}</div>
          <div className={styles.statNote}>
            {bought === 0 ? 'all built by pilots' : `and ${formatUnits(bought)} bought, not built`}
          </div>
        </div>
        <div className={styles.stat}>
          <div className={styles.statKey}>bill value</div>
          <div className={styles.statValue}>{formatIskShort(value.isk)}</div>
          <div className={styles.statNote}>{unpricedNote(value.unpriced) ?? 'every need at Jita split'}</div>
        </div>
      </div>

      <section className={industryStyles.panel}>
        <div className={industryStyles.panelHead}>
          <span className={industryStyles.panelTitle}>components</span>
          <span>the stored bill of one run; prices are today&apos;s Jita split</span>
        </div>
        <div className={styles.scroll}>
          <div className={`${styles.row} ${styles.rowHead} ${styles.needRow}`}>
            <span>component</span>
            <span className={styles.num}>base</span>
            <span className={styles.num}>need</span>
            <span className={styles.num}>jita split</span>
            <span>progress</span>
            <span className={styles.num}>open</span>
            <span className={styles.num}>to buy</span>
          </div>
          {rows.map(({ need, counts: c, parts, name }) => (
            <div key={need.typeId} className={`${styles.row} ${styles.needRow}`}>
              <span className={styles.component}>
                <TypeIcon id={need.typeId} size={24} />
                <span className={styles.componentName}>{name}</span>
                {need.buildable ? null : <span className={styles.tag}>bought, not built</span>}
              </span>
              <span className={`${styles.num} ${industryStyles.soft}`}>{formatUnits(need.baseQuantity)}</span>
              <span className={styles.num}>{formatUnits(need.quantity)}</span>
              <span className={styles.num}>
                {c.price == null ? <span className={industryStyles.faint}>no price</span> : formatIskValue(c.price)}
              </span>
              <span>
                <ProgressBar parts={parts} />
              </span>
              <span className={styles.num}>{formatUnits(parts.open)}</span>
              <span className={styles.num}>
                {c.price == null ? (
                  <span className={industryStyles.faint}>—</span>
                ) : (
                  formatIskShort((parts.open + parts.called) * c.price)
                )}
              </span>
            </div>
          ))}
        </div>
        <div className={industryStyles.panelFoot}>
          <span>
            No freelance job is linked to a component yet: the link, the deliveries and the calls come in the next
            stages. Until then every unit shows as open.
          </span>
        </div>
      </section>

      {isOwner && freelance ? (
        <FreelancePanel projectId={project.id} open={project.status === 'open'} freelance={freelance} names={names} />
      ) : null}

      {isOwner ? (
        <section className={`${industryStyles.panel} ${industryStyles.listPanel}`}>
          <div className={industryStyles.panelHead}>
            <span className={industryStyles.panelTitle}>this project</span>
            <span>only you see these controls</span>
          </div>
          <ProjectControls projectId={project.id} name={project.name} status={project.status} />
        </section>
      ) : null}
    </>
  )
}
