# Industry projects: a group build tracker

Status: the owner accepted the design on 2026-12-01 and answered every
question of section 12. Stage 1 (the two scopes), stage 2 (projects and
the bill) and stage 3 (the freelance jobs extract) are built. A **(Q n)**
mark in the text points to the question that settled that rule.

Mock-ups: the "Industry projects" design canvas,
https://claude.ai/artifact/LyTYFo291z6gvWtNnqN1b6 (private to the owner).

## 1. What was asked

The owner (philihp, 2026-11-30) asked for two pages under `/industry`:

- `/industry/project`: the list of projects, and the form that makes one.
- `/industry/project/[projectId]`: one project.

A **project** is a build of one large hull or structure by many pilots.
The owner said, in order:

1. The maker picks a blueprint. The first choices are the Keepstar, the
   Sotiyo and every titan. The maker picks the ME of the copy, 0 to 10. A
   faction titan copy is always ME 0.
2. The page applies that ME and a structure with a Tech II rig, and shows
   the total of each component.
3. The maker links the components to **freelance jobs** of an altcorp. When
   a matching freelance job shows up later, the site links it by itself.
   One freelance job links to one project at most, so a delivered component
   is never counted twice. When two projects can take a job, the project
   that was made first gets it.
4. The maker can also link by hand: click a component that has no job, pick
   a freelance job. A job that is already linked shows that it is.
5. The project can be shared the way a blueprint list is shared. Other
   pilots see it, sign up for the freelance job in game, deliver, and see
   what they gave.
6. The site warns when a token cannot read freelance job contributions.

Three additions, the same day:

7. A contributor does not need an account here. The page shows deliveries
   from outside players too.
8. A pilot with an account can **call** a quantity: "I will deliver 50".
   The site checks the pilot's industry jobs. A call that the site can see
   **in build** locks that quantity. Other pilots can then call only what
   is left. A call with no build behind it locks nothing: any number of
   pilots can call the same open quantity. The first pilot who starts a
   build pushes the others out.
9. A pilot must sign up for the freelance job in game before the page lets
   the pilot call.

Six more, after the first mock-ups:

10. The project list shows a notice when the account has not let the site
    read the freelance jobs of its own characters. An account with a
    director character also gets a notice when the site cannot read the
    freelance jobs of that corporation (section 9).
11. The top of a project shows one large bar: the progress of the whole
    project.
12. An image of the product is at the right of that bar. Each row of the
    component list starts with the icon of its component.
13. Where the page shows a character, it shows the character's portrait.
14. For the owner, the bottom of the project page lists where each
    component is now.
15. A build counts for a call when it runs as a job of the pilot's
    **altcorp**, not only as a job of the pilot's characters.

Two more, 2026-12-01:

16. The overall bar counts units. Near it, the page shows the Jita split
    price of each component: what it costs to buy.
17. Stock is **allocated** to a project: a specific stack, or set of
    stacks, with its place remembered. A unit that one project holds does
    not count for another project of the same corporation. The owner's
    example: a Sotiyo and an Athanor in build at the same time, with no
    project underestimating what is left to build.

Out of scope (philihp): how a pilot gets the component blueprints. The
corp library gives them. This feature tracks only the delivery of
components to the corp freelance jobs.

## 2. What exists today

| Need | Source today | Gap |
| :--- | :----------- | :-- |
| The bill of a blueprint | `sde_blueprint_product.materials` through `src/sdeBlueprints.ts`; `cost()` from `eve-industry` applies ME, the hull role bonus, the rig and the security multiplier (`src/app/api/mcp/tools.ts`, `toCostParams`) | None. The pure part moves to a shared module. |
| Which rig covers a product | `src/app/blueprint/rigs.ts` | None |
| Is a blueprint researchable | The mirrored `sde_blueprints` row has no `research_material` activity for Molok, Komodo, Vanquisher and Azariel. The four empire titans, the Keepstar and the Sotiyo have it. | Read that activity. No hard-coded list of faction titans. |
| Altcorp | `fetchDirectorships(supabase, 'corp-assets')` (`src/app/structure/directors.ts`), `src/app/industry/altcorps.ts` | None |
| Freelance jobs | The SDE file `freelanceJobSchemas` is mirrored (`sde_freelance_job_schemas`). Nothing pulls the jobs. | New scope, new extract (section 4). |
| A pilot's builds | `character_industry_job`, `corp_industry_job` (`product_type_id`, `runs`, `status`, `start_date`, `end_date`, `installer_id`), for the pilot's characters and the pilot's altcorps | None. Product quantity per run comes from the SDE. |
| Where a component is | `corp_asset_filter()`, `character_asset_filter()` (root place, system, hangar flag, container), `resolveLocations.ts` | None |
| Images | `TypeIcon` (`prefer` takes `render`), character portraits from `images.evetech.net/characters/{id}/portrait` | None |
| Sharing | The Revision 3 audience row (`bpo_share`), `src/app/shareLadder.ts`, the generic `ShareDialog` (`src/app/asset/shareDialog.tsx`), `summaryCard.tsx` for the link preview | One new share table. |
| A price for a component | The **Jita split**: the middle of best bid and best ask in `market_price` (market `jita`, hourly from appraise.gnf.lt), by `splitPrice()` of `src/app/industry/lift.ts` | None. The table is world-readable. |

### What ESI gives (checked 2026-11-30, compatibility date 2026-11-19)

| Route | Auth | Gives |
| :---- | :--- | :---- |
| `GET /freelance-jobs?corporation_id=` | none | The corporation's **public** jobs: id, name, state, `progress.current`/`desired`, reward, `last_modified`. Cursor paged. |
| `GET /freelance-jobs/{job_id}` | none for a public job. For a job behind an access list: a token of a participant or of a manager. | The detail: `configuration.method`, `configuration.parameters`, the contribution limits, the creator, created/expires/finished, `acl_protected`. |
| `GET /corporations/{id}/freelance-jobs` | `esi-corporations.read_freelance_jobs.v1`, role Project Manager | Every job of the corporation, access-list jobs included. |
| `GET /corporations/{id}/freelance-jobs/{job_id}/participants` | the same | Each participant: character id, name, `contributed`, `state` (Committed, Kicked, Resigned). |
| `GET /characters/{id}/freelance-jobs` | `esi-characters.read_freelance_jobs.v1` | The jobs the character takes part in now. |
| `GET /characters/{id}/freelance-jobs/{job_id}/participation` | the same | The character's own `contributed` and `state`. |

Facts that shape the design:

- The freelance method for items is **`DeliverItem`**: deliver an item
  type, or an item group, to a corp office in up to 10 stations or
  structures. Progress is the count of items delivered. A real job reads
  `parameters.corporation_item_delivery.corporation_item_delivery.item_type.values[] = { value_type: 'item_type' | 'item_group', values: [ids] }`.
- There is no "manufacture" method for a freelance job. Only corp projects
  (members only) have one. So ESI never says that a pilot is building. The
  site must read that from the pilot's own industry jobs (section 7).
- The participants list names every contributor, with or without an
  account here. This is what makes addition 7 possible with no new grant
  from a contributor.
- A Director holds every role, so an altcorp director can pull the
  corporation routes after one re-auth for the new scope.
- Neither scope is requested today (`src/app/character/scopes.ts`).
- ESI has no call that opens a freelance job in the game client. The page
  shows the job name and the delivery place; the pilot finds the job in
  game.

## 3. The bill

A project stores: the blueprint, the ME, and the structure bonuses. A
project is always **one run** of the blueprint (Q 2, answered). The needs are computed once and **stored**, so a later SDE change
does not move a running project.

- **Blueprint choices.** One rule, from the SDE: the blueprints whose
  product is in group Titan (30), plus the Keepstar and the Sotiyo by type
  id. More choices later are more entries in that rule. The Upwell
  Palatine Keepstar is not a choice.
- **ME.** 0 to 10. When the blueprint has no `research_material` activity,
  the control is fixed at 0.
- **Structure.** Fixed for the first version: a Sotiyo with the Tech II
  material rig that covers the product, in nullsec. The site does no
  bonus arithmetic of its own (Q 1, answered): it gives the structure,
  the rig and the security class to `cost()` of the `eve-industry` npm
  module, and the module decides how the bonuses stack. With the values
  of today (role bonus 1%, rig 2.4% × 2.1 = 5.04%) the module gives about
  5.99% together; the page shows the percent that comes out of the
  module, not a constant. The three inputs are stored on the project row,
  so a later version can let the maker pick a real structure, the way MCP
  `blueprint_for_product` takes `structure_id`.
- **Rounding.** The game's, for one run:
  `max(1, ceil(round(base × (1 − ME) × (1 − role) × (1 − rig × sec), 2)))`,
  which is what `cost()` does.

Example, Keepstar, ME 10: Structure Market Network 800 → 677, Structure
Medical Center 200 → 170, Structure Laboratory 80 → 68, Structure
Acceleration Coils 8 → 7.

Every material of the blueprint is a **need**, and every need is filled
the same way: through freelance jobs (Q 3, answered). A material that no
blueprint makes (Marines and Janitor on a structure) is a need like the
others: it gets a freelance job, pilots buy it and deliver it, and they
get the credit. The only difference is the build check: there is no
industry job that makes a Marine, so a call for such a need is always
tentative and locks nothing. The row says "bought, not built" so pilots
know that.

Pure module `src/app/industry/project/bill.ts` (choices rule, ME limit,
needs), tested. The bonus values that `cost()` takes are in one shared
module, `src/app/blueprint/costBonuses.ts`, and the MCP blueprint tools
and the bill both use it.

The write check of `industry_project` holds the altcorp rule in the
database: `corporation_id` is null, or a corporation that a character of
the caller directs (a `corp-assets` pull by a character that is in it
today). The later stages read that corporation's freelance jobs for the
project, so the rule must not rest on the page alone.

## 4. Freelance jobs: the extract

Built in stage 3. Job **`corp-freelance-jobs`**
(`src/jobs/corpFreelanceJobs.js`, pure rules
`src/jobs/freelanceJobFields.js`, tested), in the per-corporation shape
(`forEachCorporation`, one step per corporation, role denial is a skip).

- Scope `esi-corporations.read_freelance_jobs.v1`. A successful pull writes
  a `corp_job_access` row for `corp-freelance-jobs`, as every corp job
  does.
- It runs only for corporations that have an **open project**. A
  corporation with no project is never pulled. Hourly, at :16 **(Q 9)**.
  The workflow's first step reads the open projects and makes one unit of
  work for each corporation (`pullUnits`). A refresh button on the project
  page starts the same workflow for that corporation (coalesced, as every
  on-demand job is). The job has a column on `/account/registrations` and
  no refresh button there, and it is not started when a character is
  added.
- Per corporation: page the listing from its start (cursor pages of 100,
  ordered by `last_modified`, oldest first; a page shorter than 100 is the
  end). A job row is written only when its listing row changed. The detail
  is read only when the job's `last_modified` moved since the stored detail
  (`detail_modified`). A job with no change costs no further call and no
  write.
- **Participants.** For a job that is not active, the same rule
  (`participants_modified`). For an **active** job the participants are
  read on every run: a pilot who signs up and delivers nothing may not move
  the job's `last_modified`, and the sign-up is what a call needs (section
  7). This is one call for each active job each hour.
- A job is written in place (its facts are fixed at creation; progress and
  state are overwritten). A participant row is written only when
  `contributed`, `state` or the name changed. Nothing is deleted.
- **Rate limit.** The listing and the participants route share one ESI
  group, `corp-freelance-job`: 300 tokens in 15 minutes for each character,
  and a good answer costs 2. A run spends at most 60 calls on them for one
  corporation. What does not fit waits for the next run: active jobs first,
  then the jobs that changed last. The detail route is in the public group
  (12,000 tokens) and has its own cap of 100 for each run.
- **Fallback with no manager token.** When no character of the corporation
  holds the grant, or every one that does was refused for the role, the
  run reads the **public** listing with no token: the corporation's public
  jobs and their progress, no ACL-protected job and no participant. Its
  heartbeat names the corporation and no character, which is how a reader
  tells it from a manager's pull. The page then shows progress with no
  names, and the owner sees the warning (section 9).
- **Not done yet.** The listing is read whole on every run. A stored
  cursor (ESI gives one, and a later call with it answers only what changed
  since) is the next step if a corporation's history grows past a few
  pages. It needs one more column or table, so it waits for a need.
- **Not verified.** How ESI words the refusal for a missing Project Manager
  role on these routes. `isRoleDenial` reads the body of a 403 for "role".
  If the words differ, the pull is recorded as a failure in place of a
  skip: the public fallback still runs and the owner still sees a warning,
  with the error text in place of the role sentence. To check with the
  first real refusal.

Tables (service-role writes):

```sql
corp_freelance_job (
  job_id uuid primary key,
  corporation_id bigint not null,
  name text, state text,
  progress_current bigint, progress_desired bigint,
  reward_initial numeric, reward_remaining numeric,
  last_modified timestamptz,
  -- from the detail
  method text,
  item_type_ids bigint[], item_group_ids bigint[],   -- from the DeliverItem parameters
  office_location_ids bigint[],
  submission_multiplier numeric, reward_per_contribution numeric,
  participant_limit bigint, acl_protected boolean,
  creator_character_id bigint, creator_name text,
  created_at timestamptz, expires_at timestamptz, finished_at timestamptz,
  detail_modified timestamptz,          -- the last_modified the stored detail belongs to
  participants_modified timestamptz,    -- the same for the participant rows; null: never read
  observed_at timestamptz
)

corp_freelance_job_participant (
  job_id uuid references corp_freelance_job,
  character_id bigint,
  corporation_id bigint,                -- the job's, copied for the policy
  name text, state text, contributed bigint,
  first_observed_at timestamptz, observed_at timestamptz,
  primary key (job_id, character_id)
)
```

A count that JSON cannot hold exactly is cut to the largest exact integer:
a job with no real target has a desired progress of
999,999,999,999,999,999.

RLS: an account reads the rows of a corporation that one of its
characters, in the corporation today, can manage: a `corp_job_access` row
for `corp-freelance-jobs` (Project Manager or Director) or for
`corp-assets` (Director, the altcorp proof of the project's write check).
The second job is there so that a project owner reads the rows of the
public listing before a character of theirs holds the freelance grant.
Everyone else reads through the project page, on the service role, after
the share check.

Units: `delivered = progress_current / submission_multiplier`. In every
real job read so far the multiplier is 1.

## 5. Binding a job to a need

A **binding** says: this freelance job fills this need of this project.

```sql
industry_project_binding (
  job_id uuid primary key references corp_freelance_job,  -- one project per job, by construction
  project_id uuid, type_id bigint,                        -- → industry_project_need
  source text check (source in ('auto', 'manual')),
  bound_by uuid, bound_at timestamptz
)

industry_project_binding_hold (job_id uuid primary key)   -- a job the owner unbound by hand
```

The primary key on `job_id` is the rule "one freelance job, one project".
It holds across every project of every account.

**Which jobs can bind.** A `DeliverItem` job of the project's corporation
that names exactly one item type. A job that names an item group, or
several types, cannot bind: its progress cannot be split by type. The page
lists it with that reason **(Q 5)**.

**A need can hold several jobs** (a job expires, the owner posts a second
one, or the quantity is split). Its delivered count is the sum **(Q 4)**.

**Auto-bind.** One SQL function, `industry_project_autobind(corporation_id)`,
service-role only. For each **active** bindable job of the corporation
that has no binding and no hold:

1. Take the open projects of that corporation that have a need for the
   job's type, oldest `created_at` first.
2. Bind to the first one whose need is **not yet covered**: what the
   jobs already bound to the need promise is less than the need's
   quantity. An active job promises its target (`progress_desired`); a
   job that is not active any more (finished, expired) promises only what
   it took in. So a job that expired short frees the rest of its need for
   the next job. Counts are in units: progress divided by
   `submission_multiplier`.
3. If every such need is covered, bind to nothing. The job shows in the
   project's "not linked" list for a manual choice.

The function runs after each `corp-freelance-jobs` reconcile and when a
project is made or reopened. `insert … on conflict (job_id) do nothing`
makes a race between the two harmless. A finished or expired job is never
bound by the function; the owner can bind it by hand.

Rule 2 is what sends a second "Capital Armor Plates" job to the second
project. Without it, every job of a type goes to the oldest project.

**By hand.** As built (stage 4): the "not linked" list of the project
page has a "link" button on each job that takes one type of the bill. A
job that another project of the owner holds says so and offers "move
here". A job that is not active any more is listed when it took units in,
so its deliveries can still be counted. Each linked job, under its
component, has "take off". Take off writes the hold row, so the auto-bind
does not put the job back. A link by hand removes the hold. The table's
write check holds the rule in the database: a link by a person must be a
job of the project's corporation that takes exactly the need's type, and
it is signed `manual` by the writer.

When a project is deleted, its bindings go with it and the next auto-bind
run can give the jobs to the next project. When a project is marked done,
its bindings stay.

Tests: `test/sql/industry_project_autobind.sql` (oldest first, covered
needs skipped, held and unlinkable jobs skipped, an expired short job
frees its need, who can read and write a link, the progress history).

## 6. Contributions

For one need: `delivered D = Σ delivered of its bound jobs`.

Stock that the project holds also counts (addition 17, section 10
"Stock"). With `A` the units of stock allocated to the need:

```
in hand H = max(D, A)
```

A delivery counts at once, before an asset pull sees the items. Stock that
did not come through a freelance job (built by the owner, bought, left
from an older build) counts when the owner allocates it. Where the text
below says "delivered" for the total of a need, in the bars, in `open` of
section 7 and in "left to build", it means `H`. A unit of stock is
allocated to one project at most, so two projects never count the same
unit.

The contributor list of a project is the participants of its bound jobs,
grouped by character: units per component and a value
(`units × Jita split`, see "Prices" below). It comes from the corporation
pull, so it needs nothing from the contributor.

- A character with no account here shows by name (addition 7).
- A participant in state Committed with nothing delivered shows as
  "signed up".
- "Yours": the rows whose `character_id` is one of the viewer's
  registrations are marked and summed at the top of the page.
- Everyone who can open the project sees the whole list **(Q 8)**.
- Each row shows the character's portrait (addition 13). The participants
  list gives the character id, so an outside player has a portrait too.

### Overall progress

The large bar at the top of a project (addition 11) is **weighted by
value** (the owner's rule, 2026-12-03, which replaces "the bar counts
units" of 2026-12-01): each unit counts for the Jita split of its type
today, `P(T)`. So 2,000 cheap units do not fill the bar while the costly
components are open. It holds the components that pilots build (the needs
with `buildable`). A material that is bought (Marines, Janitor) is not in
the bar **(Q 13)**; it has its row in the component list.

```
whole      = Σ R(T) × P(T)
delivered  = Σ min(H(T), R(T)) × P(T)          H = in hand, above
in build   = Σ (Σ locked of T) × P(T)
called     = Σ min(Σ tentative of T, open(T)) × P(T)
open       = whole − delivered − in build − called
```

The bar has these four parts, in this order, in the colours of the
component bars. The headline is `delivered / whole` as a percent, with
"48.9 bISK of 73.4 bISK delivered, by value at Jita split" and the units
("568 of 704 units") beside it. The legend gives the ISK and the percent
of each part. The component bars stay in units. A pilot also sees
"yours": the units that the account's characters delivered, and their
share of what is delivered.

A component with no price cannot be weighted: it is left out of the bar,
and the page says how many are. When no component has a price, the bar
counts units, so it is never empty for that reason. The tile of a project
on the list page shows the same bar.

### Timeline

Below the number tiles, a chart shows how the delivered value grew (the
owner's rule, 2026-12-03): the `delivered` of the bar above at each
moment, as a step line. The top of the chart is `whole`, so the height of
the line is the bar at that moment and its last point is the bar now.
The line starts at zero on the day the project was made.

The source is the progress history of the linked jobs:

```sql
corp_freelance_job_progress (
  job_id uuid references corp_freelance_job, modified_at timestamptz,
  corporation_id bigint, progress_current bigint, observed_at timestamptz,
  primary key (job_id, modified_at)
)
```

A trigger on `corp_freelance_job` writes one row each time a write moves
`progress_current`, in the same transaction, so a pull cannot store a new
progress and lose its point. `modified_at` is the job's `last_modified`,
so the time of a delivery is right to within one pull (one hour).
Append-only; the same readers as the jobs. The migration seeds one point
for each job that had progress, so what was delivered before it shows as
one step.

Every point uses **today's** prices, as the bar does. So the line shows
deliveries and never a price change, and its end always meets the bar. A
job that is linked later brings its whole history with it. There is no
history per pilot: the participant rows keep only the current count.

Pure module `src/app/industry/project/timeline.ts` (the sweep, the frame,
the step path), tested; the chart is `valueTimelineChart.tsx`, with the
marks of the lift chart.

### Prices

Near the bar and in the list, the page shows what a component costs **to
buy** (the owner's rule, 2026-12-01): the Jita split, the middle of best
bid and best ask in `market_price` for the market `jita`.

- Each component row has a "Jita split" column: the price of one unit.
- Beside the legend of the overall bar: the cost to buy every unit that
  nobody builds (`Σ (R − D − Σ locked) × split`), "to buy the 595 units
  that nobody builds: 10.4 bISK at Jita split".
- The "bill value" tile is `Σ R × split` over every need, the bought
  materials included.
- The contributor list's value column is `units × split`.

Prices are today's, read at page load; nothing is stored. A type with no
bid and no ask shows "no price" and adds nothing to the totals, and the
page says how many types have no price.

Pure module `src/app/industry/project/progress.ts` (the bar's parts by
units and by value, the cost to buy), tested.

## 7. Calls and build checks

A **call** is a pilot's statement: "I will deliver Q of this component".

A call and its lock are **a courtesy, best effort** (the owner's rule,
2026-12-01). They tell the other pilots what is taken, and they limit what
the page lets another pilot call. They do not stop a delivery: the
freelance job in game takes the first units that arrive, from any pilot,
and that pilot gets the credit. The page says this in the call dialog, so
no pilot reads a lock as a promise.

```sql
industry_project_call (
  id uuid primary key,
  project_id uuid, type_id bigint,       -- → industry_project_need
  user_id uuid,                          -- the account that called
  registration_id uuid,                  -- the character the call is shown as
  quantity bigint check (quantity > 0),
  created_at timestamptz, updated_at timestamptz,
  unique (project_id, type_id, user_id)
)
```

### Who can call

An established account with one character that is a **Committed
participant** of a job bound to this need (addition 9). The call is shown
under that character. So a need with no bound job takes no calls.

The site knows the sign-up from the corporation's participants list. That
list is up to one pull old. With the character scope
(`esi-characters.read_freelance_jobs.v1`) the site can also read the
sign-up from the pilot's side; the call dialog's "check now" button starts
that pull for the pilot's characters **(Q 10)**.

### What counts as "in build"

A **build job** of the account, for a need's type T:

- a manufacturing job whose `product_type_id` is T,
- one of these (a job in two lists counts once):
  - a personal job of one of the account's characters,
  - a corp job that one of its characters installed, in any corporation,
  - **any job of an altcorp of the account** (addition 15), whoever
    installed it. An altcorp is a corporation that a character of the
    account directs: the `corp-assets` proof of
    `src/app/industry/altcorps.ts`, the same rule that picks the
    corporation of a project. The alliance's large corporation, where the
    pilot is only a member, never counts as a whole; there, only the jobs
    that the pilot's characters installed count.
- in status active, paused or ready (Q 6a, answered). `ready` is a job
  that is finished but whose items the pilot did not take out yet; it
  keeps its lock for as long as that takes. When the job's status goes to
  `delivered` (the pilot pressed Deliver on the industry job), the lock is
  released. The pilot is expected to deliver the items to the freelance
  job at once.

Its units are `runs × product quantity`.

The account's characters and altcorps are pooled **(Q 7)**: an alt or the
altcorp builds, the signed-up character delivers. The page shows only a
number under the call's character. It never shows which character or
corporation builds, the job, or where it runs. This keeps the rule that a
page does not link a pilot's alts. Only the pilot's own call dialog shows
the split: "25 in jobs of your characters, 15 in jobs of your corporation".

More than one account can have a claim on one corp job: the installer's
account, and each account with a director in that corporation. The job
still counts once. It goes to the installer's account when that account
has a call for T. If not, it goes to the directing account whose call for
T was made first.

One build job counts for one call only. The account's build units for T go
to its calls for T in the order the calls were made, each up to its
quantity. This is the same "no double count" rule as section 5, for the
case of one pilot in two projects.

### The arithmetic

For one need: required `R`, in hand `D` (the `H` of section 6). For each call `c`: quantity
`Q`, delivered by the account's characters to this need's jobs `C`, build
units given to this call `B`.

```
locked(c)    = max(0, min(Q, B) − C)          the part in build, not yet delivered
tentative(c) = max(0, Q − C − locked(c))      the part with no build behind it
open         = max(0, R − D − Σ locked)       what anyone can still call
```

- A pilot can call, or raise a call, up to `open` plus the pilot's own
  locked part.
- **A delivery needs no call** (the owner's rule, 2026-12-01). A pilot who
  delivers to the freelance job with no call, and with no build that the
  site saw, gets the same place in the progress and the same credit: `D`
  rises, `open` falls for everyone, and tentative calls that no longer
  fit are pushed out. A call is only a notice to the other pilots.
- Tentative parts reserve nothing. Any number of pilots can each call up
  to `open`.
- When a build is seen, its units move from tentative to locked and `open`
  falls for everyone else. A tentative call that no longer fits is
  **pushed out**: the row stays, the page shows it struck through with
  "only N still open", and the pilot can lower it or withdraw it **(Q 6)**.
- When builds together are more than `R − D` (Q 6c, answered): no build
  is put before another. Every such call shows as "in build", the need's
  bar shows full (`Σ locked` is drawn up to `R − D`), `open` is 0, and
  the row says "over-built by N". The credit goes to the pilot who
  delivers to the freelance job first; the job stops taking deliveries
  when its count is full, so the later pilot keeps the surplus. Neither
  the job start time nor the time of the call decides.
- When the industry job goes to `delivered`, its units leave `locked` and
  go back to the tentative part of the call. The delivery to the freelance
  job then raises `C` and `D`. There is no hold between the two: until
  the site sees the freelance delivery, the units are open and another
  pilot's build can take them. `corp-freelance-jobs` runs each hour, so
  the page can show this gap for up to an hour after a delivery in game;
  the refresh button closes it.

The owner's example: 79 needed. A calls 50 with 50 in build: locked 50,
open 29. B, C and D each call 29: all tentative. C starts a job of 29:
locked 29, open 0, and the calls of B and D are pushed out.

How fresh: `character-industry-jobs` and `corp-industry-jobs` run every 6
hours. Saving a call starts the first for the account's characters and the
second for each of its altcorps (the existing on-demand dispatch, one run
per corporation, coalesced), so a build is seen in about a minute. The
call shows the age of the job data with the usual freshness dot.

Pure module `src/app/industry/project/calls.ts` (build allocation, locked,
tentative, open, pushed out, over-build), tested hard: the arithmetic is
the feature. Calls are written by server actions on the cookie session
under RLS (own rows; insert checked by a function that tests the sign-up
and the open quantity). The page computes the state at read time and
stores no derived number.

## 8. Sharing

One share row per project, the Revision 3 shape:

```sql
industry_project_share (
  id uuid primary key,
  project_id uuid unique references industry_project on delete cascade,
  corporation_ids bigint[] not null default '{}',
  alliance_ids bigint[] not null default '{}',
  secret text
)
```

- No row: the owner only. A row that names nobody: public. Corporations,
  alliances and a signed `?share=` link compose, as on `/bpos`.
- Policies: the owner manages; "audience reads shares aimed at them" with
  `share_audience_matches()`.
- The page reads on the service role, scoped to the one project, after
  `shareAccess()` (`src/app/shareLadder.ts`) says how the visitor got in.
  New `src/app/industry/project/access.ts`, in the shape of
  `src/app/bpos/access.ts`.
- The generic `ShareDialog` on the project page, for the owner.
- `/industry/project` lists "shared with you": the share rows the viewer's
  own client can read.
- Link preview: `generateMetadata` with `shareCardMetadata`, and
  `card/route.tsx` with `summaryCardResponse`: product icon, project name,
  percent delivered, components done. Drawn only for what a signed-out
  visitor can open.
- A signed-out visitor with a link sees the project, the needs, the jobs
  and the contributor list. Calling needs an account.

The project id in the URL is the row's uuid.

## 9. Grants and warnings

Two new scopes, both read-only, both requested by default, added in one
PR so pilots re-auth once **(Q 10)**:

| Scope | Who needs it | For |
| :---- | :----------- | :-- |
| `esi-corporations.read_freelance_jobs.v1` | a director or Project Manager of the project's corporation | jobs, progress, every contributor |
| `esi-characters.read_freelance_jobs.v1` | a pilot who calls | the pilot's sign-up, read at once from the pilot's side |

Warnings, each with a link to `/account/registrations`.

On `/industry/project` (the owner's rule, 2026-11-30), two notices. Each
shows only to the account it is about, so it can name the characters. The
corporation notice is built (stage 3). The character notice comes with the
calls (stage 7), since nothing reads the character scope before then:

- **Character grant.** One or more characters of the account have no
  token with `esi-characters.read_freelance_jobs.v1`: "We cannot read the
  freelance jobs of 3 of your 7 characters", with their names. Every
  account sees this, a pilot who only contributes included.
- **Corporation grant.** Shown only when the account has a director
  character (an altcorp, by the `corp-assets` proof). For each such
  corporation where no character of the account holds a token with
  `esi-corporations.read_freelance_jobs.v1`, or where the last
  `corp-freelance-jobs` pull was refused for the role: "We cannot read the
  freelance jobs of *corp*", with the director's name. An account with no
  director character never sees it.

How the corporation notice is decided (`corporationAccess` in
`src/app/industry/project/freelance.ts`, tested): in one run a corporation
gets a manager's pull or the public pull, so the newest good heartbeat says
which of the two we have now. A manager's: no notice. The public one, or
none: "no character of yours in it grants…" when no character of the
account in the corporation holds the scope, else the refusal for the role
or the failure that the newest pull with a token recorded. A grant with no
pull yet is not a warning.

On `/industry/project/[projectId]`:

- **Owner.** The corporation notice for the project's corporation. Until
  the grant is there, the page shows public progress only, with no names.
- **Owner.** The account has no altcorp: a project can still be made, as a
  bill with no jobs.
- **Pilot, in the call dialog.** No character has the industry jobs scope:
  "Your builds cannot be checked. Your call stays tentative and locks
  nothing." An altcorp of the pilot has no token with
  `esi-industry.read_corporation_jobs.v1`, or its last `corp-industry-jobs`
  pull was refused for the role: "The jobs of *corp* cannot be checked.
  Builds there do not lock your call." No character has the character
  freelance scope: "Your sign-up shows after the next corporation pull."
- **Any viewer.** The freshness dot of the corporation pull, beside the
  job list.

## 10. Pages

`/industry` gets a "projects »" link beside "planner »". Both pages use
the `/industry` header strip and `industry.module.css`.

### `/industry/project`

- **Your projects**: one tile per project. Product icon, name, blueprint
  and ME, a bar (delivered, in build, called, open), components done of
  total, contributors, the share state, the age.
- **Shared with you**: the same tiles, with the owner's corporation.
- **New project** (one `.primary` button): blueprint, ME, the
  altcorp (only when the account has more than one), a name. The bill
  shows below the form as the choices change, before the save.
- The two grant notices of section 9, above the lists, when they apply.

### `/industry/project/[projectId]`

- **Identity strip**: name, blueprint, ME, the structure assumption,
  the corporation, Share, Refresh, freshness.
- **Overall progress** (addition 11): directly below the strip, the large
  four-part bar of section 6 weighted by value, the percent delivered as
  the headline, the legend with the ISK and the percent of each part, and
  the cost to buy what nobody builds at Jita split. At the right
  of the bar is the **image of the product** (addition 12): `TypeIcon`
  with `prefer="render"`, about 112 px, so a hull or a structure shows as
  its render and any other product falls back to its icon.
- **Totals**: value delivered, units delivered, freelance jobs linked,
  contributors, value of the bill; for a pilot, "yours".
- **Timeline**: the delivered value over time (section 6, "Timeline").
- **Components**: one row per need. At the left, the component's icon
  (`TypeIcon`, addition 12). Then name, required, the Jita split price of
  one unit, the bound jobs
  (name, state, reward per unit), a four-part bar (delivered, in build,
  called, open), the counts, and the viewer's own part. A row opens to
  show the calls and deliveries of that component. Owner: a need with no
  job shows "link a job". Pilot: "call" where the pilot is signed up, else
  "sign up in game first", with the job name and the delivery place.
- **Not linked** (owner): the corporation's active freelance jobs with no
  project, each with the reason (no matching need, item group, held).
- **Contributors**: portrait, character, corporation, units, value, share
  of the whole. Outside players included. The viewer's rows marked.
- **Portraits** (addition 13): every place that names a character shows
  the portrait before the name: the contributor list, the calls and
  deliveries inside an opened component row, the call dialog, the grant
  notices. The image is `images.evetech.net/characters/{id}/portrait`, as
  on the other pages; a corporation gets no image in this version.
- **Stock** (owner only, last on the page): the stacks allocated to the
  project and where each one is. See below.
- **How to help** (viewer): open Opportunities in game, find the job by
  its name, commit, build, deliver to the office listed.

Mutations are server actions: make, rename, close, delete, bind, unbind,
share, call, withdraw.

### Stock: where the components are (owner only)

Additions 14 and 17. The last panel of the project page, for the owner:
the stock **allocated to this project**, stack by stack, with the place of
each stack.

```sql
industry_project_stock (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references industry_project on delete cascade,
  type_id bigint not null,               -- → industry_project_need
  item_id bigint not null,               -- the asset stack
  corporation_id bigint, registration_id uuid,     -- the holder: one of the two
  quantity bigint not null check (quantity > 0),   -- units of the stack held for this project
  root_location_id bigint, system_id bigint,       -- the place, as last seen
  location_flag text, container_item_id bigint,
  seen_at timestamptz,                   -- the asset pull that last saw the stack
  status text not null check (status in ('held', 'lost')),
  source text not null check (source in ('auto', 'manual')),
  unique (project_id, item_id)
)
```

- **One unit, one project.** For one stack, the sum of `quantity` over
  every project is never more than the stack holds. A stack can be split
  between projects ("120 of this stack of 170 are for the Sotiyo, 50 for
  the Athanor"). Both writers below take a lock on the stack's holder, so
  two writes cannot give the same units twice.
- **Automatic.** After each `corp-assets` reconcile of a corporation with
  an open project, the SQL function
  `industry_project_stock_reconcile(corporation_id)` runs (best-effort,
  as `recordAssetValue` does):
  1. It follows each allocated stack by `item_id` and stores its place. A
     stack that moved keeps its allocation; the place is new.
  2. A stack that has fewer units than its allocations: the project made
     first keeps its units, the later ones lose the difference.
  3. A stack whose id is gone (stacked into another, split, repackaged):
     the function looks for free units of the type with the same holder in
     the same place, and points the allocation there. If it finds none,
     the row stays with its last place and `status = 'lost'`.
  4. Top-up: projects in the order they were made, for each need with
     `A < D`, it allocates free stock of the type that the corporation
     holds, up to `D`: first the stacks in the delivery office of the
     need's freelance jobs, then the others, largest first. So delivered
     units get a stack and a place with no work by the owner.
  It never allocates more than `D` by itself: stock above the delivered
  count can be for anything.
- **By hand.** In the panel the owner can allocate free stock (a stack of
  the corporation or of the owner's characters, all of it or a quantity),
  release it, or move it to another project of the owner. This is how
  stock that no pilot delivered counts: the Marines bought in Jita, parts
  left from an older build. It replaces a typed "in hand" number **(Q
  11)**, which two projects can both claim.
- **What the panel shows.** One row per component: need, in hand,
  allocated, then one line per stack: quantity, place ("C-J6MT · Sotiyo ›
  office › hangar 3"), the holder's portrait when a character holds it.
  Below the allocated lines, in a weaker colour: free stock of the type
  with an "allocate" button, and stock that another project holds, with
  the project's name. Marks: "other system" with the jump count (measured
  from the delivery office), "lost" with the last place, and "not found"
  for `D − A` when the asset pull is newer than the delivery.
- **Summary line.** Units allocated and the count of stacks; units per
  main place; units in other systems; units lost or not found; free units
  of the bill's types.
- **Who sees it.** Only the account that owns the project. RLS on the
  table is owner-only. The panel is read on the owner's cookie session,
  never on the service role that serves a share. A share recipient, a
  signed-out visitor and the link card get nothing of it: where the
  corporation keeps a Keepstar's parts is not for the audience. They see
  only the number `H` in the bars.
- **Source.** `corp_asset` and `character_asset` (item id, quantity,
  parent, flag) with `corp_asset_filter()` and `character_asset_filter()`
  for the root place and system; `resolveLocations.ts` names the places.
  No new extract.
- **End of a project.** Closing a project (status `done`) releases its
  allocations: the build used the items.
- **Limits.** `corp-assets` runs one time each day, so the panel shows the
  age of the pull and a refresh button (the existing on-demand corp job).
  Items in a pilot's hands before delivery do not show; the site reads
  only the owner's hangars.

Pure module `src/app/industry/project/stock.ts` (rows by type and stack,
the marks, the summary), tested. `test/sql/industry_project_stock.sql`:
one unit in one project under two concurrent writers, a moved stack, a
shrunk stack (oldest project keeps), a merged stack, a lost stack, the
top-up order.

## 11. Stages

Each is one PR. Each leaves the site working.

1. **Scopes.** The two scopes in `scopes.ts`, and this document (PR
   #1370). Nothing pulls them yet. The registry column of each scope
   comes with its extract, since a column with no job behind it would show
   a pull that never runs.
2. **Projects and the bill.** `industry_project`, `industry_project_need`,
   `bill.ts`, both pages for the owner only, with the product image and
   the component icons. No ESI.
3. **The extract.** `corp-freelance-jobs`, its two tables, the workflow,
   the cron entry, the owner warning, the "not linked" list. Built: no job
   is linked yet, so the list holds every active job of the corporation,
   each with what stage 4 will do with it (one type on the bill: can be
   linked; an item group, several types, not a delivery, a type that is
   not on the bill: the reason).
4. **Binding and contributions.** Built: the binding tables, the
   auto-bind function and its SQL test, link, move and take off by hand,
   progress on each need, the contributor list with portraits, the
   overall bar weighted by value (delivered and open parts), and the
   value timeline with its progress history (the owner's two rules of
   2026-12-03; the history was a "later" item of stage 8).
5. **Stock.** `industry_project_stock`, the reconcile function and its SQL
   test, the owner's stock panel with allocate, release and move, `H` in
   the bars.
6. **Sharing.** The share table, the dialog, `access.ts`, the card,
   "shared with you".
7. **Calls.** The call table, `calls.ts`, the call dialog, the in-build
   and called parts of each bar and of the overall bar, pushed-out calls,
   builds from the pilot's characters and altcorps.
8. **Later, if wanted.** `character-freelance-jobs` for the pilot-side
   sign-up check; a real structure in place of the fixed assumption;
   GraphQL and MCP read surfaces.

`industry_project` and `industry_project_need`:

```sql
industry_project (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  corporation_id bigint,                 -- the altcorp whose freelance jobs feed it; null = none
  name text not null,
  blueprint_type_id bigint not null, product_type_id bigint not null,
  material_efficiency smallint not null check (material_efficiency between 0 and 10),
  role_bonus numeric not null, rig_bonus numeric not null, security_multiplier numeric not null,
  status text not null default 'open' check (status in ('open', 'done')),
  created_at timestamptz not null default now()      -- the auto-bind order
)

industry_project_need (
  project_id uuid references industry_project on delete cascade,
  type_id bigint,
  base_quantity bigint not null,         -- one run at ME 0, from the SDE
  quantity bigint not null,              -- the stored bill
  buildable boolean not null,
  position int not null,
  primary key (project_id, type_id)
)
```

Write load: small. A project is a few rows. The extract writes a job row
or a participant row only when ESI's value changed, and runs only for
corporations with an open project.

## 12. Questions for the owner

The owner answered all of these on 2026-11-30 and 2026-12-01.

1. **Structure bonus.** Answered (philihp, 2026-12-01): the
   `eve-industry` npm module decides how the bonuses stack. The site gives
   it the Sotiyo, the Tech II rig and nullsec.
2. **Runs.** Answered: always one run. No runs field.
3. **Materials nobody builds** (Marines, Janitor). Answered: they come in
   through freelance jobs, as the components do.
4. **Several jobs on one need, and the fill rule.** Answered: yes. A need
   can hold several freelance jobs, and a new job goes to the oldest
   project whose need is not yet covered by its jobs' targets.
5. **Jobs that name an item group or several types.** Answered: not
   linkable, shown with the reason.
6. **Calls.** (a) Answered: a build keeps its lock until the industry job
   is delivered, then the lock is released; no 7-day hold. Still open:
   (c) Answered: when two builds are too many, the bar shows full and
   the pilot who delivers first gets the credit. (b) Answered: a call
   that no longer fits "gets pushed out". The design reads this as: the
   call stays on the page, struck through, with a "pushed out" mark,
   until its pilot changes it. It reserves nothing.
7. **Alts and altcorps.** Answered: a build by any character of the
   account, or by an altcorp of the account, counts for the call, and a
   delivery by any of its characters counts as the account's. The page
   shows only the signed-up character.
8. **Who sees names.** Answered: everyone who can open the project sees
   every contributor and every call, a signed-out visitor with a link
   included.
9. **Pull rate.** Answered: `corp-freelance-jobs` hourly, only for
   corporations with an open project, plus the refresh button.
10. **Scopes.** Answered (2026-11-30): both scopes are wanted. They are
    added in one PR, so pilots re-auth once.
11. **Stock on hand.** Settled by question 14: no typed "in hand" number.
    The owner allocates real stacks to the project, and those count.
12. **Corp projects.** Answered: left out. Freelance jobs only.
13. **Overall bar.** Answered (2026-12-01): the bar counts units, and
    the Jita split price of each component is shown near it. The bar
    counts only the components that pilots build; Marines and Janitor are
    not in it. **Changed (philihp, 2026-12-03):** the overall progress is
    weighted by the value of the items, and a timeline shows the growth
    of that value. The weight is today's Jita split.
14. **Stock.** Answered (philihp, 2026-12-01): stock is allocated to one
    project, stack by stack, with its place remembered. Units that a pilot
    delivered to a freelance job are credited to that job, so the site
    gives them a stack by itself. All other stock is allocated by hand.
    A need counts `max(delivered, allocated)`.
15. **More blueprints.** Answered (philihp, 2026-12-01): no. The list
    stays the Keepstar, the Sotiyo and every titan.
