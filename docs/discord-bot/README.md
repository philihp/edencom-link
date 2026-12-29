# Discord integration: sign-in + channel alerts

Scope for making edencom.link double as a Discord application. Two goals
(rescoped 2026-08-01 — the project began as den-reinforcement pings only):

1. **Discord as an auth method.** New users can create an account by
   authenticating with Discord alone — no email/password required — and can
   add email/password later. Existing email/password users can add Discord
   to their account. (Supabase Auth's native Discord provider:
   `signInWithOAuth` / `linkIdentity`; no hand-rolled OAuth client.)
2. **A bot posting alerts to a Discord channel** the user configured, fed by
   alert sources we build into the website over time. First sources:
   Mercenary Den reinforcement (the original scope — today manual via the
   `/mercenary-dens` 📋 button, `copyDiscordPing.tsx`) and low structure
   fuel (promoted from the follow-ups list to stage 07).

## Status (2026-08-12)

- **Stage 01 — shipped.** `/privacy` and `/terms` are live
  (`src/app/privacy/`, `src/app/terms/`), linked from the footer.
- **Stage 02 — shipped.** The signed interactions endpoint is live at
  `/api/discord/interactions` (`src/app/api/discord/lib.ts` does
  dependency-free Ed25519 verification via `node:crypto`); PING→PONG works,
  application commands get a placeholder ephemeral reply.
  `DISCORD_APP_ID`/`DISCORD_PUBLIC_KEY`/`DISCORD_BOT_TOKEN` are in
  `.env.example`, and interactions emit `recordDiscordInteraction`
  observability metrics.
- **Stage 03 — shipped (link-code flow).** `discord_link_code`/
  `discord_channel` tables, the `/edencom link|unlink` command router
  (`src/app/api/discord/commands.ts`), the registration script
  (`pnpm run discord-register-commands`, `--guild <id>` for instant test
  registration), and the settings Discord section (install link, code
  minting with countdown, linked-channel list). The identity-first binding
  amended below (match the invoker's Discord user id against
  `auth.identities`) waits on stage 06 — link codes are the only path
  until then.
- **Stage 04 — shipped.** Detection lives inside the
  `character-mercenary-dens` extract (`src/jobs/characterMercenaryDens.js`
  compares each fresh observation against the den's previous one; the pure
  transition/format seam is `src/jobs/denReinforcement.js`, the enqueue I/O
  is `src/jobs/mercenaryDenNotification.js`). The generic `notification`
  outbox table was minted with `transport` + `discord_channel_id` per the
  amended ntfy design; the extract cadence was bumped to hourly.
- **Stage 05 — shipped; the MVP loop is closed.** The
  `discord-notification-send` sweep (`src/jobs/discordNotificationSend.js`,
  pure outcome seam in `src/jobs/discordDelivery.js`) posts pending outbox
  rows to their channels every 5 minutes, stamping `sent_at` on success,
  `discord_channel.disabled_at` on 403/404, and bumping `attempts` otherwise
  (cap 10). Runs as a single-step Vercel Workflow like every other scheduled
  job — the stage doc's `runDirectCronJob` suggestion predates the completed
  cron → Workflows migration. Settings grew a per-channel "Send test
  message" button. Sending needs `DISCORD_BOT_TOKEN` set in Vercel; without
  it the sweep is a logged no-op.
- **Stage 06 — superseded, not started.** Its invite-gating question was
  answered elsewhere: [open-registration.md](../open-registration.md) drops
  the invite gate entirely, and its stage 5 now delivers Discord sign-in on
  top of an anonymous-session bootstrap that doesn't exist yet. Implement it
  from there, not from 06-discord-sign-in.md alone — that doc stands as the
  provider-configuration reference.
- **Stage 07 — shipped.** Low-fuel detection rides inside the
  `corp-structures` extract (`src/jobs/corpStructures.js` reads the fuel
  timers the previous run stored before overwriting them; the pure
  crossing/format seam is `src/jobs/structureFuel.js`, the enqueue I/O is
  `src/jobs/structureFuelNotification.js`), enqueueing onto the stage-04
  outbox for the stage-05 sender. Threshold 7 days, corp-wide audience.
  Formatting lives with detection (as stage 04 does) rather than with the
  sender as this doc's stage-07 sketch guessed — the outbox stores a composed
  body, so the sender never needs to know a message's source.
- **Stage 08 — design (2026-12-18).** Alert rules that each user sets:
  trades above a percentile of their own trades, expensive contracts
  delivered or completed, and on/off for the den and fuel alerts. Also
  restarts delivery: on that date the outbox had never held a row and the
  sender had no cron. PR 2 of its plan (the enqueue starts the sender; hourly
  backstop cron) was built first, 2026-12-20, with PR 1 (rules, den/fuel
  switches) and PR 3 (trade rules) in the same pull request.
  Amended 2026-12-19: each rule goes to a channel (bot post), to the
  owner's Discord DMs, or both. A DM target is a `discord_channel` row with
  `kind = 'dm'`, so the outbox and the sender stay as they are.
- **Stage 09 — built (2026-12-29).** Questions in the one Edencom server
  (`/ask`, the "Ask Edencom" message menu) become EVE mail from character id 0;
  a reply to id 0 is taken off the EVE send path by the mail router (a
  middleware chain in front of the outbox) and posted back to Discord.
  [09-mail-router.md](09-mail-router.md).

This is a scoping document set, not an implementation spec. Each stage is
one PR with its own milestone; do them **in order** (each builds on the
previous). Stage docs deliberately stay at scoping depth — enough to size
and sequence the work — and the implementing PR should firm up the details
against the code as it stands then.

| Doc                                                            | PR     | What                                                                                                                   | Milestone                                                                                             |
| -------------------------------------------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| [01-legal-pages.md](01-legal-pages.md)                         | tiny   | Privacy policy + terms of service pages (Discord requires the URLs)                                                    | Pages live at `/privacy` and `/terms`, linked from the footer                                         |
| [02-interactions-endpoint.md](02-interactions-endpoint.md)     | small  | Discord application registration + the signed interactions endpoint                                                    | Discord's developer-portal endpoint validation passes against production                              |
| [03-account-linking.md](03-account-linking.md)                 | medium | Bot install flow, account↔Discord linking, channel configuration via `/edencom link`                                   | A linked channel row appears in settings after running the slash command                              |
| [04-reinforcement-detection.md](04-reinforcement-detection.md) | medium | Detect the unreinforced→reinforced transition at extract time; notification outbox table                               | A simulated reinforcement produces exactly one pending outbox row                                     |
| [05-notification-sender.md](05-notification-sender.md)         | small  | Cron sweep that posts pending notifications to the linked channel                                                      | End-to-end: reinforced den → message in the Discord channel                                           |
| [06-discord-sign-in.md](06-discord-sign-in.md)                 | medium | Discord as a Supabase Auth provider: sign in / sign up with Discord, link Discord to an email account, add email later | A Discord-only account exists and works; an email account shows a linked Discord identity in settings |
| [07-structure-fuel-alerts.md](07-structure-fuel-alerts.md)     | small  | Low-fuel detection on the `corp-structures` extract, riding the stage-04 outbox and stage-05 sender                    | A structure crossing the fuel threshold produces exactly one channel message                          |
| [08-configurable-alerts.md](08-configurable-alerts.md)         | 5 small | User-set alert rules: large trades by percentile, expensive contracts delivered/completed, den/fuel on/off; each to a channel, a DM, or both | A trade above the user's cutoff produces exactly one message on each target its rule picks            |

Stage 06 was written as independent of 03–05 (it wants the same Discord
application, plus a second OAuth2 redirect for Supabase) — but it is now
sequenced behind [open-registration.md](../open-registration.md)'s stages
1–4, which decide the account model it has to plug into. Stage 07 depended
on 04+05 (outbox + sender) and shipped after them.

Follow-ups (out of scope for all five stages) are collected at the bottom of
this file.

## Why a bot and not just a webhook

The cheapest possible version of this is a Discord **incoming webhook**: the
user creates a webhook on their channel (two clicks in Discord's UI), pastes
the URL into `/account/settings`, and we POST to it — no application, no
interactions endpoint, no signature verification, no privacy-policy
requirement. That is a legitimate fallback if the bot route stalls, and
stages 04–05 are designed so the delivery target could be swapped without
touching detection.

The project still targets a real Discord **application/bot** because:

- Slash commands (`/edencom link`, later `/edencom dens`) make channel
  configuration self-serve inside Discord, where the corp already lives —
  no copying webhook URLs into a website.
- A bot identity can later _answer_ questions (den status, timers) in
  channel, not just push.
- Webhook URLs are bearer secrets users paste around; a bot posting via its
  own token with per-channel rows we control is easier to revoke and audit.

## Architecture at a glance

```
Discord ──(signed POST)──▶ /api/discord/interactions ──▶ link/unlink channels
                                                              │
character-mercenary-dens extract ─▶ detects un→reinforced ─▶ notification outbox row
                                                              │
Vercel Cron (*/5) ─▶ /api/cron/discord-notification-send ─▶ POST Discord REST
                                                              │ (bot token)
                                                        linked channel message
```

Two independent halves meet at the outbox table:

- **Inbound** (stages 02–03): Discord calls us. The interactions endpoint is
  the only place Discord initiates contact; it verifies Ed25519 signatures
  and handles slash commands. This is where "endpoints that let Discord talk
  to the website" lives.
- **Outbound** (stages 04–05): we call Discord. Detection happens inside the
  existing `character-mercenary-dens` extract (which already appends one
  `character_mercenary_den_status` observation per den per run — the
  transition is visible by comparing consecutive observations), and a
  sweep job delivers pending rows via the Discord REST API.

## Relationship to the ntfy plan

[docs/ntfy-notifications.md](../ntfy-notifications.md) (unimplemented as of
this writing) designs a generic `notification` outbox delivered via ntfy.sh,
and explicitly lists mercenary-den reinforcement as a future source. This
project and that one want the same detection but different transports. The
outbox design decision — one shared table with a transport discriminator vs.
a Discord-specific table — is made in
[04-reinforcement-detection.md](04-reinforcement-detection.md); whichever
project lands first mints the table, and the other adds its transport.

## Discord platform prerequisites (why stage 01 exists)

Registering the application in the Discord developer portal asks for a
**Privacy Policy URL** and **Terms of Service URL**; they are mandatory for
app verification (required past 100 servers, and for any App Directory
listing) and are shown on the bot's profile and OAuth consent screen. We
want real pages before the app exists, hence legal pages first. The app
itself is expected to stay tiny (one corp's servers), so verification is not
an early concern — but the URLs are cheap and the site should have these
pages anyway.

New secrets (Vercel env vars + `.env.example`), introduced in stage 02:

- `DISCORD_APP_ID` — the application id (public, but env-configured)
- `DISCORD_PUBLIC_KEY` — verifies interaction signatures (public key, hex)
- `DISCORD_BOT_TOKEN` — authenticates outbound REST calls (secret)

## House rules (from CLAUDE.md — these bite)

- **No test runner.** Gates are `pnpm run lint` + `pnpm run build`, plus
  manually exercising the affected routes. Every PR must pass both.
- **Schema changes are dual-write**: edit `schema.sql` (full-reset source of
  truth) **and** add an incremental migration under `supabase/migrations/`
  (never rename an existing migration file).
- **Ramda over `for`/`while`** for synchronous iteration; sequential async
  iteration uses `forEachSequential` (`src/jobs/lib.js`).
- **Server components never call ESI directly** — and by extension, the
  Discord REST calls live in jobs/route handlers, never in page renders.
- **`git fetch origin && git rebase origin/main`** immediately before
  pushing and opening each PR.

## Follow-ups (explicitly out of scope for stages 01–05)

- `/edencom dens` slash command answering den status/timers in channel
  (needs the Discord-user→account mapping from stage 03 plus a carefully
  scoped service-role read, like the `/corpses` share page).
- Pre-timer reminders ("timer ends in 30 minutes") — a second outbox row
  scheduled at `reinforcement_end - interval`, cancelled if the den leaves
  reinforcement.
- Role mentions in the ping (`@dens` etc.) via `allowed_mentions` — needs
  per-channel config for which role to ping.
- Notifications for dens _shared by corp/alliance mates_ (everything the
  `mercenary_den_visible_registrations()` helper returns), not just my own dens.
- Notifications from the enemy-den intel corkboard (user-submitted
  reinforcements, `enemyDenIntel.tsx`).
- Other notification sources riding the same outbox: industry-job
  completion (the ntfy plan), clone-jump cooldown. (Structure fuel was
  promoted out of this list to stage 07.)
- Incoming-webhook delivery as an alternative transport for users who don't
  want the bot in their server.
- Discord App Directory listing / verification.
