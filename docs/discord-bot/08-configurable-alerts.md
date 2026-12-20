# Stage 08 — Alerts the user configures: large trades, expensive contracts

**PR size:** four small PRs · **Depends on:** 03 + 05 · **Status:** design (2026-12-18)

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
| `discord_channel_id` | uuid → discord_channel | null = every live channel of the account; set null when the channel goes                                         |
| `side`               | text                  | trade: `buy` \| `sell` \| `both`                                                          |
| `percentile`         | numeric               | trade: 50–99.9; null when `min_isk` is the only limit                                     |
| `min_isk`            | numeric(20,2)         | trade: a floor that applies also; contract: the limit                                    |
| `contract_events`    | text[]                | contract: subset of `delivered`, `completed`, `failed`                                    |
| `include_corp`       | boolean               | trade/contract: also the corp rows the account can read; default false                   |
| `created_at`         | timestamptz           | **no alert for an event before this time** (see "Backfill")                              |
| `updated_at`         | timestamptz           |                                                                                           |

Typed columns, not a jsonb `params`: a check constraint per kind keeps a
rule valid in the database, the same way as the other tables of this repo.

RLS: the owner selects, inserts, updates and deletes their own rows. The
`with check` makes sure that `discord_channel_id` is null or a channel of
the same user. Service role reads all rows for detection.

The den and fuel kinds have no parameters in this stage. A migration writes
one enabled row of each kind for each account that has a linked channel, so
the present behaviour does not change. A new account gets the two rows when
it links its first channel (a trigger on `discord_channel` insert; built
2026-12-20, migration `20261220174650`).

### `notification` (no change to the shape)

New `source` keys, one pending row per user, source and channel, as before:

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
5. Inserts one row per (trade, channel) with `on conflict do nothing`.

The cutoff in SQL, not in JS: the window can have thousands of rows per
account, and the database already has the index
`(registration_id, date desc)`.

A pure seam `src/jobs/tradeAlert.js` (tested) makes the message text from
the row that the function returns. The function returns the rows, and the
JS inserts them, the same as `structureFuelNotification.js` does. (Either
place for the insert is fine; the implementing PR picks one.)

### Contracts — `character-contracts`, `corp-contracts`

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
05. Examples:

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
rule.

## Settings UI

In the Discord panel of `/account/settings`, under the linked channels, a
list of rules. One row per rule:

- kind (trade / contract / den / fuel), the parameters as short labels
  ("sells · 95th pct · ≥ 100 m"), the channel (or "all channels"), the date
  of the last alert, a slider switch (`src/app/switch.tsx`) and a delete
  button.
- An "add rule" button opens a small form: kind, then the fields of that
  kind. Number fields for percentile and ISK (ISK accepts `100m`, `2.5b`).

The house rules apply: no text that explains the rule, labels only; fits at
768 px; switches for on/off. Writes are server actions on the cookie
session (`src/app/account/settings/actions.ts`); RLS enforces the owner.

## PRs, in order

| PR | What                                                                                                                          | Done when                                                                              |
| -- | ----------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| 1  | `notification_rule` + `notification.rule_id` (schema + migration, seed den/fuel rows), den and fuel detection read the rule, settings list with switches | Turning off the fuel rule stops the fuel alert; `test/sql/notification_rule.sql` passes |
| 2  | Enqueue sites `start()` the sender; hourly cron backstop                                                                      | A queued row goes out within a minute of the extract, without the cron                 |
| 3  | Trade rules: `notification_trade_enqueue()`, `tradeAlert.js`, the two transaction extracts, the add-rule form for trades      | Test SQL: a trade above the cutoff makes one row, a backfilled trade makes none, the 6th in an hour makes a digest |
| 4  | Contract rules: sync functions return moves, `contractAlert.js`, the two contract extracts, the form for contracts            | A courier that goes `in_progress` → `finished` makes one row per channel               |

PR 2 can go before PR 1. It is the smallest, and without it no alert of any
kind goes out.

## Open questions for the owner

1. ~~**Percentile reading**~~ — answered 2026-12-18: own trade value, as
   this design says. Price against the market is out of scope.
2. **Corp rows** — default `include_corp` off. Should a corp trade or
   contract alert by default for a director?
3. **Limits** — 5 alerts per rule per hour, then a digest. Correct number?

## Out of scope

- Price-against-market alerts (see "Reading of percentile").
- Item valuation of contracts.
- Market order events (an order filled, an order outbid). Wallet
  transactions already show each fill; "outbid" needs the order book of
  each order's type, which nothing pulls.
- Role mentions, ntfy transport, MCP tools to edit rules.
