'use server'

import { revalidatePath, updateTag } from 'next/cache'
import { filter, isNil, map, reject, uniq } from 'ramda'

import { mintShareSecret, signShare, tokenSalt } from '@/shareToken'
import { createClient } from '@/utils/supabase/server'

import { establishedUser } from '../../account/lib/establishedUser'
import type { SaveShareInput, SaveShareResult } from '../../asset/shareActions'
import { isProjectId } from './load'
import { visitorCopyTag } from './visitorCopy'

// The writers behind the share dialog of a project page (docs/industry-
// project/design.md section 8), in the shape of the /bpos share actions over
// the one industry_project_share row of the project. Cookie-session client,
// never the service role: the table's policy lets the caller write the row of
// their own project only.
//
// A project is public from the start (a trigger writes the row that names no
// one). Here the owner narrows that to corporations, alliances or a signed
// link, makes it public again, or stops the sharing.

type Supabase = Awaited<ReturnType<typeof createClient>>

// After a change to who can open the project: drop the stored copy that
// visitors get (visitorCopy.ts) before anything else can read it, and draw
// the page again, at every address it has (its id and its slug). A project
// that not everybody can open has no copy.
const changed = (id: string): void => {
  updateTag(visitorCopyTag(id))
  revalidatePath('/industry/project/[projectId]', 'page')
}

const idsIn = <T>(rows: readonly T[], pick: (row: T) => number | string | null): number[] =>
  uniq(map(Number, reject(isNil, map(pick, rows))))

// The corporations and alliances a share can be aimed at: the caller's own.
// Ids from the request are filtered against these.
const ownAudiences = async (supabase: Supabase) => {
  const { data: regs } = await supabase.from('registration').select('id, corporation_id')
  const corpIds = idsIn((regs ?? []) as Array<{ corporation_id: number | string | null }>, (r) => r.corporation_id)
  const { data: corps } = corpIds.length
    ? await supabase.from('corporation').select('corporation_id, alliance_id').in('corporation_id', corpIds)
    : { data: [] }
  const allianceIds = idsIn((corps ?? []) as Array<{ alliance_id: number | string | null }>, (c) => c.alliance_id)
  return { ownCorpIds: new Set(corpIds), ownAllianceIds: new Set(allianceIds) }
}

// The caller's own project, or false. RLS answers only the caller's rows.
const ownsProject = async (supabase: Supabase, userId: string, projectId: string): Promise<boolean> => {
  const { data } = await supabase
    .from('industry_project')
    .select('id')
    .eq('id', projectId)
    .eq('user_id', userId)
    .maybeSingle<{ id: string }>()
  return data != null
}

export const saveProjectShare = async (projectId: string, input: SaveShareInput): Promise<SaveShareResult> => {
  if (!isProjectId(projectId)) return { error: 'No such project.' }
  const supabase = await createClient()
  const user = await establishedUser(supabase)
  if (!user) return { error: 'Not signed in' }
  if (!(await ownsProject(supabase, user.id, projectId))) return { error: 'No such project.' }

  const owned = await ownAudiences(supabase)
  const corporationIds = input.isPublic
    ? []
    : filter((id: number) => owned.ownCorpIds.has(id), uniq(map(Number, input.corporationIds)))
  const allianceIds = input.isPublic
    ? []
    : filter((id: number) => owned.ownAllianceIds.has(id), uniq(map(Number, input.allianceIds)))
  const link = input.isPublic ? false : input.link

  // A signed link needs the salt of the deployment. Fail before any write.
  let salt: string | null = null
  if (link) {
    try {
      salt = tokenSalt()
    } catch {
      return { error: 'Share links are unavailable: TOKEN_SALT is not configured.' }
    }
  }

  const { data: existing } = await supabase
    .from('industry_project_share')
    .select('id, secret')
    .eq('project_id', projectId)
    .maybeSingle<{ id: string; secret: string | null }>()

  const secret = link ? (input.rotateLink || !existing?.secret ? mintShareSecret() : existing.secret) : null

  const { data: saved, error } = await supabase
    .from('industry_project_share')
    .upsert(
      { project_id: projectId, corporation_ids: corporationIds, alliance_ids: allianceIds, secret },
      { onConflict: 'project_id' }
    )
    .select('id')
    .maybeSingle<{ id: string }>()
  if (error || !saved) return { error: error?.message ?? 'Save failed' }

  changed(projectId)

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

// Stop the sharing: the project is the owner's only again.
export const revokeProjectShare = async (projectId: string): Promise<{ error?: string }> => {
  if (!isProjectId(projectId)) return { error: 'No such project.' }
  const supabase = await createClient()
  const user = await establishedUser(supabase)
  if (!user) return { error: 'Not signed in' }

  // RLS scopes the delete to the row of the caller's own project.
  const { error } = await supabase.from('industry_project_share').delete().eq('project_id', projectId)
  if (error) return { error: error.message }

  changed(projectId)
  return {}
}
