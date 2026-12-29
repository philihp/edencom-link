// A question asked in the Edencom Discord server becomes an EVE mail
// (docs/discord-bot/09-mail-router.md). Called by the interactions route for
// /ask and for the "Ask Edencom" message menu, after signature verification.
//
// The question is stored twice, on the service role: a discord_mail_route row
// (where the answer goes back to: channel, message, asker), whose id is the
// mail id, and a character_mail row in the mailbox of the main character of
// the account that linked a channel in this server, from character id 0. The
// mail then reads like any other in list_mail / read_mail, and a reply to it
// is routed back to Discord by src/app/mail/discordRouter.ts.
import { after } from 'next/server'

import { createServiceClient } from '@/utils/supabase/service'

import { DISCORD_CHARACTER_ID, DISCORD_MAIL_GUILD_ID } from '../../mail/discordAddress'
import {
  ASK_MESSAGE_COMMAND,
  type AskInteraction,
  MAX_QUESTIONS_PER_HOUR,
  questionMailBody,
  questionOf,
  questionSubject,
  quotedQuestion,
} from './askQuestion'
import { EPHEMERAL, InteractionResponseType } from './lib'

const DISCORD_API = 'https://discord.com/api/v10'
const INBOX_LABEL = 1
const HOUR_MS = 60 * 60 * 1000

export type AskResponse = {
  type: number
  data: { flags: number; content: string; allowed_mentions: { parse: string[] } }
}

const reply = (content: string, flags = EPHEMERAL): AskResponse => ({
  type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
  data: { flags, content, allowed_mentions: { parse: [] } },
})

type ServiceClient = ReturnType<typeof createServiceClient>
type Mailbox = { registrationId: string; characterId: number }

// The mailbox that takes the server's questions: the main character of the
// account that first linked a channel in this server (stage 03's link).
const findMailbox = async (supabase: ServiceClient): Promise<Mailbox | null> => {
  const { data: channel } = await supabase
    .from('discord_channel')
    .select('user_id')
    .eq('guild_id', DISCORD_MAIL_GUILD_ID)
    .is('disabled_at', null)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle<{ user_id: string }>()
  if (!channel) return null
  const { data: main } = await supabase
    .from('registration')
    .select('id, character_id')
    .eq('user_id', channel.user_id)
    .eq('is_main', true)
    .limit(1)
    .maybeSingle<{ id: string; character_id: number | string }>()
  return main ? { registrationId: main.id, characterId: Number(main.character_id) } : null
}

const askedLastHour = async (supabase: ServiceClient, askerId: string): Promise<number> => {
  const { count } = await supabase
    .from('discord_mail_route')
    .select('mail_id', { count: 'exact', head: true })
    .eq('asker_discord_user_id', askerId)
    .gte('created_at', new Date(Date.now() - HOUR_MS).toISOString())
  return count ?? 0
}

// The /ask answer is our own interaction reply, whose id is known only once
// it is sent. Read it back with the interaction token (good for 15 minutes),
// after the response, so the answer can reply to it.
const learnReplyMessage = (supabase: ServiceClient, mailId: number, token: string | undefined) =>
  after(async () => {
    const appId = process.env.DISCORD_APP_ID
    if (!appId || !token) return
    const response = await fetch(`${DISCORD_API}/webhooks/${appId}/${token}/messages/@original`)
    if (!response.ok) return
    const { id } = (await response.json()) as { id?: string }
    if (id) await supabase.from('discord_mail_route').update({ message_id: id }).eq('mail_id', mailId)
  })

export const handleAsk = async (interaction: AskInteraction & { token?: string }): Promise<AskResponse> => {
  const verdict = questionOf(interaction)
  if (!verdict.ok) return reply(verdict.message)
  const q = verdict.question
  if (!interaction.channel_id) return reply('Ask in a channel of the server.')

  const supabase = createServiceClient()
  const mailbox = await findMailbox(supabase)
  if (!mailbox) return reply('Edencom is not taking questions in this server yet.')
  if ((await askedLastHour(supabase, q.askerId)) >= MAX_QUESTIONS_PER_HOUR) {
    return reply(`You can ask ${MAX_QUESTIONS_PER_HOUR} questions an hour. Try again later.`)
  }

  const subject = questionSubject(q.question)
  const { data: route, error: routeError } = await supabase
    .from('discord_mail_route')
    .insert({
      registration_id: mailbox.registrationId,
      guild_id: interaction.guild_id,
      channel_id: interaction.channel_id,
      message_id: q.messageId,
      interaction_id: interaction.id ?? null,
      asker_discord_user_id: q.askerId,
      asker_name: q.askerName,
      question: q.question,
      subject,
    })
    .select('mail_id, created_at')
    .single<{ mail_id: number | string; created_at: string }>()
  // 23505: Discord sent this interaction twice; the first one stored it.
  if (routeError?.code === '23505') return reply('That question is already with Edencom.')
  if (routeError || !route) return reply('Something went wrong taking the question. Try again.')
  const mailId = Number(route.mail_id)

  const { error: mailError } = await supabase.from('character_mail').insert({
    registration_id: mailbox.registrationId,
    mail_id: mailId,
    from_id: DISCORD_CHARACTER_ID,
    subject,
    sent_at: route.created_at,
    is_read: false,
    labels: [INBOX_LABEL],
    recipients: [{ recipient_id: mailbox.characterId, recipient_type: 'character' }],
    body: questionMailBody(q, interaction.channel?.name),
    body_fetched_at: route.created_at,
  })
  if (mailError) {
    await supabase.from('discord_mail_route').delete().eq('mail_id', mailId)
    return reply('Something went wrong taking the question. Try again.')
  }

  if (interaction.data?.name === ASK_MESSAGE_COMMAND) {
    return reply('Sent to Edencom. The answer will reply to that message.')
  }
  learnReplyMessage(supabase, mailId, interaction.token)
  return reply(quotedQuestion(q), 0)
}
