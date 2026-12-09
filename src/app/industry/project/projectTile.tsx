import Link from 'next/link'
import { map } from 'ramda'

import { TypeIcon } from '../../typeIcon'
import industryStyles from '../industry.module.css'
import { formatDay, formatIskShort, formatPercent, formatUnits } from './format'
import type { Project } from './load'
import { overallProgress, share, type NeedCounts } from './progress'
import { ProgressBar } from './progressBar'
import styles from './project.module.css'
import { projectPath } from './slug'

// One project on the list page: the product, the name, the choices, and the
// overall bar, weighted by value as on the project's own page.

// The counts of each need: the units in hand (what its linked freelance jobs
// took in, or the stock that the project holds when that is more). Nothing is
// in build and nothing is called yet.
const countsOf = (
  project: Project,
  inHand: Readonly<Record<number, number>>,
  prices: Readonly<Record<number, number>>
): NeedCounts[] =>
  map(
    (n): NeedCounts => ({
      quantity: n.quantity,
      buildable: n.buildable,
      inHand: inHand[n.typeId] ?? 0,
      locked: 0,
      tentative: 0,
      price: prices[n.typeId] ?? null,
    }),
    project.needs
  )

type TileProps = {
  project: Project
  productName: string
  corporationName: string | null
  // The units in hand of each need, by type.
  inHand: Readonly<Record<number, number>>
  // Today's Jita split of each need.
  prices: Readonly<Record<number, number>>
}

export const ProjectTile = ({ project, productName, corporationName, inHand, prices }: TileProps) => {
  const overall = overallProgress(countsOf(project, inHand, prices))
  const write = overall.by === 'value' ? formatIskShort : formatUnits
  return (
    <Link href={projectPath(project)} className={styles.projectTile}>
      <TypeIcon id={project.productTypeId} size={48} prefer="render" />
      <div className={styles.projectTileBody}>
        <div className={styles.projectTileHead}>
          <span className={styles.projectName}>{project.name}</span>
          {project.status === 'done' ? <span className={`${styles.tag} ${styles.tagGood}`}>done</span> : null}
        </div>
        <div className={styles.projectMeta}>
          {productName} · ME {project.materialEfficiency}
          {corporationName ? ` · ${corporationName}` : ' · no corporation'} · made {formatDay(project.createdAt)}
        </div>
        <ProgressBar parts={overall.parts} format={write} />
        <div className={styles.projectCounts}>
          <span>
            <span className={industryStyles.mono}>
              {formatPercent(share(overall.parts.delivered, overall.parts.whole))}
            </span>{' '}
            · <span className={industryStyles.mono}>{write(overall.parts.delivered)}</span> /{' '}
            <span className={industryStyles.mono}>{write(overall.parts.whole)}</span>{' '}
            {overall.by === 'value' ? 'delivered, by value' : 'units delivered'}
          </span>
          <span className={industryStyles.soft}>
            <span className={industryStyles.mono}>{formatUnits(overall.units.delivered)}</span> /{' '}
            <span className={industryStyles.mono}>{formatUnits(overall.units.whole)}</span> units
          </span>
        </div>
      </div>
    </Link>
  )
}
