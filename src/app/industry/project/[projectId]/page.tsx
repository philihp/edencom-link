import { notFound, redirect } from 'next/navigation'
import { map } from 'ramda'

import { getSdeTypeNames } from '@/sdeTypes'
import { createClient } from '@/utils/supabase/server'

import { establishedUser } from '../../../account/lib/establishedUser'
import { corporationLabel, corporationNames, loadJitaSplit, loadOwnProject } from '../load'
import { ProjectView } from './projectView'

// /industry/project/[projectId] — one group build (docs/industry-project/
// design.md section 10). Stage 2 of the design: the owner's page only. The
// page loads the stored bill, the names and today's Jita split; projectView
// draws them.

type ProjectParams = {
  params: Promise<{ projectId: string }>
}

const ProjectPage = async ({ params }: ProjectParams) => {
  const { projectId } = await params
  const supabase = await createClient()
  const user = await establishedUser(supabase)
  if (!user) {
    redirect('/')
  }

  // Not a project, or not the caller's: the same answer, so an id confirms
  // nothing to anyone but its owner.
  const project = await loadOwnProject(supabase, user.id, projectId)
  if (!project) {
    notFound()
  }

  const typeIds = map((n) => n.typeId, project.needs)
  const [names, prices, corpNames] = await Promise.all([
    getSdeTypeNames([project.productTypeId, ...typeIds]),
    loadJitaSplit(typeIds),
    corporationNames(supabase, project.corporationId == null ? [] : [project.corporationId]),
  ])

  return (
    <ProjectView
      project={project}
      names={names}
      prices={prices}
      corporationName={project.corporationId == null ? null : corporationLabel(corpNames, project.corporationId)}
      isOwner
    />
  )
}

export default ProjectPage
