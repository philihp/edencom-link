# Plan: compress the market price history

Status: 🚧 step 1 is built (2026-12-13), steps 2 and 3 are not. The history
moves through a file on the owner's computer, because the database disk has no
room for the old table and the new one side by side. The owner chose
the **slim table** on 2026-12-13 as the most contained fix: the same data in a
smaller row, with no change to what a reader gets. The tiered retention that
this plan first recommended is kept below as a later option.

`market_price_over_time` is the largest table in the database and it grows by
about 0.57 GB each month. The slim table holds the same history in about 40%
less space and stops about 90% of the table's writes.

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

| Reader | Reads | History | Effect of the slim table (step 2) |
| :-- | :-- | :-- | :-- |
| `market_price_at()`: `/industry` lift and flow (`src/app/industry/page.tsx`), `src/jobs/ledgerBuild.js`, `src/ledger/labStage4.ts`, `labStage5.ts` | jita, the version at each install hour or entry hour, through the covering index | Full job and journal history | Same call, same answer. The function body changes |
| `asset_value_price()` in `asset_value_day_compute()` | jita, the version at the end of each UTC day | Full, for the `asset-values` backfill | Same answer. The function body changes |
| `src/jobs/assetValues.js` `priceRecordStart`, and the day check in `asset_value_day_compute()` | The first Tritanium version | First row only | The direct read of the table moves to a function |
| `market_price_snapshot(market, as_of)` and `/sheets/market/[market]/price_data?at=` | All types of a market at one moment | Any moment, the two markets | Same URLs and columns. The function body and the `at=` read of the route change |
| `market_price` view: `src/app/api/appraisal/capturedPrices.ts` (ship and asset cards, appraisal), `src/app/industry/planner/market/page.tsx`, `src/app/industry/project/load.ts`, the live Sheets CSV | Open rows only | None | Unchanged: `market_price` stays as a view with the same columns |
| `src/jobs/marketPrices.js` | Open rows, hourly | None | Writes the new tables through one function. The touch goes |

Not built, but planned on this table: option C of
[market-history](../market-history/README.md) (a 90-day time-weighted average
of the hourly split). The slim table keeps all it needs.

No page that people open from a link reads the history. The public project
page and the cards read the `market_price` view. The 500 ms rule is not
affected.

## Options

| Option | Saves | Verdict |
| :-- | :-- | :-- |
| **Stop the hourly touch** | No bytes. About 90% of the table's writes, most of its dead rows | **Chosen**, as part of the slim table |
| **Tiered retention: hourly for a hot window, then one row for each pair and day** | 82% of each old month | Not chosen. See "Later option" |
| Deadband: open no version for a movement below 0.1% | About 43% of new versions | No. The live price becomes wrong by design, and the saving is less than half of the tier |
| Lossless packing: one row for each pair and month with arrays of (time, bid, ask) | About the same as the tier (estimate, not measured: 24 raw bytes for each version against 183) | No, for now. Each history reader needs new SQL, and a probe must unpack an array. Keep it as the answer if hourly detail must stay for ever |
| Narrower types (`market` as `smallint`, `type_id` as `integer`, prices as `bigint` cents) | About 40% together with the removal of `valid_until` and `is_current` (first estimate was 10% for the types alone) | **Chosen (owner, 2026-12-13)** |
| Rebuild the large index only (`REINDEX CONCURRENTLY`) | Small. Its 85 bytes for each entry are mostly real data | No. The slim table gets a new, packed index |
| Partition by month | Nothing by itself. It makes old months cheap to drop | No. "The latest version at or before a moment" must then look back through partitions, because a quiet type has its row in an old month |
| Keep less for C-J6MT (32% of the rows) | Up to 32% | Not necessary with the tier. No reader uses C-J6MT history but the Sheets `at=` |

## The design: a slim table

### The row

Measured on a local Postgres 16 with 2 M synthetic versions (real value
ranges, numerics a little wider than the real ones): the old layout is 167
bytes for each version, the slim one 119. With the real 6-byte prices and no
dead rows, the estimate for production is **about 110 bytes against 183**.

| Column now | In the slim table | Why |
| :-- | :-- | :-- |
| `valid_from timestamptz` | The same | It is the time of the price and part of the key |
| `type_id bigint` | `integer` | Type ids are far below 2^31 |
| `market text` | `market_id smallint`, names in `market_price_market` | With `type_id` as `integer`, the two ids go into 8 bytes of the heap and of the index key |
| `strategy text` | `smallint` code (1 `orders`, 2 `orders_universe`, 3 `ccp`) | 2 bytes against 9 on average |
| `buy_max`, `sell_min numeric` | The same | About 6 bytes each |
| `valid_until timestamptz` | Removed | A closed row repeats the next `valid_from`. The `Updated` stamp of an open row is `market_price_market.confirmed_at`, one row for each market. A type that leaves the feed gets a last row with empty prices and strategy code 0 |
| `is_current boolean` | Removed | The open row of each (market, type) is in `market_price_current` |

Three tables replace the one:

- `market_price_version`: the history. **Append-only.** No row is updated, so
  it makes no dead rows, its visibility map stays current, and
  `market_price_at()` becomes a true index-only scan. One index: the primary
  key `(market_id, type_id, valid_from) include (strategy, buy_max, sell_min)`.
- `market_price_current`: about 47,000 rows, the open row of each pair. The
  live readers and the hourly reconcile read it. The job updates only the rows
  whose price moved (about 4,000 each hour), not all of them.
- `market_price_market`: id, name and `confirmed_at`.

**The Sheets do not break.** A spreadsheet reads only the URLs
`/sheets/market/<market>` and `/sheets/market/<market>/price_data`. Their
addresses, columns, column order and values stay the same.

### Why the history leaves the database

A copy inside the database needs the old table (2.1 GB) and the new one
(1.3 GB) at the same time, until the old one is dropped. The disk does not
have that room (the owner, 2026-12-13). So the order is: export the history to
a file, remove the old table, load the file into the slim table. The database
is never larger than it is now, and it is about 0.8 GB smaller at the end.

The cost is a window, about 30 minutes, in which the slim table does not have
all of the history yet:

- The current prices are complete at each moment. Pages that read
  `market_price`, the Sheets `price_data` URL without `at=`, and the hourly
  job do not see the window.
- A read of a past moment gets the oldest version that is in the table,
  marked `exact: false`, as `market_price_at()` answers today for a moment
  before the record. So `/industry` prices an old job at a later price, with
  its `≈` mark, until the load is done. Do not run `asset-values` or the
  ledger build in the window.
- Between the switch and the end of the load, the file is the one full copy
  of the history (with the daily backup of Supabase from about 07:30 UTC).

### Step 1 (built): the tables, the export and the load

Migration `20261213173030_market_price_slim.sql` makes the empty tables:
`market_price_market`, `market_price_version` (with its primary key),
`market_price_current` and `market_price_export`. Nothing reads them, and the
old table is not changed, so this step can merge at any time.

**`pnpm run market-price-export`** writes the history to a file on the
computer that runs it. It needs a Postgres connection string in
`MARKET_PRICE_DB_URL` (Supabase dashboard, Connect, session pooler).

- It is read-only on the price table: one `COPY`, which is one sequential
  pass (6.7 s measured for the 1.1 GB heap, then the time to send about
  1 GB).
- Only versions that began before a cutoff (the start of the last hour) are
  in the file. A version's own columns never change after its insert, so
  that set is fixed.
- `sort` puts the rows in the order of the new primary key, on the owner's
  computer, and `gzip` compresses them (some hundred MB).
- The file has every column of the old table, so the old table can be made
  again from it.
- The command writes the cutoff, the row count and the SHA-256 of the file
  into `market_price_export` and into `<file>.json`.

**`pnpm run market-price-load -- --file <path>`** runs after the switch
(step 2). It refuses while `market_price_over_time` is there.

- It checks the SHA-256, then sends the file in chunks of 250,000 rows. Each
  chunk goes into a table of the session and from there into
  `market_price_version`, in one transaction.
- The rows arrive in the order of the primary key, so they fill the index
  from its right end. Measured on 600,000 rows: an index of 35 MB in key
  order, 54 MB when one market went in before the other.
- A version that is there already is left as it is. So a chunk can go two
  times, and a run that stopped is started again as it is; `<file>.loaded.json`
  holds the chunks that finished.
- It waits for minute :10 of each hour (the hourly run) and stays out of
  09:30 to 13:00 UTC (the daily jobs and the SDE mirror). A pause of 20 s
  follows each chunk. A full run is about 47 chunks, 20 to 30 minutes.
- At the end it runs `vacuum (analyze)`, so `market_price_at()` answers from
  the index alone.

Local rehearsal on 600,000 rows: export, then load in 4 chunks; every version
of the old table was in the new one with the same prices and strategy, and a
second run added nothing.

### Step 2 (not built): the switch

One PR, merged after the export. **Its merge removes the old table, so it
needs the owner's go-ahead**, and its migration refuses when the export is
not there. In one transaction it:

1. Locks `market_price_over_time` against writes.
2. Reads the old table one time and counts the versions before the cutoff of
   `market_price_export`. When the count is not the count of the file, it
   stops and changes nothing.
3. Copies the versions that began at or after the cutoff (some hours of
   data), and the version of each open row, so that each pair has a price in
   the window.
4. Fills `market_price_current` from the open rows, writes the end row of
   each pair that has no open row, and sets `confirmed_at`.
5. Replaces the bodies of `market_price_at()`, `market_price_snapshot()` and
   `asset_value_price()`, with the same arguments and the same answers, and
   makes `market_price` a view over `market_price_current` with the columns of
   today.
6. Drops `market_price_over_time`. This frees 2.1 GB at once.

The same PR moves the code:

- `src/jobs/marketPrices.js` reads `market_price_current` and writes through
  one function that appends the versions and updates the open rows in one
  transaction. The touch loop goes.
- The `at=` branch of the `price_data` route and `priceRecordStart` in
  `src/jobs/assetValues.js` read the old table directly today. They move to a
  function.
- A `test/sql/` test gives the three functions the same probes on the two
  tables and compares the answers.

A deployment of the old code that runs in the minutes between the migration
and the new deployment fails on the dropped table and writes nothing. The
next hourly run is correct.

One detail changes: a type that left the feed and came back later has no gap
in its history for the Sheets `at=` parameter. It shows its last price through
the gap, as `market_price_at()` does today.

### Step 3: load the file

`pnpm run market-price-load`, in the same sitting as the merge of step 2.
Keep the file until a daily backup holds the loaded table.

### The order for the owner

1. Merge step 1. Run `pnpm run market-price-export`. Keep the file.
2. Outside 09:30 to 13:00 UTC, after minute :10 of an hour: merge step 2 and
   wait for the `Migrate` workflow and the deployment.
3. Run `pnpm run market-price-load -- --file <path>`.

## Expected sizes

Assumptions: 3.1 M new versions each month, 110 bytes for each version in the
slim table.

| Plan | Today | In 12 months | Growth each month |
| :-- | --: | --: | --: |
| No change | 2.1 GB | 8.9 GB | 0.57 GB |
| Slim table (chosen) | 1.3 GB | 5.4 GB | 0.34 GB |
| Slim table and the daily tier, hot window 30 days | 0.5 GB | 1.2 GB | 0.06 GB |

The slim table makes each version cheaper, but each price movement is still a
row. The table continues to grow, 40% slower.

## Later option: the daily tier

Not chosen. It goes on top of the slim table without a change to a reader.

For each UTC day older than a hot window, each (market, type) pair keeps one
row for that day: the `valid_from` of the pair's first version of the day, and
the prices of its last version of the day. A row of a day is then the version
in effect at the end of that day, so `asset_value_price()` stays exact. For
other moments older than the hot window, a reader gets the closing price of
that day. About 82% of the old versions go (measured on one full day; a
sample of 51 pairs gave 88%).

A second option keeps all detail: before a day is made daily, its hourly rows
go to a compressed file in object storage.

## Related findings

- `market_price_snapshot()` with `as_of` reads all rows before that moment
  (the BRIN index has 0 scans). On a 1.1 GB heap this is probably longer than
  the 3 s limit of `anon`, so the Sheets `at=` parameter is probably broken
  for old moments today. Not tested, to keep the load low. Step 2 replaces
  the query with one probe of the primary key for each type.
- Outside sources do not replace the history. Innominate and Goonpraisal
  (appraise.gnf.lt, the feed we capture) give current prices only. ESI market
  history gives one average trade price for each type, day and region, with
  no bid and ask and nothing for the C-J6MT structure market.
