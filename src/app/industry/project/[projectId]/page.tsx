import type { Metadata, Viewport } from 'next'
import { notFound } from 'next/navigation'
import { chain, map, uniq } from 'ramda'
import { Suspense } from 'react'

import { getSdeTypeNames } from '@/sdeTypes'
import { createClient } from '@/utils/supabase/server'

import { establishedUser } from '../../../account/lib/establishedUser'
import { shareCardMetadata, shareQuery } from '../../../shareCardMetadata'
import { ShareUrlCleanup } from '../../../shareUrlCleanup'
import { CARD_HEIGHT, CARD_WIDTH } from '../../../ship/[itemId]/card/cardModel'
import { openProject } from '../access'
import { deliveredByType, notLinkedRows } from '../freelance'
import {
  corporationLabel,
  corporationNames,
  loadActiveFreelanceJobs,
  loadClosedFreelanceJobs,
  loadFreelanceAccess,
  loadJitaSplit,
  loadOwnCharacters,
  loadOwnProjects,
  loadParticipants,
  loadProgressHistory,
  loadProjectLinks,
  loadRecipes,
  type Project,
  withPilotCorporations,
} from '../load'
import { loadSharedProject } from '../loadShared'
import { loadOwnStock, loadStockView, type StockView } from '../loadStock'
import { loadThanksView } from '../loadThanks'
import { fetchProjectShareDialogData } from '../shareData'
import { allocatedByType } from '../stock'
import { loadProjectCard } from './card/loadCard'
import { ProjectView } from './projectView'
import { StockPanel, StockPanelFallback } from './stockPanel'

// /industry/project/[projectId] — one group build (docs/industry-project/
// design.md sections 8 and 10). A project is public by default (the owner's
// rule, 2026-12-07): anyone with the link sees the project, its needs, its
// jobs and its contributors, signed in or not, until the owner narrows the
// audience or stops the sharing (access.ts). A project that the visitor
// cannot open is a 404, the same as an id that is no project.
//
// The owner's page loads more, on the owner's own session: the stock that the
// project holds with the place of each stack, the corporation's other
// freelance jobs and what the last pulls say about our access, the share
// dialog, and the state of the thank-you mail. A visitor's page is read on
// the service role for this one project (loadShared.ts).
//
// What the link preview and the page both read (the project, its share row,
// its jobs, the units in hand) is read once for a request (React cache, in
// access.ts and loadShared.ts). The stock panel is the one slow read of the
// page (a walk of the hangars), so it is in a Suspense boundary and the rest
// of the page does not wait for it.
export const dynamic = 'force-dynamic'

type ProjectParams = {
  params: Promise<{ projectId: string }>
  searchParams: Promise<{ share?: string }>
}

const pathOf = (projectId: string): string => `/industry/project/${projectId}`

// The link preview that a chat client unfurls, only for a project that a
// visitor who is not signed in can open (./card/loadCard.ts). The title of
// any other project says nothing about it.
export const generateMetadata = async ({ params, searchParams }: ProjectParams): Promise<Metadata> => {
  const { projectId } = await params
  const { share } = await searchParams
  const card = await loadProjectCard(projectId, share)
  if (!card) return { title: 'Project' }
  return shareCardMetadata({
    title: card.title,
    typeName: card.title,
    description: card.description,
    imagePath: `${pathOf(projectId)}/card${share ? `?${shareQuery({ share })}` : ''}`,
    width: CARD_WIDTH,
    height: CARD_HEIGHT,
  })
}

export const generateViewport = async ({ params, searchParams }: ProjectParams): Promise<Viewport> => {
  const { projectId } = await params
  const { share } = await searchParams
  const card = await loadProjectCard(projectId, share)
  return card ? { themeColor: card.color } : {}
}

// The type ids of the bill, and of the components that pilots build.
const billTypes = (project: Project) => ({
  typeIds: map((n) => n.typeId, project.needs),
  builtTypeIds: map(
    (n) => n.typeId,
    project.needs.filter((n) => n.buildable)
  ),
})

// Today's Jita split of every need and of every input of a component, with
// the recipes (the raw materials). Public data, the same for every viewer.
const loadPrices = async (project: Project) => {
  const { typeIds, builtTypeIds } = billTypes(project)
  const [needPrices, recipes] = await Promise.all([loadJitaSplit(typeIds), loadRecipes(builtTypeIds)])
  const materialTypeIds = uniq(chain((r) => map((m) => m.typeId, r.materials), Object.values(recipes)))
  const materialPrices = await loadJitaSplit(materialTypeIds)
  return { recipes, materialTypeIds, prices: { ...materialPrices, ...needPrices } }
}

// The prices, with the names of every type that a visitor's page shows. The
// names need the recipes only, so they are read with the prices and not
// after everything else.
const loadPricesAndNames = async (project: Project) => {
  const priced = await loadPrices(project)
  const names = await getSdeTypeNames(
    uniq([project.productTypeId, ...billTypes(project).typeIds, ...priced.materialTypeIds])
  )
  return { priced, names }
}

type StockSectionProps = {
  project: Project
  // The read is started by the page, so that it runs with the other reads.
  stock: Promise<StockView>
  names: Promise<Record<number, string>>
}

// The owner's stock panel, when its read is done.
const StockSection = async ({ project, stock, names }: StockSectionProps) => {
  const [view, typeNames] = await Promise.all([stock, names])
  return (
    <StockPanel
      projectId={project.id}
      open={project.status === 'open'}
      hasCorporation={project.corporationId != null}
      stock={view}
      names={typeNames}
    />
  )
}

// A read that is started now and awaited later, in a component that renders
// after this function returns. The empty handler keeps a failure from being
// an unhandled rejection in the time between; the later await still gets it.
const startNow = <T,>(read: Promise<T>): Promise<T> => {
  read.catch(() => undefined)
  return read
}

const ProjectPage = async ({ params, searchParams }: ProjectParams) => {
  const { projectId } = await params
  const { share: shareParam } = await searchParams
  const supabase = await createClient()
  const user = await establishedUser(supabase)

  const opened = await openProject(projectId, user, supabase, shareParam)
  if (!opened) {
    notFound()
  }
  const { project } = opened
  const { typeIds } = billTypes(project)
  const corporationId = project.corporationId

  // A visitor: the project, its needs, its jobs and its contributors.
  if (opened.access !== 'owner' || !user) {
    const [shared, { priced, names }, characters] = await Promise.all([
      loadSharedProject(project),
      loadPricesAndNames(project),
      user ? loadOwnCharacters(supabase) : [],
    ])
    return (
      <>
        {shareParam && <ShareUrlCleanup />}
        <ProjectView
          project={project}
          names={names}
          prices={priced.prices}
          recipes={priced.recipes}
          corporationName={shared.corporationName}
          isOwner={false}
          signedIn={user != null}
          linked={shared.linked}
          participants={shared.participants}
          history={shared.history}
          ownCharacterIds={map((c) => c.characterId, characters)}
          now={Date.now()}
          freelance={null}
          allocated={shared.allocated}
          stockPanel={null}
          share={null}
          thanks={null}
        />
      </>
    )
  }

  const [priced, corpNames, active, closed, access, links, characters, stockRows, projects, share] = await Promise.all([
    loadPrices(project),
    corporationNames(supabase, corporationId == null ? [] : [corporationId]),
    corporationId == null ? [] : loadActiveFreelanceJobs(supabase, corporationId),
    corporationId == null ? [] : loadClosedFreelanceJobs(supabase, corporationId, typeIds),
    loadFreelanceAccess(supabase, user.id, corporationId == null ? [] : [corporationId]),
    loadProjectLinks(supabase, user.id, project.id),
    loadOwnCharacters(supabase),
    loadOwnStock(supabase),
    loadOwnProjects(supabase, user.id),
    fetchProjectShareDialogData(supabase, project.id),
  ])
  const linkedJobIds = map((l) => l.job.jobId, links.linked)
  const rows = notLinkedRows([...active, ...closed], new Set(typeIds), links.links)
  // The types the listed jobs take, so a job for a type that is not on the
  // bill still reads by name.
  const jobTypeIds = chain((r) => r.job.itemTypeIds, rows)
  const typeNames = startNow(
    getSdeTypeNames(uniq([project.productTypeId, ...typeIds, ...jobTypeIds, ...priced.materialTypeIds]))
  )
  const stock = startNow(
    loadStockView(supabase, {
      project,
      delivered: deliveredByType(links.linked),
      officeLocationIds: chain((l) => l.job.officeLocationIds, links.linked),
      rows: stockRows,
      characters,
      projects,
    })
  )
  const [participants, history, thanks, names] = await Promise.all([
    loadParticipants(supabase, linkedJobIds).then((found) => withPilotCorporations(supabase, found)),
    loadProgressHistory(supabase, linkedJobIds),
    loadThanksView(supabase, user.id, project, characters),
    typeNames,
  ])
  const corporationName = corporationId == null ? null : corporationLabel(corpNames, corporationId)

  return (
    <ProjectView
      project={project}
      names={names}
      prices={priced.prices}
      recipes={priced.recipes}
      corporationName={corporationName}
      isOwner
      signedIn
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
      stockPanel={
        <Suspense fallback={<StockPanelFallback />}>
          <StockSection project={project} stock={stock} names={typeNames} />
        </Suspense>
      }
      share={share}
      thanks={thanks}
    />
  )
}

export default ProjectPage
