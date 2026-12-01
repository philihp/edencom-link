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

### The lab report

The output of `pnpm run ledger-lab-stage4 -- measure`, as it was printed.

#### Known cost

| Run | Sales value | Known | Estimate | Unknown |
| :-- | --: | --: | --: | --: |
| A fifo | 1609.23 B | 30.9% | 0.0% | 69.1% |
| A average | 1609.23 B | 37.1% | 0.0% | 62.9% |
| B fifo | 1609.23 B | 23.0% | 20.1% | 56.9% |
| B average | 1609.23 B | 30.7% | 22.0% | 47.3% |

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

#### Unit agreement (I-13)

Share of sales value in types that agree (FIFO; units do not depend on the method):

| Limit | Way A | Way B |
| :-- | --: | --: |
| 1% | 26.3% | 19.2% |
| 2% | 33.7% | 19.3% |
| 5% | 41.9% | 26.5% |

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

Units out of an empty pool, at their Jita value (job input) or sale price: way A 1265.0 B ISK, way B 1049.2 B ISK.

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
| A fifo | 29005 | 200 | 4793 | 29005 | 103092 | 809/809 | 809/809 | same checksum |
| A average | 29005 | 67 | 648 | 29005 | 90903 | 809/809 | 809/809 | same checksum |
| B fifo | 33986 | 96 | 9772 | 33986 | 113662 | 3859/3859 | 3859/3859 | same checksum |
| B average | 33986 | 89 | 3774 | 33986 | 100865 | 3859/3859 | 3859/3859 | same checksum |

Total measure time 4.2 s.
Checksums: A fifo 72af338007f0, A average d35787a90af4, B fifo ec78aa4caa7c, B average cd9ad350e975.
Gross sold: 1,609,233,144,934.88 ISK (market and contract, the same in each run).

