import { cache } from 'react'
import { map } from 'ramda'

import { getSdeTypeNames } from '@/sdeTypes'

import { metaColor } from '../../../../ship/[itemId]/card/cardModel'
import type { SummaryCard } from '../../../../summaryCard'
import { openProjectSignedOut } from '../../access'
import { deliveredByType, type LinkedJob } from '../../freelance'
import { loadJitaSplit, type Project } from '../../load'
import { loadSharedCorporationName, loadSharedProgress } from '../../loadShared'
import { projectPath } from '../../slug'
import { inHandByType } from '../../stock'
import { readVisitorCopy } from '../../visitorCopy'
import { buildText, cardNeeds, componentBars, componentsText, deliveredPercent, projectDescription } from './cardModel'

// Everything the link-preview card says about a project, for a visitor who is
// not signed in: a chat client that fetches a preview. So only a public
// project, or one that this signed ?share= link opens, gets a card; a project
// shared with a corporation or an alliance, or with nobody, gets none.
// `path` is the project page's canonical address (slug.ts).
export type ProjectCard = SummaryCard & { description: string; path: string }

const renderOf = (typeId: number): string => `https://images.evetech.net/types/${typeId}/render?size=256`

type CardSource = {
  project: Project
  linked: LinkedJob[]
  allocated: Record<number, number>
  prices: Record<number, number>
  names: Record<number, string>
  corporationName: string | null
}

const cardOf = ({ project, linked, allocated, prices, names, corporationName }: CardSource): ProjectCard => {
  const needs = cardNeeds(project.needs, inHandByType(deliveredByType(linked), allocated), prices)
  const productName = names[project.productTypeId] ?? `#${project.productTypeId}`
  return {
    title: project.name,
    subtitle: buildText(productName, corporationName),
    color: metaColor(null),
    picture: { url: renderOf(project.productTypeId), round: false },
    pictureLabel: productName,
    owner: null,
    stacks: [],
    bars: componentBars(needs),
    emptyText: 'No components',
    countText: componentsText(needs),
    figure: { label: 'Delivered', text: deliveredPercent(needs) },
    description: projectDescription(productName, corporationName, needs),
    path: projectPath(project),
  }
}

// A project that everybody can open has a stored copy (visitorCopy.ts), and
// the card is drawn from it with no read of the database. generateViewport
// holds the first byte of the page until this answers, so it must be fast.
// Else (a signed link, or no copy) the card is read from the database.
export const loadProjectCard = cache(async (projectId: string, share?: string): Promise<ProjectCard | null> => {
  const copy = await readVisitorCopy(projectId)
  if (copy) return cardOf(copy)
  const opened = await openProjectSignedOut(projectId, share)
  if (!opened) return null
  const { project } = opened
  const [{ linked, allocated }, prices, names, corporationName] = await Promise.all([
    loadSharedProgress(project),
    loadJitaSplit(map((n) => n.typeId, project.needs)),
    getSdeTypeNames([project.productTypeId]),
    loadSharedCorporationName(project.corporationId),
  ])
  return cardOf({ project, linked, allocated, prices, names, corporationName })
})
