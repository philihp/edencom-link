# Ledger stage 5 — stored entries, receivables, and the inventory rules of gate 4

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

Stage 5 ships the container for stored entries and one rule: the receivable.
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

## The receivable rule

From design.md, "a sale on credit". Stage 5 has no inventory, so it posts
only the receivable side. Stage 6 adds the cost side to the same entry kind.

| Event | Entry |
| :---- | :---- |
| A contract of the group completes, kind item exchange, price 0 and reward 0, the acceptor is not in the group, the contract has offered items | debit `1400 Receivables`, credit `4100 Revenue: contract sales`, at the Jita split of the items at the completion time. `estimated: true`. Counterparty: the acceptor |
| ISK arrives: a `player_donation` into a wallet of the group, whose first party is a counterparty with an open receivable | The cash line stays in the view of stage 2 (debit `1000 Cash`, credit `4900`, the account that the map gives a donation). The stored entry moves it: debit `4900` for the amount paid, credit `1400 Receivables` for the estimate, and the difference (paid − estimate) to `4100`, so the sale ends at what was paid |
| An open receivable is older than `WRITE_OFF_DAYS` (30) at the build time | debit `5900 Other expense`, credit `1400 Receivables` |

**Application rule.** One journal row settles one receivable: of the open
receivables of that counterparty, the one whose estimate is nearest the
amount, then nearest in time. The order of evaluation is event time, then
source id, so the result is the same in each build (I-6).

**A contract between two members of the group** posts nothing.

**A contract item with no Jita price** (a supercarrier or titan hull) takes
the `hull_price` row, as the app does. A type with no price at all makes the
entry `estimated` with the amount 0 and a memo code "no price". The page
lists it.

**Stage 5 does not start at 2026-08-16.** A receivable needs a price at the
completion time, not a pool. Thus the receivable run covers all contracts in
the record. A contract before the first Jita capture takes the first price
on record and is marked `exact: false`.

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
itself takes less than 0.2 s. The receivable run is much smaller: one entry
for each zero-price contract and each settlement. The lab run of stage 5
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
| Receivable | For each counterparty: receivables opened − settled − written off = open balance, to the cent | `node:test`; lab |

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
- The receivable entry of stage 5 gets its cost side (`5000 COGS`,
  `1200 Inventory`) in the inventory run.
- A margin shows for a type only when I-13 holds for it, and only for sales
  after the start.

## What stage 5 does not do

- It posts no inventory, no cost of goods sold and no opening stock.
- It shows no new page. `/ledger` gets a "Receivables" block behind the
  flag in the same PR only if the lab shows the read below 1 s.
- It adds no cron. The build runs by hand until gate 5.
- It does not remove `payments.ts`.

## Files

| File | Contents |
| :--- | :------- |
| `supabase/migrations/<clock>_ledger_run.sql` | the three tables, the trigger, `ledger_run_activate()`, `ledger_books`, RLS |
| `schema.sql` | the same objects |
| `src/ledger/build.ts` | the pure fold: events in, entries and lines out |
| `src/ledger/receivable.ts` | the pure receivable rule and the application rule |
| `src/jobs/ledgerBuild.js` | the job: pages in, batches out, budget, checks |
| `src/ledger/labStage5.ts` | the lab runner |
| `test/ledgerBuild.test.ts`, `test/sql/ledger_run.sql` | the tests |
| `docs/ledger/rollback-stage-5.sql` | drops the objects of the stage |

## Status

| Step | State |
| :--- | :---- |
| 1 Design note | ✅ this file, 2026-12-01 |
| 2 Lab | ✅ 2026-12-02 on the owner's computer: [measurements.md](measurements.md) "Stage 5" |
| 3 Tests | ✅ 2026-12-02: `test/ledgerBuild.test.ts` (20 tests), `test/sql/ledger_run.sql` |
| 4 PR, migration | waits for gates 1 to 3, or the owner's word |
| 9 Gate 5 | not started |
