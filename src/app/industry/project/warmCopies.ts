// After a freelance pull: make the stored copies of the corporation's open
// projects again (visitorCopy.ts), so that the first visitor after the pull
// gets a fast page with what the pull brought.
//
// It opens the page of each project, as a visitor who is not signed in does:
// a visit that finds an old copy makes it again after the answer is sent.
// That is the one way to make a copy again that does not depend on what a
// step of a workflow can reach of Next's data cache.
//
// Best effort: a page that was not opened is logged, and the next visitor
// makes the copy again by their own visit.
import { map } from 'ramda'

import { siteOrigin } from '@/utils/siteUrl'
import { createServiceClient } from '@/utils/supabase/service'

import { projectPath } from './slug'
import { WARM_VISIT_HEADER } from './slugList'

const VISIT_LIMIT_MS = 15_000

type OpenProject = { id: string; slug: string | null }

const openProjects = async (corporationId: number): Promise<OpenProject[]> => {
  const { data, error } = await createServiceClient()
    .from('industry_project')
    .select('id, slug')
    .eq('corporation_id', corporationId)
    .eq('status', 'open')
    .returns<OpenProject[]>()
  if (error) console.error(`[industry project] open projects of ${corporationId} failed: ${error.message}`)
  return data ?? []
}

// The whole answer is read: the copy is made after the page is sent, in the
// same call of the function.
// At the canonical address, so that no visit is a redirect.
const visit = (origin: string) => (project: OpenProject) =>
  fetch(`${origin}${projectPath(project)}`, {
    signal: AbortSignal.timeout(VISIT_LIMIT_MS),
    headers: { [WARM_VISIT_HEADER]: '1' },
  })
    .then((response) => response.arrayBuffer())
    .then(() => undefined)
    .catch((error: Error) => {
      console.error(`[industry project] the page of ${project.id} was not opened: ${error.message}`)
    })

export const warmVisitorCopies = async (corporationId: number): Promise<void> => {
  const origin = siteOrigin()
  if (!origin) return
  await Promise.all(map(visit(origin), await openProjects(corporationId)))
}
