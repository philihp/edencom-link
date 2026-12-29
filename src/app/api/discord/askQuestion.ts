// The pure rules of a question asked in Discord (docs/discord-bot/09-mail-router.md):
// what the question and the asker are, from either way of asking — the /ask
// slash command, or the "Ask Edencom" menu on someone's message — and what
// the mail that carries it says. No I/O; tested in test/discordAsk.test.ts.
import { head, split, trim } from 'ramda'

import { textToMailBody } from '../../../mailText.ts'
import { DISCORD_MAIL_GUILD_ID } from '../../mail/discordAddress.ts'

export const ASK_COMMAND = 'ask'
export const ASK_MESSAGE_COMMAND = 'Ask Edencom'

/** A question has at most this many characters (an EVE mail body holds 10000). */
export const MAX_QUESTION_LENGTH = 4000
/** A Discord user asks at most this many questions an hour. */
export const MAX_QUESTIONS_PER_HOUR = 10
const SUBJECT_LENGTH = 80

type DiscordUser = { id?: string; username?: string; global_name?: string | null }
type Option = { name: string; value?: string; options?: Option[] }

export type AskInteraction = {
  id?: string
  guild_id?: string
  channel_id?: string
  channel?: { name?: string }
  data?: {
    name?: string
    type?: number
    target_id?: string
    options?: Option[]
    resolved?: { messages?: Record<string, { id?: string; content?: string; author?: DiscordUser }> }
  }
  member?: { nick?: string | null; user?: DiscordUser }
  user?: DiscordUser
}

export type Question = {
  question: string
  askerId: string
  askerName: string
  /** The message the answer replies to: the asked-about message, or null for /ask (learned later). */
  messageId: string | null
  /** The message's author when the menu was used on someone else's message. */
  aboutName: string | null
}

export type QuestionVerdict = { ok: true; question: Question } | { ok: false; message: string }

export const isAskCommand = (name: string | undefined): boolean => name === ASK_COMMAND || name === ASK_MESSAGE_COMMAND

const nameOf = (user: DiscordUser | undefined, nick?: string | null): string =>
  nick || user?.global_name || user?.username || 'someone'

/** The question an interaction asks, or why it cannot be taken. */
export const questionOf = (interaction: AskInteraction): QuestionVerdict => {
  if (interaction.guild_id !== DISCORD_MAIL_GUILD_ID) {
    return { ok: false, message: 'Questions are taken only in the Edencom server.' }
  }
  const asker = interaction.member?.user ?? interaction.user
  if (!asker?.id) return { ok: false, message: 'Could not tell who asked. Try again.' }
  const askerName = nameOf(asker, interaction.member?.nick)

  const fromMenu = interaction.data?.name === ASK_MESSAGE_COMMAND
  const target = fromMenu ? interaction.data?.resolved?.messages?.[interaction.data?.target_id ?? ''] : undefined
  const raw = fromMenu
    ? (target?.content ?? '')
    : (interaction.data?.options?.find((o) => o.name === 'question')?.value ?? '')
  const question = trim(raw)

  if (question === '') {
    return { ok: false, message: fromMenu ? 'That message has no text to ask about.' : 'Write a question.' }
  }
  if (question.length > MAX_QUESTION_LENGTH) {
    return { ok: false, message: `A question can be at most ${MAX_QUESTION_LENGTH} characters.` }
  }
  return {
    ok: true,
    question: {
      question,
      askerId: asker.id,
      askerName,
      messageId: fromMenu ? (interaction.data?.target_id ?? null) : null,
      aboutName: fromMenu && target?.author?.id !== asker.id ? nameOf(target?.author) : null,
    },
  }
}

/** "Discord: " and the question's first line, cut to a subject's length. */
export const questionSubject = (question: string): string => {
  const line = trim(head(split('\n', question)) ?? '')
  return `Discord: ${line.length > SUBJECT_LENGTH ? `${line.slice(0, SUBJECT_LENGTH - 1)}…` : line}`
}

/** The EVE mail body that carries a question. */
export const questionMailBody = (q: Question, channelName: string | null | undefined): string =>
  textToMailBody(
    [
      `${q.askerName} asked${channelName ? ` in #${channelName}` : ''}${q.aboutName ? `, about a message by ${q.aboutName}` : ''}:`,
      '',
      q.question,
    ].join('\n')
  )

/** The question as a Discord block quote, cut to fit one message. */
export const quotedQuestion = (q: Question, limit = 1900): string => {
  const quoted = q.question
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n')
  return `**${q.askerName} asked Edencom:**\n${quoted.length > limit ? `${quoted.slice(0, limit - 1)}…` : quoted}`
}
