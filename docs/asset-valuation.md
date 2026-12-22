# Asset valuation

The `/asset` landing page opens with a chart of what the user's assets are
worth, day by day, before the location table: the hangar, industry jobs in
progress, market orders, contracts in flight and wallets. Market has its ISK flow chart and
Industry its lift chart; this is the same idea for the hangar.

## What a day's value is

For one owner (a registration, or a corporation) and one UTC day:

- **Holdings** at the day's moment: the end of the day for a past day, the
  extract's run for today. For each item, its latest asset version that had
  begun by then, kept when it is still current, or not yet closed, or has a
  later version of the same owner (it was still held, in another state). The
  last test covers the versions closed before 2026-10, whose `valid_until` is
  the last sighting rather than the close. Another owner's later version does
  not count: the item left. Until 2026-11-27 it did, so an item that moved
  between owners counted for the giver from when it left until the receiver
  first held it (migration `20261127091204`).
- **Price**: CCP's adjusted price for the type, clamped into the Jita book
  (`asset_value_price`, migration `20261130071545`). The book is the
  `market_price_over_time` version in effect at that moment; the adjusted
  price is the `market_adjusted_price_over_time` version in effect then, or
  its earliest version before that record began. With both sides of the
  book, the price is the median of best bid, adjusted price and best ask;
  with only an ask, the lower of ask and adjusted; with only a bid, the
  higher of bid and adjusted. A type with no adjusted price takes the Jita
  split (midpoint of best bid and best ask; one side when the book has one),
  as before. Never a later book: a type captured after the day is unpriced
  that day.

  **Why not the split.** One listing moved it. An Epithal book with only
  0.01 ISK bids and one 1B ISK ask has a split of 500M ISK for a hull that
  trades near 1M ISK, and the chart jumped each time the cheap asks sold out
  and came back. The adjusted price is a smoothed average of what the type
  traded for, so one order cannot move it, and the clamp keeps it honest: a
  liquid type with a tight book keeps a price inside its spread. In a
  2026-11-30 sample of the feed, half of the Jita books of traded types had
  an ask more than 1.5 times the bid, and a tenth more than 21 times, so a
  midpoint was often far from any trade. `/industry` lift still uses the
  plain split.

- **Left out**: blueprints (SDE category 9). A copy has no market, and an
  original's market price says nothing about its research. Unpriced types are
  counted (`unpriced_types`, `unpriced_units`) but add nothing, so the value is
  a floor.
- A day that ends before the price record begins (Tritanium's first Jita
  capture) is skipped, never stored as zero, so the chart has no false crash.

- **Industry jobs** (manufacturing and reactions), `asset_value_jobs()`:
  `(1 − p) × (inputs + fee) + p × output`, where `p` is the share of the
  job's duration passed, kept in [0, 1], and stopped at `pause_date` while
  paused. Inputs leave the hangar and the fee leaves the wallet at install,
  so net worth stays flat on install and a profitable job climbs in a
  straight line while it runs.
  - **inputs**: what the job consumed: each line of the SDE bill after the
    blueprint's ME, the structure's role bonus (engineering complex
    building, refinery reacting: 1%), and the best fitted material rig that
    covers the product (T1 2%, T2 2.4%) times the system's security
    multiplier (highsec ×1, lowsec ×1.9, nullsec and wormholes ×2.1), with
    the game's rounding. Rig coverage is the vendored eveship.fit table,
    copied into `industry_material_rig` (`test/industryMaterialRig.test.ts`
    keeps them equal). Only structures we scan have rigs on record.
  - **output**: runs × units per run (SDE) at the price.
  - **fee**: ESI's `cost`. When it is null, `EIV × (cost index × hull bonus
    + facility tax + 4% SCC)`: EIV is the ME0 bill at CCP's adjusted price
    at install, the index the system's at install. The facility tax is 0.25%
    in an NPC station, else the account's own rate (`/settings/tax`) in a
    structure of one of the owner's corporations, else its public rate.
  - By status at the moment: running or paused, the rule; ready (done, not
    delivered), the output; delivered, out (the output is in the hangar);
    cancelled or reverted, out (EVE returns neither materials nor fee). A
    job is out from its `completed_date`, so a past day before the cancel
    still counts it as running.
  - **Which jobs: the ones of the hangar's snapshot**, not of the moment
    (migration `20261222074324`). The hangar of a day is the owner's last
    asset pull before the moment, and the jobs are pulled more often, so a
    job installed after that pull would count twice (its inputs still in
    the hangar). The snapshot is the start of the owner's last
    `character-assets` / `corp-assets` run at or before the moment
    (`asset_value_snapshot_at()`; not a failed run or a role-denied skip;
    the moment when no run is on record). A job counts when installed by
    the snapshot; a delivery is out from the snapshot (its output comes
    with the next pull), a cancel or revert from the moment. Progress and
    prices stay at the moment. ESI caches the asset listing up to an hour,
    so the listing can be older than the pull; that gap remains.
  - Copying, invention and research: 0 from install to delivery.
  - A job both extracts list counts once, for the corporation. A job whose
    product or a material has no price is left out and counted
    (`unpriced_jobs`). Inputs and output take the moment's price; the rule
    in TypeScript is `src/app/asset/jobValue.ts` (tested).
- **Market orders** open at the moment (character orders; a corp order is
  filed under the character that placed it): a sell order's units left at the
  price (not its asking price), a buy order's escrow.
- **Contracts** in flight, from the status history: the included items of an
  outstanding item exchange or auction we issued, at the price; the collateral
  of a courier we issued (outstanding or in progress), or one we accepted and
  carry for someone outside the account (an alt-to-alt haul counts once).
- **Wallet**: the last balance recorded by then; for a corporation, the sum
  of its divisions. Corp wallet history starts when that pull began.

## Where it is computed

`asset_value_day_compute(p_registration_id, p_corporation_id, p_from, p_to)`
in Postgres does the whole fold and upserts one `asset_value_day` row per day.
Service role only. Recompute, never increment: a re-run replaces the day.

- **Every asset run.** `character-assets` and `corp-assets` call it for today
  after their reconcile (`recordAssetValue` in `src/jobs/assetValues.js`).
  Best-effort: a failure is logged and the extract still succeeds. Today's row
  is overwritten by each run, so a past day keeps the value of its last run.
- **Backfill.** `pnpm run asset-values [--since YYYY-MM-DD] [--resume <ISO time>]`
  values every owner from its first asset version (or `--since`) to today.
  It goes day by day from the earliest, and on each day values every owner
  with history by then, one call per owner and day, so the chart fills from
  the left. A call the API gateway gives up on ("upstream request timeout")
  is tried three times; one that still fails is named at the end and the
  rest go on. `--resume` skips every owner-day computed at or after that
  time, so a run that stopped goes on where it left off. Run it once after
  this ships, again after migration `20261126202934` (the jobs, orders,
  contracts and wallet parts), which leaves the earlier rows at zero for
  those parts, again after `20261127091204` (a moved item counted for
  the owner that gave it), again after `20261130071545` (the price
  guard against one listing), again after `20261130080258` (jobs
  with their fee and real inputs), and again after `20261222074324` (jobs
  at the hangar's snapshot).

## The page

`src/app/asset/page.tsx` reads the rows RLS lets the caller see (own
registrations, own corporations) for the longest window plus the carry
lookback (`valueRows.ts`). The pure fold `valuation.ts` sums the kept owners
per day, part by part (the hover card lists each part). An owner with no row on a day (a failed or late run) carries its last
value for up to three days, marked "carried" in the hover card; past that it
counts as gone. The chart (`valueChart.tsx`) uses the lift chart's marks and
classes. One owner filter (the one the location pages share) and the shared
window dropdown drive the chart; the owner filter drives the table too.

The window dropdown is the shared control with the chart's own spans
(`assetWindow.ts`): 7, 14, 30 and 90 days, 1, 2 and 30 years. The 1- and
3-day spans the other pages offer are left out, since a hangar's worth moves
slowly. Past 90 days the x axis is labelled by month.

**Only altcorps count.** RLS shows a corporation's rows to every member, so
a big corporation that someone else directs (GoonWaffe) would add its whole
hangar to the user's worth. The page keeps a corporation's rows only when a
character of the user's directs it: a `corp_job_access` row for
`corp-assets` (the endpoint needs the Director role) by a registration that
is in that corporation today (`fetchDirectorships` in
`src/app/structure/directors.ts`, then `onlyAltCorps` in `valuation.ts`).
Registrations always count. Items are held by one owner at a time across
both hangars, so a character's and its altcorp's rows never count one item
twice.
