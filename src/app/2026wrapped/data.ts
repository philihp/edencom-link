// Reads of the stored Posting Wrapped documents. Service role, so each is
// called only after ./gate.ts said the viewer may see what it returns.
import type { SupabaseClient } from '@supabase/supabase-js'
import { isNil, map, reject, uniq } from 'ramda'

import { createServiceClient } from '@/utils/supabase/service'
import type { WrappedIndexDoc, WrappedOwnerDoc, WrappedPosterDoc } from '@/wrapped/doc'

import { WRAPPED_YEAR } from './access'
import type { WrappedViewer } from './gate'

export type LoadedPage = { doc: WrappedPosterDoc; ownerDoc: WrappedOwnerDoc | null }

// One page. `withOwnerParts` is true for the page's owner and nobody else: the
// owner-only document is not selected otherwise, so a shared view cannot show
// it by mistake.
export const loadPage = async (slug: string, withOwnerParts: boolean): Promise<LoadedPage | null> => {
  const { data } = await createServiceClient()
    .from('wrapped_poster')
    .select(withOwnerParts ? 'doc, owner_doc' : 'doc')
    .eq('year', WRAPPED_YEAR)
    .eq('slug', slug)
    .maybeSingle<{ doc: WrappedPosterDoc; owner_doc?: WrappedOwnerDoc }>()
  return data ? { doc: data.doc, ownerDoc: withOwnerParts ? (data.owner_doc ?? null) : null } : null
}

export const loadIndex = async (): Promise<WrappedIndexDoc | null> => {
  const { data } = await createServiceClient()
    .from('wrapped_index')
    .select('doc')
    .eq('year', WRAPPED_YEAR)
    .maybeSingle<{ doc: WrappedIndexDoc }>()
  return data?.doc ?? null
}

// The pages this viewer can open, as slugs: their own, and every page whose
// owner's share reaches them. The board-wide page links a name only when its
// slug is in here, so it never sends anyone to a page they cannot open.
//
// `viewerClient` asks wrapped_share as the viewer, and RLS answers with the
// rows aimed at them (their own row, a corporation or alliance they are in,
// and fully public ones); those accounts' GICE numbers name the pages.
export const openableSlugs = async (
  viewer: WrappedViewer,
  viewerClient: SupabaseClient
): Promise<{ own: string | null; open: Set<string> }> => {
  const service = createServiceClient()

  const { data: shares } = await viewerClient
    .from('wrapped_share')
    .select('user_id')
    .eq('year', WRAPPED_YEAR)
    .returns<{ user_id: string }[]>()
  const sharers = uniq(map((s) => s.user_id, shares ?? []))

  const { data: accounts } = sharers.length
    ? await service
        .from('gice_account')
        .select('gice_id')
        .in('user_id', sharers)
        .returns<{ gice_id: number | string }[]>()
    : { data: [] }
  const memberIds = uniq(reject(isNil, [viewer.memberId, ...map((a) => Number(a.gice_id), accounts ?? [])]))
  if (memberIds.length === 0) return { own: null, open: new Set() }

  const { data: pages } = await service
    .from('wrapped_poster')
    .select('slug, forum_member_id')
    .eq('year', WRAPPED_YEAR)
    .in('forum_member_id', memberIds)
    .returns<{ slug: string; forum_member_id: number | string }[]>()

  const rows = pages ?? []
  return {
    own: rows.find((p) => Number(p.forum_member_id) === viewer.memberId)?.slug ?? null,
    open: new Set(map((p) => p.slug, rows)),
  }
}
