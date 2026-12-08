// The data of the share dialog on a project page (docs/industry-project/
// design.md section 8): the project's one share row and the corporations and
// alliances that the owner can aim it at. On the owner's cookie session: RLS
// answers the row of the caller's own project only.
import type { SupabaseClient } from '@supabase/supabase-js'

import {
  fetchShareAudiences,
  shareRowToState,
  type OwnRegistration,
  type ShareDialogData,
  type ShareRowLike,
} from '../../asset/shareData'

export const fetchProjectShareDialogData = async (
  supabase: SupabaseClient,
  projectId: string
): Promise<ShareDialogData> => {
  // The share row does not wait for the audiences: the two reads are apart.
  const [{ corporations, alliances }, { data: shareRow }] = await Promise.all([
    supabase
      .from('registration')
      .select('id, corporation_id')
      .then(({ data: regs }) => fetchShareAudiences(supabase, (regs ?? []) as OwnRegistration[])),
    supabase
      .from('industry_project_share')
      .select('id, corporation_ids, alliance_ids, secret')
      .eq('project_id', projectId)
      .maybeSingle<ShareRowLike>(),
  ])

  return { share: shareRowToState(shareRow), corporations, alliances, hasLegacyToken: false }
}
