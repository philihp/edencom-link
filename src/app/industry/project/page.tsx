import Link from 'next/link'
import { redirect } from 'next/navigation'
import { chain, map, uniq } from 'ramda'

import { getSdeTypeNames } from '@/sdeTypes'
import { createClient } from '@/utils/supabase/server'

import { establishedUser } from '../../account/lib/establishedUser'
import industryStyles from '../industry.module.css'
import { loadChoices } from './choices'
import { corporationLabel, corporationNames, loadAltcorps, loadOwnProjects } from './load'
import { NewProjectForm } from './newProjectForm'
import { ProjectTile } from './projectTile'
import styles from './project.module.css'

// /industry/project — the caller's group builds (docs/industry-project/
// design.md section 10): one tile per project, and the form that makes one.
// Stage 2 of the design: the owner's own projects and their bills. Nothing is
// delivered yet, since no extract reads the freelance jobs; every bar is open.

const ProjectsPage = async () => {
  const supabase = await createClient()
  const user = await establishedUser(supabase)
  if (!user) {
    redirect('/')
  }

  const [projects, choices, altcorps] = await Promise.all([
    loadOwnProjects(supabase, user.id),
    loadChoices(),
    loadAltcorps(supabase),
  ])
  const [productNames, corpNames] = await Promise.all([
    getSdeTypeNames(uniq(map((p) => p.productTypeId, projects))),
    corporationNames(supabase, uniq(chain((p) => (p.corporationId == null ? [] : [p.corporationId]), projects))),
  ])

  return (
    <>
      <div className={industryStyles.header}>
        <div>
          <h1 className={industryStyles.title}>projects</h1>
          <div className={industryStyles.subtitle}>
            one large build, many pilots, one freelance job for each component
          </div>
        </div>
        <div className={industryStyles.headerRight}>
          <span className={industryStyles.headerLinks}>
            <Link href="/industry">&laquo; industry</Link>
            <Link href="/industry/planner">planner &raquo;</Link>
          </span>
        </div>
      </div>

      <h2 className={styles.sectionTitle}>your projects</h2>
      {projects.length === 0 ? (
        <div className={`${industryStyles.panel} ${styles.empty}`}>
          You have no project yet. Choose a blueprint below to see its bill, then make the project.
        </div>
      ) : (
        <div className={styles.tiles}>
          {projects.map((project) => (
            <ProjectTile
              key={project.id}
              project={project}
              productName={productNames[project.productTypeId] ?? `#${project.productTypeId}`}
              corporationName={
                project.corporationId == null ? null : corporationLabel(corpNames, project.corporationId)
              }
            />
          ))}
        </div>
      )}

      <section className={`${industryStyles.panel} ${industryStyles.listPanel}`}>
        <div className={industryStyles.panelHead}>
          <span className={industryStyles.panelTitle}>new project</span>
          <span>the bill is stored when you save; a later game change does not move it</span>
        </div>
        <NewProjectForm choices={choices} altcorps={altcorps} />
      </section>
    </>
  )
}

export default ProjectsPage
