import { NextRequest } from 'next/server'

import { summaryCardResponse } from '../../../summaryCard'
import { loadWrappedCard } from './loadCard'

// A Posting Wrapped page's link-preview image. The page's og:image points
// here. It answers only what a signed-out visitor could open: a fully public
// page, or one a signed ?share= link opens. Anything else is a 404.
export async function GET(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const share = new URL(request.url).searchParams.get('share') ?? undefined
  const card = await loadWrappedCard(slug, share)
  if (!card) return new Response('Not found', { status: 404 })
  return summaryCardResponse(card)
}
