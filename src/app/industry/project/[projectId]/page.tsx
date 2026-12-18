import type { Metadata, Viewport } from 'next'
import { headers } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import { after } from 'next/server'
import { chain, map, uniq } from 'ramda'
import { Suspense, type ComponentProps } from 'react'

import { getSdeTypeNames } from '@/sdeTypes'
import { createClient } from '@/utils/supabase/server'

import { establishedUser } from '../../../account/lib/establishedUser'
import { requestOrigin, shareCardMetadata, shareQuery } from '../../../shareCardMetadata'
import { ShareUrlCleanup } from '../../../shareUrlCleanup'
import { CARD_HEIGHT, CARD_WIDTH } from '../../../ship/[itemId]/card/cardModel'
import { openProject, readProject } from '../access'
import { deliveredByType, notLinkedRows } from '../freelance'
import {
  corporationLabel,
  corporationNames,
  loadActiveFreelanceJobs,
  loadClosedFreelanceJobs,
  loadFreelanceAccess,
  loadOwnCharacters,
  loadOwnProjects,
  loadParticipants,
  loadProgressHistory,
  loadProjectLinks,
  loadProjectSlugs,
  type Project,
} from '../load'
import { claimantMarks, ownRows } from '../claimants'
import { loadProjectCalls } from '../loadCalls'
import { foldParticipants, loadOwnParticipants } from '../loadClaimants'
import { billTypes, loadPrices, loadPricesAndNames } from '../loadPrices'
import { loadSharedProject } from '../loadShared'
import { loadOwnStock, loadStockView, type StockView } from '../loadStock'
import { loadThanksView } from '../loadThanks'
import { fetchProjectShareDialogData } from '../shareData'
import { noteSlugUse, resolveProjectId } from '../projectRef'
import { isSlug, projectPath } from '../slug'
import { WARM_VISIT_HEADER } from '../slugList'
import { allocatedByType } from '../stock'
import { readVisitorCopy, type VisitorCopy } from '../visitorCopy'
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
// A visitor to a project that everybody can open gets the stored copy
// (visitorCopy.ts), with no read of the project from the database: a page
// that people open from a link must show in under 500 ms. So this page does
// not set `dynamic = 'force-dynamic'`, which turns Next's data cache off; it
// is made for each request all the same, since it reads the session cookie.
//
// What the link preview and the page both read is read once for a request
// (React cache, in visitorCopy.ts, access.ts and loadShared.ts). The stock
// panel is the one slow read of the owner's page (a walk of the hangars), so
// it is in a Suspense boundary and the rest of the page does not wait for it.

type ProjectParams = {
  params: Promise<{ projectId: string }>
  searchParams: Promise<{ share?: string }>
}

// The address may name the project by its id or by its slug (projectRef.ts).
// When the project has a slug, that address is the canonical one: an address
// with the id sends the browser on to it (a temporary redirect, 307, so the
// id stays an address that works if the slug changes), and the page names it
// in its canonical link.
const withShare = (path: string, share: string | undefined): string =>
  share ? `${path}?${shareQuery({ share })}` : path

const toCanonical = (ref: string, project: { id: string; slug: string | null }, share: string | undefined): void => {
  if (project.slug != null && ref !== project.slug) redirect(withShare(projectPath(project), share))
}

// The link preview that a chat client unfurls, only for a project that a
// visitor who is not signed in can open (./card/loadCard.ts). The title of
// any other project says nothing about it.
export const generateMetadata = async ({ params, searchParams }: ProjectParams): Promise<Metadata> => {
  const { projectId: ref } = await params
  const { share } = await searchParams
  const projectId = await resolveProjectId(ref)
  const card = projectId == null ? null : await loadProjectCard(projectId, share)
  if (!card) return { title: 'Project' }
  const metadata = await shareCardMetadata({
    title: card.title,
    typeName: card.title,
    description: card.description,
    imagePath: withShare(`${card.path}/card`, share),
    width: CARD_WIDTH,
    height: CARD_HEIGHT,
  })
  return { ...metadata, alternates: { canonical: `${await requestOrigin()}${card.path}` } }
}

export const generateViewport = async ({ params, searchParams }: ProjectParams): Promise<Viewport> => {
  const { projectId: ref } = await params
  const { share } = await searchParams
  const projectId = await resolveProjectId(ref)
  const card = projectId == null ? null : await loadProjectCard(projectId, share)
  return card ? { themeColor: card.color } : {}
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

// What a visitor's page shows: the project, its needs, its jobs and its
// contributors. From the stored copy, or from the database.
type VisitorData = Pick<
  ComponentProps<typeof ProjectView>,
  | 'project'
  | 'names'
  | 'prices'
  | 'recipes'
  | 'corporationName'
  | 'linked'
  | 'participants'
  | 'history'
  | 'allocated'
  | 'calls'
>

// Field by field, so that the owner's account id in the copy never goes to
// the page.
const dataOfCopy = (copy: VisitorCopy): VisitorData => ({
  project: copy.project,
  names: copy.names,
  prices: copy.prices,
  recipes: copy.recipes,
  corporationName: copy.corporationName,
  linked: copy.linked,
  participants: copy.participants,
  history: copy.history,
  allocated: copy.allocated,
  calls: copy.calls,
})

type VisitorPageProps = {
  data: VisitorData
  signedIn: boolean
  ownCharacterIds: number[]
  cleanUrl: boolean
}

// A signed-in visitor sees their own characters below their row; that is the
// one read of a visit to a stored copy, and only for a viewer with characters.
const VisitorPage = async ({ data, signedIn, ownCharacterIds, cleanUrl }: VisitorPageProps) => (
  <>
    {cleanUrl && <ShareUrlCleanup />}
    <ProjectView
      {...data}
      isOwner={false}
      signedIn={signedIn}
      ownCharacterIds={ownCharacterIds}
      ownParticipants={await loadOwnParticipants(
        map((l) => l.job.jobId, data.linked),
        ownCharacterIds
      )}
      now={Date.now()}
      freelance={null}
      stockPanel={null}
      share={null}
      thanks={null}
    />
  </>
)

const ProjectPage = async ({ params, searchParams }: ProjectParams) => {
  const { projectId: ref } = await params
  const { share: shareParam } = await searchParams
  const projectId = await resolveProjectId(ref)
  if (projectId == null) notFound()
  // A person came in at this slug: stamp it as used, after the answer. The
  // visits that make the stored copy again (warmCopies.ts) are no person.
  if (isSlug(ref) && !(await headers()).has(WARM_VISIT_HEADER)) after(() => noteSlugUse(ref))
  const supabase = await createClient()
  const user = await establishedUser(supabase)

  // The stored copy of a project that everybody can open. A visitor who is
  // not signed in needs no read of the database at all; for a signed-in
  // viewer, one read tells if the project is theirs.
  const copyRead = readVisitorCopy(projectId)
  const isOwner = user != null && (await readProject(projectId))?.userId === user.id
  // The viewer's characters mark their own row in the contributors.
  const ownCharacters = isOwner || !user ? null : startNow(loadOwnCharacters(supabase))
  const ownCharacterIds = async (): Promise<number[]> => map((c) => c.characterId, (await ownCharacters) ?? [])

  if (!isOwner) {
    const copy = await copyRead
    if (copy) {
      toCanonical(ref, copy.project, shareParam)
      return (
        <VisitorPage
          data={dataOfCopy(copy)}
          signedIn={user != null}
          ownCharacterIds={await ownCharacterIds()}
          cleanUrl={Boolean(shareParam)}
        />
      )
    }
  }

  const opened = await openProject(projectId, user, supabase, shareParam)
  if (!opened) {
    notFound()
  }
  const { project } = opened
  toCanonical(ref, project, shareParam)
  const { typeIds } = billTypes(project)
  const corporationId = project.corporationId

  // A visitor to a project that not everybody can open, or with no copy.
  if (opened.access !== 'owner' || !user) {
    const [shared, { priced, names }, characterIds] = await Promise.all([
      loadSharedProject(project),
      loadPricesAndNames(project),
      ownCharacterIds(),
    ])
    return (
      <VisitorPage
        data={{
          project,
          names,
          prices: priced.prices,
          recipes: priced.recipes,
          corporationName: shared.corporationName,
          linked: shared.linked,
          participants: shared.participants,
          history: shared.history,
          allocated: shared.allocated,
          calls: shared.calls,
        }}
        signedIn={user != null}
        ownCharacterIds={characterIds}
        cleanUrl={Boolean(shareParam)}
      />
    )
  }

  const [priced, corpNames, active, closed, access, links, characters, stockRows, projects, share, slugs] =
    await Promise.all([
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
      loadProjectSlugs(supabase, project.id),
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
  // The copy is awaited here too: after a change by the owner there is none,
  // and this render, which follows the change, makes it for the next visitor.
  const [{ raw, folded }, history, thanks, names, calls] = await Promise.all([
    loadParticipants(supabase, linkedJobIds).then(async (found) => ({
      raw: found,
      folded: await foldParticipants(supabase, found),
    })),
    loadProgressHistory(supabase, linkedJobIds),
    loadThanksView(supabase, user.id, project, characters),
    typeNames,
    loadProjectCalls(project.id),
    copyRead,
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
      slugs={slugs}
      linked={links.linked}
      participants={folded.participants}
      calls={calls}
      history={history}
      ownCharacterIds={map((c) => c.characterId, characters)}
      ownParticipants={ownRows(raw, new Set(map((c) => c.characterId, characters)))}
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
      thanks={{ ...thanks, marks: claimantMarks(thanks.marks, folded.claimants) }}
    />
  )
}

export default ProjectPage
