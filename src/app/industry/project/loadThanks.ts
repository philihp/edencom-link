// What the owner of a project sees of its thank-you EVE mail (docs/industry-
// project/design.md section 6, "Thank-you mail"): if the mail is on, which
// character sends it, and the state of the mail of each pilot. On the owner's
// cookie session: RLS gives the thanks rows of the caller's own projects and
// the caller's own rows of mail_send_log. Only the grant read is on the
// service role, as on the registrations page (token scopes of the caller's
// own registrations).
import type { SupabaseClient } from '@supabase/supabase-js'
import { chain, map } from 'ramda'

import { fetchGrantOverview } from '../../account/registrations/matrixData'
import { SEND_SCOPE } from '../../mail/lib'
import type { OwnCharacter, Project } from './load'
import { pickSender, thanksMark, type ThanksMark } from './thanks'

export type ThanksView = {
  // The owner's switch.
  on: boolean
  // The character that sends the mail, or null when no character of the
  // owner in the project's corporation holds the send grant.
  senderName: string | null
  // The state of the last mail of each pilot that has one, by EVE character
  // id.
  marks: Record<number, ThanksMark>
}

type ThanksDbRow = { character_id: number | string; mail_log_id: number | string | null }
type LogRow = { id: number | string; status: string }

export const loadThanksView = async (
  supabase: SupabaseClient,
  userId: string,
  project: Project,
  characters: readonly OwnCharacter[]
): Promise<ThanksView> => {
  const [{ grantedByRegistration }, { data: rows, error }] = await Promise.all([
    fetchGrantOverview(
      supabase,
      userId,
      map((c) => c.registrationId, characters)
    ),
    supabase
      .from('industry_project_thanks')
      .select('character_id, mail_log_id')
      .eq('project_id', project.id)
      // The last mail of a pilot is the last row, so its mark is the one kept.
      .order('mail_number')
      .returns<ThanksDbRow[]>(),
  ])
  if (error) console.error(`[industry project] thanks failed: ${error.message}`)

  const logIds = chain((r: ThanksDbRow) => (r.mail_log_id == null ? [] : [Number(r.mail_log_id)]), rows ?? [])
  const { data: logs } = logIds.length
    ? await supabase.from('mail_send_log').select('id, status').in('id', logIds).returns<LogRow[]>()
    : { data: [] as LogRow[] }
  const statusById = new Map(map((l): [number, string] => [Number(l.id), l.status], logs ?? []))

  const sender = pickSender(
    map(
      (c) => ({
        registrationId: c.registrationId,
        name: c.name,
        corporationId: c.corporationId,
        canSend: grantedByRegistration.get(c.registrationId)?.has(SEND_SCOPE) ?? false,
      }),
      characters
    ),
    project.corporationId
  )

  return {
    on: project.thankContributors,
    senderName: sender?.name ?? null,
    marks: Object.fromEntries(
      map(
        (r): [number, ThanksMark] => [
          Number(r.character_id),
          thanksMark(r.mail_log_id == null ? null : (statusById.get(Number(r.mail_log_id)) ?? null)),
        ],
        rows ?? []
      )
    ),
  }
}
