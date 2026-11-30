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

- **Industry jobs** (manufacturing and reactions) installed and not yet
  delivered at the moment: `(1 − done) × inputs + done × output`, where `done`
  is the share of the job's duration passed. The inputs are the SDE bill at
  the blueprint's ME with the lift rounding (reactions ME 0), the output the
  product × runs, both at the same price. **No install fee**: it is spent. A
  job counts until its completed date (a delivered job's output is back in
  the hangar), once for the corporation when both extracts list it, and not at
  all when a line has no price (`unpriced_jobs`).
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
  the owner that gave it), and again after `20261130071545` (the price
  guard against one listing).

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
