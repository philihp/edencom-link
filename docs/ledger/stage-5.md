# Ledger stage 5 — stored entries, contract sales, and the inventory rules of gate 4

Stage 5 of [plan.md](plan.md) (layer 4). This note is step 1 of the stage
protocol. It was written on 2026-12-01, after gate 4, during the soaks of
stages 1, 2 and 3.

## Gate 4: the decision

On 2026-12-01 the owner said **go** for inventory, with these rules. The
figures are in [measurements.md](measurements.md) "Stage 4", "Way C" and
"Way D" (PR #1376).

| Subject | Decision |
| :------ | :------- |
| Go or stop | **Go.** The owner: margin on built goods is an important feature. |
| Start | **2026-08-16 09:00 UTC**, the first whole hour after the first Jita price capture. No inventory and no margin before that time. |
| Opening stock | The stock of the group at the start, at the Jita split of that time, marked "opening estimate". It includes the asset versions, the items in open sell orders, the items in open contracts of the group, and the jobs that run over the start (way D). |
| A unit with no source | The owner's rule: an input comes from a buy in Jita, a buy in C-J6, a contract bought, a contract given, or (rarely) a find. A unit of unknown origin is marked "unknown origin" and takes the Jita split at the time it was found. A raw mineral with no source is taken as bought at the Jita split, because it could be mined. |
| Time found | The first asset version that shows the units, else the time of the event that uses them. |
| Cost method | **Moving average.** With the rules above, FIFO and moving average differ by less than 1% of cost of goods sold. Moving average writes fewer rows. The method stays a parameter of the run. |
| I-13 limit | 2%, as proposed. At that limit, types with 51% of sales value agree. A type below the limit shows turnover only. |

The first proposal (stop below 60% known cost) is replaced by this decision.
With way D, cost of goods sold from the record is 8% in September, 37% in
October and 65% in November. The opening estimate goes down by about half
each month.

### What gate 4 leaves open

1. **Negative margins.** 10 of the 19 types with most sales value show a
   negative margin in way D. One cause is known: the job bill has no
   structure and no rig bonus, so a job takes about 5% too much input. Stage
   6 must use the bill that `asset_value_jobs()` uses (ME, role bonus, rig ×
   security). No margin shows on a page before the negative margins are
   examined again with that bill.
2. **Sources that the record does not have.** Reprocessing, compression and
   PI types have no source row. They take the unknown-origin rule.
3. **A job of a corporation outside the group** (for example a copy job)
   gives units with no source. They take the unknown-origin rule.

## What stage 5 ships

Stage 5 ships the container for stored entries and one rule: the contract
sale (rule version 2: customer deposits, advance sales and gifts).
It ships no inventory entry. Stage 6 adds inventory as a new run kind in the
same container.

| Object | Contents |
| :----- | :------- |
| `ledger_run` | one row for each build: id, group (the owner's `user_id`), kind, parameters (jsonb), rule version, the newest source ids read, the row counts, the checksum, the check results, status (`building`, `checked`, `active`, `retired`), times |
| `ledger_entry` | `run_id`, entry id in the run, event time, source kind, source id, `estimated` (boolean), memo code |
| `ledger_line` | `run_id`, entry id, account (a `ledger_account` code), amount in integer cents, entity (a registration uuid or a corporation id), counterparty id, `type_id` and units where they apply |
| Balance trigger | a deferred constraint trigger: the lines of an entry sum to zero at commit (I-4) |
| `ledger_run_activate(run_id)` | sets one run `active` and the run before it `retired`, in one statement, only if the status is `checked` (I-10). Service role only |
| `ledger_books` (view) | the cash lines of stage 2 union the lines of the active run. Security invoker |
| Build job | `ledger-build` (`src/jobs/ledgerBuild.js`): a full replay for one group, `--dry-run`, a row budget (I-14). No cron in this stage |

**RLS.** A group reads its own runs, entries and lines: `ledger_run.user_id =
auth.uid()`, and the other two tables through the run. An outsider reads
zero rows (I-11). A member of a corporation who is not a director gets no
group view, as in stage 2 (`ledger_group()`). Writes are service role only.
The service role gets no `DELETE` grant on a run that is `active`.

**No write to a source table.** The build reads the contract tables and the
journals. It writes only to the three new tables (I-1).

## The contract-sale rule (rule version 2)

Rule version 1 (PR #1379) took each zero-price contract to an outsider as a
sale on credit: a receivable at the Jita split, settled by a later
`player_donation`, written off after 30 days. The lab found 15 such
contracts, 46.6 B ISK, none settled. On 2026-12-03 the owner said what they
are: "those are all gifts, except those capital ships were paid for in
advance"; the window: "90 days is a good window"; the payee: "it would be to
the same character or corp". Rule version 2 follows that. The run kind
keeps the name `receivable`.

| Event | Entry |
| :---- | :---- |
| A `player_donation` into a wallet of the group, money in, whose first party is not in the group | **Deposit.** The cash line stays in the view of stage 2 (debit `1000 Cash`, credit `4900`). The stored entry moves it to the liability: debit `4900`, credit `2200 Customer deposits`. Counterparty: the payer |
| A contract of the group completes, kind item exchange, price 0 and reward 0, the acceptor is not in the group, the contract has offered items, **and** the acceptor has open deposits into the wallet of the issuing character or of the issuer's corporation, at most `DEPOSIT_DAYS` (90) before the completion | **Advance sale.** The contract takes all of those deposits: debit `2200` for each, credit `4100 Revenue: contract sales` for the amount paid, split over the item types by their Jita value at the completion hour (a `hull_price` row wins; with no price at all, by units). `estimated` when there is more than one type |
| The same contract with no such deposit | **Gift.** No entry in stage 5. Stage 6 gives it the cost side: the items leave stock as a gift expense |
| A deposit that no contract took, `DEPOSIT_DAYS` after it came | **Released:** debit `2200`, credit `4900`. It ends as other income, as stage 2 shows it. A deposit whose limit is after `asOf` stays open |

**Order.** Event time, then source id (`contract:` before `journal:` at one
second), so the result is the same in each build (I-6). `asOf` is the newest
journal row of the group, not the clock.

**Parameters of the run.** `deposit_days` (90) and `as_of` are in
`ledger_run.params`; `rule_version` is 2.

**What the rule leaves out (proposals, for the owner).**

- A payment from the acceptor's **corporation**, or by another route than a
  `player_donation` (for example an ISK contract), does not make a deposit
  that a contract takes. The lab counts these as readings B to D
  ([measurements.md](measurements.md) "Stage 5, rule version 2"), so the
  owner can decide if the rule must take them.
- A payment **after** the contract does not make it a sale. Version 1 looked
  for one for 30 days and found none.
- When one payment is for several contracts, the first contract takes all
  of it, and the next ones are gifts. The revenue total is right; its split
  over the contracts is not.

**A contract between two members of the group** posts nothing.

**A contract item with no Jita price** (a supercarrier or titan hull) takes
the `hull_price` row, as the app does. A type with no price at all makes the
entry `estimated` with the amount 0 and a memo code "no price". The page
lists it.

**Stage 5 does not start at 2026-08-16.** An advance sale needs a price at
the completion time (for the split), not a pool. Thus the run covers all
contracts in the record. A contract before the first Jita capture takes the first price
on record and is marked `exact: false`.

## Rule version 3: capital ships

On 2026-12-08 the owner said how capital ships are sold: "i will often
build capital ships as requests from other players, with the details of the
arrangement handled directly. for supercapitals, these deals can last 6+
months normally. i try to do payment with the ship contract though, or from
the same character. if a different person paid, we need to treat it
separately". Rule version 3 changes version 2 in four places. No new
migration: the accounts, the tables and the checks stay the same.

**A capital contract.** A zero-price contract is a capital contract when
one of its offered items is a hull of a capital or supercapital SDE group
(`CAPITAL_GROUPS` in `src/ledger/receivable.ts`): Titan 30, Dreadnought 485,
Freighter 513, Carrier 547, Supercarrier 659, Capital Industrial Ship 883,
Jump Freighter 902, Force Auxiliary 1538, Lancer Dreadnought 4594. The rule
reads the group of each offered type from `sde_published_type`, never a list
of type ids, so a new hull in one of these groups counts by itself. The lab
prints the names of these group ids from `sde_group`, to check them.

**The window depends on the contract.** An ordinary contract takes the
acceptor's deposits of at most `DEPOSIT_DAYS` (90) before it; a capital
contract takes those of at most `CAPITAL_DAYS` (365).

**The release rule (proposal).** A deposit of at least `HOLD_MIN_CENTS`
(500,000,000 ISK) is held `CAPITAL_DAYS` (365) before it is released; a
smaller one is released after `DEPOSIT_DAYS`, as in version 2. The rule does
not look ahead: when the deposit comes, the build cannot know if a capital
contract will follow, so the size of the payment decides. 500,000,000 ISK is
under the price of the cheapest capital hull, so one instalment of a capital
deal is held. A held deposit older than 90 days is not taken by an ordinary
contract. The lab measures the other choices (no hold, 1,000,000,000,
100,000,000, every deposit) against the deposits version 2 released
([measurements.md](measurements.md) "Stage 5, rule version 3").

**Payment not found.** A capital contract with no deposit to take is not a
gift. It posts nothing (as a gift) and the result lists it in
`paymentNotFound`; the report counts it and its Jita estimate. A zero-price
contract with no capital hull and no deposit stays a gift.

**The same person.** The rule matches only the acceptor's own payments into
the issuing character or its corporation. A payment by a different person
(another character, the acceptor's corporation) is never matched by the
rule; the owner links it by hand (below).

**Parameters of the run.** `as_of`, `deposit_days` (90), `capital_days`
(365) and `hold_min_isk` (500000000.00) are in `ledger_run.params`;
`rule_version` is 3.

### The manual link (design only)

No page and no table in this PR. The design, for a later stage:

- **Table** `ledger_payment_link`, keyed `user_id` (the account whose ledger
  it is), with one row for each link: the ship contract (`contract_id` and
  its owner, a registration or a corporation, as the contract tables key
  it), the payment (`source_kind` `journal` or `contract`, and the key:
  `registration_id` or `corporation_id` + `division`, and `entry_id`, for a
  journal row; the owner and `contract_id` for an ISK-only contract), and
  `created_by`, `created_at`. One payment links to one ship contract at most
  (a unique key on the payment); one ship contract can have many payments.
- **Who.** Owner-only RLS, as the ledger tables. A link names only rows the
  owner can read: the check is that the journal row is in a wallet of the
  group with money in, the payment contract is ISK-only and finished, and
  the ship contract is a zero-price contract of the group. The rule then
  does not ask who paid.
- **The rule.** The build reads the links as one more source. A linked
  payment is a deposit of the payer as usual, but only its ship contract can
  take it, with no window, and it is never released while the link holds. A
  linked ship contract takes its linked payments first, then the automatic
  ones. A ship contract that was "payment not found" becomes an advance sale.
  The checksum changes with the links, so a new link needs a new run (I-6:
  the same sources, which now include the links, give the same checksum).
- **The page** (later): on the contract page (`/contract/[contractId]`) of a
  zero-price contract of the group, the owner picks the payment from a list
  of the group's money-in journal rows and ISK-only contracts around the
  contract's dates. The lab's "other payment routes" are the first list to
  show.

## The build

A build is a pure fold over events in event-time order for one group. It is
not incremental.

1. Insert a `ledger_run` row with status `building`.
2. Read the sources in pages (index range scans, at most 1,000 rows a page).
3. Fold the events into entries and lines (`src/ledger/build.ts`, pure,
   tested). All amounts are integer cents (`src/ledger/money.ts`).
4. Write the entries and lines in batches. Stop above the row budget.
5. Run the checks in the database. Set the status to `checked`, or leave it
   `building` with the failed checks recorded.
6. `ledger_run_activate()` is a separate call. In stage 5 the owner or the
   gate review makes it. It is not automatic.

**Budget from the stage 4 lab.** A full inventory run for the group writes
about 29,000 to 34,000 entries and 91,000 to 114,000 lines, and the replay
itself takes less than 0.2 s. The contract-sale run is much smaller: one
entry for each payment from an outsider, each release and each advance
sale. The lab run of stage 5
gives the count. The budget is the lab count plus 20%.

**Old runs.** A `retired` run is deleted later in small batches (at most
5,000 rows a statement, with a pause), never in the same job run as a build.
The two newest retired runs are kept, so that "go back" is always possible.

## Parallel run with `payments.ts`

`/market` matches a zero-price contract to a payment in
`src/app/market/payments.ts` (a time-window match: the nearest
`player_donation` in 24 hours on each side of the acceptance). For 14 days the two
rules run side by side. A report lists each contract where they differ:
matched by one rule only, or matched to a different payment. The report
gives counts and ISK totals only. `payments.ts` stays until the owner
removes it.

The build job gives the report: `pnpm run ledger-build -- --user <uuid>
--dry-run` prints it as `parallel` (`src/ledger/parallelReport.ts`, tested).
`totals` has one row for each outcome (`same`, `different`, `rule_only`,
`payments_only`, `none`); `disagreements` lists each contract that is not
`same`, with the journal row each rule took. A dry run writes nothing.

First read, 2026-12-25 (as of 00:54 UTC; checksum unchanged from run 1):
one `rule_only` contract (the advance sale of 5.6 B ISK, paid more than 24
hours before acceptance, so `payments.ts` cannot see it), 18 `none`
(gifts and payment not found, 45.7 B ISK at the estimate), no `different`
and no `payments_only`. The one difference is the case the deposit rule was
made for.

## Checks

| ID | Check | Where |
| :- | :---- | :---- |
| I-1 | The build writes to no source table | the CI check of stage 1; row counts before and after in the job |
| I-4 | Each entry sums to zero | the constraint trigger; `test/sql/ledger_run.sql` |
| I-6 | Two builds from the same sources give the same checksum | lab; `node:test`; gate 5 |
| I-10 | A reader sees one run. A run that is not `checked` cannot become `active` | `ledger_run_activate()`; `test/sql` |
| I-11 | An outsider reads zero rows from the three tables and the view | `test/sql` |
| I-12 | Assets = liabilities + equity for the group, over `ledger_books` | lab |
| I-14 | The job stops above its row budget and reports | the job; `node:test` |
| Deposit | For each counterparty: deposited − taken − released = open deposits, to the cent; in the database, no counterparty has a debit `2200` balance (`ledger_run_check()` `deposit`) | `node:test`; lab; `test/sql` |

## The stage protocol for stage 5

| Step | In stage 5 |
| :--- | :--------- |
| 1 Design note | this file |
| 2 Lab | the three tables, the trigger, the build and the receivable rule on the lab copy. The copy of stage 4 has all tables that the rule needs |
| 3 Tests | `test/ledgerBuild.test.ts`, `test/sql/ledger_run.sql` (balance trigger, RLS, activate and go back, rollback) |
| 4 PR, migration | one PR with one migration and `docs/ledger/rollback-stage-5.sql` |
| 5 Dark | behind the flag `ledger`, owner's account only |
| 6 Dry run | `pnpm run ledger-build -- --dry-run` in production, compared with the lab |
| 7 Live | one build with the budget, then `ledger_run_activate()` |
| 8 Soak | 14 days, with the parallel run |
| 9 Gate 5 | two builds give one checksum; the pointer change and the change back are shown in production |

Steps 1 to 3 change nothing in production, so the open gates of stages 1 to
3 do not stop them. Step 4 puts a migration in production. By the plan it
waits for gates 1, 2 and 3 (after 2026-12-13), unless the owner says to
merge before, as for stages 2 and 3.

## What stage 6 takes from gate 4

Recorded here so that stage 6 starts from the decision and not from the
first design of stage 4.

- A run kind `inventory` with the parameters: start time, cost method,
  I-13 limit, rule version.
- Opening stock entries at the start: asset versions, sell-order escrow,
  contract escrow, jobs in progress. Each is `estimated`, class "opening".
- The replay of `src/ledger/replay.ts` (PR #1376) with the `fill` rule of
  way C. Each lot and each sale carries its estimated cost by class
  (opening, minerals, other raw inputs, other types), so a page can show how
  much of a margin is an estimate.
- The job bill with ME, role bonus and rig × security, as
  `asset_value_jobs()` computes it.
- The advance sale of stage 5 gets its cost side (`5000 COGS`,
  `1200 Inventory`) in the inventory run, and a gift gets a gift expense
  against `1200 Inventory`.
- A margin shows for a type only when I-13 holds for it, and only for sales
  after the start.

## What stage 5 does not do

- It posts no inventory, no cost of goods sold and no opening stock.
- It shows no new page.
- It adds no cron. The build runs by hand until gate 5.
- It does not remove `payments.ts`.

## Files

| File | Contents |
| :--- | :------- |
| `supabase/migrations/20261201184116_ledger_run.sql` | the three tables, the trigger, `ledger_run_activate()`, `ledger_books`, RLS (PR #1379) |
| `supabase/migrations/20261203162505_ledger_deposits.sql` | rule version 2: account `2200 Customer deposits`, the `deposit` check in `ledger_run_check()` |
| `schema.sql` | the same objects |
| `src/ledger/build.ts` | the pure fold: events in, entries and lines out |
| `src/ledger/receivable.ts` | the pure contract-sale rule (deposits, advance sales, gifts, payment not found, releases) and the Deposit check |
| `src/jobs/ledgerBuild.js` | the job: pages in, batches out, budget, checks |
| `src/ledger/labStage5.ts` | the lab runner |
| `test/ledgerBuild.test.ts`, `test/sql/ledger_run.sql` | the tests |
| `docs/ledger/rollback-stage-5.sql` | drops the objects of the stage |

## Status

| Step | State |
| :--- | :---- |
| 1 Design note | ✅ this file, 2026-12-01 |
| 2 Lab | ✅ 2026-12-02 on the owner's computer: [measurements.md](measurements.md) "Stage 5" |
| 3 Tests | ✅ 2026-12-02: `test/ledgerBuild.test.ts` (20 tests), `test/sql/ledger_run.sql`. Rule version 2, 2026-12-03: 21 tests, the SQL test with the `deposit` check |
| 4 PR, migration | ✅ PR #1379 merged 2026-12-02 (the migration is applied in production). Rule version 2 is a new PR with a new migration |
| Rule version 2 | 2026-12-03: gifts and customer deposits (this section "The contract-sale rule"); lab in [measurements.md](measurements.md) "Stage 5, rule version 2" |
| Rule version 3 | 2026-12-08: capital ships (section "Rule version 3"): the 365-day window by SDE group, the hold of large deposits, "payment not found", the design of the manual link. No migration. Lab in [measurements.md](measurements.md) "Stage 5, rule version 3" |
| 9 Gate 5 | not started |
