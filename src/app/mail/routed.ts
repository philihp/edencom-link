// The mail router wired up (docs/discord-bot/09-mail-router.md): the routes in
// front of the EVE outbox. A caller that drafts mail for a player calls
// routedEnqueueMail rather than enqueueMail, so every route sees the mail
// first. To add a route, add it to ROUTES.
import type { Caller } from '../api/fittings/lib.ts'
import { discordRoute } from './discordRouter.ts'
import { discordRouteStore } from './discordRouteStore.ts'
import { enqueueMail } from './lib.ts'
import { composeMailRoutes, type MailEndpoint, type MailMiddleware } from './router.ts'

// The endpoint: the EVE outbox, for whatever recipients the routes left.
const eveOutbox: MailEndpoint<Caller> = async (caller, mail) => {
  const outcome = await enqueueMail(caller, mail.registrationId, mail.draft, mail.source)
  return 'error' in outcome
    ? outcome
    : {
        ok: true,
        deliveries: [{ via: 'eve', ok: true, mode: 'queued', logId: outcome.logId, requestId: outcome.requestId }],
      }
}

const ROUTES: MailMiddleware<Caller>[] = [discordRoute(discordRouteStore)]

export const routedEnqueueMail = composeMailRoutes(ROUTES)(eveOutbox)
