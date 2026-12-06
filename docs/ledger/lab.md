# The ledger lab

Status: built 2026-11-17 (stage 0 of [plan.md](plan.md)); run on 2026-11-17
(stage 0), 2026-11-22 (stage 2), 2026-11-29 (stage 3) and 2026-12-01
(stage 4). The owner decided on 2026-11-17 that a
copy from production is OK at any time.

The lab is a copy of one account's wallet, contract and industry job rows in
a Postgres on the owner's computer. All heavy analysis of the ledger runs
here, not on production (guard C2). The copy is also a second backup of the
wallet tables (guard C1).

## Parts

| Part | What it does |
| :--- | :----------- |
| `src/ledger/labCopy.ts` | Reads the rows from production, read-only, and writes CSV files. Writes to no database. |
| `src/ledger/labSpec.ts` | The tables, the columns, the partitions and the keyset paging. Pure; tested. |
| `docs/ledger/lab/schema.sql` | Makes the schema `ledger_lab` and its stand-in tables. |
| `src/ledger/lab.ts` | `load` makes the schema and loads a copy; `census` prints the report. |
| `docs/ledger/census_views.sql` | The census questions H1 to H11, as temporary views. |
| `docs/ledger/census.sql` | The report: each view, with a heading. |
| `src/ledger/labGuard.ts` | Refuses each lab command unless the database is on this computer (guard C8). |
| `test/sql/ledger_census.sql` | Checks each census view on rows with known answers. |
| `src/ledger/labStage2.ts` | Stage 2: makes a lab database with the production shape of the journals and runs the stage 2 migration on the copy. |
| `docs/ledger/lab/stage-2-measure.sql` | Stage 2: the checks I-3, I-4, I-5, I-7, the parallel runs and the read time. Reads only. |
| `src/ledger/labStage3.ts` | Stage 3: the stage 2 lab with the transaction tables and the order versions, and the stage 3 migration on top. |
| `docs/ledger/lab/stage-3-measure.sql` | Stage 3: link coverage, I-8, the fee rules T1 and B1, the fee identity, the parallel run and the read time. Reads only. |
| `src/ledger/labStage4.ts` | Stage 4: the stage 3 lab with the asset, mining and blueprint copies; `measure` runs the replay and prints the report. |
| `src/ledger/replay.ts`, `src/ledger/replayEvents.ts` | Stage 4: the pure replay (FIFO and moving average) and the mapping from copied rows to events. Tested. |

## Steps

1. **Check the conditions.** The owner said on 2026-11-17 that a copy from
   production is OK at any time (plan section 8, decision 1); `--confirm`
   records that. Run at a quiet hour. Do not run if the production
   database was restarted in the last 24 hours (the stop conditions of the
   plan).
2. **Copy.** With `SUPABASE_URL` and `SUPABASE_SERVICE_KEY` of production
   in `.env`:

   ```sh
   pnpm run ledger-lab-copy -- --user <account uuid> --dry-run --confirm   # counts the partitions only
   pnpm run ledger-lab-copy -- --user <account uuid> --confirm
   ```

   `--tables a,b,c` copies only those tables (the others get a file with the
   header only). Stage 2 needs `character_wallet`,
   `character_wallet_journal`, `corp_wallet_journal`,
   `character_wallet_transaction`, `corp_wallet_transaction`,
   `corp_job_access`, `ledger_wallet_segment` and `ledger_check`: about 410
   pages instead of 2,100, because it skips the contract items.

   The files go to `lab/ledger-copy/` (in `.gitignore`; never commit them).
   `manifest.json` records the row counts, the number of pages and the
   slowest page.
3. **Start a local Postgres.** The Supabase local stack (`supabase start`)
   is the default target. Any other local Postgres is set with
   `LAB_DATABASE_URL`.
4. **Load, then run the census.**

   ```sh
   pnpm run ledger-lab -- load
   pnpm run ledger-lab -- census > lab/census.txt
   ```

5. **Write `docs/ledger/measurements.md`** from `lab/census.txt`: totals and
   counts only, the wallet labels as they are, no names.

## Stage 2

Stage 2 measures a view and two functions that read the journals through
their production indexes and policies. So its lab is a database of its own,
not the schema `ledger_lab`:

```sh
pnpm run ledger-lab-stage2 -- setup      # makes the database ledger_stage2 and loads lab/ledger-copy
pnpm run ledger-lab-stage2 -- measure    # prints the stage 2 checks
```

The database is `LAB_STAGE2_DATABASE_URL`, else `ledger_stage2` on the
Supabase local stack. `setup` drops and makes its schema `public`, so the
runner refuses a database that is not on this computer or whose name does not
start with `ledger_`. The journal tables, their indexes and their policies are
cut from `schema.sql`, so the lab has the production shape of the day; the
copy goes in with `\copy`, and one lab account owns every registration.

## Stage 3

Stage 3 reads the transactions and the order versions too. The copy needs
`character_order_over_time` (all versions) beside the stage 2 tables:

```sh
pnpm run ledger-lab-copy -- --user <account uuid> --confirm \
  --tables character_wallet,character_wallet_journal,corp_wallet_journal,character_wallet_transaction,corp_wallet_transaction,corp_job_access,ledger_wallet_segment,ledger_check,character_order_over_time
pnpm run ledger-lab-stage3 -- setup      # makes the database ledger_stage3 and loads lab/ledger-copy
pnpm run ledger-lab-stage3 -- measure    # prints the stage 3 checks
```

The database is `LAB_STAGE3_DATABASE_URL`, else `ledger_stage3` on the
Supabase local stack, with the same guard as stage 2.

## Stage 4

Stage 4 replays the group's inventory with FIFO and with moving average
([stage-4.md](stage-4.md)). The copy needs the stage 3 tables, and also the
asset versions (owner, item, type, quantity, singleton, the version times; no
place and no name), the mining ledger and the blueprint versions:

```sh
pnpm run ledger-lab-copy -- --user <account uuid> --confirm --dry-run \
  --tables character_asset_version,corp_asset_version,character_mining,character_blueprint_over_time,corp_blueprint_over_time
pnpm run ledger-lab-copy -- --user <account uuid> --confirm      # every table
pnpm run ledger-lab-stage4 -- setup      # makes the database ledger_stage4 and loads lab/ledger-copy
pnpm run ledger-lab-stage4 -- measure    # prints the stage 4 report
```

`--dry-run` now counts the rows of each partition and prints the pages that
the copy would read. If the count is above about 3,000 pages, narrow the copy
(stage-4.md "The copy").

The database is `LAB_STAGE4_DATABASE_URL`, else `ledger_stage4` on the
Supabase local stack, with the same guard as stage 2. `measure` reads the copy
as the lab account (`ledger_group()`, and `ledger_sales()` for the fees of
each trade). It reads the public SDE bills, the Jita price history and the
type names from production with the anon key (`NEXT_PUBLIC_SUPABASE_URL`,
`NEXT_PUBLIC_SUPABASE_ANON_KEY`): one call at a time, at most 200 price probes
in a call, with a pause, stopped on the first error. It keeps them in
`lab/ledger-copy/stage4-public.json`, so a second run reads nothing from
production.

`measure` runs eight replays: ways A, B, C and D, each with FIFO and moving
average. Way D starts at 2026-08-16 09:00 UTC; its opening stock reads the
asset versions, the sell orders and the contracts open at that time.
`--trace <type id>` prints the way D events of one type with the running
units to stderr. `--material-factor <f>` (a test only) makes every job take
f of its bill. For ways C and D it first replays way A to find the units that go out of
an empty pool and the time each was found, then reads the Jita split at those
times (with the `exact` flag of `market_price_at()`) and the SDE group and
category of those types with the anon key, into the same cache file.

## Load on production

The copy reads one page of at most 1,000 rows at a time. Each page is an
index range scan: an equality on the owner (a registration, a corporation,
or a corporation wallet division), then `key > last key seen`, in key order.
No page uses an offset, and no page reads rows it does not return. There is
a pause (300 ms by default) after each page and each partition.

On the first error, the copy stops. It does not retry: a slow or failed page
is a stop condition of the plan, and a retry adds load to a database that is
already in trouble. A rerun starts again from the start.

The copy reads only the columns the census needs from the wallet tables.
`reason` and `description` of the journals are not copied. The contract and
industry job tables are copied as one JSON document per row; the census does
not read them.

## What the lab is not

- It is not the Supabase local stack's `public` schema. The load drops and
  makes only `ledger_lab`.
- It does not hold other accounts. The copy is for one account.
- It is not a replacement for Supabase backups (plan section 8, decision 2).

## Stage 5

Stage 5 writes the stored runs ([stage-5.md](stage-5.md)) on the lab. The
copy needs the stage 2 tables and the contract tables:

```sh
pnpm run ledger-lab-copy -- --user <account uuid> --confirm --dry-run \
  --tables character_wallet,character_wallet_journal,corp_wallet_journal,corp_job_access,ledger_wallet_segment,ledger_check,character_contract,corp_contract,character_contract_item,corp_contract_item,character_contract_status_over_time,corp_contract_status_over_time
pnpm run ledger-lab-copy -- --user <account uuid> --confirm --tables <the same list>
pnpm run ledger-lab-stage5 -- setup      # makes the database ledger_stage5 and loads lab/ledger-copy
pnpm run ledger-lab-stage5 -- measure    # builds, writes two runs, checks, activates, reports
```

The database is `LAB_STAGE5_DATABASE_URL`, else `ledger_stage5` on the
Supabase local stack, with the same guard as stage 2. `setup` loads the
stage 2 lab, the contract tables of stage 4 (`CONTRACT_TABLES_SQL`), a
stand-in `auth.users` and the stage 5 migration. `measure` reads the Jita
prices at the completion hours and `hull_price` with the anon key (200 probes
to a call, a pause), kept in `lab/ledger-copy/stage5-public.json`.

On 2026-12-02 the lab ran on the owner's computer: a copy of 2,372 pages in
about 17 minutes (slowest page 1.99 s, no error), then setup and measure in
4.2 s.

Rule version 2 (2026-12-03) also loads `<clock>_ledger_deposits.sql`, and
`measure` reports the advance payments of the zero-price contracts. For the
acceptors' corporations it calls public ESI `/characters/affiliation/` (no
token, one id a call), kept in `lab/ledger-copy/stage5-affiliation.json`.
On the same copy it ran in 8.7 s.
