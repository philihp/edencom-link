import { readFileSync } from 'fs'
import { join } from 'path'

import type { AuthInfo, McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'

import { createBearerClient } from '@/utils/supabase/bearer'
import { createServiceClient } from '@/utils/supabase/service'

import { GOON_VOICE_DOC, isGoonswarmMember, pickGoonVoice } from './goonVoice'
import { textResult, type ToolResult } from './lib'

export const SKILL_PATH = 'docs/edencom-industry-SKILL.md'
export const GOON_VOICE_PATH = 'docs/goon-voice-SKILL.md'

// Lazy so the readFileSync runs at request time, not at build time. cwd on
// Vercel is the project root (not a monorepo), which is what the tracing
// include in next.config.mjs is declared relative to. One cached text per path.
const cache = new Map<string, string>()
const loadDoc = (path: string): string => {
  const hit = cache.get(path)
  if (hit !== undefined) return hit
  const text = readFileSync(join(process.cwd(), path), 'utf-8')
  cache.set(path, text)
  return text
}
export const loadSkill = (): string => loadDoc(SKILL_PATH)
export const loadGoonVoice = (): string => loadDoc(GOON_VOICE_PATH)

type ServerCtx = { http?: { authInfo?: AuthInfo } }

// The caller's alliances, read under their own token (my_alliance_ids() is
// invoker rights over their registrations). A failure reads as no alliance,
// so it falls back to the public text.
const callerAllianceIds = async (ctx: ServerCtx): Promise<number[]> => {
  const token = ctx.http?.authInfo?.token
  if (!token) return []
  const { data, error } = await createBearerClient(token).rpc('my_alliance_ids')
  return error ? [] : ((data ?? []) as number[])
}

// The members' full text (private_doc, service role only). Read only after
// the alliance check said yes; a missing row or a failed read is null.
const loadMembersGoonVoice = async (): Promise<string | null> => {
  const { data, error } = await createServiceClient()
    .from('private_doc')
    .select('body')
    .eq('name', GOON_VOICE_DOC)
    .maybeSingle()
  return error || !data ? null : (data.body as string)
}

const goonVoiceFor = async (ctx: ServerCtx): Promise<string> => {
  const allianceIds = await callerAllianceIds(ctx)
  const membersText = isGoonswarmMember(allianceIds) ? await loadMembersGoonVoice() : null
  return pickGoonVoice(allianceIds, loadGoonVoice(), membersText)
}

export const registerSkillTools = (server: McpServer): void => {
  server.registerTool(
    'get_skill',
    {
      title: 'EDENCOM Link — industry skill',
      description:
        "The operator's manual for this server: how EVE industry math works (blueprint ME/TE, structure and rig bonuses, security multipliers, invention, job installation cost, facility tax, job profit), where the data comes from (ESI extracts into a database — the tools never call ESI — and the in-game roles corporation data needs), how to read public contracts, wallet journals, fittings and what others share with the user, which tool answers which question, which tools write, and how to use the GraphQL surface (link_schema, run_query, create_link). Call this before your first answer in a session, also when the question looks familiar: it holds this deployment's procedures (gas purchases, fit upgrades, job profit), and an answer from general EVE knowledge has cost a user real ISK.",
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
      inputSchema: z.object({}),
    },
    async (): Promise<ToolResult> => textResult(loadSkill())
  )

  server.registerTool(
    'get_goon_voice',
    {
      title: 'EDENCOM Link — goon voice',
      description:
        "How to write like a goon of the Goonswarm Federation: who goons are, the culture, the slang and running jokes, the cast (CEOs, heroes, enemies), the alliance's history from 2005, stock replies, and the hard rules (no slurs, no OPSEC leaks, never speak for leadership, never invent facts). Distilled from the old Goon wiki (2005–2022) plus the alliance forum's recent news: the Asher era from 2022 to 2026, the move to C-J6MT in Insmother, the fall of Pandemic Horde and the war with WinterCo. A member of Goonswarm Federation gets the members' full text (more slang, running jokes, people and how the alliance works); anyone else gets the public text, the same as docs/goon-voice-SKILL.md on GitHub. Call this before you write anything in a goon's voice (an EVE mail, a chat line, a post), or when the user asks about goon culture or history. Optional: nothing else needs it.",
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
      inputSchema: z.object({}),
    },
    async (_args, ctx): Promise<ToolResult> => textResult(await goonVoiceFor(ctx as ServerCtx))
  )
}
