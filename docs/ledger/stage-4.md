# Ledger stage 4 — decision gate for inventory (lab only)

Stage 4 of [plan.md](plan.md) (layer 5, before it is built). This note is
step 1 of the stage protocol. It was written on 2026-11-30, during the soaks
of stages 1, 2 and 3.

## What the gates permit now

Stage 4 changes nothing in production: no migration, no job, no page, no
flag. It is a prototype on the lab copy and one report. Thus the gates of
stages 1 to 3 do not stop it. The steps 4 to 8 of the stage protocol (PR with
a migration, dark, dry run, live, soak) do not apply. The steps that apply:

| Step | In stage 4 |
| :--- | :--------- |
| 1 Design note | this file |
| 2 Lab | the prototype and its run on the lab copy |
| 3 Tests | the pure replay under `node:test` |
| 9 Gate 4 | the owner says go or stop for inventory, and chooses the cost method |

The code of the prototype merges as lab tools only (`src/ledger/`), as the
stage 0 tools did. Each lab command refuses a database that is not on this
computer (`labGuard.ts`).

## The question

Can the ledger give a cost to the goods that the group sells, well enough to
show a margin? Stage 4 answers with four figures:

1. **Known cost.** The share of sales value (ISK) whose units have a cost
   from the record.
2. **Unit agreement (I-13).** For each type, the units that the replay holds
   at the end, against the units in the asset snapshot.
3. **Method difference.** Cost of goods sold with FIFO against moving
   average, in total and for the types with most sales value.
4. **Cost of a run.** The run time, and the rows that a stored run would
   write (the budget for stages 5 and 6).

## The replay

One replay for the group of the owner (`ledger_group()` of stage 2), in
event-time order. Inventory is pooled for the group: a move between two
wallets of the group is no event.

### Events that change the pool

| Event | Source | Units | Cost |
| :---- | :----- | :---- | :--- |
| Market buy | the two transaction tables, `is_buy` | in | quantity × unit price, plus the broker fee of the trade when stage 3 gives one (`fee_basis` = `order`) |
| Market sell | the two transaction tables | out | taken from the pool by the method |
| Contract bought | contract tables, item exchange or auction where the group pays | in | the price, divided over the items by their Jita split at that time |
| Contract sold | contract tables, where the group gets ISK | out | from the pool |
| Contract at zero price to an outsider | contract tables | out | from the pool (the sale on credit of design.md; stage 5 gives the revenue) |
| Contract between two members of the group | contract tables | none | none |
| Job delivered (manufacturing, reaction) | the two job histories | inputs out, output in | the output takes the cost of its inputs plus the job `cost`; the inputs are the bill that `/industry` uses (SDE quantities, the blueprint's ME, no structure bonus) |
| Mined | `character_mining` | in | zero, marked "own production" |
| PI exported | the PI figures of `/industry` (`pi.ts`) | in | the export tax, marked "own production" |

A job that did not deliver (cancelled, reverted, or still active at the end)
moves nothing.

### Opening stock and units with no source

The record does not start at zero. The prototype handles this in two ways and
reports the two results:

- **A. No opening stock.** A unit that goes out with no unit in the pool has
  an **unknown** cost. The sale is counted in "unknown cost".
- **B. Opening stock from the first asset snapshot.** The units of the first
  asset version of each owner go in at the Jita split of that day, marked
  "estimate". A sale that takes such a unit is counted in "estimated cost",
  not in "known cost".

Units also arrive with no source row: loot, a gift, a trade in a station, a
contract older than the record. Way A makes them unknown. Way B does not see
them at all after the first snapshot. The unit agreement (below) shows how
large this is.

- **C. Unknown origin at the Jita split** (added at gate 4, 2026-12-01, on
  the owner's request). Way A, but a unit that goes out with no unit in the
  pool goes into the pool first at the Jita split at the time it was found,
  marked "estimate", and goes out at that cost. The time found is the newest
  arrival of the type in the group's assets at or before the event (a new
  stack, or a stack that grew), else the time of the event. The price is
  `market_price_at()` at that hour; before the price record, the earliest
  version, flagged. A type with no Jita price stays unknown. The report
  splits the estimated cost by class: raw minerals, other raw inputs, all
  other types. The owner's rule: an input comes from a buy in Jita or
  C-J6MT, a contract (bought or given), or rarely a find; a raw mineral with
  no source could have been mined, so the Jita split is its cost.
- **D. Way C from the start of the Jita price record** (2026-12-01). The
  replay starts at 2026-08-16 09:00 UTC, so every price is exact. Opening
  stock at the Jita split of the start: the asset versions held then, the
  items in open sell orders and open contracts of the group (in escrow, so
  not in the asset list), and the output of jobs installed before the start
  and delivered after it. Blueprints are left out. After the start, the rule
  of way C. The report splits COGS into record, opening estimate and unknown
  origin, by month.

### The two methods

- **FIFO:** the pool of a type is a list of lots (units, unit cost, date). A
  unit that goes out takes the oldest lot.
- **Moving average:** the pool of a type is one number of units and one
  average cost. A unit that comes in changes the average. A unit that goes
  out takes the average.

All ISK sums are integer cents (`src/ledger/money.ts`). The replay is a pure
fold: the same events in the same order give the same result (I-6). Two
events with the same time are put in order by source and id.

## The copy

The lab copy needs more tables than stage 3. Added to `labSpec.ts`:

- the asset versions of the two hangars, with these columns only: owner,
  `item_id`, `type_id`, `quantity`, `is_singleton`, `is_current`,
  `valid_from`, `valid_until`. No place and no name is copied;
- `character_mining`;
- the blueprint versions (for the ME of the blueprint of each job).

The contract tables and the job histories are in the copy from stage 0. The
SDE bills and the Jita price history are public data: the lab reads them from
production through the anon key, one page at a time, as the page does.

The asset tables are the largest tables of the account. Before the copy runs,
`--dry-run` counts the pages. If the count is above about 3,000 pages, the
copy is narrowed (current rows plus the first version of each item), and the
note records that.

The copy keeps the rules of [lab.md](lab.md): one page of at most 1,000 rows,
an index range scan, a pause after each page, a stop on the first error, a
quiet hour, and not in the 24 hours after a database restart.

## The report

A new section in [measurements.md](measurements.md), totals and counts only.
Types are named (an item type is not personal data). No character and no
corporation is named.

| Figure | How it is shown |
| :----- | :-------------- |
| Known cost | share of sales value with known, estimated and unknown cost, for way A and way B, in total and for each month |
| Unit agreement | for the 50 types with most sales value: replayed units, snapshot units, the difference; and the share of sales value in types that agree within the limit |
| Method difference | cost of goods sold with FIFO and with moving average: total, each month, and the 20 types with the largest difference |
| Margin sample | for the 20 types with most sales value: revenue net of fees (stage 3), cost with each method, margin; marked "estimate" where it applies |
| Run | events read by kind, run time, the peak count of lots, and the rows a stored run would write (entries and lines) |

**The limit for I-13.** Proposal: a type agrees when the difference between
the replayed units and the snapshot units is at most 2% of the units that
moved through the pool, or at most one unit. The report also gives the result
for 1% and 5%, so that the owner can choose.

## Gate 4

The owner decides:

1. **Go or stop** for stages 5 and 6 as planned. The rule of the plan: if
   less than about 60% of sales value has a known cost, the recommendation is
   to stop. Then `/market` shows sales net of fees, and margin comes from the
   build-cost estimates of the Planner.
2. **The cost method**, FIFO or moving average, if the decision is go.
3. **Opening stock:** way A or way B.
4. **The limit** for I-13.

"Stop" for inventory does not stop stage 5 for receivables. The zero-price
contract rule needs stored entries but no cost. The gate report says this,
and the owner can choose "receivables only".

## Checks

| ID | Check | Where |
| :- | :---- | :---- |
| I-1 | The prototype writes to no source table. It has no production write path | `labGuard.ts`; the CI check of stage 1 |
| I-6 | Two replays of the same copy give the same checksum of the result | lab; `node:test` |
| I-13 | Measured, not enforced: the report gives the agreement by type | lab |
| Units | In each replay, for each type: units in − units out = units in the pool (no negative pool; an out with an empty pool is counted as unknown, not as a negative lot) | `node:test`; lab |
| Money | For each type and method: cost in = cost of goods sold + cost left in the pool, to the cent | `node:test`; lab |

## What stage 4 does not do

- It does not value assets at market. The Jita split is used only for the
  estimate of opening stock and to divide a contract price over its items.
- It does not cover research, copy and invention jobs (they make no goods
  for sale; their cost is an expense in the cash ledger of stage 2).
- It does not cover fuel, LP, or goods that are used and not sold. A unit
  that leaves the hangar with no sale stays in the replayed pool, and shows
  as a difference in the unit agreement.
- It does not decide how margin is shown on a page. That is stage 6.

## Files

| File | Contents |
| :--- | :------- |
| `src/ledger/replay.ts` | the pure replay: events in, pools and cost of goods sold out, for the two methods |
| `src/ledger/replayEvents.ts` | the pure mapping from copied rows to events |
| `src/ledger/labStage4.ts` | the lab runner: `setup` loads the copy, `measure` prints the report |
| `test/ledgerReplay.test.ts` | the replay on events with known answers |
| `docs/ledger/lab.md` | a "Stage 4" section with the commands |

## Status

| Step | State |
| :--- | :---- |
| 1 Design note | ✅ this file, 2026-11-30 |
| 2 Lab | ✅ 2026-12-01: copy of 2,846 pages (not narrowed), report in [measurements.md](measurements.md) "Stage 4" |
| 3 Tests | ✅ `test/ledgerReplay.test.ts` (the replay, the mapping, Units, Money, I-6) |
| 9 Gate 4 | waits for the owner. Known cost is 23% to 37% of sales value (53% with estimates), below the 60% line, so the recommendation is stop for inventory |
| 9a Way C | ✅ 2026-12-01, on the owner's request at gate 4: 99.7% of sales value gets a cost, but 58% to 65% of COGS is an unknown-origin estimate, and 90% of that estimate is priced before the Jita record starts (2026-08-16). [measurements.md](measurements.md) "Way C" |
| 9b Way D | ✅ 2026-12-01: from 2026-08-16, COGS is 31% to 33% from the record, 62% to 64% opening estimate (27% in November), 5.4% to 5.6% unknown origin; most of that would go with a structure and rig bonus on the bill. [measurements.md](measurements.md) "Way D" |

### What the lab changed in this note

- A contract item with no Jita book (a supercarrier or titan hull) takes the
  Chancellor `hull_price` when the price of the contract is divided over its
  items, as the app does.
- PI exports are not replayed: their types come from asset places, and the
  copy has no place. The report gives the export tax total only.
- `setup` turns the contract documents into typed tables with keys
  (`ledger_lab.s4_contract*`): one query over 1.5 million item documents
  took minutes.
- The report adds the known share by channel (market, contract) and "where
  the unknown cost starts": the types that went out of an empty pool, by
  value.
- Way C (above) is in the replay as a pure `fill` lookup
  (`src/ledger/replay.ts`), with `foundAt` and `originClass` in
  `src/ledger/replayEvents.ts`. Each lot and sale carries its estimated cost
  by class, so the report can split COGS by where the cost comes from.
- Way D found three gaps at the start of a replay: items in sell orders and
  in contracts are in escrow, not in the asset list, and a job that runs
  over the start delivers output with no source. A stored run that starts
  at a time must add all three to its opening stock.
- The bill has no structure or rig bonus, so the replay takes about 5% too
  much input (`--material-factor` tests it). A stored run needs the rig
  and structure of each job (`corp_structure_rig`, as `asset_value_jobs()`
  reads them).
