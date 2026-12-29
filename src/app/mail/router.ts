// The mail router: middleware over the send path (docs/discord-bot/09-mail-router.md).
//
// A mail a player drafts goes to an endpoint — today the EVE outbox,
// enqueueMail in ./lib.ts. A middleware sits in front of that endpoint, sees
// the whole outgoing mail, and either handles part of it itself (and passes
// the rest on with `next`), or passes it all on untouched. The Discord route
// (./discordRouter.ts) is the first: it takes the recipients with id 0 and
// posts to Discord. A later route (another chat, a bot) is one more function
// in the list, with no change to the endpoint or to its callers.
//
// Pure: no I/O, no imports beyond types and ramda, so the composition is
// tested by itself (test/mailRouter.test.ts).
import { reduceRight } from 'ramda'

import type { MailDraft } from '../../mailCompose.ts'

/** One mail on its way out, as every route and the endpoint see it. */
export type OutgoingMail = {
  /** The sending character, one of the caller's own registrations. */
  registrationId: string
  /** Recipients may include addresses only a route knows (Discord's id 0). */
  draft: MailDraft
  /** mail_send_log.source: 'mcp', 'cli', 'web', 'project'. */
  source: string
  /** The mail this one answers, when the sender said (send_mail's reply_all_to). */
  replyTo: number | null
}

/** What one route or the endpoint did with its part of a mail. */
export type Delivery =
  | { via: 'eve'; ok: true; mode: 'queued'; logId: number; requestId: string }
  | { via: 'discord'; ok: true; questionMailId: number; messageIds: string[] }
  | { via: 'discord'; ok: false; questionMailId: number; error: string }

export type Refusal = {
  status: number
  error: string
  detail?: Record<string, unknown>
}

export type RouteOutcome = { ok: true; deliveries: Delivery[] } | Refusal

/** The end of the chain: it takes whatever recipients the routes left. */
export type MailEndpoint<C> = (ctx: C, mail: OutgoingMail) => Promise<RouteOutcome>

/** One route: handle part of the mail, call `next` with the rest (or not). */
export type MailMiddleware<C> = (ctx: C, mail: OutgoingMail, next: MailEndpoint<C>) => Promise<RouteOutcome>

/**
 * The routes in front of the endpoint, first route outermost: the first sees
 * the mail first, and its `next` is the second route, and so on to the
 * endpoint.
 */
export const composeMailRoutes =
  <C>(routes: MailMiddleware<C>[]) =>
  (endpoint: MailEndpoint<C>): MailEndpoint<C> =>
    reduceRight<MailMiddleware<C>, MailEndpoint<C>>(
      (route, next) => (ctx, mail) => route(ctx, mail, next),
      endpoint,
      routes
    )

export const isRefusal = (outcome: RouteOutcome): outcome is Refusal => !('ok' in outcome)
