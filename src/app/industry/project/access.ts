// Who can open /industry/project/[projectId] (docs/industry-project/
// design.md section 8). The owner always can. Everyone else needs the
// project's share row: fully public (the default of every project), a signed
// ?share= link, or a corporation or alliance of theirs in the audience. With
// none of them the answer is null, and the page is a 404, so an id tells
// nothing about a project that is not shared.
//
// The project tables are owner-only under RLS, so a shared project is read on
// the service role, for this one project, after this module says yes. In the
// shape of src/app/bpos/access.ts.
import type { SupabaseClient } from '@supabase/supabase-js'

import { createServiceClient } from '@/utils/supabase/service'

import { shareAccess, type ShareAccess, type ShareRow } from '../../shareLadder'
import { loadProjectWithOwner, type Project } from './load'

// How the viewer got in.
export type ProjectAccess = 'owner' | ShareAccess

export type OpenedProject = {
  project: Project
  // The account that owns the project. Never sent to a page.
  userId: string
  access: ProjectAccess
}

const SHARE_COLUMNS = 'id, corporation_ids, alliance_ids, secret'

// The project, if this viewer can open it. `viewer` is null for a visitor
// who is not signed in; `viewerClient` is the viewer's own cookie-session
// client, so that the audience test is Postgres's (share_audience_matches).
export const openProject = async (
  projectId: string,
  viewer: { id: string } | null,
  viewerClient: SupabaseClient,
  shareParam: string | undefined
): Promise<OpenedProject | null> => {
  const service = createServiceClient()
  const found = await loadProjectWithOwner(service, projectId)
  if (!found) return null
  if (viewer?.id === found.userId) return { ...found, access: 'owner' }

  const { data: share } = await service
    .from('industry_project_share')
    .select(SHARE_COLUMNS)
    .eq('project_id', found.project.id)
    .maybeSingle<ShareRow>()

  const access = await shareAccess(share, viewer, shareParam, async () => {
    const { data } = await viewerClient
      .from('industry_project_share')
      .select('id')
      .eq('project_id', found.project.id)
      .maybeSingle<{ id: string }>()
    return data != null
  })
  return access == null ? null : { ...found, access }
}

// The project, if a visitor who is not signed in can open it: fully public,
// or by this signed link. What a chat client sees, so what the link preview
// card is drawn for.
export const openProjectSignedOut = (projectId: string, shareParam: string | undefined) =>
  openProject(projectId, null, createServiceClient(), shareParam)
