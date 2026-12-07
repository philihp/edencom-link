import { notFound, redirect } from 'next/navigation'
import { chain, map, uniq } from 'ramda'

import { getSdeTypeNames } from '@/sdeTypes'
import { createClient } from '@/utils/supabase/server'

import { establishedUser } from '../../../account/lib/establishedUser'
import { deliveredByType, notLinkedRows } from '../freelance'
import {
  corporationLabel,
  corporationNames,
  loadActiveFreelanceJobs,
  loadClosedFreelanceJobs,
  loadFreelanceAccess,
  loadJitaSplit,
  loadOwnCharacters,
  loadOwnProject,
  loadOwnProjects,
  loadParticipants,
  loadProgressHistory,
  loadProjectLinks,
  loadRecipes,
} from '../load'
import { loadOwnStock, loadStockView } from '../loadStock'
import { allocatedByType } from '../stock'
import { ProjectView } from './projectView'

// /industry/project/[projectId] — one group build (docs/industry-project/
// design.md section 10). Stage 5 of the design: the owner's page only. The
// page loads the stored bill, the names, today's Jita split, the freelance
// jobs that the project holds with their participants and progress history,
// the stock that the project holds with the place of each stack, the recipe
// of each component with the Jita split of its inputs (the raw materials),
// and, for a project with a corporation, that corporation's other jobs and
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
  const builtTypeIds = map(
    (n) => n.typeId,
    project.needs.filter((n) => n.buildable)
  )
  const [needPrices, recipes, corpNames, active, closed, access, links, characters, stockRows, projects] =
    await Promise.all([
      loadJitaSplit(typeIds),
      loadRecipes(builtTypeIds),
      corporationNames(supabase, corporationId == null ? [] : [corporationId]),
      corporationId == null ? [] : loadActiveFreelanceJobs(supabase, corporationId),
      corporationId == null ? [] : loadClosedFreelanceJobs(supabase, corporationId, typeIds),
      loadFreelanceAccess(supabase, user.id, corporationId == null ? [] : [corporationId]),
      loadProjectLinks(supabase, user.id, project.id),
      loadOwnCharacters(supabase),
      loadOwnStock(supabase),
      loadOwnProjects(supabase, user.id),
    ])
  // The inputs of the components: the raw materials.
  const materialTypeIds = uniq(chain((r) => map((m) => m.typeId, r.materials), Object.values(recipes)))
  const linkedJobIds = map((l) => l.job.jobId, links.linked)
  const [materialPrices, participants, history, stock] = await Promise.all([
    loadJitaSplit(materialTypeIds),
    loadParticipants(supabase, linkedJobIds),
    loadProgressHistory(supabase, linkedJobIds),
    loadStockView(supabase, {
      project,
      delivered: deliveredByType(links.linked),
      officeLocationIds: chain((l) => l.job.officeLocationIds, links.linked),
      rows: stockRows,
      characters,
      projects,
    }),
  ])
  const rows = notLinkedRows([...active, ...closed], new Set(typeIds), links.links)
  // The types the listed jobs take, so a job for a type that is not on the
  // bill still reads by name.
  const jobTypeIds = chain((r) => r.job.itemTypeIds, rows)
  const names = await getSdeTypeNames(uniq([project.productTypeId, ...typeIds, ...jobTypeIds, ...materialTypeIds]))
  const prices = { ...materialPrices, ...needPrices }
  const corporationName = corporationId == null ? null : corporationLabel(corpNames, corporationId)

  return (
    <ProjectView
      project={project}
      names={names}
      prices={prices}
      recipes={recipes}
      corporationName={corporationName}
      isOwner
      linked={links.linked}
      participants={participants}
      history={history}
      ownCharacterIds={map((c) => c.characterId, characters)}
      now={Date.now()}
      freelance={
        corporationId == null || corporationName == null
          ? null
          : { corporationName, access: access[corporationId] ?? { kind: 'pending' }, rows }
      }
      allocated={allocatedByType(stockRows.filter((r) => r.projectId === project.id))}
      stock={stock}
    />
  )
}

export default ProjectPage
