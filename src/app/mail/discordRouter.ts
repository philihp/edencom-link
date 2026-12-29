// The Discord route of the mail router (docs/discord-bot/09-mail-router.md).
//
// A question asked in the Edencom Discord server is stored as an EVE mail
// from character id 0 (src/app/api/discord/ask.ts). A reply that names id 0
// — send_mail's reply_all_to does it by itself — must not go to EVE: this
// route takes id 0 off the recipients, finds which question the reply
// answers, passes any other recipients on to the next route, and then posts
// the answer in Discord under the question.
//
// Only a question asked to one of the caller's own characters can be
// answered, so id 0 is never a way to post to Discord at will.
//
// Pure: the reads and the post are deps (./discordRouteStore.ts in the app),
// so the rules are tested with fakes (test/mailDiscordRoute.test.ts).
import { filter, head, isEmpty, reject, sortWith, descend, trim } from 'ramda'

import type { Recipient } from '../../mailCompose.ts'
import { mailText } from '../../mailText.ts'
import { isDiscordId } from './discordAddress.ts'
import {
  type Delivery,
  isRefusal,
  type MailMiddleware,
  type OutgoingMail,
  type Refusal,
  type RouteOutcome,
} from './router.ts'

/** Discord's limit on one message's content. */
export const DISCORD_MESSAGE_LIMIT = 2000

/** A question from Discord, as the route needs it. */
export type DiscordQuestion = {
  /** The id of the mail the question is stored as. */
  mailId: number
  registrationId: string
  channelId: string
  /** The Discord message the answer replies to; null when it was not learned. */
  messageId: string | null
  subject: string
  createdAt: string
  answeredAt: string | null
}

export type DiscordAnswer = {
  question: DiscordQuestion
  registrationId: string
  requestId: string
  /** The answer as plain text, as it is logged. */
  text: string
  /** The answer as Discord messages, in order. */
  messages: string[]
}

export type PostResult = { ok: true; messageIds: string[] } | { ok: false; status: number; error: string }

export type DiscordRouteDeps<C> = {
  ownRegistrationIds: (ctx: C) => string[]
  senderName: (ctx: C, registrationId: string) => string
  /** The questions asked to these characters; only the one with id `replyTo` when it is given. */
  findQuestions: (ctx: C, registrationIds: string[], replyTo: number | null) => Promise<DiscordQuestion[]>
  /** Log the answer (its request id used once), post it, and close the log. */
  postAnswer: (ctx: C, answer: DiscordAnswer) => Promise<PostResult>
}

const refuse = (status: number, error: string, detail?: Record<string, unknown>): Refusal => ({
  status,
  error,
  ...(detail ? { detail } : {}),
})

/** Whether a mail names Discord, and the recipients that stay on the EVE path. */
export const splitRecipients = (recipients: Recipient[]): { discord: boolean; rest: Recipient[] } => {
  const rest = reject((r: Recipient) => isDiscordId(r.recipient_id), recipients)
  return { discord: rest.length < recipients.length, rest }
}

const bareSubject = (subject: string | null | undefined): string =>
  trim((subject ?? '').replace(/^\s*(re:\s*)+/i, '')).toLowerCase()

const newestFirst = sortWith<DiscordQuestion>([descend((q) => q.createdAt)])

/**
 * The question a reply answers. With `replyTo`, that question and no other.
 * Without it, the newest question not answered yet whose subject the reply's
 * subject repeats, less any "Re:".
 */
export const pickQuestion = (
  questions: DiscordQuestion[],
  replyTo: number | null,
  subject: string
): DiscordQuestion | null =>
  replyTo != null
    ? (questions.find((q) => q.mailId === replyTo) ?? null)
    : (head(
        newestFirst(
          filter(
            (q: DiscordQuestion) => q.answeredAt == null && bareSubject(q.subject) === bareSubject(subject),
            questions
          )
        )
      ) ?? null)

// The longest cut at or before `limit`: a paragraph break, then a line break,
// then a space, then a hard cut.
const cutAt = (text: string, limit: number): number => {
  const window = text.slice(0, limit + 1)
  const breaks = [window.lastIndexOf('\n\n'), window.lastIndexOf('\n'), window.lastIndexOf(' ')]
  const found = breaks.find((i) => i > limit / 2)
  return found ?? limit
}

/** Text as Discord messages of at most `limit` characters, cut at the nicest break. */
export const discordChunks = (text: string, limit = DISCORD_MESSAGE_LIMIT, acc: string[] = []): string[] => {
  const rest = trim(text)
  if (isEmpty(rest)) return acc
  if (rest.length <= limit) return [...acc, rest]
  const cut = cutAt(rest, limit)
  return discordChunks(rest.slice(cut), limit, [...acc, trim(rest.slice(0, cut))])
}

/** The answer as Discord shows it: the character's name in bold, then the text. */
export const answerMessages = (senderName: string, text: string, limit = DISCORD_MESSAGE_LIMIT): string[] =>
  discordChunks(`**${senderName}:** ${text}`, limit)

/**
 * The Discord route. Recipients other than id 0 go on to `next` first, so a
 * refused EVE draft posts nothing; the answer is posted after.
 */
export const discordRoute =
  <C>(deps: DiscordRouteDeps<C>): MailMiddleware<C> =>
  async (ctx: C, mail: OutgoingMail, next): Promise<RouteOutcome> => {
    const { discord, rest } = splitRecipients(mail.draft.recipients)
    if (!discord) return next(ctx, mail)

    const text = mailText(mail.draft.body) ?? ''
    if (isEmpty(trim(text))) return refuse(400, 'The answer to Discord is empty.')

    const own = deps.ownRegistrationIds(ctx)
    const question = pickQuestion(await deps.findQuestions(ctx, own, mail.replyTo), mail.replyTo, mail.draft.subject)
    if (!question) {
      return refuse(
        404,
        mail.replyTo != null
          ? `Mail ${mail.replyTo} is not a Discord question asked to one of your characters.`
          : 'No open Discord question has this subject. Reply to the question mail itself (reply_all_to) to answer it in Discord.'
      )
    }

    const before: RouteOutcome =
      rest.length === 0
        ? { ok: true, deliveries: [] }
        : await next(ctx, { ...mail, draft: { ...mail.draft, recipients: rest } })
    if (isRefusal(before)) return before

    const posted = await deps.postAnswer(ctx, {
      question,
      registrationId: mail.registrationId,
      requestId: mail.draft.requestId,
      text,
      messages: answerMessages(deps.senderName(ctx, mail.registrationId), text),
    })
    if (!posted.ok && before.deliveries.length === 0) {
      return refuse(posted.status, posted.error, { question_mail_id: question.mailId })
    }
    const delivery: Delivery = posted.ok
      ? { via: 'discord', ok: true, questionMailId: question.mailId, messageIds: posted.messageIds }
      : { via: 'discord', ok: false, questionMailId: question.mailId, error: posted.error }
    return { ok: true, deliveries: [...before.deliveries, delivery] }
  }
