import { cache } from 'react'
import { map } from 'ramda'

import { getSdeTypeNames } from '@/sdeTypes'
import { createServiceClient } from '@/utils/supabase/service'

import { metaColor } from '../../../../ship/[itemId]/card/cardModel'
import type { SummaryCard } from '../../../../summaryCard'
import { openProjectSignedOut } from '../../access'
import { deliveredByType } from '../../freelance'
import { corporationLabel, corporationNames, loadJitaSplit } from '../../load'
import { loadSharedProgress } from '../../loadShared'
import { inHandByType } from '../../stock'
import { buildText, cardNeeds, componentBars, componentsText, deliveredPercent, projectDescription } from './cardModel'

// Everything the link-preview card says about a project, for a visitor who is
// not signed in: a chat client that fetches a preview. So only a public
// project, or one that this signed ?share= link opens, gets a card; a project
// shared with a corporation or an alliance, or with nobody, gets none.
export type ProjectCard = SummaryCard & { description: string }

const renderOf = (typeId: number): string => `https://images.evetech.net/types/${typeId}/render?size=256`

export const loadProjectCard = cache(async (projectId: string, share?: string): Promise<ProjectCard | null> => {
  const opened = await openProjectSignedOut(projectId, share)
  if (!opened) return null
  const { project } = opened
  const [{ linked, allocated }, prices, names, corpNames] = await Promise.all([
    loadSharedProgress(project),
    loadJitaSplit(map((n) => n.typeId, project.needs)),
    getSdeTypeNames([project.productTypeId]),
    corporationNames(createServiceClient(), project.corporationId == null ? [] : [project.corporationId]),
  ])
  const needs = cardNeeds(project.needs, inHandByType(deliveredByType(linked), allocated), prices)
  const productName = names[project.productTypeId] ?? `#${project.productTypeId}`
  const corporationName = project.corporationId == null ? null : corporationLabel(corpNames, project.corporationId)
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
  }
})
