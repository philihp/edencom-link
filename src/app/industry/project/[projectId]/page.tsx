import { notFound, redirect } from 'next/navigation'
import { chain, map, uniq } from 'ramda'

import { getSdeTypeNames } from '@/sdeTypes'
import { createClient } from '@/utils/supabase/server'

import { establishedUser } from '../../../account/lib/establishedUser'
import { notLinkedRows } from '../freelance'
import {
  corporationLabel,
  corporationNames,
  loadActiveFreelanceJobs,
  loadFreelanceAccess,
  loadJitaSplit,
  loadOwnProject,
} from '../load'
import { ProjectView } from './projectView'

// /industry/project/[projectId] — one group build (docs/industry-project/
// design.md section 10). Stage 3 of the design: the owner's page only. The
// page loads the stored bill, the names, today's Jita split, and, for a
// project with a corporation, that corporation's active freelance jobs and
// what the last pulls say about our access; projectView draws them.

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
  const corporationId = project.corporationId
  const [prices, corpNames, jobs, access] = await Promise.all([
    loadJitaSplit(typeIds),
    corporationNames(supabase, corporationId == null ? [] : [corporationId]),
    corporationId == null ? [] : loadActiveFreelanceJobs(supabase, corporationId),
    loadFreelanceAccess(supabase, user.id, corporationId == null ? [] : [corporationId]),
  ])
  const rows = notLinkedRows(jobs, new Set(typeIds))
  // The types the listed jobs take, so a job for a type that is not on the
  // bill still reads by name.
  const jobTypeIds = chain((r) => r.job.itemTypeIds, rows)
  const names = await getSdeTypeNames(uniq([project.productTypeId, ...typeIds, ...jobTypeIds]))
  const corporationName = corporationId == null ? null : corporationLabel(corpNames, corporationId)

  return (
    <ProjectView
      project={project}
      names={names}
      prices={prices}
      corporationName={corporationName}
      isOwner
      freelance={
        corporationId == null || corporationName == null
          ? null
          : { corporationName, access: access[corporationId] ?? { kind: 'pending' }, rows }
      }
    />
  )
}

export default ProjectPage
