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

const VISIT_LIMIT_MS = 15_000

const openProjectIds = async (corporationId: number): Promise<string[]> => {
  const { data, error } = await createServiceClient()
    .from('industry_project')
    .select('id')
    .eq('corporation_id', corporationId)
    .eq('status', 'open')
    .returns<Array<{ id: string }>>()
  if (error) console.error(`[industry project] open projects of ${corporationId} failed: ${error.message}`)
  return map((r) => r.id, data ?? [])
}

// The whole answer is read: the copy is made after the page is sent, in the
// same call of the function.
const visit = (origin: string) => (projectId: string) =>
  fetch(`${origin}/industry/project/${projectId}`, { signal: AbortSignal.timeout(VISIT_LIMIT_MS) })
    .then((response) => response.arrayBuffer())
    .then(() => undefined)
    .catch((error: Error) => {
      console.error(`[industry project] the page of ${projectId} was not opened: ${error.message}`)
    })

export const warmVisitorCopies = async (corporationId: number): Promise<void> => {
  const origin = siteOrigin()
  if (!origin) return
  await Promise.all(map(visit(origin), await openProjectIds(corporationId)))
}
