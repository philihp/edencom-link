import Link from 'next/link'
import { redirect } from 'next/navigation'
import { chain, map, uniq } from 'ramda'

import { getSdeTypeNames } from '@/sdeTypes'
import { createClient } from '@/utils/supabase/server'

import { establishedUser } from '../../account/lib/establishedUser'
import industryStyles from '../industry.module.css'
import { loadChoices } from './choices'
import { accessNotice } from './freelance'
import { GrantNotice } from './grantNotice'
import {
  corporationLabel,
  corporationNames,
  loadAltcorps,
  loadDeliveredByProject,
  loadFreelanceAccess,
  loadJitaSplit,
  loadOwnCharacters,
  loadOwnProjects,
} from './load'
import { loadOwnStock } from './loadStock'
import { NewProjectForm } from './newProjectForm'
import { ProjectTile } from './projectTile'
import styles from './project.module.css'
import { inHandByProject } from './stock'

// /industry/project — the caller's group builds (docs/industry-project/
// design.md section 10): one tile per project, and the form that makes one.
// Stage 5 of the design: the owner's own projects, each with its overall bar
// (what the linked freelance jobs took in, or the stock that the project
// holds when that is more, weighted by today's Jita split),
// and the corporation grant warning (section 9) for each altcorp whose
// freelance jobs we cannot read as a manager.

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
  const [productNames, corpNames, access, characters, delivered, prices, stockRows] = await Promise.all([
    getSdeTypeNames(uniq(map((p) => p.productTypeId, projects))),
    corporationNames(supabase, uniq(chain((p) => (p.corporationId == null ? [] : [p.corporationId]), projects))),
    loadFreelanceAccess(
      supabase,
      user.id,
      map((a) => a.corporationId, altcorps)
    ),
    loadOwnCharacters(supabase),
    loadDeliveredByProject(supabase),
    loadJitaSplit(uniq(chain((p) => map((n) => n.typeId, p.needs), projects))),
    loadOwnStock(supabase),
  ])
  const inHand = inHandByProject(delivered, stockRows)

  // The corporation grant warning: one for each altcorp whose freelance jobs
  // we cannot read as a manager, with the director that proves the altcorp.
  // An account with no director character has no altcorp and sees none.
  const notices = chain((altcorp) => {
    const text = accessNotice(access[altcorp.corporationId] ?? { kind: 'pending' }, altcorp.name)
    const director = characters.find((c) => c.registrationId === altcorp.directorRegistrationId)
    return text == null
      ? []
      : [
          {
            corporationId: altcorp.corporationId,
            text: director ? `${text} Your director there: ${director.name}.` : text,
          },
        ]
  }, altcorps)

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

      {notices.length > 0 ? (
        <div className={styles.notices}>
          {notices.map((notice) => (
            <GrantNotice key={notice.corporationId} text={notice.text} />
          ))}
        </div>
      ) : null}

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
              inHand={inHand[project.id] ?? {}}
              prices={prices}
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
