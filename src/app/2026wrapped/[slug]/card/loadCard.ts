import { cache } from 'react'

import { createServiceClient } from '@/utils/supabase/service'

import { metaColor } from '../../../ship/[itemId]/card/cardModel'
import type { SummaryCard } from '../../../summaryCard'
import { pageShareAccess, resolvePage } from '../../access'
import { loadPage } from '../../data'
import { posterGate } from '../../gate'

// The link-preview card for one Posting Wrapped page: the poster's name and
// three counts.
//
// The reader is a chat client fetching a preview, which carries no session. So
// only a page its owner made fully public, or one a signed ?share= link opens,
// gets a card; a page shared with a corporation or alliance, or not shared at
// all, gets none — and the card says nothing the page's shared half does not.
export type WrappedCard = SummaryCard & { description: string }

const num = (n: number): string => n.toLocaleString('en-US')

export const loadWrappedCard = cache(async (slug: string, share?: string): Promise<WrappedCard | null> => {
  const page = await resolvePage(slug)
  if (!page) return null
  // No viewer, so the viewer's client is never asked; the service client
  // stands in for the parameter.
  const gate = posterGate(null, page, await pageShareAccess(page, null, createServiceClient(), share))
  if (gate.kind !== 'show') return null

  const loaded = await loadPage(slug, false)
  if (!loaded) return null
  const { doc } = loaded
  return {
    title: `${doc.name}: Posting Wrapped 2026`,
    subtitle: 'Goonfleet forum',
    color: metaColor(null),
    picture: null,
    pictureLabel: 'Wrapped',
    owner: null,
    stacks: [],
    emptyText: `${num(doc.written.words)} words, ${num(doc.written.vocabulary)} different`,
    countText: null,
    figure: { label: 'Posts in 2026', text: num(doc.posts) },
    description: `${doc.name} made ${num(doc.posts)} posts in 2026: ${num(doc.written.words)} words, ${num(doc.written.vocabulary)} of them different.`,
  }
})
