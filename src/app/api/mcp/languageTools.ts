// MCP tool for the language ledger (character_language_observation in
// schema.sql): a companion reading a player's EVE mail records which locale
// the mail's sender wrote in, so the next answer to that character can be in
// their language. A best-effort vote, never an authority: a character's best
// language is the locale the most observers saw (character_language_tally).
//
// **This is a write tool, and only a write tool.** It reads nothing back from
// the ledger. It writes on the caller's bearer client through the invoker-
// rights character_language_observe(), which takes the character and the day
// from the mail itself — a mail in the caller's own copy, since the mail
// tables are owner-only — so a caller cannot record a character they never
// received mail from, nor a day they made up. Nothing here calls ESI.
//
// The ledger is public to members and names the observer's user id (philihp,
// 2026-11-29); the tool says so in its description and its answer.
import type { AuthInfo, McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'

import { createBearerClient } from '@/utils/supabase/bearer'

import { parseLocale, shapeObservation, type Observation } from './languageQuery'
import { textResult, type ToolResult } from './lib'

type SupabaseClient = ReturnType<typeof createBearerClient>

// mcp-handler 2.x hands tool callbacks the SDK's ServerContext, where a
// verified token rides under 'http.authInfo'.
type ServerCtx = { http?: { authInfo?: AuthInfo } }

const clientFor = (ctx: ServerCtx): SupabaseClient | null => {
  const token = ctx.http?.authInfo?.token
  return token ? createBearerClient(token) : null
}

// The sender's name for the answer only: the world-readable directory knows a
// registered character, universe_name every sender the mail extract resolved.
const characterName = async (supabase: SupabaseClient, characterId: number): Promise<string | null> => {
  const { data: registered } = await supabase
    .from('character_directory')
    .select('name')
    .eq('character_id', characterId)
    .maybeSingle<{ name: string | null }>()
  if (registered?.name) return registered.name
  const { data: resolved } = await supabase
    .from('universe_name')
    .select('name')
    .eq('id', characterId)
    .maybeSingle<{ name: string | null }>()
  return resolved?.name ?? null
}

export const registerLanguageTools = (server: McpServer): void => {
  server.registerTool(
    'remember_language',
    {
      title: 'Record the language a mail was written in',
      description:
        'Add one observation to the language ledger: the sender of this mail wrote in this locale. Use it after reading a mail (read_mail) whose language is clear, so later answers to that character can be in their language. The character is the mail\'s sender and the day is the day it was sent, both taken from the mail, which must be in one of the user\'s characters\' mail copies. The locale is an ISO tag such as "en", "de" or "pt-BR". The ledger is best-effort and not authoritative: each observer counts once per character, locale and day, and a character\'s best language is the one the most observers saw. It is append-only and public to Edencom.Link members, who see the user\'s id beside the observation. This tool only writes; it reads nothing back. Nothing in the game changes and no ESI call is made.',
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        // A second call for the same character, locale and day is a no-op.
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: z.object({
        mail_id: z
          .number()
          .int()
          .positive()
          .describe("The mail_id of a mail one of the user's characters received or sent (from list_mail)"),
        locale: z
          .string()
          .min(1)
          .max(35)
          .describe('The ISO locale tag of the language the mail is written in, e.g. "en", "fr", "pt-BR", "zh-Hant"'),
      }),
    },
    async ({ mail_id, locale }, ctx: ServerCtx): Promise<ToolResult> => {
      const supabase = clientFor(ctx)
      if (!supabase) return textResult('Missing bearer token.')
      const parsed = parseLocale(locale)
      if (!parsed.ok) return textResult(parsed.message)

      const { data, error } = await supabase.rpc('character_language_observe', {
        p_mail_id: mail_id,
        p_locale: parsed.locale,
      })
      if (error?.code === 'P0002') {
        return textResult(`Mail ${mail_id} is not in the mail copy of any of your characters. Find it with list_mail.`)
      }
      if (error) return textResult(`Recording the language failed: ${error.message}`)

      const observation = data as Observation
      const name = await characterName(supabase, Number(observation.character_id))
      return textResult(shapeObservation(observation, parsed.name, name))
    }
  )
}
