# Plan: compress the market price history

Status: 📋 design only, written 2026-12-13. Nothing is built. The owner makes
the decisions in "Decisions for the owner" before a stage starts. Stage 2 ends
with a table drop, which needs an explicit go-ahead.

`market_price_over_time` is the largest table in the database and it grows by
about 0.57 GB each month. This plan stops most of its writes, makes it about
63% smaller, and brings the growth down to about 0.1 GB each month. No reader
changes its query.

## Measured state (production, 2026-12-13)

| Item                                                        | Value                                 |
| ----------------------------------------------------------- | ------------------------------------- |
| Heap                                                        | 1,139 MB                              |
| `market_price_over_time_type_history_cover_idx`             | 983 MB                                |
| `market_price_over_time_current_idx`                        | 2.7 MB                                |
| `market_price_over_time_asof_idx` (BRIN)                    | 0.1 MB, 0 scans                       |
| Total                                                       | 2.12 GB of a 7.37 GB database (29%)   |
| Live rows / dead rows                                       | 11.6 M / 2.2 M                        |
| Bytes for each live row (heap + indexes)                    | about 183                             |
| First capture                                               | 2026-08-16 (119 days)                 |
| New versions, last 7 days                                   | 4,240 each hour (jita 2,882, C-J6MT 1,358) |
| New versions each month                                     | about 3.1 M, about 0.57 GB            |
| Open rows (one for each market and type)                    | about 47,000                          |

Three more facts from the same session:

1. **The hourly touch is about 90% of the writes.** The counters since the
   last statistics reset show 117 K inserts against 1.07 M updates (76% HOT).
   Each run rewrites about 40,000 unchanged rows only to move `valid_until`.
   [db-write-load](../db-write-load/README.md) found the same on 2026-10-14
   and named the fix. The fix is not built.
2. **Autovacuum does not reach the table.** `last_autovacuum` is empty and
   2.2 M dead rows wait. The default trigger is 20% of the table, and the
   table grows faster than its dead rows collect. Thus the visibility map is
   old, and the "index-only" scan of `market_price_at()` goes to the heap for
   68% of its rows (15,398 heap fetches for 22,780 rows in a test). The
   covering index of migration `20261202042146` does not give its full gain.
3. **The open rows are spread through the full heap.** A cold read of the
   47,000 open rows used 47,000 buffers and 9 s. The hourly job does this read
   and then updates the same pages.

### How much of the history is detail

A version is opened each time a best bid or a best ask moves. Most movements
are small steps in the same day.

| Measure                                                              | Result |
| -------------------------------------------------------------------- | ------ |
| 2026-12-12, all rows: versions opened                                | 105,546 |
| 2026-12-12, all rows: (market, type) pairs that changed              | 19,472 (18% of the versions) |
| Sample: versions that stay if each pair keeps one row for each day   | 12%    |
| Sample: the same for one row for each 6 hours                        | 36%    |
| Sample: the same for one row for each week                           | 2.5%   |
| Sample: versions where the two prices moved less than 0.1%           | 43%    |
| Sample: less than 0.5% / less than 1%                                | 67% / 73% |

The sample is the full history of 51 (market, type) pairs, 22,780 versions.
It is small, so the estimates below use the less favourable figure of the full
day (18%).

Cost of these measurements: one accidental sequential scan of the heap (6.7 s,
about 0.9 GB read), and two queries that the statement timeout stopped. The
other reads went through the indexes.

## Who reads the table

| Reader | Reads | History | Effect of this plan |
| :-- | :-- | :-- | :-- |
| `market_price_at()`: `/industry` lift and flow (`src/app/industry/page.tsx`), `src/jobs/ledgerBuild.js`, `src/ledger/labStage4.ts`, `labStage5.ts` | jita, the version at each install hour or entry hour, through the covering index | Full job and journal history | Same query. Older than the hot window, an hour gets the closing price of its day |
| `asset_value_price()` in `asset_value_day_compute()` | jita, the version at the end of each UTC day | Full, for the `asset-values` backfill | **Exact.** The closing price of a day is the version in effect at its end |
| `src/jobs/assetValues.js` `priceRecordStart`, and the day check in `asset_value_day_compute()` | The first Tritanium version | First row only | Unchanged. The first `valid_from` of each pair stays |
| `market_price_snapshot(market, as_of)` and `/sheets/market/[market]/price_data?at=` | All types of a market at one moment | Any moment, the two markets | Same query. An old moment gets the closing price of its day. The intervals stay contiguous, so no type goes absent |
| `market_price` view: `src/app/api/appraisal/capturedPrices.ts` (ship and asset cards, appraisal), `src/app/industry/planner/market/page.tsx`, `src/app/industry/project/load.ts`, the live Sheets CSV | Open rows only | None | Unchanged |
| `src/jobs/marketPrices.js` | Open rows, hourly | None | Stage 1 removes its touch |

Not built, but planned on this table: option C of
[market-history](../market-history/README.md) (a 90-day time-weighted average
of the hourly split). With a 30-day hot window it becomes an average of 30
hourly days and 60 daily closes.

No page that people open from a link reads the history. The public project
page and the cards read the `market_price` view. The 500 ms rule is not
affected.

## Options

| Option | Saves | Verdict |
| :-- | :-- | :-- |
| **Stop the hourly touch** | No bytes. About 90% of the table's writes, most of its dead rows | **Do it first (stage 1)** |
| **Tiered retention: hourly for a hot window, then one row for each pair and day** | 82% of each old month | **Recommended (stages 2 and 3)** |
| Deadband: open no version for a movement below 0.1% | About 43% of new versions | No. The live price becomes wrong by design, and the saving is less than half of the tier |
| Lossless packing: one row for each pair and month with arrays of (time, bid, ask) | About the same as the tier (estimate, not measured: 24 raw bytes for each version against 183) | No, for now. Each history reader needs new SQL, and a probe must unpack an array. Keep it as the answer if hourly detail must stay for ever |
| Narrower types (`market` as `smallint`, `type_id` as `integer`, prices as `bigint` cents) | About 10% | No. Each reader and the Sheets routes change for a small gain. The README measured the heap part at 0% |
| Rebuild the large index only (`REINDEX CONCURRENTLY`) | Small. Its 85 bytes for each entry are mostly real data | No. Stage 2 builds a new, packed index as a side effect |
| Partition by month | Nothing by itself. It makes old months cheap to drop | No. "The latest version at or before a moment" must then look back through partitions, because a quiet type has its row in an old month |
| Keep less for C-J6MT (32% of the rows) | Up to 32% | Not necessary with the tier. No reader uses C-J6MT history but the Sheets `at=` |

## Recommended design

### The rule

For each UTC day older than the hot window, each (market, type) pair keeps
**one row for that day**:

- `valid_from` = the time of the first version of the pair on that day.
- `buy_max`, `sell_min`, `strategy`, `valid_until`, `is_current` = those of the
  last version of the pair on that day.

The rows of a pair stay contiguous, and each day's row is the version in
effect at the end of that day. A pair that did not change on a day has no row
for it, as now. An open row is the last version of its pair, so the rule never
removes it.

What changes for a reader: for a moment older than the hot window, the answer
is the closing price of that day. Before the first change of the day, it is
the closing price of the day before.

### Stage 1: stop the touch (no data is removed)

1. Migration: table `market_price_confirmed (market text primary key,
   confirmed_at timestamptz)`, world-readable, service-role writes.
2. `src/jobs/marketPrices.js` upserts one row for each market at the end of a
   run, and the touch loop goes.
3. `market_price_snapshot()` and the `price_data` route read `updated` from
   that table for an open row. A closed row keeps its `valid_until`.

Expected effect: about 950,000 row updates less each day, and no new dead rows
from unchanged prices. The Sheets columns do not change.

### Stage 2: build the compact table and swap (one time)

A delete from the old table gives no disk space back without a full rewrite.
Thus the compact table is built new, beside the old one.

1. Create `market_price_over_time_next` with the same columns and no index.
   Storage settings: `autovacuum_vacuum_scale_factor = 0`,
   `autovacuum_vacuum_threshold = 300000`,
   `autovacuum_vacuum_insert_scale_factor = 0`,
   `autovacuum_vacuum_insert_threshold = 500000`. Then the visibility map
   stays current and `market_price_at()` is a true index-only scan.
2. Copy one UTC day in each batch, in heap order (the BRIN index finds the
   day). A hot day is copied as it is. An older day is grouped by pair with
   the rule above. One batch reads about 10 MB and writes at most 100,000
   rows. A pause of 20 to 30 s follows each batch. About 120 batches.
3. Build the three indexes on the new table.
4. Swap in one transaction, directly after an hourly run: copy the rows since
   the last batch, close the rows that the hourly job closed in the meantime,
   rename the tables, and make the `market_price` view again (a view follows
   the old table through a rename).
5. Keep the old table as `market_price_over_time_old` for some days. Compare
   `asset_value_price()` for a set of days and types on the two tables.
6. **Drop the old table. This step needs the owner's go-ahead.**

Disk IO: one sequential read of the old heap in 120 pieces, and about 0.8 GB
of new heap and index. The copy runs from the CLI (`pnpm run …`, as
`asset-values` does), not from a migration, so that it can stop and continue.
It does not run from 09:30 to 13:00 UTC (the daily jobs and the SDE mirror),
and each batch waits while the hourly run at :03 is in progress. Until step 6
the database is about 0.8 GB larger than now.

### The slim row (owner's request 2026-12-13)

The compact table of stage 2 is built with a smaller row. Estimate, not
measured: about 104 bytes for each version (heap 60, index 44) against 183.

| Column now | In the slim table | Why |
| :-- | :-- | :-- |
| `valid_from timestamptz` | The same | It is the time of the price and part of the index |
| `type_id bigint` | `integer` | Type ids are far below 2^31 |
| `market text` | `market_id smallint`, names in a table of two rows | With `type_id` as `integer`, the two ids go into 8 bytes of the heap and of the index key |
| `strategy text` | `smallint` code (`orders`, `orders_universe`, `ccp`) | 2 bytes against 9 on average |
| `buy_max`, `sell_min numeric` | The same | About 6 bytes each. `bigint` cents would be larger |
| `valid_until timestamptz` | Removed | A closed row repeats the next `valid_from`. The `Updated` stamp of an open row comes from `market_price_confirmed` (stage 1). A type that leaves the feed gets a last row with empty prices and an `ended` mark in the strategy code |
| `is_current boolean` | Removed | The open row of a pair is its latest row |

**The Sheets do not break.** A spreadsheet reads only the URLs
`/sheets/market/<market>` and `/sheets/market/<market>/price_data`. Their
addresses, columns, column order and values stay the same. The change is in
the code behind them.

What changes, all in one PR with the swap:

- The table gets the name `market_price_version`. `market_price` stays as a
  view with the columns of today (`market` as text, `strategy` as text,
  `valid_until` from `market_price_confirmed`), so `capturedPrices.ts`, the
  planner's market page, `project/load.ts` and the live `price_data` read as
  before. The view finds the latest row of each pair through the index.
- Three SQL functions get a new body with the same arguments and the same
  answer: `market_price_at()`, `market_price_snapshot()`,
  `asset_value_price()`. Their callers (`/industry`, the ledger, the asset
  valuation, the Sheets CSV) do not change.
- `src/jobs/marketPrices.js` and its pure seam write the new columns.
- The `at=` branch of the `price_data` route and `priceRecordStart` in
  `src/jobs/assetValues.js` read the table directly today. They move to a
  function.
- `test/sql/` gets a test that compares each function on the two tables for
  the same probes before the swap.

With the slim row the sizes of "Expected sizes" become about 0.5 GB today and
about 1.2 GB in 12 months for a 30-day hot window (growth about 60 MB each
month).

### Stage 3: keep it compact (weekly)

A single-step workflow `market-price-compact`, one time each week in a quiet
hour. For each UTC day that left the hot window, a service-role-only function
`market_price_compact_day(day)` applies the rule in one transaction: it
deletes the versions that are not the last of their pair on that day and moves
the `valid_from` of the row that stays. About 600,000 deletes and 135,000
updates each week, in 7 transactions. Autovacuum then cleans the index one
time. New versions use the free space again, so the table stops its growth but
for the daily rows.

The rule gets a `test/sql/market_price_compact.sql` test: contiguous
intervals, the closing price, the first `valid_from` of a pair, an open row,
a pair with one version on a day, and a second run that changes nothing.

## Expected sizes

Assumptions: 3.1 M new versions each month, 18% stay in the daily tier, 170
bytes for each row in the new table.

| Plan | Today | In 12 months | Growth each month |
| :-- | --: | --: | --: |
| No change | 2.1 GB | 8.9 GB | 0.57 GB |
| Hot window 30 days (recommended) | 0.8 GB | 1.9 GB | 0.1 GB |
| Hot window 90 days | 1.6 GB | 2.8 GB | 0.1 GB |

If the daily tier becomes too large later, a second tier (one row for each
pair and week, after one year) removes about 85% of it with the same function
shape.

## Decisions for the owner

1. **The hot window: 30 or 90 days.** 30 is recommended. `/industry` opens on
   30 days. With 90, each window of its dropdown stays on hourly prices, and
   the table is 0.8 GB larger.
2. **Is the closing price of the day good enough for old moments?** It is
   exact for the asset valuation. For the lift of a job older than the hot
   window, and for a ledger build, the price of an entry can be some hours
   "late" in its day. If the ledger must give the same ISK on each build, it
   must store the price on its own line, or the lossless packing replaces the
   tier.
3. **The time of the stage 2 copy**, and the go-ahead for the drop at its end.

## Related findings (not part of this plan)

- `market_price_snapshot()` with `as_of` reads all rows before that moment
  (the BRIN index has 0 scans). On a 1.1 GB heap this is probably longer than
  the 3 s limit of `anon`, so the Sheets `at=` parameter is probably broken
  for old moments today. Not tested, to keep the load low. The smaller table
  helps; a full fix is a query through the covering index for each open type.
- `/sheets/market/[market]?at=` answers are cached as `immutable`. After a
  compaction, an old moment can give a different (daily) answer than a cached
  copy.
