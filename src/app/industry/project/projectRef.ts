// The project that an address names: /industry/project/<id> or
// /industry/project/<slug> (slug.ts). An id needs no read. A slug is read on
// the service role and the answer kept in Next's data cache, so that a link
// with a slug is as fast as one with the id (the 500 ms rule); the owner's
// change of a slug drops the kept answer of the old slug and of the new one
// (actions.ts, setProjectSlug). This says only which project the address
// names: who can open it is access.ts's question, asked after.
//
// Every slug the project has had names it (industry_project_slug), not only
// its canonical one, so an old link keeps working; the page then sends the
// browser on to the canonical address. A visit at a slug stamps the slug's
// last use, at most once an hour (noteSlugUse).
import { unstable_cache } from 'next/cache'
import { cache } from 'react'

import { createServiceClient } from '@/utils/supabase/service'

import { isProjectId } from './load'
import { isSlug } from './slug'
import { SLUG_USE_INTERVAL_MS, useIsStale } from './slugList'
import { withFixedText } from './visitorCopy'

export const slugTag = (slug: string): string => `industry-project-slug:${slug}`

// Throws when the read fails, so that "the database did not answer" is never
// kept as "no such slug".
const fetchIdOfSlug = async (slug: string): Promise<string | null> => {
  const { data, error } = await createServiceClient()
    .from('industry_project_slug')
    .select('project_id')
    .eq('slug', slug)
    .maybeSingle<{ project_id: string }>()
  if (error) throw new Error(`[industry project] slug ${slug} was not read: ${error.message}`)
  return data?.project_id ?? null
}

const storedIdOfSlug = (slug: string): Promise<string | null> =>
  unstable_cache(
    withFixedText(() => fetchIdOfSlug(slug)),
    ['industry-project-slug', slug],
    { tags: [slugTag(slug)] }
  )()

// The id of the project that the address names, or null. Once for a request:
// the link preview and the page both ask.
export const resolveProjectId = cache(async (ref: string): Promise<string | null> => {
  if (isProjectId(ref)) return ref
  if (!isSlug(ref)) return null
  try {
    return await storedIdOfSlug(ref)
  } catch (error) {
    console.error((error as Error).message)
    return null
  }
})

// When this process last stamped each slug, so that a busy link costs one
// write an hour, not one a visit.
const stamped = new Map<string, number>()

// Stamp the slug as used now, unless it was stamped within the hour. Best
// effort, and meant for after() so the page does not wait for it.
export const noteSlugUse = async (slug: string): Promise<void> => {
  const now = Date.now()
  if (!useIsStale(stamped.get(slug), now)) return
  stamped.set(slug, now)
  const { error } = await createServiceClient()
    .from('industry_project_slug')
    .update({ last_used_at: new Date(now).toISOString() })
    .eq('slug', slug)
    .lt('last_used_at', new Date(now - SLUG_USE_INTERVAL_MS).toISOString())
  if (error) console.error(`[industry project] use of slug ${slug} was not stamped: ${error.message}`)
}
