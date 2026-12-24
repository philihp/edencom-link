# Stage 08 — Alerts the user configures: large trades, expensive contracts

**PR size:** five small PRs · **Depends on:** 03 + 05 · **Status:** design (2026-12-18; direct messages added 2026-12-19)

## Goal

Today the outbox has two sources, and the code sets both rules: a den goes
into reinforcement, and a structure has less than 7 days of fuel. The user
can only link or remove a channel.

This stage lets each user write their own **alert rules**. The first two
kinds come from philihp's ask (2026-12-18):

1. **Trade** — a market buy or sell whose value is above a percentile that
   the user sets.
2. **Contract** — a contract of the user that is delivered (courier) or
   completed (item exchange, auction), when its value is above a limit that
   the user sets.

The den and fuel alerts become two more rule kinds, so that the user can
also turn them off.

Each rule has **two delivery ways**, and the user turns each one on or off
(philihp's ask, 2026-12-19):

- **Channel** — the bot posts in a server channel that the user linked
  (what stage 05 does today).
- **Direct message** — the bot sends the alert to the user in a Discord DM.

A rule can use one of the two or both. See "Delivery targets".

## What the database shows today (2026-12-18, production)

- 2 linked channels on 2 accounts, both live.
- **0 rows in `notification`, ever.** No den or fuel alert went out. The
  sender has no cron since stage 05 (see its status note), so nothing sends
  a row even when one is queued.
- 17,295 character wallet transactions in the last 30 days. The value of a
  character trade in the last 90 days (`quantity × unit_price`, all
  accounts): median 3.6 M ISK, 90th percentile 146 M, 95th 276 M, 99th
  965 M. A rule at the 95th percentile thus gives approximately 1 alert in
  20 trades. For an active trader, this can be many alerts each day, so the
  rate limit below is necessary.

## Reading of "percentile"

The rule compares **the ISK value of one trade** with **the user's own
trades on the same side** (buys with buys, sells with sells) in the last 90
days, over all characters of the account. "Above the 95th percentile" means
"larger than 95 % of my sells in the last 90 days".

Another reading is possible: the **unit price** compared with the market
(for example, "I sold above the Jita sell price"). That is a different
alert (a good price, not a big trade). It is not in this stage. If the
owner wants it, it becomes a third kind with the same table.

## Data model

### `notification_rule`

One row = one rule of one account.

| column               | type                  | notes                                                                                     |
| -------------------- | --------------------- | ----------------------------------------------------------------------------------------- |
| `id`                 | uuid pk               |                                                                                           |
| `user_id`            | uuid → auth.users     | cascade                                                                                   |
| `kind`               | text                  | `trade` \| `contract` \| `mercenary-den` \| `structure-fuel`                              |
| `enabled`            | boolean               | default true; the switch in settings                                                      |
| `to_channel`         | boolean               | default true; post in the account's server channels                                      |
| `discord_channel_id` | uuid → discord_channel | with `to_channel`: one channel (`kind = 'channel'`); null = every live channel; set null when the channel goes |
| `to_dm`              | boolean               | default false; send a DM to the account's DM target (see "Delivery targets")             |
| `side`               | text                  | trade: `buy` \| `sell` \| `both`                                                          |
| `percentile`         | numeric               | trade: 50–99.9; null when `min_isk` is the only limit                                     |
| `min_isk`            | numeric(20,2)         | trade: a floor that applies also; contract: the limit                                    |
| `contract_events`    | text[]                | contract: subset of `delivered`, `completed`, `failed`                                    |
| `include_corp`       | boolean               | trade/contract: also the corp rows the account can read; default false                   |
| `created_at`         | timestamptz           | **no alert for an event before this time** (see "Backfill")                              |
| `updated_at`         | timestamptz           |                                                                                           |

Typed columns, not a jsonb `params`: a check constraint per kind keeps a
rule valid in the database, the same way as the other tables of this repo.
One more check for every kind: `to_channel or to_dm` (a rule that goes
nowhere is the `enabled = false` switch, not a third state). And
`discord_channel_id is null or to_channel`.

Two booleans, not a `delivery` enum (`channel` | `dm` | `both`): the
settings row shows two switches, and a third way later (ntfy, a webhook) is
one more column, not a rewrite of every value.

RLS: the owner selects, inserts, updates and deletes their own rows. The
`with check` makes sure that `discord_channel_id` is null or a channel of
the same user with `kind = 'channel'`. Service role reads all rows for
detection.

The den and fuel kinds have no parameters in this stage. A migration writes
one enabled row of each kind for each account that has a linked channel,
with `to_channel = true` and `to_dm = false`, so the present behaviour does
not change. A new account gets the two rows when it links its first target
of either kind, with the switch of that kind on. (Built for channels
2026-12-20: a trigger on `discord_channel` insert, migration
`20261220174650`; the DM stage extends it to a `kind = 'dm'` row.)

### `discord_channel` gets a `kind` (delivery targets)

One table keeps every Discord place the bot can write to. A DM is a channel
to Discord too: `POST /users/@me/channels` with `{ recipient_id }` gives back
a DM channel id, and the bot posts to it with the same
`POST /channels/{id}/messages` call that stage 05 uses. So a DM target is one
more row in `discord_channel`, and the outbox, the fan-out and the sender do
not get a second code path.

| column                 | change                                                                                     |
| ---------------------- | ------------------------------------------------------------------------------------------ |
| `kind`                 | **new**, text not null default `'channel'`, check `in ('channel', 'dm')`                   |
| `guild_id`             | becomes nullable; check: not null when `kind = 'channel'`, null when `kind = 'dm'`         |
| `channel_id`           | for a DM: the DM channel id that `POST /users/@me/channels` returned                       |
| `recipient_discord_user_id` | **new**, text; the Discord user who gets the DMs; not null when `kind = 'dm'`, else null |
| `linked_by_discord_user_id` | unchanged; for a DM it is the same user as the recipient                              |

Plus a partial unique index: **one DM target per account**
(`unique (user_id) where kind = 'dm'`). The existing
`unique (user_id, channel_id)` stays.

Not a new `discord_dm` table: `notification.discord_channel_id`, its cascade,
the pending unique index and the `disabled_at` handling all work for a DM row
as they are. A rename of the table to `discord_target` is cleaner in name
but touches every query of stages 03–07 for no behaviour; not in this stage.

**Where the recipient's Discord id comes from.** Only from a proof that the
account owner is that Discord user:

1. **The account's Discord identity** (`auth.identities`, `provider =
   'discord'`, `provider_id` = the Discord user id). Discord sign-in and
   "link Discord" in settings already write it (`src/app/account/discord/`).
   This is the main way.
2. **`/edencom link <code>` run in a DM with the bot.** The interaction has
   no `guild_id` and has `user.id`; the signed interaction proves the
   invoker, and the link code proves the account. The handler writes a
   `kind = 'dm'` row for the invoker. Today the handler refuses this
   ("Run this in a server channel"); it changes to branch on the context.
   For this, the registration script adds `contexts: [0, 1, 2]` (guild, bot
   DM, private channel) and `integration_types: [0, 1]` (guild install, user
   install) to the `/edencom` command.

Owners keep `select` and `delete` on `discord_channel` only. The settings
switch is a server action that reads the Discord identity on the cookie
session (`auth.getUser()`), never from the form, and then writes the row on
the service role, the same as the interactions route writes channel rows.

Never from `linked_by_discord_user_id` of a server channel: whoever ran
`/edencom link` there may be a corp mate who used the owner's code.

**When Discord allows the DM.** A bot can DM a user who shares a server with
it, when that user allows DMs from members of that server. Whether a user
install of the app alone is enough is not clear in Discord's docs; the
implementing PR checks it with a real test DM. Either way the user gets a
clear answer at once, because turning DMs on **sends a test DM before it
saves the row**:

- 2xx → save the row (with the DM channel id), show "on".
- 403 with JSON code `50007` ("Cannot send messages to this user") → save
  nothing, show "Discord refused the DM: share a server with the Edencom.link
  bot and allow DMs from its members". No row, no silent failure later.

### `notification` (no change to the shape)

New `source` keys, one pending row per user, source and target, as before.
A rule with both switches on makes two rows per event, one for each target;
the pending unique index `(user_id, source, discord_channel_id)` keeps one of
each:

- `trade:<transaction_id>`
- `contract:<contract_id>:<event>`
- `trade-digest:<user_id>:<hour unix>` (see "Rate limit")

Add `rule_id uuid references notification_rule(id) on delete set null` so
that settings can show "last alert" per rule. Nullable, because the old
rows have no rule.

## Detection

Detection stays in the extracts, after their write, the same as stages 04
and 07. Each new step is **best-effort**: a failure logs and does not fail
the extract.

### Trades — `character-wallet-transactions`, `corp-wallet-transactions`

The extract upserts with `ignoreDuplicates`. Ask PostgREST to return the
inserted rows (`.select('transaction_id')`); only these are new. Then call
one service-role SQL function:

```
notification_trade_enqueue(p_transaction_ids bigint[], p_scope text) returns int
```

In one statement it:

1. Reads the new trades and their value (`quantity * unit_price`).
2. Finds the enabled `trade` rules of the owning account (character rows:
   the registration's user; corp rows: the user of the registration that
   scanned it, the same people that the RLS of `corp_wallet_transaction`
   lets read it, and only rules with `include_corp`).
3. For each rule with a `percentile`, computes the cutoff with
   `percentile_cont(p) within group (order by value)` over the account's
   trades on that side in the last 90 days. **At least 30 trades** in the
   window, else the percentile part does not match (a new account with 5
   trades must not get an alert on each).
4. Keeps trades with `value > cutoff` and `value >= coalesce(min_isk, 0)`,
   and `date >= rule.created_at` and `date >= now() - interval '1 day'`.
5. Inserts one row per (trade, target) with `on conflict do nothing`; the
   targets of a rule are the ones "Fan-out to targets" below picks.

The cutoff in SQL, not in JS: the window can have thousands of rows per
account, and the database already has the index
`(registration_id, date desc)`.

A pure seam `src/jobs/tradeAlert.js` (tested) makes the message text from
the row that the function returns. The function returns the rows, and the
JS inserts them, the same as `structureFuelNotification.js` does. (Either
place for the insert is fine; the implementing PR picks one.)

### Contracts — `character-contracts`, `corp-contracts`

**Built 2026-12-24** (migration `20261224030248`, `src/jobs/contractAlert.js`, `src/jobs/contractAlertNotification.js`, the contract form in settings). Direct messages (`to_dm`) are not built yet, so a contract rule posts to channels like the other kinds.

`*_contract_status_sync()` already writes a new status row only when the
status moved. Extend its return value from `{ changed, opened }` to also
give the moved contracts: `[{ contract_id, from_status, to_status }]`. A
pure seam `src/jobs/contractAlert.js` (tested) maps a move to an event:

| contract type             | move                                  | event       |
| ------------------------- | ------------------------------------- | ----------- |
| `courier`                 | any → `finished*`                     | `delivered` |
| `courier`                 | any → `failed`                        | `failed`    |
| `item_exchange`, `auction`| any → `finished*`                     | `completed` |

`finished*` = `finished`, `finished_issuer` or `finished_contractor`. The
"from" status can be any status: a courier that is accepted and delivered
between two pulls goes from `outstanding` to `finished` with no
`in_progress` row. A contract seen for the first time (no "from" status)
gives no alert, the same as the backfill rule below.

The value of a contract:

- item exchange / auction: `price` (and `reward` when the issuer pays), the
  ISK that changed hands;
- courier: `collateral`, which is approximately the value of the cargo
  (the reward is small).

A follow-up can value the items at the Jita price of that day
(`asset_value_price`), for an item exchange with a price of 0 (a gift
between alts). It is not in this stage.

Audience: character contracts go to the account of the registration;
corp contracts go to each account with a character in the corporation
(the RLS of `corp_contract`) and a rule with `include_corp`.

A contract between two of the user's own characters is seen by both
registrations. The source key has no registration in it, so the account
gets one alert, not two.

### Fan-out to targets

Every kind, den and fuel included, picks the targets of a rule the same way.
A pure seam `src/jobs/alertTargets.js` (tested) does it:

```
ruleTargets(rule, targets) → target ids
```

- `targets` = the account's `discord_channel` rows with `disabled_at` null.
- From `kind = 'channel'` rows: none when `to_channel` is off; only
  `discord_channel_id` when it is set; else all of them.
- From the `kind = 'dm'` row (at most one): it when `to_dm` is on.
- Empty result → no outbox row, the same as an account with no channel
  today.

`selectUserDiscordChannels` (den) and `selectCorpDiscordChannels` (fuel)
select `kind` and `user_id` as well, and the two enqueue functions call
`ruleTargets` with each account's rule. Without this seam, a DM row would
get every den and fuel alert the day it is written, because both selects
take every live row of the account.

A corp-wide alert (fuel, corp trades and contracts) goes to the DM of each
account that has a rule with `to_dm`, not to the DMs of other members: a DM
only ever goes to the account owner's own Discord user.

### Backfill

A rule never alerts for an event before its `created_at`, and never for an
event older than 1 day. This protects against:

- the first run of a new character (90 days of trades arrive at once);
- `pnpm run import-jeve-transactions` (years of trades);
- a contract that the extract sees for the first time when it is old.

### Rate limit

A trade rule can match many trades in one run. **At most 5 rows per rule
per hour.** When more match, the function writes one digest row instead
(`trade-digest:<user>:<hour>`): "and 14 more trades above your 95th
percentile, total 9.2 b ISK". The digest row is upserted, so the count
grows if more trades come in the same hour.

## Delivery

The sender has no cron. This stage does what stage 05 said must happen when
the bot ships:

- Each enqueue that inserted rows calls `start()` on the
  `discord-notification-send` workflow (once per extract run, not per row).
- The cron comes back as a slow backstop for retries: hourly at :47.

The message is plain text, `allowed_mentions: { parse: [] }`, as in stage
05. The same body goes to a channel and to a DM. Examples:

```
Sold 3 × Revelation in Jita IV - Moon 4 for 4.12 b ISK — top 2 % of your sells (90 days) · Pilot Name
Courier delivered: C-J6MT → Jita, collateral 2.40 b ISK · Pilot Name
Contract completed: 1 × Sotiyo Blueprint for 8.00 b ISK · Corp Name
```

**Lag.** The wallet transaction and contract extracts run every 6 hours,
at each character's own second of the hour. Thus an alert can come up to
approximately 6 hours after the trade. The on-demand "Refresh ESI" button
makes it faster for one character. A faster pull is a different decision
(ESI cache times and cost), not in this stage.

**Privacy.** A channel can be a corp server where other people read. The
message names the character and the ISK. This is the user's choice when
they make the rule; the settings page shows the channel name beside each
rule. A DM is the private way: only the account owner reads it.

**The sender and DMs.** `discordNotificationSend.js` needs no second path:
the embedded select already gives `channel_id`, and a DM row's `channel_id`
is the DM channel. Two changes:

- On a 403, read the JSON `code` of the answer and put it in the log line
  and the `discord.send` metric. `50007` on a DM row means the user closed
  DMs or left the last shared server. `classifyDeliveryStatus` stays as it
  is: 403 is `disabled`, so the DM row gets `disabled_at`, and the settings
  row shows "Discord refused the DM". Turning the switch on again sends a
  new test DM and clears `disabled_at` when it goes through.
- If Discord ever answers 404 for a stored DM channel id, the sender does
  not open a new DM channel by itself; the row is `disabled`, and the
  switch in settings opens a new one. One place opens DM channels, and it
  is the place where the user is looking.

## Settings UI

In the Discord panel of `/account/settings`:

- **Targets.** The linked channels, as today, then one row "Direct
  messages · @discord-name" with a switch. The switch shows only when the
  account has a Discord identity; else the row shows "Link Discord" (the
  existing `linkIdentity` action) and the `/edencom link` hint for a DM. On
  turns the DM target on with the test DM (see "When Discord allows the
  DM"); off deletes the `kind = 'dm'` row. A disabled DM row shows "Discord
  refused the DM".
- **Rules.** One row per rule: kind (trade / contract / den / fuel), the
  parameters as short labels ("sells · 95th pct · ≥ 100 m"), two switches
  **Channel** (with the channel name, or "all channels") and **DM**, the
  date of the last alert, an on/off slider switch (`src/app/switch.tsx`) and
  a delete button. The DM switch is greyed out while the account has no live
  DM target. Turning off the last of Channel and DM is refused (the check
  constraint); the on/off switch is the way to silence a rule.
- An "add rule" button opens a small form: kind, then the fields of that
  kind. Number fields for percentile and ISK (ISK accepts `100m`, `2.5b`).

The house rules apply: no text that explains the rule, labels only; fits at
768 px; switches for on/off. Writes are server actions on the cookie
session (`src/app/account/settings/actions.ts`); RLS enforces the owner.

## PRs, in order

| PR | What                                                                                                                          | Done when                                                                              |
| -- | ----------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| PR | What                                                                                                                          | Done when                                                                              |
| -- | ----------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| 1  | Enqueue sites `start()` the sender; hourly cron backstop                                                                      | A queued row goes out within a minute of the extract, without the cron                 |
| 2  | `notification_rule` (with `to_channel`/`to_dm`) + `notification.rule_id` (schema + migration, seed den/fuel rows), `alertTargets.js`, den and fuel detection read the rule, settings list with switches | Turning off the fuel rule stops the fuel alert; `test/sql/notification_rule.sql` passes; `alertTargets` tests pass |
| 3  | DM targets: `discord_channel.kind` + `recipient_discord_user_id` (schema + migration), the settings DM switch with the test DM, `/edencom link` in a bot DM, `contexts`/`integration_types` on the command, the 403 code in the sender's log | Turning DMs on delivers a test DM; a fuel rule with DM on and Channel off sends the alert only as a DM |
| 4  | Trade rules: `notification_trade_enqueue()`, `tradeAlert.js`, the two transaction extracts, the add-rule form for trades      | Test SQL: a trade above the cutoff makes one row per target, a backfilled trade makes none, the 6th in an hour makes a digest |
| 5  | Contract rules: sync functions return moves, `contractAlert.js`, the two contract extracts, the form for contracts            | A courier that goes `in_progress` → `finished` makes one row per target                |

Renumbered on 2026-12-19, when direct messages came in: the sender PR moved
first (it is the smallest, and without it no alert of any kind goes out),
and DM targets come after the rules, so that `alertTargets.js` exists
before the first `kind = 'dm'` row. In the other order, the den and fuel
selects would send every alert to a new DM at once.

## Open questions for the owner

1. ~~**Percentile reading**~~ — answered 2026-12-18: own trade value, as
   this design says. Price against the market is out of scope.
2. **Corp rows** — default `include_corp` off. Should a corp trade or
   contract alert by default for a director?
3. **Limits** — 5 alerts per rule per hour, then a digest. Correct number?
4. **Default way for a new trade or contract rule** — the message names
   characters and ISK. The design proposes: DM on and Channel off when the
   account has a DM target, else Channel on. Den and fuel stay Channel on,
   because corp mates act on them.

## Out of scope

- Price-against-market alerts (see "Reading of percentile").
- Item valuation of contracts.
- Market order events (an order filled, an order outbid). Wallet
  transactions already show each fill; "outbid" needs the order book of
  each order's type, which nothing pulls.
- Role mentions, ntfy transport, MCP tools to edit rules.
- More than one channel per rule (today: one channel or all of them).
- A DM to a corp mate or to a role. A DM goes only to the account owner.
- Rename of `discord_channel` to `discord_target`.
