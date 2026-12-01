import Link from 'next/link'
import { map } from 'ramda'

import { TypeIcon } from '../../typeIcon'
import industryStyles from '../industry.module.css'
import { formatDay, formatUnits } from './format'
import type { Project } from './load'
import { overallParts, type NeedCounts } from './progress'
import { ProgressBar } from './progressBar'
import styles from './project.module.css'

// One project on the list page: the product, the name, the choices, and the
// overall bar in units.

// The counts of a need before any freelance job is read: nothing in hand,
// nothing in build, nothing called. Prices play no part in a tile's bar.
const untouched = (project: Project): NeedCounts[] =>
  map(
    (n): NeedCounts => ({
      quantity: n.quantity,
      buildable: n.buildable,
      inHand: 0,
      locked: 0,
      tentative: 0,
      price: null,
    }),
    project.needs
  )

type TileProps = {
  project: Project
  productName: string
  corporationName: string | null
}

export const ProjectTile = ({ project, productName, corporationName }: TileProps) => {
  const parts = overallParts(untouched(project))
  return (
    <Link href={`/industry/project/${project.id}`} className={styles.projectTile}>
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
        <ProgressBar parts={parts} />
        <div className={styles.projectCounts}>
          <span>
            <span className={industryStyles.mono}>{formatUnits(parts.delivered)}</span> /{' '}
            <span className={industryStyles.mono}>{formatUnits(parts.whole)}</span> units delivered
          </span>
          <span className={industryStyles.soft}>
            <span className={industryStyles.mono}>{formatUnits(project.needs.length)}</span> components
          </span>
        </div>
      </div>
    </Link>
  )
}
