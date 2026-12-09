// The project that an address names: /industry/project/<id> or
// /industry/project/<slug> (slug.ts). An id needs no read. A slug is read on
// the service role and the answer kept in Next's data cache, so that a link
// with a slug is as fast as one with the id (the 500 ms rule); the owner's
// change of a slug drops the kept answer of the old slug and of the new one
// (actions.ts, setProjectSlug). This says only which project the address
// names: who can open it is access.ts's question, asked after.
import { unstable_cache } from 'next/cache'
import { cache } from 'react'

import { createServiceClient } from '@/utils/supabase/service'

import { isProjectId } from './load'
import { isSlug } from './slug'
import { withFixedText } from './visitorCopy'

export const slugTag = (slug: string): string => `industry-project-slug:${slug}`

// Throws when the read fails, so that "the database did not answer" is never
// kept as "no such slug".
const fetchIdOfSlug = async (slug: string): Promise<string | null> => {
  const { data, error } = await createServiceClient()
    .from('industry_project')
    .select('id')
    .eq('slug', slug)
    .maybeSingle<{ id: string }>()
  if (error) throw new Error(`[industry project] slug ${slug} was not read: ${error.message}`)
  return data?.id ?? null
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
