import { NextRequest } from 'next/server'

import { summaryCardResponse } from '../../../../summaryCard'
import { resolveProjectId } from '../../projectRef'
import { loadProjectCard } from './loadCard'

// A project's link-preview image, at its id or its slug. The page's og:image points here. It answers
// only what a visitor who is not signed in can open: a public project, or one
// that a signed ?share= link opens. Anything else is a 404.
export async function GET(request: NextRequest, { params }: { params: Promise<{ projectId: string }> }) {
  const { projectId: ref } = await params
  const share = new URL(request.url).searchParams.get('share') ?? undefined
  const projectId = await resolveProjectId(ref)
  const card = projectId == null ? null : await loadProjectCard(projectId, share)
  if (!card) return new Response('Not found', { status: 404 })
  return summaryCardResponse(card)
}
