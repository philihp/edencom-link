# Industry flow: a Sankey under the lift chart, and the income with no transaction

Status: written 2026-11-29. Section 7 has the owner's decisions (all made
2026-11-29). Built: the mining extract (stage 2, #1353) and the jobs-only
Sankey (stage 1).

The owner asked for two things on `/industry` (first asked for `/asset`,
moved to `/industry` on 2026-11-29):

1. Below the lift chart, a **Sankey diagram** over the same window. It shows the value that goes into
   industry jobs and comes out of them, and how much of the output goes back
   into other jobs as an intermediate, a composite or a component. Material
   chains are long. The diagram must show how much of our wealth is in
   industry jobs.
2. A measure of **mining** and **planetary industry (PI)**. These items come
   into a hangar with no market transaction, no contract and no job. Today
   the asset value chart (docs/asset-valuation.md) shows them only as a rise
   that nothing explains. The figures go on `/industry`, beside the Sankey.

## 1. What the stack holds today

| Need | Source today | Gap |
| :--- | :----------- | :-- |
| What a job consumed | `*_industry_job_over_time` (`blueprint_type_id`, `runs`, `blueprint_id` → ME through the blueprint history) and the SDE bill (`sde_blueprint_product.materials`), the same way `/industry` gets a lift (`src/app/industry/lift.ts`) | None. A structure or rig bonus is not applied, the same as for lift. |
| What a job made | `product_type_id`, `runs × productQuantity` | None for manufacturing and reactions. Invention output is probabilistic and is left out, as it is for lift. |
| The value of a line | `market_price_at()` at the install time (Jita split) | None |
| The value in jobs now, per day | `asset_value_day.job_value` | None. This is the "wealth in industry jobs" figure, already stored. |
| Market and contract item flow | `*_wallet_transaction`, `*_contract_item` | None |
| Mining | — | Not pulled. ESI `GET /characters/{id}/mining/` (scope `esi-industry.read_character_mining.v1`, 30 days of `date, solar_system_id, type_id, quantity`). Moon mining at our refineries: `GET /corporation/{id}/mining/observers/{observer_id}/` (scope `esi-industry.read_corporation_mining.v1`, Accountant or Director role). |
| PI | — | Not pulled. ESI `GET /characters/{id}/planets/` and `/planets/{planet_id}/` (scope `esi-planets.manage_planets.v1`): pins, extractor heads, `cycle_time`, `qty_per_cycle`, `expiry_time`. ESI gives the layout, not a record of what was extracted. |
| Reprocessing | — | Reprocessing makes minerals from ore with no transaction. ESI has no record of it. The journal has `reprocessing_tax` rows only where a tax is billed. |

## 2. The Sankey

### Nodes, left to right

1. **Sources**: the way each input came to us. Market buy, contract in,
   mining, PI, made by our own job (the feedback), and **unexplained**
   (see section 4).
2. **Tiers**: the material class of each input, by SDE group and category
   (section 2.2).
3. **Jobs**: one node per activity family that the lift already uses:
   reactions and manufacturing.
4. **Outputs**: what the jobs made, by tier. A product that one of our later
   jobs consumes flows back as a source ("made by our own job"). The rest
   goes to **sold**, **contracted out**, **still held** or **still in a job**
   at the end of the window.

The feedback is what makes the chains visible. A reaction that makes an
intermediate, then a composite reaction, then a component build, then a
hull, shows as the same ISK going through the job node three times.

### 2.2 Tiers

One pure function `tierOf(type)` (`src/app/industry/tiers.ts`) reads only
the mirrored SDE (category, group name). As built, with the owner's
additions of 2026-11-29:

| Tier | SDE source |
| :--- | :--------- |
| Raw: minerals, ice products, moon materials, gas, salvage | groups by name, category 25 (Asteroid), the rest of category 4 (Material) |
| PI: P0 to P4 | category 42 (Planetary Resources) and 43 (Planetary Commodities) |
| Intermediate | group Intermediate Materials |
| Composite | groups Composite, Molecular-Forged Materials |
| Hybrid | group Hybrid Polymers |
| Biochemical | group Biochemical Material |
| Advanced component | category 17 (Commodity), a group named "…Component…" |
| Capital component | the same, with "Capital" in the group name. They move differently from advanced components. |
| Final product | everything else a job makes (fuel blocks included) |

The view can merge advanced and capital components into "components", and
intermediate and composite into "composite reactions" (`mergeTier`). The
table is in one pure module, tested. A wrong tier is a wrong label, not a
wrong number.

### 2.3 Value and time

- Each line is valued at the **Jita split at the job's install time**, the
  same price the lift uses. Inputs and outputs of one job then use one
  moment, and the job's own lift is the difference between its two sides.
- A job is in the window if it **was installed in the window**. A job that
  runs over the end of the window is drawn into the "still in a job" output.
  This is the same rule as the lift chart's list.
- The window is `/industry`'s own window (`src/app/industry/windows.ts`: the
  shared 1 to 90 day options, default 30), and the page's owner filter
  scopes the Sankey as it scopes the lift chart and the job list.
- Beside the Sankey, the page may show the value in jobs at the end of the
  window from `asset_value_day.job_value` (the "wealth in industry jobs"
  figure, already stored).

### 2.4 Where it is computed

At read time, on the page. `/industry` already loads the whole job history
and calls `market_price_at()` once for the lift; the Sankey folds the same
rows and prices, with the bills. It stores nothing and adds no write load.
The database stopped from Disk IO exhaustion on 2026-11-15 and 2026-11-17
(docs/ledger/plan.md), so a new rollup table is the last choice. The longest window it must serve
is 90 days. If that is too slow, a per-day rollup in the shape of
`structure_measure_day` is the next step, written by the job extracts.

### 2.5 Drawing

The site draws its own charts as SVG (the lift chart, `valueChart.tsx`), with
no chart library. The Sankey uses the lift chart's marks and
`industry.module.css` classes. A Sankey needs a layout: node order, node heights, and link
paths that do not cross much. Two options:

- `d3-sankey` for the layout only (about 10 kB, no DOM), drawn as SVG in the
  house style. **Recommended.**
- A layout of our own. The columns are fixed (section 2.1), so a simple
  layout is possible, but crossing reduction is the hard part.

Hover on a link gives the ISK and the top types in it. A click on a job node
scopes the job list on the same page to the jobs in that node, the way a
click on the lift chart scopes it to the jobs running at a moment.

## 3. Mining and PI

### 3.1 Mining: pull the ledger

ESI keeps the character mining ledger for 30 days. A new extract
`character-mining` (every 6h, per character, the same shape as the other
per-character jobs) stores it in `character_mining` keyed
`(registration_id, date, solar_system_id, type_id)`, upserted in place, never
deleted. A day's row can grow while that day is still open, so an upsert
keeps the last figure. (To measure in PR 2: whether ESI ever lowers a figure.)

Moon mining at our own Athanor or Tatara is in the observer ledger. A corp
extract `corp-mining-observers` (daily, Accountant or Director) stores it in
`corp_mining_observer`. This is the ore that our members and others mined at
our refineries. It is not ore that we own. It is useful for tax and for
"who mined here". For the Sankey, only the character ledger counts as our
income.

Value: units × the Jita split of the ore type on that day.

### 3.2 PI: estimate from the colony layout

**Owner's rule (2026-11-29): PI is measured by what is exported through the
planet's customs office (POCO).** Extraction planets export mostly P1, and
sometimes P2 or P3 straight. Factory planets are another mode of
production: they import lower tiers (P1 to P3) and export higher ones (P2 to
P4), so on those the import is an input and the export an output, the same
as a job, not income. The layout estimate below is now the second measure.

ESI does not give a history of PI extraction. It gives the current layout. A
new extract `character-planets` (every 6h) stores each colony's layout as an
SCD-2 history. The extraction is then estimated from the extractor heads:
for each program, `qty_per_cycle` for each cycle between `install_time` and
`expiry_time`, without the decay curve that ESI does not show. This is an
estimate and the page says so.

PI that leaves the planet pays `planetary_export_tax` in the journal, which
we already store. The tax is the customs office's rate times a fixed base
value per type. With the rate known, it gives a **second measure** of PI
output, and a check on the first.

### 3.2a PI: what the customs office shows (measured 2026-11-29)

Exported PI sits in the customs office (POCO) until someone hauls it. ESI
lists it as an asset whose root place is the customs office: an item id that
is not an Upwell structure, flag `Hangar`, holding only category 42/43 types.
Checked on the owner's data: two characters hold Reactive Metals (P1) at two
such places, and nothing else.

So the asset history we already keep shows exports with their types: a P-type
stack that appears or grows at a customs office is an export of that many
units. It has one gap. Assets are pulled every 6 hours, and an export that is
hauled away before the next pull leaves no row.

The journal closes the gap. Every export pays `planetary_export_tax` and every
import pays `planetary_import_tax`, so the journal sees every crossing, but in
ISK only, with no type. The tax is the customs office's rate times a fixed base
value per tier, so the tax gives a total per tier.

Measure (the owner chose it 2026-11-29): the types and their shares
come from the assets, the totals from the tax. Built in `src/app/industry/pi.ts`:
the rate per character is the median, over its pulls that saw an export, of
the export tax paid since the pull before over the base value seen. The base
values per tier (P0 5, P1 400, P2 7,200, P3 60,000, P4 1,200,000 ISK) are
the game's fixed customs bases; only their ratios change the result. A factory planet is a mode of
production: its imports are inputs and its exports are outputs, the same as a
job.

### 3.3 Scopes

Both are new scopes, and every character must sign in again to grant them.
They are optional and on by default, like every other read scope except the
fitting and mail write scopes.

## 4. The unexplained inflow

Mining, PI, reprocessing, loot, redeemed items and the starting stock all
come into a hangar with no transaction. A residual measures all of them
together. For each owner, each day, and each type:

    change in stock = bought + contracted in − sold − contracted out
                      + made by jobs − consumed by jobs + unexplained

The unexplained term is what is left. It is valued at the Jita split, then
split into **mining** (where the mining ledger has that type on that day),
**PI** (P0 to P4 types), and **other**. It is the source node "unexplained"
in the Sankey.

This needs the item side of every flow, by day. That is the inventory
sub-ledger of the ledger project (docs/ledger/plan.md, stages after cash).
**This section must wait for the ledger stage that proves the item flow is
complete.** A residual over an incomplete record is noise that looks like
income.

## 5. Stages

Each stage is one PR, with a gate before the next.

| PR | What | Gate |
| :- | :--- | :--- |
| 1 | `tierOf` and the Sankey fold (`flow.ts`, pure, tested) over the jobs, prices and bills the lift already loads. The Sankey on `/industry` under the lift chart, jobs only: sources are "our own job" or "from stock". | The job node totals match the lift chart's totals for the same window. |
| 2 | `character-mining` extract, scope, table, matrix column. The mining source node. | A character's 30 days in the table match the in-game ledger. |
| 3 | `character-planets` extract, scope, SCD-2 table, the estimate. The PI source node, with the export-tax check beside it. | The estimate and the export-tax figure agree within a stated margin on the owner's colonies. |
| 4 | `corp-mining-observers`, for the refinery owners. | — |
| 5 | The unexplained inflow (section 4), after the ledger's item stage. | The ledger's item-flow proof. |

## 6. What this does not do

- It does not apply structure or rig material bonuses. The bill is the SDE
  ME bill, the same as the lift. A Tatara with a reaction rig uses less, so
  the input side is a small overestimate.
- It does not follow one unit of material through its chain. The feedback
  is a flow of value between tiers, not a lot history.
- It does not value research, copying or invention.

## 7. Decisions for the owner

1. **New scopes.** ✅ Decided 2026-11-29: add
   `esi-industry.read_character_mining.v1`,
   `esi-planets.manage_planets.v1` and
   `esi-industry.read_corporation_mining.v1`. Every character must sign in
   again to grant them.
2. **PI.** ✅ Decided 2026-11-29: measure what is exported through the POCO
   (section 3.2). Factory planets are a mode of production, with imports
   in and exports out.
3. **Tiers.** ✅ Decided 2026-11-29: the table in section 2.2, plus hybrid,
   biochemical and capital component tiers, with the two merges in the view.
4. **`d3-sankey`.** ✅ Yes.
5. **Order.** ✅ Ship PR 1 (jobs only) first, mining and PI later.
