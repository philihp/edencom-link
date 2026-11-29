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

### Broker fee (proposal)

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

- All ISK figures are positive numbers. `net` = `gross` − `sales_tax` −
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
  the broker fees. A test proves this.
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

## Status

| Step | State |
| :--- | :---- |
| 1 Design note | ✅ this file, 2026-11-29 |
| 2 Lab | not started |
| 3 Tests | not started |
| 4 PR, migration | waits for gate 2 |
| 5–9 | wait |
