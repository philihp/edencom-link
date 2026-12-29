# Stage 09: Discord questions as EVE mail (the mail router)

Asked by philihp, 2026-12-29: a bot in the one Edencom Discord server takes
questions, the questions appear as EVE mail from a character that does not
exist (id 0), and a reply to that character goes back to Discord instead of to
EVE. The interception is a middleware on the mail send path, so more routes can
go on top of the endpoint later.

## Flow

```
Discord /ask or "Ask Edencom"  ──►  /api/discord/interactions  ──►  ask.ts
                                                                     │
                       discord_mail_route row (mail_id ≥ 10^12)  ◄───┤
                       character_mail row, from_id 0, Inbox      ◄───┘
                                   │
            list_mail / read_mail (MCP) show it, sender "Discord"
                                   │
       send_mail reply_all_to <mail_id>  ──►  routedEnqueueMail
                                                 │
                       discordRoute (middleware) │ id 0 recipients
                         ├─► other recipients ──► next ──► enqueueMail (EVE outbox)
                         └─► discord_mail_reply log ──► POST channel message (reply)
```

## Inbound

- **One server, hard-coded.** `DISCORD_MAIL_GUILD_ID` in
  `src/app/mail/discordAddress.ts` (and repeated in
  `src/discordRegisterCommands.js`). An interaction from any other server is
  refused.
- **Two ways to ask.** The `/ask question:` slash command, and the
  "Ask Edencom" message menu (right-click a message, Apps). The menu asks the
  text of that message. Both are guild commands on that server
  (`pnpm run discord-register-commands`).
- **Why not a bot that reads every message?** A bot that reads a channel needs
  the Discord Gateway, a websocket that stays open. Vercel functions do not stay
  open. Interactions are plain HTTP to the endpoint we already have.
- **The mailbox.** The main character of the account that first linked a
  channel in that server (stage 03's `/edencom link`). No account id is in the
  code.
- **Storage.** `discord_mail_route` holds where the answer goes (channel, the
  message to reply to, the asker). Its `mail_id` starts at 10^12: ESI mail ids
  are int32, so a real mail id is never this large. The same id is the
  `character_mail` row, `from_id` 0, label Inbox, body already filled, so the
  `character-mail` extract never touches it.
- **Limits.** 4000 characters a question, 10 questions an hour for each Discord
  user.
- For `/ask`, the public reply quotes the question; its message id is read back
  after the response (`after()`, the interaction token) so the answer can reply
  to it.

## The router

`src/app/mail/router.ts` is pure:

- `OutgoingMail`: sender registration, draft, source, `replyTo`.
- `MailEndpoint<C>`: `(ctx, mail) => Promise<RouteOutcome>`.
- `MailMiddleware<C>`: `(ctx, mail, next) => Promise<RouteOutcome>`.
- `composeMailRoutes(routes)(endpoint)`: the first route is outermost.

`src/app/mail/routed.ts` wires it: `ROUTES = [discordRoute(discordRouteStore)]`
in front of the EVE outbox (`enqueueMail`). MCP `send_mail` calls
`routedEnqueueMail`. To add a route, add a middleware to `ROUTES`.

## The Discord route

`src/app/mail/discordRouter.ts` (pure, deps injected) with
`discordRouteStore.ts` (reads and the post):

1. No recipient with id 0: pass the mail to `next` unchanged.
2. Find the question: `replyTo` names it, else the newest open question whose
   subject the reply repeats (less `Re:`). Only questions in the mailboxes of
   the caller's own characters. No question: refuse (404). So id 0 is never a
   way to post to Discord at will.
3. Other recipients go to `next` first. A refused EVE draft posts nothing.
4. The answer is logged in `discord_mail_reply` before Discord is called, under
   the draft's request id, used once (409 on reuse). Then it is posted to the
   question's channel as a reply, cut into 2000-character messages, bold
   character name first, with no mentions parsed.

A reply to Discord is posted at once. It does not wait in the outbox: it is our
own server, it costs no ISK and nothing speaks in game.

## To turn it on

1. Merge; the `Migrate` workflow applies the migration.
2. Run `pnpm run discord-register-commands` with `DISCORD_APP_ID` and
   `DISCORD_BOT_TOKEN`.
