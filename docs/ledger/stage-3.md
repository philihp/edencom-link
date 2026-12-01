# Ledger stage 3 — links and sales net of fees

Stage 3 of [plan.md](plan.md) (layer 3). This note is step 1 of the stage
protocol. It was written on 2026-11-29, during the stage 1 and stage 2 soaks.

## What the gates permit now

Gate 1 (after 2026-12-05) and gate 2 (after 2026-12-13) are not passed. Until
the owner passes gate 2:

- **Permitted:** this note (step 1), the lab build (step 2) and the tests
  (step 3). These change nothing in production.
- **Not permitted:** to merge the stage 3 migration (step 4) and all later
  steps. The stage 3 PRs can be opened for review. They carry a "do not merge
  before gate 2" line. The owner can decide differently, as for stage 2.

The migration gets its timestamp from the clock on the day it merges
(`pnpm run db:new`), because `check-migrations.mjs` refuses a migration that
is older than one on `main`.

## What ships

Two PRs. The contract between them is the section "The trades" below.

| PR | Contents | Migration |
| :- | :------- | :-------- |
| A, "the links" | the view `ledger_trade_link`, the function `ledger_sales()`, the rollback SQL, the SQL tests, the lab run, the fee-rule measurement | one |
| B, "net of fees on /market" | the fees and the net ISK of each trade on `/market`, behind the flag `ledger`; the pure fold; the unit tests | none |

No row is stored. No job is added. No extract job is changed. No source table
is written (I-1). The old `/market` path stays: with the flag off, the page
reads and shows exactly what it does today.

There is no H5 repair PR. Stage 0 refuted H5: the key `transaction_id` loses
no row ([measurements.md](measurements.md)).

## The links

Stage 0 measured how a market trade and its journal row name each other (H6,
H7). The link rule is different for each side.

| Rule | The trade | The journal row | Amount check (I-8) |
| :--- | :-------- | :-------------- | :----------------- |
| `sell_context` | a sell | a `market_transaction` row of the same wallet whose `context_id_type` is `market_transaction_id` and whose `context_id` is the `transaction_id` | amount = quantity × unit price |
| `buy_escrow` | a buy from a sell order | the `market_escrow` row of the same wallet that the trade's `journal_ref_id` names | amount = −quantity × unit price |
| `buy_order_fill` | a buy that filled our buy order | none. The ISK left the wallet as `market_escrow` when the order was placed | no check; the trade is counted as "linked, no journal row" |
| `none` | a trade that no rule links | none | counted and listed |

The one-cent rule of stage 1 applies to the amount check: a difference of
exactly 0.01 ISK is "rounding" and agrees.

Details that the lab fixed:

- The `sell_context` probe reads the wallet's journal one hour each side of
  the trade, so that it uses the (owner, date) index. The lab found the
  journal row at most 1 second from its trade (2 of 2,736 sells not in the
  same second).
- `buy_order_fill` is a buy with no `market_escrow` row at its
  `journal_ref_id`, inside the span of the wallet's journal (a journal row at
  or before the trade and one at or after it). A buy after the newest journal
  row is `none`: its journal was not pulled yet. In the lab, no
  `journal_ref_id` of a fill names a journal row of any wallet.
- A character row with `is_personal` false is a trade that the character made
  for the corporation. The corporation's row of the same trade is in
  `corp_wallet_transaction`, so the view leaves the character row out, as
  `/market` does.

### `ledger_trade_link`

A view with `security_invoker = true` over the two transaction tables and the
two journal tables. One row for each wallet transaction that the caller can
read.

Columns: `wallet_key` (the key that `ledger_cash_line` uses), `scope`
(`character` or `corporation`), `registration_id`, `corporation_id`,
`division`, `transaction_id`, `side` (`sell` or `buy`), `date`, `type_id`,
`quantity`, `unit_price`, `gross` (quantity × unit price), `client_id`,
`location_id`, `link_rule` (the table above), `entry_id` (the journal row, or
null), `journal_amount` (or null), `agrees` (true, false, or null when there
is no journal row).

The view has exactly one row for each transaction row. A test proves this on
rows with known answers: a second journal row that matches must not make a
second view row. If two journal rows match one trade, the view takes the
lowest `entry_id` and `agrees` is false.

## The fees

`transaction_tax` and `brokers_fee` rows carry no context (H7). They cannot be
linked by an id. Stage 3 must find a rule from the data. **The lab measures the
candidate rules first. The owner accepts the rule at gate 3.** Until then the
rule below is a proposal, and PR A can change it if the lab refutes it. If PR
A changes it, PR A changes this note in the same commit and tells PR B.

### Sales tax (proposal)

A `transaction_tax` row is posted with a sell. Candidate rule T1: the tax row
belongs to the sell of the same wallet with the same `date` to the second.

- One sell and one tax row in that second: linked, `tax_basis` = `exact`.
- Several sells and the same number of tax rows in that second: pair them in
  the order of |amount| against the order of `gross`. `tax_basis` = `exact`
  if each pair has the same rate (tax ÷ gross) within 0.01 percentage point,
  else `shared`: the sum of the tax rows is divided by gross.
- No tax row in that second: `sales_tax` = 0 and `tax_basis` = `none`.

The lab reports: the share of sells with `exact`, `shared` and `none`; the
share of `transaction_tax` ISK that no sell takes; the set of rates that it
finds (a rate that is not a plausible sales tax rate is a sign of a wrong
pair).

### Broker fee (rule B1, changed by the lab)

A `brokers_fee` row is posted when an order is placed or changed, not when it
trades. A wallet transaction does not name its order. So a broker fee by trade
is always an estimate. Candidate rule B1, in two steps:

1. Fee to order: the `brokers_fee` row belongs to the order of the same owner
   in `character_order_over_time` whose `issued` time is the fee's `date` to
   the second. An order that is changed gets a new `issued`, so each version
   can take one fee row.
2. Order to trades: the trades of the same owner with the same `type_id`,
   `location_id` and side, with `unit_price` equal to a price of the order,
   and with `date` at or after the first `issued`. The fees of the order are
   divided over these trades by quantity.

`fee_basis` = `order` when both steps link, else `none` with `broker_fee` = 0.

**Changed by the lab (2026-11-29):**

- The fee of a trade must not change with the window. As first written, B1
  read only the fee rows of the window, so an order placed before the window
  gave its trades no fee: a 30-day window put 47% of the broker fee ISK on a
  trade, the full span 81%. Now B1 reads the fee rows and the trades 90 days
  each side of the window (an order lives at most 90 days), and divides the
  fees of an order over all of its trades. The fee of a trade is then the same
  in each window that holds it.
- Step 1 also takes `market_provider_tax` rows. They are the structure
  owner's share of the broker fee, posted in the same second as the
  `brokers_fee` row, and both are on the Broker fees line (5100).
- Step 2 takes a trade up to one day after the order was last seen, because a
  filled order leaves the order list before its last trade is pulled.
- So `unallocated.broker_fee` can be below zero: in a short window, the trades
  can take fees that were paid before the window. See "The trades".

The lab reports: the share of `brokers_fee` ISK that step 1 links; the share
that step 2 puts on a trade; the share of sell value with `fee_basis` =
`order`. There is no corporation order extract (plan section 9). A character's order
list has the orders that the character placed for the corporation
(`is_corporation`); the lab says if these link corporation trades, else
corporation trades get `none`.

If less than about 80% of the broker fee ISK reaches a trade, the
recommendation at gate 3 is: do not show a broker fee for each trade. Show the
broker fees of the window as one total, from the cash ledger, and show for
each trade only the sales tax and "net of tax".

**Fees that no trade takes are not lost.** The cash ledger of stage 2 already
has each fee row on its account. `ledger_sales()` reports the unallocated ISK
of the window so that the totals agree with `/ledger`.

## The trades

### `ledger_sales(p_from date, p_to date, p_scope text default 'group', p_wallet_key text default null) returns json`

The same arguments and the same limits as `ledger_cash_statement()`: the
window is at most 366 days, `p_scope` is `group` or `wallet`, and the group is
`ledger_group()`. SQL, `security invoker`, `stable`, `set jit = off`.

The name is from the plan. The function returns the sells and the buys, because
`/market` shows both.

```json
{
  "window": { "from": "2026-11-01", "to": "2026-12-01" },
  "scope": "group",
  "truncated": false,
  "trades": [
    {
      "wallet_key": "…",
      "transaction_id": 0,
      "side": "sell",
      "date": "2026-11-03T12:00:00+00:00",
      "type_id": 34,
      "quantity": 1000,
      "unit_price": 5.1,
      "gross": 5100,
      "client_id": 0,
      "location_id": 60003760,
      "link_rule": "sell_context",
      "agrees": true,
      "sales_tax": 229.5,
      "tax_basis": "exact",
      "broker_fee": 76.5,
      "fee_basis": "order",
      "net": 4794
    }
  ],
  "totals": {
    "trades": 0, "linked": 0, "no_journal_row": 0, "unlinked": 0, "disagree": 0,
    "gross_sold": 0, "gross_bought": 0,
    "sales_tax": 0, "broker_fee": 0, "net_sold": 0
  },
  "unallocated": { "sales_tax": 0, "broker_fee": 0 }
}
```

Rules of the shape:

- All ISK figures are positive numbers, except `unallocated.broker_fee`,
  which can be below zero (see "Broker fee"). `net` = `gross` − `sales_tax` −
  `broker_fee` for a sell. For a buy, `net` = `gross` + `broker_fee` (the
  cost) and `sales_tax` is 0.
- `transaction_id` with `wallet_key` is the key of a trade. `/market` joins
  on `transaction_id` and the owner (the registration or the corporation).
- At most 20,000 trades, newest first; then `truncated` is true and the
  totals still cover the full window.
- `unallocated` is the `transaction_tax` and `brokers_fee` ISK of the group
  in the window that no trade takes. `totals.sales_tax` +
  `unallocated.sales_tax` equals the "Sales tax" line of
  `ledger_cash_statement()` for the same window and scope, and the same for
  the broker fees. A test proves this. So `unallocated` is the line less what
  the window's trades take: it includes the contract sales tax (also on 5110),
  and for the broker fee it can be below zero.
- A corporation trade is in the group result only when the caller directs the
  corporation (the rule of `ledger_group()`).

### On `/market` (PR B)

With the flag `ledger` on and the caller a Chancellor (the same gate as
`/ledger`):

- The page reads `ledger_sales()` one time for its window, next to the reads it
  makes today. It does not replace them.
- Each market trade in the trade list shows its sales tax, its broker fee and
  its net ISK. A fee with basis `shared` or `order` shows as an estimate (`≈`).
  A trade with basis `none` shows `—`, not 0.
- The overview shows the window totals: gross sold, sales tax, broker fees,
  net sold, and the unallocated fees.
- A contract trade shows no fee (out of scope for stage 3).
- If `ledger_sales()` fails or is slow, the page shows the trades as today and
  one line that says the fees are not available. The page must not fail.

With the flag off, the page makes no ledger read and shows no new column.

The pure fold (trade list + the JSON → the rows that the page draws) is in
`src/app/market/net.ts` with tests under `node:test`.

## Checks

| ID | Check | Where |
| :- | :---- | :---- |
| I-1 | No write to a source table. The migration makes a view and a function only | CI check of stage 1 |
| I-8 | For each trade with a journal row, the journal amount equals quantity × unit price (one cent is rounding). The lab reports the count of `agrees` false and lists each one | lab; `test/sql`; gate 3 |
| I-11 | An outsider reads zero rows from `ledger_trade_link` and gets an empty result from `ledger_sales()`. A member who is not a director gets no corporation trade in the group result | `test/sql` |
| Fees | The allocated and the unallocated fees sum to the fee lines of the cash statement | `test/sql`; lab |
| Parallel run | The turnover on `/market` with the flag on equals the turnover with the flag off, for the same window. Each difference is listed and explained | lab figures in PR A; the page in PR B |

The daily `ledger-check` job is not changed in stage 3. The I-8 count is read
from `ledger_sales()` (the `disagree` total) during the soak.

## Budget

No stored rows, so no row budget. The read time is the budget: the lab measures
`ledger_sales()` for the group for 30, 90 and 366 days. The 90-day read must be
below 2 seconds, because `/market` reads it on each page load and
`authenticated` has an 8-second statement limit. If it is not, PR A reports the
plan and proposes an index or a narrower read before the PR opens.

## Rollback

`docs/ledger/rollback-stage-3.sql` drops the function and the view. Turning the
flag off removes the columns from `/market` at once. No stored row exists, so
no history can be lost.

## Soak and gate

Soak: 7 days after the production check (one read of `/market` with the flag
on, by the owner or in the owner's browser). Gate 3: the link coverage and the
agreement (I-8) are reported; the fee measurements are reported; the owner
accepts the fee rule, or chooses "tax for each trade, broker fees as a total".

## Lab result

Run on 2026-11-29 (`pnpm run ledger-lab-stage3 -- setup`, then `measure`;
[lab.md](lab.md) "Stage 3"). The copy read production only: 424 pages, the
slowest 1.0 s, no error. The copy holds 13,391 character trades (from
2026-05-01, when the transaction extract starts), 2 corporation trades, 2
character trades for the corporation, and 2,290 order versions of 869 orders
(from 2026-07-13, when the order history starts; no corporation order).

**The view.** 13,391 rows for 13,391 trades that `/market` counts; no trade
has two rows.

| Side | Rule | Trades | Share of the side |
| :--- | :--- | -----: | ----------------: |
| sell | `sell_context` | 2,736 | 100% |
| buy | `buy_escrow` | 3,727 + 2 corporation | 35% |
| buy | `buy_order_fill` | 6,923 | 65% |
| buy | `none` | 3 | 0.03% |

The 3 `none` buys are newer than the newest journal row of their wallet in
the copy: the journal had not been pulled since those trades. The next journal
pull links them.

**I-8.** 6,465 trades have a journal row, and all 6,465 agree to the cent
(none needed the one-cent rule). 0 disagree, so there is nothing to list.

**T1, sales tax: confirmed.** 2,733 of 2,736 sells (99.89%) are `exact`, 0
`shared`, 3 `none`. The rates it finds: 3.38% (2,712 sells) and 3.37% (17)
are the 7.5% base less Accounting V; 7.50% (4) is a character without
Accounting. No rate is implausible, so no pair is wrong. Of 33.92B ISK of
`transaction_tax`, 17.5M (0.05%) is taken by no sell.

**B1, broker fee: passes where the order history exists.**

| Span | Step 1: fee ISK that names an order | Fee ISK on a trade | Sell value with `order` |
| :--- | ----------------------------------: | -----------------: | ----------------------: |
| 2026-05-01 to 2026-07-12 (no order history) | 16.5% brokers_fee, 12.6% provider tax | — | — |
| 2026-07-13 to 2026-11-29 | 95.8% brokers_fee, 95.6% provider tax | 88.3% | 90.9% |
| last 90 days | | 115% (trades take fees paid before the window) | 91.6% |
| last 30 days | | 114% | 82.8% |

No fee row named more than one order version. The broker fee rate of a
trade that takes one is 0 to 4% of gross for 95% of the sell value. 32 sells
and 49 buys take more than 10%: small fills of orders that were changed many
times, so all their change fees fall on few units. That is a correct
division, but it is an estimate, and the page shows it with `≈`.

The 80% line of this note is met (88%) for trades from 2026-07-13. A trade
before that date gets `none`, because its order is not in the order history.
Corporation trades: the copy has no corporation order and no corporation
broker fee row, so corporation trades get `none`; the 2 corporation trades
are buys from a sell order, which pay no broker fee.

Recommendation for gate 3: keep B1 for each trade, with `≈`, and keep the
window's total from the cash ledger beside it.

**Fees.** For 2025-12-01 to 2026-12-01, allocated + unallocated equals the
cash statement line to the cent: 55,280,701,196.21 (5100) and
61,767,787,355.95 (5110).

**Parallel run.** For each month from 2026-05 to 2026-11 and each side, the
trade count and the gross of `ledger_sales()` equal those of the `/market`
rule: 0.00 ISK difference in all 14 rows.

**Read time.** The group, JIT off, three runs each: 30 days 0.17 to 0.19 s,
90 days 0.24 to 0.26 s, 366 days 0.39 to 0.43 s. The 90-day budget is 2 s.
The function also sets `enable_nestloop = off`: its CTEs over the view are
estimated at one row, and with nested loops the 90-day read took 1.2 s and
the 366-day read 14 s. The view's lateral probes still run as probes.

## The unallocated broker fee below zero (measured 2026-12-01)

The production check showed −1,454 M ISK of unallocated broker fees for the
90-day read. A new lab copy (2026-12-01, 425 pages, slowest page 1.0 s) gives
the cause. It is timing, not a double count.

A broker fee is paid when the order is placed. Rule B1 puts it on the trades
of the order, which come later. So a window takes fees that were paid before
it, and leaves fees whose orders did not trade yet.

| Window | On trades (M ISK) | Unallocated (M ISK) | Broker fees line (M ISK) |
| :----- | ----------------: | ------------------: | -----------------------: |
| 2026-07 | 1,751 | 3,462 | 5,213 |
| 2026-08 | 2,660 | 1,871 | 4,531 |
| 2026-09 | 3,828 | 828 | 4,656 |
| 2026-10 | 5,161 | −1,767 | 3,394 |
| 2026-11 | 2,052 | −179 | 1,872 |
| 2026-07-13 to 2026-12-01 | 15,571 | 2,041 | 17,612 |

From the start of the order history to today, the trades take 88% of the
fees and no more. The fees paid fell each month from September, and the
trades of October and November took fees that were paid in July to
September. In each window the identity holds: on trades + unallocated = the
line.

Two limits for gate 3:

- **The label.** "Fees no trade takes" is not correct for a figure below
  zero. A better label is "broker fees paid in the window, less the fees on
  its trades", or the tile shows the line of the window and the fees on its
  trades as two figures.
- **The fee of a trade depends a little on the window.** Step 2 of B1 divides
  the fee of an order over its trades that are at most 90 days from the
  window. The three months read one at a time put 11,040 M ISK on trades; the
  90-day read puts 11,421 M ISK on the same trades (3.4% more). `/market`
  always reads the same 90 days, so the page agrees with itself. A read with
  another window can show another fee for the same trade.

## Status

| Step | State |
| :--- | :---- |
| 1 Design note | ✅ this file, 2026-11-29 |
| 2 Lab | ✅ 2026-11-29, "Lab result" above |
| 3 Tests | ✅ `test/sql/ledger_sales.sql`, 2026-11-29 |
| 4 PR, migration | ✅ PR A (#1360) and PR B (#1358) merged 2026-11-29 by the owner's decision, before gate 2. Migration `20261129054623` applied 2026-11-29 |
| 5 Dry run | not applicable: no stored row, no backfill |
| 6 Production check | ✅ 2026-11-30 00:15 UTC: one read of `/market` in the owner's browser with the flag on. The page shows the broker fee and the cost of each purchase and the fee totals. No "fees are not available" line. Purchases, 30 days: 1,069 trades, broker fees ≈ 152.6 M ISK, 1,027 trades without a fee (buys from a sell order pay none). Fees that no trade takes, 2026-09-01 to 2026-12-01: −1,454 M ISK |
| 7 Rollback | `rollback-stage-3.sql`, tested in `test/sql/ledger_sales.sql` |
| 8 Soak | 🔧 2026-11-30 → 2026-12-07 |
| 9 Gate 3 | waits for the soak. To judge: the fee rule, the label of the unallocated figure, and the window dependence of B1 (section "The unallocated broker fee below zero") |
