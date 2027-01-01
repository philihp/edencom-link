// Who is looking at a Posting Wrapped page, whose page the URL names, and what
// the share ladder says — the facts ./gate.ts decides on.
//
// wrapped_poster and wrapped_index are service-role only (RLS on, no policy),
// so every read of them is through the service role and authorization is this
// module's job, as it is for /bpos and /corpses. Ownership is the GICE number:
// gice_account.gice_id is the forum account id (docs/gice-auth.md), and
// wrapped_poster.forum_member_id is the archive's member number for the poster.
import type { SupabaseClient } from '@supabase/supabase-js'
import { cache } from 'react'

import { createClient } from '@/utils/supabase/server'
import { createServiceClient } from '@/utils/supabase/service'

import { establishedUser } from '../account/lib/establishedUser'
import { shareAccess, type ShareAccess, type ShareRow } from '../shareLadder'

import type { WrappedSubject, WrappedViewer } from './gate'

export const WRAPPED_YEAR = 2026
export const WRAPPED_PATH = '/2026wrapped'

// The viewer, with the forum member number their account's GICE link carries.
// The number is read on their own cookie client: RLS on gice_account returns a
// caller nothing but their own row. Cached per request.
export const resolveViewer = cache(async (): Promise<{ viewer: WrappedViewer | null; supabase: SupabaseClient }> => {
  const supabase = await createClient()
  const user = await establishedUser(supabase)
  if (!user) return { viewer: null, supabase }

  const { data } = await supabase.from('gice_account').select('gice_id').maybeSingle<{ gice_id: number | string }>()
  const memberId = data == null ? null : Number(data.gice_id)
  return {
    viewer: {
      userId: user.id,
      memberId: memberId != null && Number.isInteger(memberId) && memberId > 0 ? memberId : null,
    },
    supabase,
  }
})

export type WrappedPage = WrappedSubject & { slug: string; name: string; place: number; posts: number }

// Slug → the page and the account that owns it, or null. Cached per request:
// the page's body, metadata and viewport all ask.
export const resolvePage = cache(async (slug: string): Promise<WrappedPage | null> => {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return null
  const service = createServiceClient()

  const { data: row } = await service
    .from('wrapped_poster')
    .select('forum_member_id, name, place, posts')
    .eq('year', WRAPPED_YEAR)
    .eq('slug', slug)
    .maybeSingle<{ forum_member_id: number | string; name: string; place: number; posts: number }>()
  if (!row) return null

  const { data: owner } = await service
    .from('gice_account')
    .select('user_id')
    .eq('gice_id', row.forum_member_id)
    .maybeSingle<{ user_id: string }>()

  return {
    slug,
    memberId: Number(row.forum_member_id),
    ownerUserId: owner?.user_id ?? null,
    name: row.name,
    place: row.place,
    posts: row.posts,
  }
})

// The share ladder for one page: fully public, a signed ?share= link, then the
// audience arrays — the same walk /bpos and /corpses make (../shareLadder.ts).
// A page whose member has no account here has no owner, so no share of any
// account can open it.
export const pageShareAccess = async (
  page: WrappedPage,
  viewer: WrappedViewer | null,
  // The viewer's own cookie-session client: the audience check runs as them,
  // so membership is Postgres's share_audience_matches.
  viewerClient: SupabaseClient,
  shareParam: string | undefined
): Promise<ShareAccess | null> => {
  const ownerUserId = page.ownerUserId
  if (ownerUserId == null) return null

  const { data: share } = await createServiceClient()
    .from('wrapped_share')
    .select('id, corporation_ids, alliance_ids, secret')
    .eq('user_id', ownerUserId)
    .eq('year', WRAPPED_YEAR)
    .maybeSingle<ShareRow>()

  return shareAccess(share, viewer ? { id: viewer.userId } : null, shareParam, async () => {
    const { data } = await viewerClient
      .from('wrapped_share')
      .select('id')
      .eq('user_id', ownerUserId)
      .eq('year', WRAPPED_YEAR)
      .maybeSingle<{ id: string }>()
    return data != null
  })
}
