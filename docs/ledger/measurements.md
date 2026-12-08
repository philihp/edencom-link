# Ledger measurements (stage 0)

Status: measured 2026-11-17, on a lab copy of the owner's account. This file
gives totals and counts only. A wallet is a label (`character #n`,
`corporation #n`), not a name or an id. It answers the census questions H1
to H11 of [plan.md](plan.md), stage 0.

## The copy

| Item | Value |
| :--- | :---- |
| Account | the owner's: 9 characters, 3 corporations |
| Read | 2026-11-17 20:28 to 20:45 UTC, 2,136 pages, 300 ms pause, slowest page 1.03 s, no error |
| Rows | character_wallet 11,587; character_wallet_journal 294,347; corp_wallet_journal 12,670; character_wallet_transaction 12,896; corp_wallet_transaction 2; contracts 155,683; contract items 1,345,388; contract status rows 203,659; industry job rows 15,109 |
| Wallets with a journal | 9 characters, 1 corporation division (2 of the 3 corporations have no journal) |

The census ran on a local Postgres 16 in 7 minutes (no indexes beyond the
primary keys). The census reads whole tables. This time confirms that it
must not run on production.

## Results

| ID | Question | Result | Assumption |
| -- | :------- | :----- | :--------- |
| H1 | Is entry id order time order? | Yes. 0 of 307,007 adjacent pairs go back in time. 122,139 pairs have the same second, so entry id is the only usable order. | ✅ confirmed |
| H2 | Does the chain rule hold? | 99.54% to 99.80% for each character wallet; 100% for the corporation division. No null `amount` or `balance`. Of 1,096 breaks, **488 are exactly one cent**, all on `transaction_tax` (rounding, not a missing row). The other **608 are real gaps, all in rows from the jEveAssets import**. | ✅ confirmed, with a one-cent rule (see below) |
| H3 | What is `tax`? | 195 rows have a tax (`bounty_prizes`, mission rewards). Where the chain can tell, the balance moves by `amount` in every case, never by `amount ± tax`. The tax is already out of `amount`. | ✅ `tax` is an attribute, not a third leg |
| H4 | Do two sides of a transfer share one entry id? | Yes. `player_donation` 2,332 rows, `player_trading` 28,486, `contract_price` 508, character to corporation `industry_job_tax` 8,170: each pairs on the same entry id with the opposite amount. Market trades between our characters (14 rows) do **not**: each side has its own entry id. Of the 14,337 rows whose other side is missing, 14,332 are older than the corporation's first journal row (2026-05-02). | ✅ confirmed for transfers; market trades pair by date and amount |
| H5 | Do the two sides of one trade share a `transaction_id`? | No. 0 pairs of our journal rows name the same transaction. The 14 trades between our own characters have a different transaction id on each side. | ❌ refuted: the key `transaction_id` loses no row. No repair PR is needed before stage 3. |
| H6 | Is amount = quantity × price? What does a buy post? | **Sell:** the journal row names the transaction in `context_id` (all 2,694 sells). `journal_ref_id` names it for only 33. **Buy from a sell order:** `journal_ref_id` names a `market_escrow` row of exactly −quantity × price (3,552 buys). **Buy-order fill:** no journal row (6,652 buys); the ISK left the wallet as `market_escrow` when the order was placed. | ✅ amount = quantity × price where linked; the link rule is per side |
| H7 | `context_id_type` by ref_type | Industry rows carry `industry_job_id`, contract rows `contract_id`, market rows `market_transaction_id`, `market_provider_tax` and `player_trading` a structure id. `transaction_tax` and `brokers_fee` carry **no** context. | ✅ fees need a date rule to link to a trade (stage 3) |
| H8 | Do imported rows chain? | Imported: 284,589 rows from 2021-06-14 to 2026-09-10, 99.62% of pairs hold, all 608 real gaps are here. Extracted (since 2026-09-10 for characters, 2026-05-02 for the corporation): 22,428 rows, **no real gap** (5 one-cent breaks). | ✅ "proven" can reach back to 2021, by segments |
| H9 | Do wallet snapshots agree? | 7,396 equal; **4,188 differ by exactly one cent** (the snapshot is one cent lower); 3 differ by more (June, July, September, in the import era). 99.97% agree within one cent. | ✅ with a one-cent tolerance; no time tolerance needed |
| H10 | ref_types, signs, ISK | 61 ref_types. The largest by ISK: `market_escrow` out 7.18T, `market_transaction` in 6.19T, `player_donation` in 5.42T and out 5.39T, `contract_price` in 2.81T and out 2.75T. `player_trading` has 28,795 zero-amount rows. Full table in the census output. | seed for `ledger_ref_type` |
| H11 | Sizes and segments | Lab sizes: journal 57 MB (294k rows), the rest under 3 MB each. Segments: 1 for the corporation division, 23 to 584 per character. The net ISK the gaps leave out is 14.1B over 5 years, 12.2B of it in one character. | budgets for stage 1 |

## What this changes in the plan

1. **One-cent rule.** The chain rule must accept a step of exactly 0.01 ISK
   on `transaction_tax` as rounding. Otherwise each such row splits a
   segment and raises a false alarm (5 in the extracted rows already). The
   wallet compare (I-9) needs the same one cent. **Decided by the owner
   2026-11-19:** a step of exactly 0.01 ISK rounds to zero. It is a
   "rounding" break that does not split the segment and is counted in
   `ledger_check`.
2. **No H5 repair.** The transaction tables keep their key.
3. **Gate 0 passes.** The chain holds for 99.5% or more of the pairs in each
   wallet, and for all extracted rows with the one-cent rule.
4. **The extract is complete since it started.** The alarm of stage 1 has a
   clean base: every break it finds from now on is new.
5. **Two of the three corporations have no journal.** Stage 1 shows them
   as "no data", not as "proven".

## How to run it again

[lab.md](lab.md). The copy needs the owner's OK each time.

## Stage 4 (2026-12-01): the inventory replay

The lab run of [stage-4.md](stage-4.md). Totals and counts only. Item types
are named; no character and no corporation is named.

### The copy

A new copy on 2026-12-01, 06:16 to 06:38 UTC: 2,846 pages, the slowest page
2.2 s, no error. The `--dry-run` count for the stage 4 tables was 2,421
pages, below the limit of about 3,000, so the asset copy was **not**
narrowed.

| Source | Rows |
| :----- | ---: |
| Market trades (stage 3 `ledger_sales()`, with their fees) | 13,708 |
| Item exchange and auction contracts that finished, with a group party | 359 |
| Delivered manufacturing and reaction jobs (each with an SDE bill) | 7,371 |
| Mining ledger | 0 |
| Asset versions (two hangars) | 284,982 |
| Blueprint versions | 115,143 |
| Jita price probes (anon key, 200 a call) | 13,959 (447 with no price) |

The group is 9 characters and 1 corporation (`ledger_group()`). The record
starts on 2026-05-01 (trades) and 2026-06-01 (assets). The mining ledger is
empty for the account. The PI export tax in the copy is 2.83 B ISK; PI is not
replayed, because its types come from asset places and the copy has none.

A contract price is divided over its items by their Jita split. A
supercarrier or titan hull has no Jita book, so the lab uses the Chancellor
`hull_price` for it, as the app does. Without that, a hull's share went to
the other items of the contract (a blueprint took 103 B ISK in a first run).

### The four gate figures

1. **Known cost** (share of 1,609 B ISK of sales value):

   | | FIFO | Moving average |
   | :-- | --: | --: |
   | Way A (no opening stock): known | 30.9% | 37.1% |
   | Way B (opening stock): known | 23.0% | 30.7% |
   | Way B: known + estimate | 43.1% | 52.7% |

   Each value is below the 60% of the plan. The best month is 2026-10 (way
   A FIFO 53.4% known). So the plan's recommendation is **stop** for
   inventory.
2. **Unit agreement (I-13)** at the 2% limit: the types that agree hold 33.7%
   of sales value in way A and 19.3% in way B (1%: 26.3% and 19.2%; 5%: 41.9%
   and 26.5%). Fuel blocks, isotopes and components are used as fuel or in
   work the replay does not see, so their replayed units are far above the
   snapshot.
3. **FIFO against moving average** (cost of goods sold): way A 519.3 B
   against 603.4 B ISK; way B 678.8 B against 803.2 B ISK (moving average is
   higher by 16% and 18%). A unit with an unknown cost takes 0 ISK, so both
   figures are low, and the difference comes mostly from where the methods
   put those 0-ISK units.
4. **Cost of a run:** one replay takes 0.07 to 0.2 s for 29,005 (way A) or
   33,986 (way B) events. A stored run would write 29,005 to 33,986 entries
   and 90,903 to 113,662 lines; the peak is 9,772 lots (way B FIFO). The lab
   reads took 273 s on a cold database and 3 s on the next run.

The Units and Money checks hold for every type in each of the four runs, and
two replays of the same events give the same checksum in each run (I-6).

### Why the known share is low

"Where the unknown cost starts" below shows it: most unknown cost starts at
raw input, not at the sale. Minerals, isotopes, fullerenes, moon materials
and booster gas go into our jobs with no source row. They come from
reprocessing, compression, gas and ice harvesting, PI and moon mining, and
from goods older than the record. None of these is an event in the record
of stage 4 (no reprocessing, no compression, no PI types, an empty mining
ledger). Way B helps only for goods held on 2026-06-01, and FIFO takes those
estimated lots first.

### Way C (2026-12-01): unknown origin at the Jita split

Asked by the owner at gate 4: find the missing inputs. Way C is way A with
one change. When units go out of an empty pool (a sale, a job input, a
contract), they first go into the pool at the Jita split at the time they
were found, marked "estimate", and then go out at that cost. A type with no
Jita price stays unknown (10 of 3,498 probes).

**The time found.** The newest arrival of the type in the group's assets at
or before the event: the first version of a stack, or a version whose
quantity grew. If the copy has no such arrival, the time of the event.

| Rule | Fills | Cost put in |
| :--- | ---: | ---: |
| Asset arrival, price in the record | 1,437 | 127.6 B ISK |
| Asset arrival, before the price record | 4,312 | 282.4 B ISK |
| Event time, price in the record | 8 | 1.9 B ISK |
| Event time, before the price record | 9,507 | 844.3 B ISK |
| **All** | **15,264** | **1,256.2 B ISK** |

**Caution: the Jita price record starts on 2026-08-16.** A time before that
takes the earliest version (`market_price_at()` gives `exact: false`), so it
uses a later book. This is true for 90% of the estimated cost (1,126.7 B of
1,256.2 B ISK). The event-time rule applies most often because the trades
start on 2026-05-01 and the assets on 2026-06-01.

The cost put in by class: raw minerals 153.7 B, other raw inputs (isotopes,
fullerenes, gas, moon materials, PI, ore) 493.7 B, all other types 608.9 B
ISK. The largest class is not raw input: reaction intermediates (Lorentz
Fluid), capital and structure components (Nano Regulation Gate, Isotropic
Deposition Guide, Capital Jump Bridge Array) and some hulls also go out with
no source.

1. **Share of sales value** (1,609 B ISK):

   | | FIFO | Moving average |
   | :-- | --: | --: |
   | All cost from the record | 0.5% | 0.2% |
   | Cost in part from unknown-origin units | 99.2% | 99.5% |
   | Some units with no cost | 0.3% | 0.3% |
   | By value: known / estimate / unknown | 30.9% / 68.9% / 0.3% | 37.1% / 62.6% / 0.3% |

   Almost every sale has some estimate in its cost, because most products
   use a raw input with no source. Per month, see the report below.
2. **Cost of goods sold, by where the cost comes from:**

   | | FIFO | Moving average |
   | :-- | --: | --: |
   | COGS | 1,463.0 B | 1,440.2 B |
   | From the record | 35.5% | 41.9% |
   | From unknown-origin estimates | 64.5% | 58.1% |
   | of which raw minerals | 7.8% | 6.2% |
   | of which other raw inputs | 26.2% | 24.3% |
   | of which all other types | 30.6% | 27.6% |

   The share from the record goes up with time: FIFO 9.5% in 2026-05,
   40.4% in 2026-08, 58.3% in 2026-10, 42.1% in 2026-11.
3. **The 20 types with most unknown-origin ISK** and 4. **the margin
   sample** are in the report below ("Way C").
5. **Checks.** Units and Money hold for 809 of 809 types in both runs, and
   two replays give the same checksum (I-6). Unit agreement (I-13) at 1%,
   2% and 5%: 26.3%, 33.9%, 42.1% of sales value. A filled unit goes out at
   once, so the end pools are the same as in way A; the small change is
   from the limit, which grows with the units moved.

What this means for gate 4: way C gives a cost to 99.7% of sales value, but
58% to 65% of that cost is an estimate, and 90% of the estimate uses a Jita
book from after the time found. The margins of the sample are therefore
only as good as the Jita split of the inputs.

### Way D (2026-12-01): way C from the start of the Jita price record

Asked at gate 4 after way C. Way D starts at **2026-08-16 09:00 UTC**, the
first whole hour after the first Jita capture (08:03 UTC), so every price is
exact. Events before the start are not replayed, and sales before it are
out of scope (930.75 B ISK of sales value is in scope). After the start, the
rule of way C applies; a unit found before the start is priced at the start
(rule "start").

**Opening stock** (marked "opening estimate", at the Jita split of the start
hour; 948.0 B ISK, 2,624 types; blueprints are left out, because a copy
would take the price of the original):

- the asset versions held at the start;
- **the items in open sell orders** (220,343 units of 70 types; character
  orders only, the copy has no corporation orders);
- **the items in open contracts** issued by the group (87 units of 3 types);
- **work in progress**: 128 jobs installed before the start and delivered
  after it. Their output goes in at delivery, at the Jita split of the start
  (75.0 B ISK).

The first run of way D had only the asset versions. Then the unknown origin
of "all other types" was 26.1% of COGS. The three additions took it to
1.7%: items in a sell order or a contract are in escrow and are not in the
asset list, and the output of a job that ran over the start had no source.
These are gaps in the start of the replay, not finds.

1. **Cost of goods sold by source** (FIFO / moving average):

   | | FIFO | Moving average |
   | :-- | --: | --: |
   | COGS | 885.4 B | 881.9 B |
   | From the record | 30.6% | 32.6% |
   | Opening estimate | 64.0% | 61.8% |
   | Unknown origin after the start | 5.4% | 5.6% |
   | of which raw minerals | 0.0% | 0.0% |
   | of which other raw inputs | 3.8% | 3.9% |
   | of which all other types | 1.7% | 1.7% |

   **How fast the opening estimate leaves the pool** (share of the month's
   COGS, FIFO; moving average within 6 points):

   | Month | From the record | Opening estimate | Unknown origin |
   | :-- | --: | --: | --: |
   | 2026-08 (from the 16th) | 1.3% | 98.7% | 0.0% |
   | 2026-09 | 7.8% | 91.3% | 0.9% |
   | 2026-10 | 37.1% | 53.8% | 9.1% |
   | 2026-11 | 64.5% | 27.0% | 8.5% |

   The opening share falls by about half each month after September. Hulls
   and components take longest (they leave through long build chains).
2. **Prices before the record:** 0.0% of the fill cost (87.8 B ISK, 656
   fills); 1 of 3,768 opening types.
3. **Unknown origin after the start, all other types** (the 20 largest are
   in the report below). The top 5, and why they have no source row:
   - **Crystalline Carbonide Armor Plate** (2.0 B), **Photon
     Microprocessor** (1.8 B), **Photonic Metamaterials** (1.4 B) and
     **Crystalline Carbonide** (1.0 B, 5th by ISK after a blueprint):
     intermediates and components made by our own jobs. The replay takes
     the bill after ME but **with no structure or rig bonus** (the copy has
     no rigs), so it takes more input than the job used. For Crystalline
     Carbonide the replayed pool goes further below the asset snapshot each
     month: 6 M units on 2026-09-20, 8 M on 2026-10-01 (4.3 M replayed,
     12.7 M held), 18 M on 2026-11-20. A
     test with every bill at 95% (`--material-factor 0.95`, a stand-in for
     the bonuses) takes the unknown origin of all other types from 1.7% to
     0.3% of COGS and removes these types from the top 20.
   - **Avalanche Blueprint** (1.1 B, 1 unit): a blueprint copy made by a
     copy job (activity 5, not replayed) in a corporation outside the
     group, and sold by contract. Blueprints are also left out of the
     opening stock.
   - After them: an Ansiblex Jump Bridge (1.0 B, 1 unit, no asset arrival
     in the copy) and the moon materials of the reactions (Neo Mercurite,
     Hexite, Thulium Hafnite), which are the same bonus effect one step
     down.
4. **Margin sample** (the 20 types of way C, sales after the start): in the
   report below, with the opening and unknown-origin shares of each cost.
   Ragnarok has no sale after the start. Of the other 19, 10 have a
   negative FIFO margin. The hulls and components that sold soon after the
   start have 90% to 100% of their cost from the opening estimate.
5. **Checks:** Units and Money hold for 2,684 of 2,684 types in both runs,
   and I-6 gives the same checksum. Unit agreement (I-13): 46.6%, 51.1% and
   69.1% of sales value at 1%, 2% and 5% (way A: 26.3%, 33.7%, 41.9%).

What this means for gate 4: from 2026-08-16, the cost is 31% to 33% from
the record and 62% to 64% from an exact opening estimate, and the opening
share falls each month (27% in November). The unknown origin is 5.4% to
5.6%, and most of it would go with a structure and rig bonus on the bill.

### The lab report

The output of `pnpm run ledger-lab-stage4 -- measure` on 2026-12-01 (ways A
to D), as it was printed. The checksums are new, because each sale now
carries its estimate parts.

#### Known cost

| Run | Sales value | Known | Estimate | Unknown |
| :-- | --: | --: | --: | --: |
| A fifo | 1609.23 B | 30.9% | 0.0% | 69.1% |
| A average | 1609.23 B | 37.1% | 0.0% | 62.9% |
| B fifo | 1609.23 B | 23.0% | 20.1% | 56.9% |
| B average | 1609.23 B | 30.7% | 22.0% | 47.3% |
| C fifo | 1609.23 B | 30.9% | 68.9% | 0.3% |
| C average | 1609.23 B | 37.1% | 62.6% | 0.3% |
| D fifo | 930.75 B | 27.9% | 72.1% | 0.0% |
| D average | 930.75 B | 30.2% | 69.8% | 0.0% |

##### By channel

| Run | Sales value | Known | Estimate | Unknown |
| :-- | --: | --: | --: | --: |
| A fifo market | 1004.92 B | 28.1% | 0.0% | 71.9% |
| A fifo contract | 604.31 B | 35.5% | 0.0% | 64.5% |
| A average market | 1004.92 B | 30.4% | 0.0% | 69.6% |
| A average contract | 604.31 B | 48.3% | 0.0% | 51.7% |
| B fifo market | 1004.92 B | 20.1% | 21.3% | 58.5% |
| B fifo contract | 604.31 B | 27.8% | 18.0% | 54.2% |
| B average market | 1004.92 B | 24.6% | 19.3% | 56.0% |
| B average contract | 604.31 B | 40.9% | 26.5% | 32.7% |
| C fifo market | 1004.92 B | 28.1% | 71.6% | 0.4% |
| C fifo contract | 604.31 B | 35.5% | 64.4% | 0.1% |
| C average market | 1004.92 B | 30.4% | 69.2% | 0.4% |
| C average contract | 604.31 B | 48.3% | 51.6% | 0.1% |
| D fifo market | 526.63 B | 13.2% | 86.8% | 0.0% |
| D fifo contract | 404.12 B | 47.0% | 52.9% | 0.1% |
| D average market | 526.63 B | 14.7% | 85.3% | 0.0% |
| D average contract | 404.12 B | 50.3% | 49.6% | 0.1% |

##### By month (FIFO)

| Run | Sales value | Known | Estimate | Unknown |
| :-- | --: | --: | --: | --: |
| A fifo 2026-05 | 160.65 B | 0.8% | 0.0% | 99.2% |
| A fifo 2026-06 | 97.29 B | 4.3% | 0.0% | 95.7% |
| A fifo 2026-07 | 329.65 B | 7.5% | 0.0% | 92.5% |
| A fifo 2026-08 | 192.88 B | 33.5% | 0.0% | 66.5% |
| A fifo 2026-09 | 279.56 B | 46.8% | 0.0% | 53.2% |
| A fifo 2026-10 | 322.40 B | 53.4% | 0.0% | 46.6% |
| A fifo 2026-11 | 226.81 B | 43.6% | 0.0% | 56.4% |
| B fifo 2026-05 | 160.65 B | 0.8% | 0.0% | 99.2% |
| B fifo 2026-06 | 97.29 B | 3.6% | 3.1% | 93.3% |
| B fifo 2026-07 | 329.65 B | 5.0% | 9.7% | 85.3% |
| B fifo 2026-08 | 192.88 B | 22.0% | 30.3% | 47.8% |
| B fifo 2026-09 | 279.56 B | 33.1% | 30.8% | 36.0% |
| B fifo 2026-10 | 322.40 B | 39.6% | 32.7% | 27.8% |
| B fifo 2026-11 | 226.81 B | 38.0% | 17.0% | 45.0% |
| C fifo 2026-05 | 160.65 B | 0.8% | 99.2% | 0.0% |
| C fifo 2026-06 | 97.29 B | 4.3% | 95.7% | 0.0% |
| C fifo 2026-07 | 329.65 B | 7.5% | 91.3% | 1.2% |
| C fifo 2026-08 | 192.88 B | 33.5% | 66.4% | 0.1% |
| C fifo 2026-09 | 279.56 B | 46.8% | 53.2% | 0.0% |
| C fifo 2026-10 | 322.40 B | 53.4% | 46.6% | 0.0% |
| C fifo 2026-11 | 226.81 B | 43.6% | 56.4% | 0.0% |

#### Unit agreement (I-13)

Share of sales value in types that agree (FIFO; units do not depend on the method):

| Limit | Way A | Way B | Way C | Way D |
| :-- | --: | --: | --: | --: |
| 1% | 26.3% | 19.2% | 26.3% | 46.6% |
| 2% | 33.7% | 19.3% | 33.9% | 51.1% |
| 5% | 41.9% | 26.5% | 42.1% | 69.1% |

The 50 types with most sales value (way B, limit 2%):

| Type | Sales value | Replayed A | Replayed B | Snapshot | B − snapshot | Moved | Agrees |
| :-- | --: | --: | --: | --: | --: | --: | :-- |
| Hydrogen Fuel Block | 170356.8 M | 7880681 | 8436379 | 345252 | 8091127 | 29064664 | no |
| Ishtar | 153812.5 M | 176 | 176 | 0 | 176 | 2648 | no |
| Ragnarok | 127900.9 M | 1 | 2 | 1 | 1 | 4 | yes |
| Ladar-FTL Interlink Communicator | 73714.8 M | 106 | 335 | 80 | 255 | 2684 | no |
| Radar-FTL Interlink Communicator | 72650.1 M | 125 | 151 | 80 | 71 | 1946 | no |
| Gravimetric-FTL Interlink Communicator | 63474.2 M | 219 | 230 | 80 | 150 | 1586 | no |
| Phoenix Navy Issue | 62900.0 M | 0 | 0 | 0 | 0 | 28 | yes |
| Standup L-Set Reactor Efficiency II | 58720.0 M | 3 | 5 | 2 | 3 | 9 | no |
| Magnetometric-FTL Interlink Communicator | 54745.2 M | 203 | 217 | 0 | 217 | 1431 | no |
| Aeon | 42914.2 M | 0 | 0 | 0 | 0 | 2 | yes |
| Deluge | 38105.4 M | 50 | 62 | 7 | 55 | 544 | no |
| Phoenix | 36808.0 M | 2 | 3 | 1 | 2 | 28 | no |
| Neurolink Protection Cell | 36255.1 M | 27 | 31 | 4 | 27 | 341 | no |
| Enhanced Neurolink Protection Cell | 34750.0 M | 1 | 2 | 0 | 2 | 12 | no |
| G-O Trigger Neurolink Conduit | 32946.5 M | 227 | 404 | 120 | 284 | 6436 | no |
| Hulk | 32040.3 M | 37 | 38 | 5 | 33 | 364 | no |
| U-C Trigger Neurolink Conduit | 31862.3 M | 360 | 379 | 0 | 379 | 5033 | no |
| Nidhoggur | 26942.0 M | 4 | 4 | 0 | 4 | 28 | no |
| Mackinaw | 23181.5 M | 23 | 23 | 0 | 23 | 255 | no |
| Vargur | 23008.2 M | 3 | 3 | 0 | 3 | 51 | no |
| R-O Trigger Neurolink Conduit | 22191.2 M | 200 | 276 | 120 | 156 | 2972 | no |
| Thanatos | 20688.0 M | 2 | 4 | 0 | 4 | 24 | no |
| S-R Trigger Neurolink Conduit | 20281.6 M | 224 | 362 | 122 | 240 | 2902 | no |
| Golem | 19956.1 M | 3 | 3 | 0 | 3 | 45 | no |
| Archon | 19394.0 M | 3 | 4 | 0 | 4 | 24 | no |
| Revelation | 18772.0 M | 21 | 23 | 0 | 23 | 45 | no |
| Moros | 18341.0 M | 3 | 3 | 0 | 3 | 21 | no |
| Mantis II | 15476.0 M | 326 | 326 | 0 | 326 | 1148 | no |
| Widow | 13744.2 M | 8 | 8 | 2 | 6 | 40 | no |
| Nomad | 13341.8 M | 1 | 3 | 2 | 1 | 7 | yes |
| Torrent | 13203.8 M | 27 | 33 | 7 | 26 | 145 | no |
| Tyrfing II | 12124.7 M | 230 | 294 | 55 | 239 | 954 | no |
| Ametat II | 11128.0 M | 64 | 64 | 20 | 44 | 834 | no |
| Arazu | 10771.7 M | 16 | 17 | 1 | 16 | 162 | no |
| Large Trimark Armor Pump I | 10446.5 M | 0 | 32 | 32 | 0 | 3032 | yes |
| Paladin | 8784.3 M | 3 | 3 | 0 | 3 | 21 | no |
| Panther | 8551.2 M | 2 | 2 | 0 | 2 | 22 | no |
| Occator | 7159.9 M | 15 | 18 | 3 | 15 | 116 | no |
| Kronos | 6991.7 M | 4 | 5 | 2 | 3 | 21 | no |
| Large Trimark Armor Pump II | 6520.2 M | 0 | 7 | 7 | 0 | 156 | yes |
| Malleus II | 6288.0 M | 85 | 85 | 0 | 85 | 459 | no |
| Gungnir II | 6097.8 M | 66 | 66 | 40 | 26 | 544 | no |
| Pilgrim | 5539.3 M | 8 | 8 | 0 | 8 | 86 | no |
| Onyx | 4918.5 M | 8 | 13 | 0 | 13 | 57 | no |
| Capital Core Temperature Regulator | 4848.3 M | 0 | 25 | 0 | 25 | 413 | no |
| Capital Jump Bridge Array | 4259.4 M | 0 | 0 | 0 | 0 | 2131 | yes |
| Gram II | 4224.0 M | 102 | 116 | 14 | 102 | 952 | no |
| Einherji II | 4111.3 M | 85 | 97 | 12 | 85 | 769 | no |
| Guardian | 4094.1 M | 4 | 7 | 1 | 6 | 57 | no |
| Falcon | 4008.0 M | 10 | 12 | 2 | 10 | 66 | no |

#### FIFO against moving average (cost of goods sold)

| Way | FIFO | Moving average | Difference |
| :-- | --: | --: | --: |
| A | 519,345.5 M | 603,421.8 M | -84,076.3 M |
| B | 678,805.7 M | 803,214.3 M | -124,408.6 M |

##### By month (way B)

| Month | FIFO | Moving average | Difference |
| :-- | --: | --: | --: |
| 2026-05 | 13,992.1 M | 18,632.9 M | -4,640.8 M |
| 2026-06 | 15,105.3 M | 24,629.7 M | -9,524.4 M |
| 2026-07 | 70,645.9 M | 160,990.0 M | -90,344.2 M |
| 2026-08 | 96,893.9 M | 101,194.3 M | -4,300.4 M |
| 2026-09 | 162,810.5 M | 168,630.0 M | -5,819.5 M |
| 2026-10 | 205,907.1 M | 200,282.5 M | 5,624.7 M |
| 2026-11 | 113,450.9 M | 128,854.9 M | -15,404.0 M |

##### The 20 types with the largest difference (way B)

| Type | FIFO | Moving average | Difference |
| :-- | --: | --: | --: |
| Ragnarok | 12,300.0 M | 78,381.2 M | -66,081.3 M |
| Hydrogen Fuel Block | 66,767.7 M | 88,743.3 M | -21,975.7 M |
| Standup L-Set Reactor Efficiency II | 3,951.7 M | 25,584.5 M | -21,632.8 M |
| Ladar-FTL Interlink Communicator | 40,819.0 M | 32,302.2 M | 8,516.8 M |
| Enhanced Neurolink Protection Cell | 16,907.1 M | 21,801.7 M | -4,894.6 M |
| G-O Trigger Neurolink Conduit | 12,003.5 M | 14,857.6 M | -2,854.1 M |
| Aeon | 20,577.1 M | 23,367.1 M | -2,790.0 M |
| Phoenix Navy Issue | 21,923.6 M | 19,588.0 M | 2,335.6 M |
| Mantis II | 1,405.0 M | 3,675.8 M | -2,270.8 M |
| Moros | 5,746.7 M | 3,543.9 M | 2,202.8 M |
| Nidhoggur | 6,871.6 M | 9,073.3 M | -2,201.6 M |
| U-C Trigger Neurolink Conduit | 12,916.0 M | 11,071.2 M | 1,844.8 M |
| Nomad | 8,711.9 M | 10,447.0 M | -1,735.1 M |
| Torrent | 2,979.3 M | 4,664.4 M | -1,685.1 M |
| Revelation | 1,701.5 M | 3,326.1 M | -1,624.6 M |
| Radar-FTL Interlink Communicator | 27,628.9 M | 29,126.1 M | -1,497.2 M |
| Phoenix | 11,286.5 M | 12,769.9 M | -1,483.3 M |
| R-O Trigger Neurolink Conduit | 13,564.6 M | 12,126.6 M | 1,438.0 M |
| Tyrfing II | 2,365.7 M | 3,777.4 M | -1,411.7 M |
| S-R Trigger Neurolink Conduit | 11,677.8 M | 10,390.1 M | 1,287.7 M |

#### Margin sample (way B)

| Type | Revenue net of fees | Cost FIFO | Margin FIFO | Cost average | Margin average | Note |
| :-- | --: | --: | --: | --: | --: | :-- |
| Hydrogen Fuel Block | 170,356.8 M | 66,767.7 M | 103,589.1 M | 88,743.3 M | 81,613.5 M | (estimate: 79.7% not known) |
| Ishtar | 153,317.1 M | 129,248.8 M | 24,068.3 M | 129,102.0 M | 24,215.1 M | (estimate: 36.6% not known) |
| Ragnarok | 127,900.9 M | 12,300.0 M | 115,600.9 M | 78,381.2 M | 49,519.6 M | (estimate: 100.0% not known) |
| Ladar-FTL Interlink Communicator | 70,184.9 M | 40,819.0 M | 29,366.0 M | 32,302.2 M | 37,882.8 M | (estimate: 79.4% not known) |
| Radar-FTL Interlink Communicator | 69,122.7 M | 27,628.9 M | 41,493.8 M | 29,126.1 M | 39,996.6 M | (estimate: 64.7% not known) |
| Gravimetric-FTL Interlink Communicator | 60,287.1 M | 23,958.9 M | 36,328.2 M | 23,793.5 M | 36,493.6 M | (estimate: 70.0% not known) |
| Phoenix Navy Issue | 59,563.0 M | 21,923.6 M | 37,639.4 M | 19,588.0 M | 39,975.0 M | (estimate: 80.9% not known) |
| Standup L-Set Reactor Efficiency II | 58,720.0 M | 3,951.7 M | 54,768.3 M | 25,584.5 M | 33,135.5 M | (estimate: 89.3% not known) |
| Magnetometric-FTL Interlink Communicator | 51,989.7 M | 17,570.6 M | 34,419.2 M | 18,457.2 M | 33,532.5 M | (estimate: 76.6% not known) |
| Aeon | 42,914.2 M | 20,577.1 M | 22,337.2 M | 23,367.1 M | 19,547.2 M | (estimate: 65.9% not known) |
| Deluge | 36,242.0 M | 19,427.1 M | 16,814.9 M | 20,428.5 M | 15,813.5 M | (estimate: 74.1% not known) |
| Phoenix | 34,719.9 M | 11,286.5 M | 23,433.4 M | 12,769.9 M | 21,950.1 M | (estimate: 85.9% not known) |
| Neurolink Protection Cell | 34,425.3 M | 25,793.3 M | 8,632.0 M | 25,869.0 M | 8,556.3 M | (estimate: 63.5% not known) |
| Enhanced Neurolink Protection Cell | 34,750.0 M | 16,907.1 M | 17,842.9 M | 21,801.7 M | 12,948.3 M | (estimate: 81.3% not known) |
| G-O Trigger Neurolink Conduit | 31,531.0 M | 12,003.5 M | 19,527.5 M | 14,857.6 M | 16,673.4 M | (estimate: 95.2% not known) |
| Hulk | 30,558.6 M | 16,084.3 M | 14,474.3 M | 15,674.3 M | 14,884.4 M | (estimate: 81.0% not known) |
| U-C Trigger Neurolink Conduit | 30,488.4 M | 12,916.0 M | 17,572.4 M | 11,071.2 M | 19,417.2 M | (estimate: 87.7% not known) |
| Nidhoggur | 25,813.6 M | 6,871.6 M | 18,942.0 M | 9,073.3 M | 16,740.3 M | (estimate: 96.9% not known) |
| Mackinaw | 22,180.8 M | 10,407.7 M | 11,773.1 M | 10,378.9 M | 11,801.9 M | (estimate: 82.5% not known) |
| Vargur | 22,013.9 M | 12,709.1 M | 9,304.9 M | 12,394.6 M | 9,619.3 M | (estimate: 76.3% not known) |

#### Where the unknown cost starts

Units out of an empty pool, at their Jita value (job input) or sale price: way A 1265.0 B ISK, way B 1049.2 B ISK, way C (what the fill could not price) 4.2 B ISK.

| Type | Way A units | Way A value | Way B units | Way B value |
| :-- | --: | --: | --: | --: |
| Lorentz Fluid | 20259 | 48.83 B | 19911 | 48.00 B |
| Hydrogen Isotopes | 85020040 | 46.57 B | 80536544 | 44.11 B |
| Pyerite | 2333669347 | 42.45 B | 1891797875 | 34.41 B |
| Fullerite-C540 | 791465 | 39.22 B | 767396 | 38.12 B |
| Fullerite-C32 | 1880289 | 36.16 B | 1852215 | 35.65 B |
| Isogen | 143559427 | 27.26 B | 135171189 | 25.67 B |
| Fullerite-C28 | 2092889 | 26.97 B | 2065794 | 26.61 B |
| Mexallon | 506540441 | 26.70 B | 433419315 | 22.86 B |
| Nano Regulation Gate | 63 | 25.11 B | 60 | 23.96 B |
| Fullerite-C320 | 732628 | 24.43 B | 715235 | 23.86 B |
| Strontium Clathrates | 4846179 | 21.14 B | 3856620 | 16.88 B |
| Coolant | 1975156 | 20.92 B | 1456880 | 15.45 B |
| Isotropic Deposition Guide | 1713 | 20.78 B | 1598 | 19.39 B |
| Capital Jump Bridge Array | 590 | 19.59 B | 99 | 3.22 B |
| Malachite Mykoserocin | 179200 | 17.70 B | 115562 | 11.42 B |
| Zydrine | 14698946 | 17.36 B | 8805665 | 10.51 B |
| Vermillion Mykoserocin | 209591 | 17.21 B | 186532 | 15.29 B |
| Phoenix Navy Issue | 4 | 15.69 B | 4 | 15.69 B |
| Megacyte | 5570013 | 14.51 B | 5057465 | 13.25 B |
| Genetic Safeguard Filter | 145 | 13.99 B | 123 | 11.87 B |
| Robotics | 163457 | 13.76 B | 128560 | 10.82 B |
| Nocxium | 19610382 | 13.71 B | 16444271 | 11.50 B |
| Trigger Unit | 18226 | 13.46 B | 18173 | 13.42 B |
| Reinforced Carbon Fiber | 3642541 | 12.58 B | 2495447 | 8.62 B |
| Azure Mykoserocin | 212280 | 12.42 B | 188321 | 11.04 B |

#### Way C: unknown origin at the Jita split

Fills by the rule of the time found: FIFO asset 1437 (127,638.4 M), asset, earliest price 4312 (282,383.2 M), event 8 (1,894.7 M), event, earliest price 9507 (844,319.5 M); moving average asset 1437 (127,638.4 M), asset, earliest price 4312 (282,383.2 M), event 8 (1,894.7 M), event, earliest price 9507 (844,319.5 M).
Cost put in by the fill: 1,256,235.8 M (raw minerals 153,702.0 M, other raw inputs 493,676.1 M, all other types 608,857.7 M).

##### Share of sales value

| Run | Sales value | All cost from the record | In part from unknown-origin units | Some units with no cost |
| :-- | --: | --: | --: | --: |
| C fifo | 1609.23 B | 0.5% | 99.2% | 0.3% |
| C average | 1609.23 B | 0.2% | 99.5% | 0.3% |
| C fifo 2026-05 | 160.65 B | 0.4% | 99.6% | 0.0% |
| C fifo 2026-06 | 97.29 B | 0.0% | 100.0% | 0.0% |
| C fifo 2026-07 | 329.65 B | 0.3% | 98.4% | 1.2% |
| C fifo 2026-08 | 192.88 B | 0.1% | 99.7% | 0.1% |
| C fifo 2026-09 | 279.56 B | 0.7% | 99.3% | 0.0% |
| C fifo 2026-10 | 322.40 B | 1.1% | 98.9% | 0.0% |
| C fifo 2026-11 | 226.81 B | 0.3% | 99.7% | 0.0% |
| C average 2026-05 | 160.65 B | 0.4% | 99.6% | 0.0% |
| C average 2026-06 | 97.29 B | 0.0% | 100.0% | 0.0% |
| C average 2026-07 | 329.65 B | 0.3% | 98.4% | 1.2% |
| C average 2026-08 | 192.88 B | 0.1% | 99.7% | 0.1% |
| C average 2026-09 | 279.56 B | 0.1% | 99.9% | 0.0% |
| C average 2026-10 | 322.40 B | 0.3% | 99.7% | 0.0% |
| C average 2026-11 | 226.81 B | 0.0% | 100.0% | 0.0% |

##### Cost of goods sold, by where the cost comes from

| Run | COGS | From the record | From unknown-origin estimates | Raw minerals | Other raw inputs | All other types |
| :-- | --: | --: | --: | --: | --: | --: |
| C fifo | 1,462,957.8 M | 35.5% | 64.5% | 7.8% | 26.2% | 30.6% |
| C average | 1,440,154.4 M | 41.9% | 58.1% | 6.2% | 24.3% | 27.6% |
| C fifo 2026-05 | 147,729.5 M | 9.5% | 90.5% | 7.5% | 24.5% | 58.6% |
| C fifo 2026-06 | 86,299.7 M | 15.0% | 85.0% | 6.4% | 32.7% | 45.9% |
| C fifo 2026-07 | 316,221.6 M | 15.5% | 84.5% | 20.3% | 30.9% | 33.3% |
| C fifo 2026-08 | 163,324.4 M | 40.4% | 59.6% | 6.0% | 34.3% | 19.3% |
| C fifo 2026-09 | 250,368.8 M | 48.3% | 51.7% | 4.1% | 26.4% | 21.1% |
| C fifo 2026-10 | 285,417.2 M | 58.3% | 41.7% | 2.9% | 23.1% | 15.7% |
| C fifo 2026-11 | 213,596.6 M | 42.1% | 57.9% | 2.2% | 15.3% | 40.5% |
| C average 2026-05 | 147,042.3 M | 12.7% | 87.3% | 7.3% | 28.5% | 51.5% |
| C average 2026-06 | 85,872.4 M | 17.7% | 82.3% | 6.0% | 30.7% | 45.6% |
| C average 2026-07 | 309,418.6 M | 24.7% | 75.3% | 14.4% | 26.9% | 34.0% |
| C average 2026-08 | 159,898.7 M | 46.9% | 53.1% | 4.7% | 28.0% | 20.4% |
| C average 2026-09 | 246,605.5 M | 52.5% | 47.5% | 3.6% | 24.9% | 18.9% |
| C average 2026-10 | 285,150.8 M | 59.5% | 40.5% | 2.8% | 20.0% | 17.7% |
| C average 2026-11 | 206,166.0 M | 57.6% | 42.4% | 2.1% | 17.4% | 22.9% |

##### The 20 types with most unknown-origin ISK

| Type | Class | Units filled | Cost filled |
| :-- | :-- | --: | --: |
| Lorentz Fluid | other | 20259 | 48,834.3 M |
| Hydrogen Isotopes | raw | 85020040 | 46,569.7 M |
| Pyerite | mineral | 2333669347 | 42,449.4 M |
| Fullerite-C540 | raw | 791465 | 38,487.5 M |
| Fullerite-C32 | raw | 1880289 | 35,921.4 M |
| Isogen | mineral | 143559427 | 27,261.9 M |
| Fullerite-C28 | raw | 2092889 | 27,041.9 M |
| Mexallon | mineral | 506540441 | 26,643.8 M |
| Nano Regulation Gate | other | 63 | 25,108.8 M |
| Fullerite-C320 | raw | 732628 | 24,278.3 M |
| Strontium Clathrates | raw | 4846179 | 21,127.8 M |
| Coolant | raw | 1975156 | 20,922.3 M |
| Isotropic Deposition Guide | other | 1713 | 20,754.5 M |
| Capital Jump Bridge Array | other | 590 | 19,843.6 M |
| Malachite Mykoserocin | raw | 179200 | 17,705.0 M |
| Zydrine | mineral | 14698946 | 17,480.9 M |
| Vermillion Mykoserocin | raw | 209591 | 17,315.3 M |
| Megacyte | mineral | 5570013 | 14,590.6 M |
| Genetic Safeguard Filter | other | 145 | 13,988.2 M |
| Phoenix Navy Issue | other | 4 | 13,964.0 M |

##### Margin sample (way C)

| Type | Revenue net of fees | Cost FIFO | Margin FIFO | Estimate share FIFO | Cost average | Margin average | Estimate share average | Units with no cost |
| :-- | --: | --: | --: | --: | --: | --: | --: | --: |
| Hydrogen Fuel Block | 170,356.8 M | 155,035.3 M | 15,321.5 M | 71.4% | 152,733.8 M | 17,623.0 M | 53.8% | 0.0% |
| Ishtar | 153,317.1 M | 159,671.5 M | -6,354.4 M | 27.0% | 158,631.8 M | -5,314.7 M | 26.8% | 0.0% |
| Ragnarok | 127,900.9 M | 146,597.5 M | -18,696.6 M | 91.6% | 140,299.4 M | -12,398.6 M | 80.4% | 0.0% |
| Ladar-FTL Interlink Communicator | 70,184.9 M | 56,918.2 M | 13,266.8 M | 56.6% | 57,308.9 M | 12,876.0 M | 56.1% | 0.0% |
| Radar-FTL Interlink Communicator | 69,122.7 M | 56,360.5 M | 12,762.2 M | 57.0% | 56,673.6 M | 12,449.1 M | 54.6% | 0.0% |
| Gravimetric-FTL Interlink Communicator | 60,287.1 M | 49,816.6 M | 10,470.5 M | 59.2% | 49,565.0 M | 10,722.1 M | 59.0% | 0.0% |
| Phoenix Navy Issue | 59,563.0 M | 40,098.6 M | 19,464.5 M | 64.9% | 39,588.4 M | 19,974.6 M | 65.7% | 0.0% |
| Standup L-Set Reactor Efficiency II | 58,720.0 M | 67,416.1 M | -8,696.1 M | 94.1% | 61,732.7 M | -3,012.7 M | 42.2% | 0.0% |
| Magnetometric-FTL Interlink Communicator | 51,989.7 M | 45,266.0 M | 6,723.8 M | 66.6% | 45,074.4 M | 6,915.4 M | 65.0% | 0.0% |
| Aeon | 42,914.2 M | 40,484.7 M | 2,429.6 M | 67.2% | 39,918.1 M | 2,996.1 M | 53.6% | 0.0% |
| Deluge | 36,242.0 M | 34,339.7 M | 1,902.3 M | 57.0% | 34,149.4 M | 2,092.6 M | 56.8% | 0.0% |
| Phoenix | 34,719.9 M | 24,022.3 M | 10,697.6 M | 78.9% | 24,231.7 M | 10,488.3 M | 75.0% | 0.0% |
| Neurolink Protection Cell | 34,425.3 M | 30,664.2 M | 3,761.1 M | 27.2% | 30,605.8 M | 3,819.5 M | 29.1% | 0.0% |
| Enhanced Neurolink Protection Cell | 34,750.0 M | 33,764.6 M | 985.4 M | 16.8% | 34,057.9 M | 692.1 M | 27.9% | 0.0% |
| G-O Trigger Neurolink Conduit | 31,531.0 M | 31,266.4 M | 264.6 M | 85.4% | 31,280.3 M | 250.7 M | 85.8% | 0.0% |
| Hulk | 30,558.6 M | 32,649.9 M | -2,091.2 M | 61.7% | 32,399.4 M | -1,840.7 M | 59.9% | 0.0% |
| U-C Trigger Neurolink Conduit | 30,488.4 M | 27,358.6 M | 3,129.8 M | 78.3% | 26,925.2 M | 3,563.2 M | 79.9% | 0.0% |
| Nidhoggur | 25,813.6 M | 23,868.2 M | 1,945.4 M | 82.9% | 23,426.5 M | 2,387.1 M | 82.2% | 0.0% |
| Mackinaw | 22,180.8 M | 23,763.3 M | -1,582.5 M | 66.4% | 23,503.8 M | -1,323.0 M | 63.8% | 0.0% |
| Vargur | 22,013.9 M | 21,954.2 M | 59.7 M | 57.0% | 21,915.4 M | 98.5 M | 58.1% | 0.0% |

#### Way D: way C from the start of the Jita price record

Start 2026-08-16T09:00:00.000Z. Opening stock: 2624 of 3768 types held (the rest are blueprints or have no price), 948,007.9 M; 1 opening prices before the record. Of it, open sell orders: 220343 units of 70 types; open contracts: 87 units of 3 types. Work in progress (jobs installed before the start): 128 jobs, 75,044.7 M at delivery.
Fills by rule: FIFO asset 616 (83,001.3 M), event 1 (1,031.6 M), start 39 (3,794.3 M); moving average asset 616 (83,001.3 M), event 1 (1,031.6 M), start 39 (3,794.3 M).
Fill cost at an inexact (earliest) price: FIFO 0.0% of 87,827.2 M; moving average 0.0% of 87,827.2 M.

##### Share of sales value

| Run | Sales value | All cost from the record | In part from estimates | Some units with no cost |
| :-- | --: | --: | --: | --: |
| D fifo | 930.75 B | 0.1% | 99.9% | 0.0% |
| D average | 930.75 B | 0.0% | 100.0% | 0.0% |
| D fifo 2026-08 | 101.99 B | 0.1% | 99.7% | 0.3% |
| D fifo 2026-09 | 279.56 B | 0.0% | 100.0% | 0.0% |
| D fifo 2026-10 | 322.40 B | 0.0% | 100.0% | 0.0% |
| D fifo 2026-11 | 226.81 B | 0.2% | 99.8% | 0.0% |
| D average 2026-08 | 101.99 B | 0.0% | 99.7% | 0.3% |
| D average 2026-09 | 279.56 B | 0.0% | 100.0% | 0.0% |
| D average 2026-10 | 322.40 B | 0.0% | 100.0% | 0.0% |
| D average 2026-11 | 226.81 B | 0.0% | 100.0% | 0.0% |

##### Cost of goods sold, by where the cost comes from

| Run | COGS | From the record | Opening estimate | Unknown origin | Raw minerals | Other raw inputs | All other types |
| :-- | --: | --: | --: | --: | --: | --: | --: |
| D fifo | 885,397.4 M | 30.6% | 64.0% | 5.4% | 0.0% | 3.8% | 1.7% |
| D average | 881,946.3 M | 32.6% | 61.8% | 5.6% | 0.0% | 3.9% | 1.7% |
| D fifo 2026-08 | 98,798.9 M | 1.3% | 98.7% | 0.0% | 0.0% | 0.0% | 0.0% |
| D fifo 2026-09 | 274,433.6 M | 7.8% | 91.3% | 0.9% | 0.0% | 0.4% | 0.5% |
| D fifo 2026-10 | 298,132.3 M | 37.1% | 53.8% | 9.1% | 0.0% | 5.6% | 3.5% |
| D fifo 2026-11 | 214,032.7 M | 64.5% | 27.0% | 8.5% | 0.0% | 7.3% | 1.3% |
| D average 2026-08 | 98,506.6 M | 1.6% | 98.4% | 0.0% | 0.0% | 0.0% | 0.0% |
| D average 2026-09 | 270,710.5 M | 12.7% | 85.7% | 1.6% | 0.0% | 0.9% | 0.7% |
| D average 2026-10 | 299,615.9 M | 38.6% | 52.9% | 8.6% | 0.0% | 5.2% | 3.4% |
| D average 2026-11 | 213,113.4 M | 63.6% | 27.3% | 9.1% | 0.0% | 7.7% | 1.4% |

##### Unknown origin after the start, all other types: the 20 largest

| Type id | Type | Units filled | Cost filled |
| :-- | :-- | --: | --: |
| 11545 | Crystalline Carbonide Armor Plate | 296099 | 1,987.4 M |
| 11541 | Photon Microprocessor | 51726 | 1,762.9 M |
| 33359 | Photonic Metamaterials | 155434 | 1,444.4 M |
| 81054 | Avalanche Blueprint | 1 | 1,052.1 M |
| 16670 | Crystalline Carbonide | 13220750 | 1,049.2 M |
| 35841 | Ansiblex Jump Bridge | 1 | 1,031.6 M |
| 17317 | Fermionic Condensates | 15876 | 750.5 M |
| 11556 | Pulse Shield Emitter | 21405 | 695.7 M |
| 57484 | Genetic Structure Repairer | 122 | 689.6 M |
| 57481 | Genetic Lock Preserver | 122 | 657.4 M |
| 57474 | Radar-FTL Interlink Communicator | 7 | 635.7 M |
| 57464 | Isotropic Neofullerene Beta-6 | 485 | 619.7 M |
| 57465 | Isotropic Neofullerene Gamma-9 | 556 | 591.1 M |
| 11553 | Oscillator Capacitor Unit | 16435 | 571.7 M |
| 30309 | Graphene Nanoribbons | 16675 | 563.8 M |
| 57476 | Magnetometric-FTL Interlink Communicator | 7 | 546.9 M |
| 16681 | Nanotransistors | 149127 | 533.9 M |
| 57463 | Isotropic Neofullerene Alpha-3 | 484 | 508.0 M |
| 16680 | Phenolic Composites | 530296 | 472.7 M |
| 57485 | Genetic Mutation Inhibitor | 122 | 463.9 M |

##### Margin sample (way D; the 20 types of the way C sample)

| Type | Revenue net of fees | Cost FIFO | Margin FIFO | Opening share FIFO | Unknown-origin share FIFO | Cost average | Margin average | Opening share average | Unknown-origin share average |
| :-- | --: | --: | --: | --: | --: | --: | --: | --: | --: |
| Hydrogen Fuel Block | 127,661.8 M | 114,873.6 M | 12,788.2 M | 46.9% | 0.6% | 114,895.0 M | 12,766.8 M | 45.8% | 0.6% |
| Ishtar | 118,912.9 M | 128,430.7 M | -9,517.8 M | 51.2% | 4.8% | 126,189.0 M | -7,276.1 M | 49.7% | 4.8% |
| Ragnarok | 0.0 M | 0.0 M | 0.0 M | – | – | 0.0 M | 0.0 M | – | – |
| Ladar-FTL Interlink Communicator | 38,975.6 M | 33,845.4 M | 5,130.2 M | 42.1% | 25.2% | 33,950.1 M | 5,025.5 M | 42.8% | 25.8% |
| Radar-FTL Interlink Communicator | 42,301.0 M | 35,855.7 M | 6,445.3 M | 38.0% | 26.6% | 36,102.3 M | 6,198.7 M | 38.7% | 26.8% |
| Gravimetric-FTL Interlink Communicator | 37,560.8 M | 33,776.3 M | 3,784.5 M | 51.1% | 20.2% | 34,036.6 M | 3,524.2 M | 50.4% | 19.3% |
| Phoenix Navy Issue | 44,407.4 M | 40,979.9 M | 3,427.5 M | 99.7% | 0.0% | 40,979.9 M | 3,427.5 M | 99.7% | 0.0% |
| Standup L-Set Reactor Efficiency II | 58,720.0 M | 66,819.3 M | -8,099.3 M | 6.9% | 0.0% | 66,878.3 M | -8,158.3 M | 6.4% | 0.0% |
| Magnetometric-FTL Interlink Communicator | 33,892.2 M | 30,959.2 M | 2,933.0 M | 57.7% | 21.6% | 30,993.4 M | 2,898.8 M | 57.4% | 20.2% |
| Aeon | 42,914.2 M | 43,493.8 M | -579.6 M | 89.0% | 1.8% | 42,540.6 M | 373.6 M | 83.2% | 3.9% |
| Deluge | 20,231.6 M | 20,797.0 M | -565.5 M | 82.3% | 0.4% | 20,719.5 M | -487.9 M | 79.3% | 0.5% |
| Phoenix | 17,416.6 M | 18,368.0 M | -951.4 M | 100.0% | 0.0% | 18,368.0 M | -951.4 M | 100.0% | 0.0% |
| Neurolink Protection Cell | 31,071.8 M | 30,417.8 M | 654.1 M | 90.5% | 1.2% | 30,839.7 M | 232.1 M | 88.1% | 1.4% |
| Enhanced Neurolink Protection Cell | 34,750.0 M | 34,317.0 M | 433.0 M | 49.3% | 3.4% | 33,561.1 M | 1,188.9 M | 35.1% | 4.3% |
| G-O Trigger Neurolink Conduit | 13,160.0 M | 13,682.9 M | -522.9 M | 97.6% | 0.5% | 13,662.4 M | -502.4 M | 97.2% | 0.5% |
| Hulk | 12,870.5 M | 14,083.1 M | -1,212.6 M | 70.9% | 1.9% | 13,976.7 M | -1,106.3 M | 68.4% | 3.2% |
| U-C Trigger Neurolink Conduit | 17,183.2 M | 15,824.4 M | 1,358.8 M | 98.7% | 0.0% | 16,418.6 M | 764.6 M | 96.9% | 0.0% |
| Nidhoggur | 3,743.0 M | 4,382.0 M | -639.0 M | 100.0% | 0.0% | 4,382.0 M | -639.0 M | 100.0% | 0.0% |
| Mackinaw | 5,691.0 M | 6,172.2 M | -481.2 M | 82.6% | 4.9% | 6,173.4 M | -482.4 M | 82.5% | 5.2% |
| Vargur | 8,083.9 M | 8,221.3 M | -137.4 M | 66.3% | 2.5% | 8,166.6 M | -82.7 M | 63.6% | 1.2% |

#### Run

| Events (way B) | Count |
| :-- | --: |
| contract in | 378 |
| contract out | 177 |
| job consume | 7371 |
| job produce | 7371 |
| market in | 10966 |
| market out | 2742 |
| opening in | 4981 |

| Run | Events | Time (ms) | Peak lots | Entries | Lines | Units check | Money check | I-6 |
| :-- | --: | --: | --: | --: | --: | --: | --: | :-- |
| A fifo | 29005 | 40 | 4793 | 29005 | 103092 | 809/809 | 809/809 | same checksum |
| A average | 29005 | 33 | 648 | 29005 | 90903 | 809/809 | 809/809 | same checksum |
| B fifo | 33986 | 88 | 9772 | 33986 | 113662 | 3859/3859 | 3859/3859 | same checksum |
| B average | 33986 | 58 | 3774 | 33986 | 100865 | 3859/3859 | 3859/3859 | same checksum |
| C fifo | 29005 | 94 | 4794 | 29005 | 119387 | 809/809 | 809/809 | same checksum |
| C average | 29005 | 79 | 648 | 29005 | 107198 | 809/809 | 809/809 | same checksum |
| D fifo | 14089 | 25 | 5861 | 14089 | 43986 | 2684/2684 | 2684/2684 | same checksum |
| D average | 14089 | 24 | 2638 | 14089 | 39660 | 2684/2684 | 2684/2684 | same checksum |

Total measure time 5.8 s.
Checksums: A fifo 1d45bbbb6109, A average 2b290375f372, B fifo 025ca4b4ef68, B average 1bdee93e3aab, C fifo b136c6123109, C average b34c43b849a3, D fifo 93c0542a9521, D average 2e24df595d12.
Gross sold (the same in each run): 1609233144934.88 ISK.


## Stage 5 (2026-12-02): stored runs and receivables

Lab run of [stage-5.md](stage-5.md) on the owner's computer, on a new copy
(2,372 pages in about 17 minutes, 300 ms pause, slowest page 1.99 s, no
error). Totals and counts only.

### The copy and the group

| Item | Count |
| :--- | --: |
| Group | 9 characters, 1 corporation (the copy has 3; 2 are not directed, so `ledger_group()` leaves them out) |
| Item exchanges issued by the group | 294 |
| Player donations into the group's wallets | 2,934 |
| Jita price probes (completion hours) | 88 |
| As of (the newest journal row) | 2026-12-02 00:11:57 UTC |

### The receivable run

| Measure | Value |
| :------ | ----: |
| Entries / lines / rows | 30 / 135 / 165 |
| Receivables opened | 15 (46,555,212,721 ISK) |
| … with an exact price / a price before the Jita record / a type with no price | 2 / 10 / 3 |
| Settled | 0 |
| Written off (30 days) | 15 (46,555,212,721 ISK) |
| Open at the end | 0 |
| Bytes, two runs | ledger_run 56 kB, ledger_entry 48 kB, ledger_line 80 kB |
| Fold and build | 4 ms |
| Write of one run (one transaction, deferred trigger) | 50 ms |
| `ledger_run_check()` | 47 ms |

### Checks

| ID | Result |
| :- | :----- |
| I-4 | ✅ 0 unbalanced entries in the build and in the database |
| I-6 | ✅ a second build from the sources in the other order gives the same checksum; `ledger_run_checksum()` agrees with the build for both runs |
| I-10 | ✅ activate run 1; change to run 2 (run 1 retired); go back to run 1 (run 2 retired). One active run at each step |
| I-11 | ✅ the group reads its 270 lines of two runs and the 135 lines of the active run in `ledger_books`; an outsider reads 0 runs, 0 entries, 0 lines, 0 rows of `ledger_books` |
| I-12 | ✅ the sum of all kinds over `ledger_books` is 0 cents at 2026-09-01, 2026-11-01 and 2026-12-02 |
| I-14 | ✅ 165 rows; the budget is this count + 20% = 198 (`DEFAULT_BUDGET` of the job) |
| Receivable | ✅ 12 counterparties, 0 failing: opened − settled − written off − open = 0 cents |
| Read time | ✅ `ledger_books`, 90 days, as the group under RLS: 86, 98 and 92 ms (execution time) |

`test/sql/ledger_run.sql` and `pnpm test` (1,676 tests) pass on the same
computer.

### Parallel run with `payments.ts`

| Outcome | Contracts | Estimate |
| :------ | --: | --: |
| Same journal row | 0 | 0 |
| Different journal row | 0 | 0 |
| Receivable rule only | 0 | 0 |
| `payments.ts` only | 0 | 0 |
| Neither found a payment | 15 | 46,555,212,721 ISK |

The two rules select the same 15 contracts and agree on each: no player
donation pays for any of them (the receivable rule looks after the
completion, `payments.ts` 24 hours on each side). So the parallel run has no
difference to explain, and also does not yet test the application rule on
real data.

### What this means

- The container works: the stored run, the trigger, the checks, the pointer
  change and the change back, RLS and the read time are all well inside the
  limits. A full inventory run (stage 4: about 140,000 rows) is a different
  size; the write time and the trigger cost must be measured again in stage
  6.
- The receivable rule, as designed, writes off all of the group's
  zero-price sales: 46.6 B ISK of revenue goes in and comes out again as
  `5900 Other expense`. Most of it is priced before the Jita record (10 of
  15) or partly unpriced (3 of 15). The data says these contracts are not
  paid by player donations. Before production (step 6), the owner should say
  what they are (sales paid in another way, gifts, or moves to an alt
  outside the account). If they are not sales, a later rule version can
  leave them out, and the run gets smaller.

## Stage 5, rule version 2 (2026-12-03): gifts and customer deposits

The same copy (2026-12-02) and group, on the owner's computer, with the rule
of [stage-5.md](stage-5.md) "The contract-sale rule". Setup and measure in
8.7 s. Totals and counts only; no name.

### The run

| Measure | Value |
| :------ | ----: |
| Entries / lines / rows | 324 / 648 / 972 (budget: 972 + 20% = 1,167) |
| Zero-price contracts to outsiders | 15 (46,555,212,721 ISK at the Jita split) |
| … paid in advance (advance sale) | 1: 5,600,000,000 ISK paid, Jita estimate 2,118,500,000 ISK |
| … gifts (no entry) | 14: 44,436,712,721 ISK at the Jita split |
| Deposits (outsider `player_donation`, money in) | 165 from 152 counterparties, 115,928,980,308 ISK |
| … taken by a contract / released after 90 days / open | 1 (5.6 B) / 158 (110.3 B) / 6 (11.1 M) |
| Revenue `4100` | 5,600,000,000 ISK |
| `2200` balance at the end | 11,100,000 ISK |
| Bytes, two runs | ledger_run 56 kB, ledger_entry 200 kB, ledger_line 208 kB |

Most deposits are not sales: 165 payments from outsiders, and only one
contract takes one. The release after 90 days gives them back to `4900`, so
the books end as stage 2 shows them. The run is larger than version 1 (972
rows, against 165) only because each outsider payment is a deposit and a
release.

### Checks

All pass: I-4 (0 unbalanced; database `balanced` ok), I-6 (the second build,
sources in the other order, gives the same checksum; the database checksums
agree), I-10 (activate, change, go back), I-11 (an outsider reads 0 runs,
entries, lines and `ledger_books` rows), I-12 (`ledger_books` sums to 0 at
2026-09-01, 2026-11-01 and 2026-12-02), I-14, Deposit (152 counterparties,
0 failing; database `deposit` ok, 0 overdrawn). `ledger_books` for 90 days
as the group: 43 to 75 ms. `node:test` 26 pass; `test/sql/ledger_run.sql`
passes.

### Parallel run with `payments.ts`

| Outcome | Contracts | Jita estimate | Paid (rule) | Paid (`payments.ts`) |
| :------ | --: | --: | --: | --: |
| same | 0 | | | |
| different | 0 | | | |
| the rule only | 1 | 2,118,500,000 | 5,600,000,000 | 0 |
| `payments.ts` only | 0 | | | |
| neither | 14 | 44,436,712,721 | 0 | 0 |

`payments.ts` looks 24 hours each side of the acceptance, so it cannot see
a payment that came days before.

### Advance payments of the capital ship contracts

The owner named the capital ship contracts (2026-07-15 to 2026-07-26). The
lab looked, for each zero-price contract, at every journal row of the
group's wallets with money in from the acceptor or the acceptor's
corporation, before the contract completed. The acceptor's corporation is
today's (public ESI affiliation, 12 of 12 found), not the one at the time.
A row near two contracts counts for each, so the ISK of a reading can count
one payment twice.

| Reading | Rule | All 15 contracts | Capital ships (10) | The others (5) |
| :------ | :--- | :-- | :-- | :-- |
| A (the rule) | `player_donation` from the acceptor into the issuing character or its corporation, ≤ 90 days | 2 contracts, 2 rows, 11.2 B | 2 contracts, 2 rows, 11.2 B | 0 |
| B | as A, but from the acceptor's corporation, any ref type | 7 contracts, 18 rows, 442.2 B | 6 contracts, 16 rows, 379.2 B | 1 contract, 2 rows, 63.0 B |
| C | any ref type, from the acceptor or its corporation, into any wallet of the group, ≤ 90 days | 11 contracts, 136 rows, 468.8 B | 9 contracts, 127 rows, 405.1 B | 2 contracts, 9 rows, 63.7 B |
| D | as C, at any time before | 12 contracts, 2,106 rows, 1,191.4 B | 9 contracts, 1,794 rows, 939.0 B | 3 contracts, 312 rows, 252.4 B |

Ref types of reading D for the capital ships: `corporation_account_withdrawal`
1,681, `industry_job_tax` 94, `market_transaction` 7, `contract_price` 6,
`office_rental_fee` 3, `player_donation` 2, `contract_price_payment_corp` 1.

What this says:

- **Reading A finds one payment of 5.6 B for two capital contracts** (the
  same row, counted for each). The rule gives it to the first contract,
  whose Jita estimate is 2.1 B, and the second contract is a gift. If that
  payment was for both, the revenue total is right but its split is not.
- **8 of the 10 capital contracts have no `player_donation` from the
  acceptor in the record**, in 90 days or at any time before.
- **Readings B to D are not payments for the most part.** 94% of their rows
  are `corporation_account_withdrawal` (a character of the group takes ISK
  out of a corporation; the acceptors are in a corporation that the group's
  characters can withdraw from), plus industry tax, market sales and office
  rent. They show that the acceptors' corporation is close to the group,
  not that it paid.
- The only other rows that can be payments are `contract_price` (6) and
  `contract_price_payment_corp` (1): an ISK contract from the acceptor. The
  lab did not test if they fall in the 90 days of a capital contract.

So for 8 of the 10 capital contracts the payment is not in the record as a
`player_donation`. It can be older than the record, by an ISK contract, by
a character or corporation that is not the acceptor, or into a wallet that
is not the issuer's. The owner decides; the rule changes only if the
payment route is known.


## Stage 5, rule version 3 (2026-12-08): capital ships

The same copy (2026-12-02) and group, on the owner's computer (a new
throwaway cluster, `setup` then `measure`), with the rule of
[stage-5.md](stage-5.md) "Rule version 3". Measure in 3.5 s. Totals and
counts only; no name. Tests: `test/ledgerBuild.test.ts` and
`test/ledgerChart.test.ts` 34 pass, `test/sql/ledger_run.sql` passes.

### The capital contracts

The nine group ids are the SDE names expected (Titan, Dreadnought,
Freighter, Carrier, Supercarrier, Capital Industrial Ship, Jump Freighter,
Force Auxiliary, Lancer Dreadnought). **5 of the 15 zero-price contracts
offer a capital hull** (3 Dreadnought, 1 Carrier, 1 Force Auxiliary),
21,803,251,000 ISK at the Jita split. The date window of version 2
(2026-07-15 to 2026-07-26) held 10 contracts; 5 of them are in both. The
other 5 of that window offer no hull of a capital group.

### The run (hold from 500,000,000 ISK)

| Measure | Value |
| :------ | ----: |
| Entries / lines / rows | 322 / 644 / 966 (the budget of 1,167 holds) |
| Paid in advance | 1: 5,600,000,000 ISK |
| Gifts (no entry) | 10: 24,751,961,721 ISK at the Jita split |
| Payment not found (no entry) | 4: 19,684,751,000 ISK at the Jita split |
| Deposits / taken / released / open | 165 (115.9 B) / 1 (5.6 B) / 156 (100.8 B) / 8 (9.51 B) |
| `2200` balance at the end | 9,511,100,000 ISK |

All checks pass: I-4, I-6 (the second build in the other order has the same
checksum), I-10, I-11, I-12 (0 at each date), I-14, the Deposit check (152
counterparties, 0 failing; database 0 overdrawn). `ledger_books` for 90
days: 64 to 70 ms.

The printed "estimate" of the capital set (2.1 B) and of the parallel run
left out the 4 "payment not found" contracts (a lab bug, fixed in this PR).
With them: the capital set is 21.8 B and all 15 contracts are 46.6 B, as in
version 2.

### The release rule, against the 158 deposits version 2 released

| Hold | Released | Open at the end | Of the 158: still released / now open / taken |
| :--- | -------: | --------------: | ----: |
| none (capital window only) | 158 (110.3 B) | 6 (11.1 M) | 158 / 0 / 0 |
| from 1,000,000,000 ISK | 156 (100.8 B) | 8 (9.51 B) | 156 / 2 / 0 |
| **from 500,000,000 ISK (the stored run)** | 156 (100.8 B) | 8 (9.51 B) | 156 / 2 / 0 |
| from 100,000,000 ISK | 155 (100.6 B) | 9 (9.71 B) | 155 / 3 / 0 |
| every deposit 365 days | 146 (100.5 B) | 18 (9.86 B) | 146 / 12 / 0 |

No held deposit is taken by a contract: the hold changes only when a large
deposit becomes other income (365 days, not 90). The two deposits held at
500,000,000 ISK are 9.5 B and are still open at `asOf`. Advance sales (1),
gifts (10) and payment not found (4) are the same for every hold.

### The other payment routes of the 5 capital contracts (365 days)

A row or a contract counts once.

| Route | Contracts | Rows or contracts | ISK |
| :---- | --------: | ----------------: | --: |
| `player_donation` from the acceptor into the issuer or its corporation (the rule) | 2 | 1 | 5,600,000,000 |
| `contract_price` / `contract_price_payment_corp` from the acceptor, into the issuer or its corporation | 0 | 0 | 0 |
| the same, into any wallet of the group | 0 | 0 | 0 |
| the same, from the acceptor's corporation (a different payer) | 0 | 0 | 0 |
| ISK-only contracts by which the acceptor paid the group | 0 | 0 | 0 |
| the same, from the acceptor's corporation | 0 | 0 | 0 |

The one 5.6 B payment falls in the window of two capital contracts; the
first takes it. **3 of the 5 capital contracts have no payment by any of
these routes in 365 days.** The lab read 0 ISK-only contracts of the group
from the payers. The 10 `contract_price` rows of reading D belong to the
other contracts, not to the capital ones.
