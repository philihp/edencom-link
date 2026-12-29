// The reads and the post behind the Discord route of the mail router
// (./discordRouter.ts; docs/discord-bot/09-mail-router.md). Runs on the
// Caller's service-role client, so every query scopes itself to the caller's
// own registrations by hand, as ./lib.ts does.
//
// The answer is logged in discord_mail_reply BEFORE Discord is called, under
// the draft's request id, used once — the rule mail_send_log keeps for EVE.
import { reduce } from 'ramda'

import type { Caller } from '../api/fittings/lib.ts'
import type { DiscordAnswer, DiscordQuestion, DiscordRouteDeps, PostResult } from './discordRouter.ts'

const DISCORD_API = 'https://discord.com/api/v10'

// The newest questions are the ones a reply can mean; older ones need reply_all_to.
const RECENT_QUESTIONS = 50

type QuestionRow = {
  mail_id: number | string
  registration_id: string
  channel_id: string
  message_id: string | null
  subject: string
  created_at: string
  answered_at: string | null
}

const toQuestion = (row: QuestionRow): DiscordQuestion => ({
  mailId: Number(row.mail_id),
  registrationId: row.registration_id,
  channelId: row.channel_id,
  messageId: row.message_id,
  subject: row.subject,
  createdAt: row.created_at,
  answeredAt: row.answered_at,
})

const findQuestions = async (
  caller: Caller,
  registrationIds: string[],
  replyTo: number | null
): Promise<DiscordQuestion[]> => {
  if (registrationIds.length === 0) return []
  const base = caller.supabase
    .from('discord_mail_route')
    .select('mail_id, registration_id, channel_id, message_id, subject, created_at, answered_at')
    .in('registration_id', registrationIds)
  const { data, error } = await (
    replyTo != null
      ? base.eq('mail_id', replyTo)
      : base.order('created_at', { ascending: false }).limit(RECENT_QUESTIONS)
  ).returns<QuestionRow[]>()
  if (error) throw new Error(`discord_mail_route read failed: ${error.message}`)
  return (data ?? []).map(toQuestion)
}

type Posted = { ok: true; ids: string[] } | { ok: false; status: number; error: string }

// One message to the question's channel. Mentions are never parsed, so an
// answer that says @everyone pings nobody; the first message replies to the
// question.
const postMessage = async (botToken: string, question: DiscordQuestion, content: string, first: boolean) =>
  fetch(`${DISCORD_API}/channels/${question.channelId}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bot ${botToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      content,
      allowed_mentions: { parse: [], replied_user: true },
      ...(first && question.messageId
        ? { message_reference: { message_id: question.messageId, fail_if_not_exists: false } }
        : {}),
    }),
  })

const postAll = (botToken: string, question: DiscordQuestion, messages: string[]): Promise<Posted> =>
  reduce<string, Promise<Posted>>(
    (sofar, content) =>
      sofar.then(async (state): Promise<Posted> => {
        if (!state.ok) return state
        const response = await postMessage(botToken, question, content, state.ids.length === 0)
        if (!response.ok) {
          const detail = await response.text().catch(() => '')
          return { ok: false, status: 502, error: `Discord refused the answer (${response.status}) ${detail}`.trim() }
        }
        const { id } = (await response.json()) as { id: string }
        return { ok: true, ids: [...state.ids, id] }
      }),
    Promise.resolve<Posted>({ ok: true, ids: [] }),
    messages
  )

const postAnswer = async (caller: Caller, answer: DiscordAnswer): Promise<PostResult> => {
  const { data: logRow, error } = await caller.supabase
    .from('discord_mail_reply')
    .insert({
      route_mail_id: answer.question.mailId,
      user_id: caller.userId,
      registration_id: answer.registrationId,
      request_id: answer.requestId,
      body: answer.text,
      status: 'pending',
    })
    .select('id')
    .single<{ id: number }>()
  if (error?.code === '23505') {
    return { ok: false, status: 409, error: `Request id ${answer.requestId} has already been used. Mint a new one.` }
  }
  if (error || !logRow) throw new Error(`discord_mail_reply insert failed: ${error?.message ?? 'no row'}`)

  const close = (patch: Record<string, unknown>) =>
    caller.supabase
      .from('discord_mail_reply')
      .update({ ...patch, finished_at: new Date().toISOString() })
      .eq('id', logRow.id)

  const botToken = process.env.DISCORD_BOT_TOKEN
  if (!botToken) {
    await close({ status: 'error', error: 'DISCORD_BOT_TOKEN is not set' })
    return { ok: false, status: 503, error: 'The Discord bot is not set up on this deployment.' }
  }

  const posted = await postAll(botToken, answer.question, answer.messages)
  if (!posted.ok) {
    await close({ status: 'error', error: posted.error.slice(0, 1000) })
    return posted
  }
  await close({ status: 'ok', discord_message_ids: posted.ids })
  await caller.supabase
    .from('discord_mail_route')
    .update({ answered_at: new Date().toISOString() })
    .eq('mail_id', answer.question.mailId)
    .is('answered_at', null)
  return { ok: true, messageIds: posted.ids }
}

export const discordRouteStore: DiscordRouteDeps<Caller> = {
  ownRegistrationIds: (caller) => caller.registrations.map((r) => r.registration_id),
  senderName: (caller, registrationId) => {
    const registration = caller.registrations.find((r) => r.registration_id === registrationId)
    return registration?.name ?? registration?.character_id ?? 'Edencom'
  },
  findQuestions,
  postAnswer,
}
