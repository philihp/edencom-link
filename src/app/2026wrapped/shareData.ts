// Share-dialog data for the caller's own Posting Wrapped page — the same shape
// as the corpse collection's (src/app/corpses/shareData.ts), over the one
// wrapped_share row of the year. RLS on wrapped_share returns the owner their
// own row; the `user_id` filter keeps out the rows other people aimed at them.
import type { SupabaseClient } from '@supabase/supabase-js'

import {
  fetchShareAudiences,
  shareRowToState,
  type OwnRegistration,
  type ShareDialogData,
  type ShareRowLike,
} from '../asset/shareData'

import { WRAPPED_YEAR } from './access'

export const fetchWrappedShareDialogData = async (
  supabase: SupabaseClient,
  userId: string
): Promise<ShareDialogData> => {
  const { data: regs } = await supabase.from('registration').select('id, corporation_id')
  const { corporations, alliances } = await fetchShareAudiences(supabase, (regs ?? []) as OwnRegistration[])

  const { data: shareRow } = await supabase
    .from('wrapped_share')
    .select('id, corporation_ids, alliance_ids, secret')
    .eq('user_id', userId)
    .eq('year', WRAPPED_YEAR)
    .maybeSingle<ShareRowLike>()

  return { share: shareRowToState(shareRow), corporations, alliances, hasLegacyToken: false }
}
