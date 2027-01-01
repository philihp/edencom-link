'use server'

import { revalidatePath } from 'next/cache'
import { filter, isNil, map, reject, uniq } from 'ramda'

import { mintShareSecret, signShare, tokenSalt } from '@/shareToken'
import { createClient } from '@/utils/supabase/server'

import type { SaveShareInput, SaveShareResult } from '../asset/shareActions'

import { WRAPPED_PATH, WRAPPED_YEAR } from './access'

// Create/update/revoke the caller's Posting Wrapped share — the writer behind
// the share dialog on /2026wrapped/<slug>, mirroring the corpse collection's
// actions over the one (user_id, year) wrapped_share row. Cookie-session
// client, never the service role: the table's own policy pins user_id to the
// caller. The row names the caller's ACCOUNT; which page it opens is decided
// on read, by their GICE number (./access.ts), so nothing here can share
// somebody else's page.

const idsIn = <T>(rows: readonly T[], pick: (row: T) => number | string | null): number[] =>
  uniq(map(Number, reject(isNil, map(pick, rows))))

// The affiliations a share may be aimed at. Requested ids are filtered against
// these so a hand-rolled request can't aim a share at a corporation the caller
// has no character in.
const ownAudiences = async (supabase: Awaited<ReturnType<typeof createClient>>) => {
  const { data: regs } = await supabase.from('registration').select('id, corporation_id')
  const corpIds = idsIn((regs ?? []) as Array<{ corporation_id: number | string | null }>, (r) => r.corporation_id)
  const { data: corps } = corpIds.length
    ? await supabase.from('corporation').select('corporation_id, alliance_id').in('corporation_id', corpIds)
    : { data: [] }
  const allianceIds = idsIn((corps ?? []) as Array<{ alliance_id: number | string | null }>, (c) => c.alliance_id)
  return { ownCorpIds: new Set(corpIds), ownAllianceIds: new Set(allianceIds) }
}

export const saveWrappedShare = async (slug: string, input: SaveShareInput): Promise<SaveShareResult> => {
  const supabase = await createClient()

  const { data: auth, error: userError } = await supabase.auth.getUser()
  if (userError || !auth?.user) return { error: 'Not signed in' }

  const owned = await ownAudiences(supabase)

  const corporationIds = input.isPublic
    ? []
    : filter((id: number) => owned.ownCorpIds.has(id), uniq(map(Number, input.corporationIds)))
  const allianceIds = input.isPublic
    ? []
    : filter((id: number) => owned.ownAllianceIds.has(id), uniq(map(Number, input.allianceIds)))
  const link = input.isPublic ? false : input.link

  // A save that names no one and carries no link would BE the fully public
  // row. Public is only ever what the owner ticked.
  if (!input.isPublic && !link && corporationIds.length === 0 && allianceIds.length === 0)
    return { error: 'Choose who to share with, or stop sharing.' }

  // Signing requires the deployment's salt; fail before writing anything.
  let salt: string | null = null
  if (link) {
    try {
      salt = tokenSalt()
    } catch {
      return { error: 'Share links are unavailable: TOKEN_SALT is not configured.' }
    }
  }

  const { data: existing } = await supabase
    .from('wrapped_share')
    .select('id, secret')
    .eq('user_id', auth.user.id)
    .eq('year', WRAPPED_YEAR)
    .maybeSingle<{ id: string; secret: string | null }>()

  const secret = link ? (input.rotateLink || !existing?.secret ? mintShareSecret() : existing.secret) : null

  const { data: saved, error } = await supabase
    .from('wrapped_share')
    .upsert(
      {
        user_id: auth.user.id,
        year: WRAPPED_YEAR,
        corporation_ids: corporationIds,
        alliance_ids: allianceIds,
        secret,
      },
      { onConflict: 'user_id,year' }
    )
    .select('id')
    .maybeSingle<{ id: string }>()
  if (error || !saved) return { error: error?.message ?? 'Save failed' }

  revalidatePath(`${WRAPPED_PATH}/${slug}`)

  return {
    share: {
      corporationIds,
      allianceIds,
      hasLink: secret != null,
      shareParam: secret != null && salt != null ? signShare(saved.id, secret, salt) : null,
      isPublic: secret == null && corporationIds.length === 0 && allianceIds.length === 0,
    },
  }
}

export const revokeWrappedShare = async (slug: string): Promise<{ error?: string }> => {
  const supabase = await createClient()

  const { data: auth, error: userError } = await supabase.auth.getUser()
  if (userError || !auth?.user) return { error: 'Not signed in' }

  // RLS scopes the delete to the caller's own row.
  const { error } = await supabase.from('wrapped_share').delete().eq('user_id', auth.user.id).eq('year', WRAPPED_YEAR)
  if (error) return { error: error.message }

  revalidatePath(`${WRAPPED_PATH}/${slug}`)
  return {}
}
