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
9. ~~A pilot must sign up for the freelance job in game before the page
   lets the pilot call.~~ **Replaced (the owner's rule, 2026-12-22):** to
   accept the freelance job in game is not needed to call. Under each
   active job that no character of the pilot accepted, the page shows a
   notice that says so and to accept it in game.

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
  corporation with no project is never pulled. Every 5 minutes, at :01,
  :06 and so on (the owner's rule, 2026-12-08; it was hourly at :16,
  **Q 9**). With no open project of a corporation the cron route starts
  no workflow. The five-minute rule of the extract jobs has a window of 3
  minutes for this job: with the usual window each second scheduled run
  stops for the run before it.
  The workflow's first step reads the open projects and makes one unit of
  work for each corporation (`pullUnits`). A refresh button on the project
  page starts the same workflow for that corporation (coalesced, as every
  on-demand job is). The job has a column on `/account/registrations`,
  with the same refresh button in the cell of a corporation that has an
  open project of the account (the owner asked for it there, 2026-12-08;
  `kickable: 'project'`, pure `src/app/jobs/kickable.ts`), and it is not
  started when a character is added.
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
  7). This is one call for each active job each run.
- A job is written in place (its facts are fixed at creation; progress and
  state are overwritten). A participant row is written only when
  `contributed`, `state` or the name changed. Nothing is deleted.
- **Rate limit.** The listing and the participants route share one ESI
  group, `corp-freelance-job`: 300 tokens in 15 minutes for each character,
  and a good answer costs 2. A run spends at most 36 calls on them for one
  corporation: a quarter of an hour has three scheduled runs and can have
  one by the refresh button, and four runs of 36 calls are 288 tokens.
  (The limit was 60 calls while the pull was hourly.) What does not fit waits for the next run: active jobs first,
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

**A job that ended with nothing delivered is taken off** (the owner's rule,
2026-12-08: "when a freelance job closes and nothing was delivered from
it, you should just take it off because that was probably just an error by
the director"). Before it binds, the function deletes the binding of each
job of the corporation that is not active any more and has no progress,
bound by the function or by hand. It writes no hold: only an active job is
bound by the function. As built, "not active" is every state but `Active`
(closed, expired, deleted), not only `Closed`: a job that expired with
nothing delivered fills the page in the same way. A job that ended with
units keeps its binding. Migration `20261208034928` did the same once for
the bindings that were there.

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
frees its need, a job that ended with nothing loses its link, who can read and write a link, the progress history).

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
  The portrait is a link to the pilot's page on EVE Who
  (`https://evewho.com/character/{id}`, in a new tab, with no referrer; the
  owner's rule, 2026-12-08).
- Each row shows the pilot's **corporation** (the owner's rule, 2026-12-08):
  the one the pilot is in today, not the one at the delivery. The
  participants answer of ESI names no corporation, so after the participants
  the freelance pull asks the public affiliation route
  (`POST /characters/affiliation/`) for the pilots of the corporation's jobs
  whose `character_affiliation` row is absent or a day old, and learns the
  names of those corporations in `universe_name`. Best-effort; most runs make
  no call. Pure rules `staleAffiliations` / `affiliationRows`
  (`src/jobs/freelanceJobFields.js`, tested). The page joins the rows in
  `withPilotCorporations` (`load.ts`); a pilot that no pull read shows "—".

### Credit and claimants

Design of 2026-12-09, stage 7a. Built 2026-12-10 (the owner said yes to the
four readings of question 16). Mock-up:
https://claude.ai/artifact/ENDAagLhJ5FpC8otituuJS (private to the owner).

**The credit on the board is the delivery, and nothing else** (the owner's
rule, 2026-12-09). The delivery to the freelance job is what pays ISK in
game, so the pilot who delivered has the credit here too. A call gives no
credit and a build gives no credit. When pilot A called units, and pilot X
delivered them first, X has the credit and X's slice of the bar grows. A's
call is pushed out (section 7), and A keeps the surplus.

**A claimant is the name that a delivery is shown under** (the owner's
rule, 2026-12-09: the main character claims the slice when one of its alts
fills the freelance job):

- The delivering character is a registration of an established account
  here: the claimant is the **main character of that account**
  (`pickMain` of `src/app/bpos/slug.ts`: the character flagged main, else
  the oldest registration). All deliveries of the account's characters are
  one claimant.
- A character with no account here: the claimant is the character itself.
- A character that two accounts hold: the newest registration decides.

This replaces "one row for each character" above, and the answer to
question 7 ("the page shows only the signed-up character"). What the page
shows of a claimant:

- The portrait, the name and the corporation are those of the **main**.
- The name of an alt that delivered is not on the page, and not in the
  stored copy of the page, for any viewer but the account itself. The
  account sees its own characters folded below its row (a `details`
  element with the small caret, as the jobs below a component), each with
  its units.
- "Yours" is the row whose claimant is the viewer's account.
- The owner's mark for the thank-you mail is on the claimant's row when
  each delivering character of the row has its mail. The mail itself does
  not change: it goes to the character that delivered.

What a reader can learn: the page shows the main where the game shows the
alt. A person who can see the participants of the freelance job in game
(the corporation's managers) and this page can match the two and learn
that the alt belongs to the main. The owner accepted this with the rule;
question 16 of section 12 asks if an account must be able to turn it off.
An account can hold the characters of more than one person
(`registration.is_main` is one main for an account), and all of them show
under the one main.

How it is read. `character_directory` has no account id by design, so the
fold needs the service role:

- `claimantsOf(characterIds)` in a server-only loader
  (`src/app/industry/project/loadClaimants.ts`): one read of `registration`
  for the participants' character ids, one for the registrations of those
  accounts. It answers `{ [characterId]: { characterId, name } }` (the
  claimant) and never an account id.
- Pure fold in `claimants.ts`, tested: `claimantsFrom` picks the main,
  `withClaimants` puts each participant row under its claimant before
  `contributorRows` sums the rows of one character (units, ISK, reward,
  lines per component); a row is "signed up" only when no character of it
  delivered. `foldParticipants` (`loadClaimants.ts`) does both reads and
  the corporations.
- The stored copy of a public project (`visitorCopy.ts`) holds the folded
  rows. So a visit reads nothing more, and the 500 ms rule holds. A change
  of main shows when the copy is made again (60 s, or the next pull).
- The corporation of a main that never delivered may not be in
  `character_affiliation`: then it is the corporation of the main's
  registration (the daily `character-directory` job keeps it).
- The account's own characters below its row are one more read, only for a
  signed-in visitor with characters (`loadOwnParticipants`); they are never
  in the stored copy. As built they are plain rows, not folded.

### Overall progress

The large bar at the top of a project (addition 11) is **weighted by
value** (the owner's rule, 2026-12-03, which replaces "the bar counts
units" of 2026-12-01): each unit counts for the Jita split of its type
today, `P(T)`. So 2,000 cheap units do not fill the bar while the costly
components are open. It holds every need of the bill, the bought materials
(Marines, Janitor) included (the owner's rule, 2026-12-08; before that,
only the needs with `buildable`).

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

**Slices of the delivered part** (the owner's rule, 2026-12-09; stage 7a,
built). The delivered part of the large bar is cut into one slice
for each claimant ("Credit and claimants" above):

```
slice(c)  = Σ over needs T:  units(c, T) × P(T)     units = delivered by the claimant's characters
rest      = delivered − Σ slice(c)                  stock allocated by hand, and deliveries with no names
```

- Order: the largest slice first, at the left. The rest is last, and it is
  the slice of the **project's corporation** (logo and name): stock that
  the owner allocated by hand, and deliveries of a pull with no manager
  token, which has no names.
- Slices of less than 1% of the bar are joined in one slice, "N more
  pilots", before the rest.
- A line of 1 px in the page background divides two slices. The colour of
  the delivered part does not change: no colour for each pilot.
- When the bar counts units (no type has a price), a slice is the units.
- A claimant's slice never passes what the need took: `units(c, T)` is the
  participant count of ESI, and the job stops at its target.

**The tooltip.** A pointer over a slice, keyboard focus on it, or a tap
shows a small card **below the slice**, with a caret that points up at the
middle of the slice:

- the portrait (32 px; the corporation logo for the rest),
- the name as a name tag,
- one line of numbers in `--mono`: the value and the share of the bar
  ("4.1 bISK · 5.6%"; units when the bar counts units).

No other text. The card stays inside the width of the bar: its centre is
`clamp(half the card, centre of the slice, bar width − half the card)`.
The slice under the pointer is brighter. A tap on a different place closes
the card.

It is made with CSS only (`:hover` and `:focus` on a focusable `span` for
each slice, not a `button`, which would take the site's button styles; the
card a child of the slice, placed against the bar's box),
so the page gets no new client script and the visitor's page stays a
stored copy. The bar's round ends come from the first and the last slice,
not from `overflow: hidden`, which would cut the card. The builder checks
the tap on an iPad in Safari; if CSS is not enough there, a small client
component for the large bar only is the fallback. As built, the tap was
not tested on an iPad: only the pointer, at 768 px, in Chromium. Each slice has an
`aria-label` ("Sir Cuddles, 4.1 bISK, 5.6%").

Only the large bar of the project page has slices. The bars of the
component rows, the tile on the list page and the link preview stay plain.
With calls (stage 7b) the in-build and the called part get slices in the
same way, one for each claimant with a call, and the card then has the
state as a tag ("in build", "called").

Module: `claimSlices(contributors, by, delivered, whole)` in a pure
`src/app/industry/project/slices.ts`, tested (the sum of the slices is the
delivered part; the 1% rule; the rest). The large bar is `claimBar.tsx`;
`ProgressBar` draws the other bars as before.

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
deliveries and never a price change, and its end meets the bar. The one
exception is stock that the owner allocated by hand (section 10): it is in
the bar and it has no delivery, so the bar can be ahead of the line. A
job that is linked later brings its whole history with it. The panel has
the title and the chart only, no text that explains it (the owner's rule,
2026-12-08). There is no
history per pilot: the participant rows keep only the current count.

Pure module `src/app/industry/project/timeline.ts` (the sweep, the frame,
the step path), tested; the chart is `valueTimelineChart.tsx`, with the
marks of the lift chart.

### Prices

Near the bar and in the list, the page shows what a component costs **to
buy** (the owner's rule, 2026-12-01): the Jita split, the middle of best
bid and best ask in `market_price` for the market `jita`.

- The component rows show no Jita split (the owner's rule, 2026-12-08; see
  "The component rows" below). The split of each type still weights the bar.
- The cost to buy every unit that nobody builds
  (`Σ (R − D − Σ locked) × split`, `costToBuy`) is not on the page any more
  (the owner's rule, 2026-12-08).
- The "bill value" tile is `Σ R × split` over every need, the bought
  materials included.
- The contributor list's value column is `units × split`.

Prices are today's, read at page load; nothing is stored. A type with no
bid and no ask shows "no price" and adds nothing to the totals, and the
page says how many types have no price.

Pure module `src/app/industry/project/progress.ts` (the bar's parts by
units and by value, the cost to buy), tested.

### The component rows

The owner's rule, 2026-12-08:

- A row has four columns: component, build cost, progress, remaining.
  No Jita split, no "open" and no "to buy" column. The need has no column
  of its own: the text beside the bar says "22 of 212" (in hand of need).
- The tables of the page fit the width of a tablet (768 px) with no
  sideways scroll: the name and the bar share what the number columns
  leave, a job row has an action column only for the owner, and below
  900 px the corporation of a contributor goes below the name of the
  pilot. The six number tiles stand three in a line below 1,000 px. The
  stock panel is not changed yet and still scrolls sideways there.
- The freelance jobs of a component are folded under its row. A small caret at
  the start of the row points right while they are folded and down while they
  show; a press on the row opens and folds them. A component with no job has
  no caret. A tag says "no job" or, for two jobs or more, how many jobs the
  component has; one job has no tag.
- A job row under a component starts with the name of the job; it has no
  "freelance job" label.
- **No text that explains the page** (the owner's rule, 2026-12-08: "i
  don't actually like how in your designs you're explaining how everything
  works"). A panel has its title, its data and its controls. It has no
  sentence below the title and no notes below the table that say how a
  number is counted. A status, a warning and an empty state stay, in one
  short sentence.
- "Progress" is the bar with "in hand of need" beside it.
- "Remaining" is the reward ISK that pilots can still earn from the active
  freelance jobs of the component: the sum of `reward_remaining`, which EVE
  reports for each job (`remainingReward` in `freelance.ts`, tested). A job
  that is not active adds nothing.
- The header of a number column is in the face of the other headers; only the
  values take the fixed-width face. This is for every table of the site
  (`.rowHead .num` here, `.retro th.num` for the tables of the other pages).

### Raw materials (the build cost)

The "build cost" column of a component row shows what the component costs
**to build** (the owner's rule, 2026-12-07: "i want it to suggest the price
of the raw materials of each of these components"). It is a guide for the
reward of a freelance job. The Jita split of a structure component is a weak
number: the gap between bid and ask is often larger than the bid.

- The raw materials of a component are the direct inputs of the blueprint
  that makes it (for a structure component: planetary goods and minerals).
  One level only, not the inputs of those inputs.
- The pilot's blueprint and structure are not known, so the page uses one
  assumption: the component blueprint at ME 10, with the structure inputs of
  the project (a Sotiyo, a Tech II rig, nullsec). The module `eve-industry`
  does the arithmetic and the rounding, for one job that makes all the units
  of the need. The page shows the cost of one unit.
- Each input is at today's Jita split. An input with no price adds nothing,
  and the cell then shows "≥". The hint of a cell lists the inputs.
- The job fee is not included.
- The "build cost" tile is the whole bill built this way: each component
  at the cost of its inputs, each bought need at Jita split.

Nothing is stored: the recipes are read from the SDE mirror at page load.
Pure module `src/app/industry/project/materials.ts`, tested; the recipes come
from `loadRecipes` in `load.ts`.

### Thank-you mail

The owner's rule (2026-12-07): a pilot who delivers to a project gets an
EVE mail with thanks and the link to the project, "so they can see their
contribution"; the state "who was messaged" is saved, and everyone who
delivered and has no mail gets one. The same day the owner made the mail a
**digest**: "a digest of everything they've delivered since their last
delivery, and also their total accumulated deliveries to that project.
measured in number of items and how much money they've made". Reading:
"since their last delivery" is since the last mail.

- **A digest, one mail for each run that finds something new.** After the
  thanks, the mail is a list of facts in sections, one section for each
  scope ("more of a bulleted list of facts sectioned by scope", the owner,
  2026-12-07): **Since our last mail to you** (not in the first mail),
  **All your deliveries to <project>**, and **The build** (product,
  corporation, the link). A delivery section has one line for each
  component (units and ISK), then the items and the reward of the section.
  The section names are bold (`<b>`, which EVE mail shows), each fact
  starts with a hyphen. A pilot gets at most one mail an hour for a
  project (`THANKS_INTERVAL_MS`): the first mail goes after the first pull
  that sees a delivery, and the next one waits until the last mail is an
  hour old, then covers all that is new. The pull is every 5 minutes, so
  without this rule a pilot who delivers in many parts gets many mails.
- **The ISK is the reward of the freelance jobs**: `contributed` ×
  `reward_per_contribution` of each job the units went to
  (`contributorRows`, the `reward` of a line). ESI does not say what was
  paid; this is what the job promises for the delivery. A reward that is
  not known is not shown.
- **One row for each mail.** `industry_project_thanks` has the key
  (project, EVE character id, `mail_number`): the name, `lines` (what the
  pilot had delivered at that mail, by component, counted from the first
  delivery: units and reward), their sums `units` and `reward`, the
  use-once `request_id` of the mail, `queued_at` and `mail_log_id` (the
  row of `mail_send_log`). The next mail is the difference to the last
  row. The owner reads the rows of own projects; only the service role
  writes.
- **Who is owed a mail** (`thanks.ts`, pure, tested): each contributor
  with a delivery that the last row does not cover (a component with more
  units), or with a row that has no queued mail. Not a pilot who only
  signed up, and not a character of the project's owner. There is no
  cut-off date: a delivery made before the mail existed, or while it was
  off, is in the next mail.
- **A refused mail** (the log row is `error`) is not sent again by itself.
  When the pilot delivers more, the next mail counts from the last mail
  that EVE did not refuse, or lists everything when there is none.
- **A row of the first form of the mail** (written before the digest) can
  have no components. The migration fills them where the deliveries still
  add up to the row's units; otherwise the row is compared by its total,
  and the next mail lists everything as "so far".
- **When** (`sendThanks.ts`): after each pull of the corporation's
  freelance jobs (a second step of the `corp-freelance-jobs` workflow,
  best effort), when the owner closes the project, and when the owner
  turns the mail on. At most 5 mails per corporation per hour
  (`MAX_THANKS_PER_HOUR`; a run counts the mails that went to the queue
  in the last hour), the largest contribution first, because EVE refuses
  a character that sends many mails in a short time and a refused mail is
  not sent again; the other pilots get theirs after a later pull.
- **The sender.** "The mail should come from the corp who owns the
  project." ESI sends mail only as a character, so the sender is a
  character of the owner that is in the project's corporation and holds
  `esi-mail.send_mail.v1`, the first by name (`pickSender`); the text is
  signed with the corporation's name. With no such character no mail is
  queued, no row is written, and the owner's page says which grant is
  missing.
- **The recipient** is the one character who delivered. Never a
  corporation or an alliance (the standing rule for EVE mail).
- **How it goes out.** `enqueueMail` (`src/app/mail/lib.ts`) with
  `source = 'project'` and `approved_cost` 0: the whole draft is in
  `mail_send_log`, and the `mail-queue-send` cron sends it within ten
  minutes. A pilot who charges for mail from strangers gets none (EVE
  refuses, the log row is `error`, nothing is retried).
- **No mail twice.** The thanks row is written before the mail is
  queued, and its `request_id` is the mail's use-once id. A run that
  stopped between the two is finished by the next run under the same id,
  with what the row holds; two runs at one time collide on the primary key
  (one `mail_number` is written once) or on the id.
- **The switch.** `industry_project.thank_contributors`, on by default,
  with a button in the owner's controls. The contributor list shows the
  owner a mark for each pilot, for the last mail: thanked, mail waits,
  mail failed.

## 7. Calls and build checks

Built 2026-12-10 (stage 7b). What is as designed: the call table, the
arithmetic, the build check over the pilot's characters and altcorps, the
in-build and called parts of each bar, the slices of the large bar, the
pushed-out mark, "over-built by N", the call dialog. What is different or
not built:

- **Writes.** Only the service role inserts or updates a call
  (`callActions.ts`), after the checks; an account reads and deletes its own
  rows under RLS. The action does not test a sign-up to the job (addition
  9, as replaced); it uses the same pure rules as the page (`calls.ts`). A direct write by an
  account would put a call on the page of any project, so there is none.
- **The dialog** shows, for each active job of the component, how many
  pilots signed up and the job's limit in game (`participant_limit`, ESI's
  `max_committed_participants`; the owner's note, 2026-12-10). Under a job
  that no character of the pilot accepted: "None of your characters
  accepted this job. Accept it in game." (or "…, and it is full in game."
  at the limit). The same notice is under the job row on the page, for a
  signed-in pilot. It does not stop the call.
- **Builds** come from `industry_project_call_builds()` (service role only;
  `test/sql/industry_project_call.sql`); which call a job counts for is
  `buildUnitsByCall` in `calls.ts`.
- **Not built:** the character grant notice of section 9 and the dialog's
  warnings about a missing industry scope; the "check now" button (saving a
  call starts the industry job pulls); the split "N in jobs of your
  characters, M in jobs of your corporation" (the dialog shows one "in
  build" number); the in-build and called parts on the tile of the list
  page and on the link preview. A project that only a signed link opens
  takes no calls from its visitors.

A **call** is a pilot's statement: "I will deliver Q of this component".

A call and its lock are **a courtesy, best effort** (the owner's rule,
2026-12-01). They tell the other pilots what is taken, and they limit what
the page lets another pilot call. They do not stop a delivery: the
freelance job in game takes the first units that arrive, from any pilot,
and that pilot gets the credit, on the board too (the owner's rule,
2026-12-09; section 6, "Credit and claimants"). The call dialog shows a
lock as "in build", never as a promise.

**To take a freelance job in game claims nothing.** A sign-up (a Committed
participant) shows as "signed up"; a call does not need it (2026-12-22). Units
are held only by a build that ESI shows.

```sql
industry_project_call (
  id uuid primary key,
  project_id uuid, type_id bigint,       -- → industry_project_need
  user_id uuid,                          -- the account that called; shown as its main
  quantity bigint check (quantity > 0),
  created_at timestamptz, updated_at timestamptz,
  unique (project_id, type_id, user_id)
)
```

### Who can call

An established account with a character, for a need with an active bound
job. Before 2026-12-22 a character also had to be a **Committed
participant** of the job (addition 9, replaced). The call is shown
under the account's **main** character, the claimant of section 6 (the
owner's rule, 2026-12-09; before, under the signed-up character). So a
need with no bound job takes no calls.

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
number under the account's main. It never shows which character or
corporation builds, the job, or where it runs, and it never names an alt.
Only the pilot's own call dialog shows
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
  pilot's build can take them. `corp-freelance-jobs` runs every 5
  minutes, so the page can show this gap for up to 5 minutes after a
  delivery in game; the refresh button closes it.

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
- **A project is public by default** (the owner's rule, 2026-12-07): a
  trigger on `industry_project` writes the row that names nobody for each
  new project, and the migration wrote it for each project that was there.
  So the bare `/industry/project/<id>` link opens for a visitor who is not
  signed in; that is the link of the thank-you mail (section 6). The owner
  narrows the audience in the share dialog, or stops the sharing (no row).
- Policies: the owner manages; "audience reads shares aimed at them" with
  `share_audience_matches()`.
- The page reads on the service role, scoped to the one project, after
  `shareAccess()` (`src/app/shareLadder.ts`) says how the visitor got in.
  New `src/app/industry/project/access.ts`, in the shape of
  `src/app/bpos/access.ts`.
- The generic `ShareDialog` on the project page, for the owner.
- `/industry/project` lists "shared with you": the share rows the viewer's
  own client can read. Not built: with projects public by default that
  list would hold every project of the site. A list of the projects that
  the viewer's characters delivered to is the better form, if wanted.
- Link preview: `generateMetadata` with `shareCardMetadata`, and
  `card/route.tsx` with `summaryCardResponse`: product picture, project
  name, the percent of the total value that is delivered, components
  done, and one small progress bar for each component that pilots build
  (the owner's rule, 2026-12-07). The length of a bar shows what the
  component is worth (units at today's Jita split, 1 for the most
  valuable), the full part of it the share of its units in hand; so the
  full share of all the bars is the percent of the card. The most
  valuable first, in one or two columns, at most 30; a component with no
  price has the shortest bar. Pure `src/app/cardBars.ts` (the grid, the
  pixels) and `card/cardModel.ts` (`componentBars`), both tested. Drawn
  only for what a signed-out visitor can open.
- A signed-out visitor with a link sees the project, the needs, the jobs
  and the contributor list. Calling needs an account. No visitor sees the
  stock panel (the places of the stacks), the corporation's other jobs,
  the controls, or the state of the thank-you mail; the bars count the
  units of stock by type, as they do for the owner.

Built: `access.ts` (`openProject`), `loadShared.ts` (the service-role
reads, each for the one project), `shareData.ts` and `shareActions.ts`
(the dialog), `[projectId]/card/` (the link preview), and
`test/sql/industry_project_share_thanks.sql`.

The address of a project is `/industry/project/<id>` (the row's uuid) or
`/industry/project/<slug>` (the owner's rule 2026-12-09). The slug is
optional, made from the name and set by the owner at the bottom of the page
(`industry_project.slug`: lower case letters, digits and single dashes, 1 to
64 characters, never the shape of a uuid, unique over all accounts). When a
project has a slug, it is the canonical address: the id address answers with
a temporary redirect (307) to it, the page's canonical link names it, and the
share dialog, the project tiles, the link preview and the thank-you mail use
it. A slug is resolved to its id on the service role and the answer kept in
Next's data cache (`projectRef.ts`, tag `industry-project-slug:<slug>`), so a
slug link is as fast as an id link; a change of slug drops the answer of the
old slug and of the new one. Pure rules in `slug.ts` (tested).

## 9. Grants and warnings

Two new scopes, both read-only, both requested by default, added in one
PR so pilots re-auth once **(Q 10)**:

| Scope | Who needs it | For |
| :---- | :----------- | :-- |
| `esi-corporations.read_freelance_jobs.v1` | a director or Project Manager of the project's corporation | jobs, progress, every contributor |
| `esi-characters.read_freelance_jobs.v1` | a pilot who calls | the pilot's sign-up, read at once from the pilot's side |

Warnings, each with a link to the ESI Access page (`/settings/grants`) and
to `/account/registrations`. The grant of a corporation job is turned on in
the request template on the ESI Access page: the registrations page has
tick boxes for the character jobs only. An account that saved its template
before a scope existed does not ask EVE for that scope until it is ticked
there, so the warning says where to tick and how to sign in again (the
owner found this on production, 2026-12-06).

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
  the headline, and the legend with the ISK and the percent of each part.
  At the right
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
  job shows "link a job". Pilot: "call" where an active job takes the
  component; under a job that no character of the pilot accepted, a notice
  to accept it in game.
- **Not linked** (owner): the corporation's active freelance jobs with no
  project, each with the reason (no matching need, item group, held).
- **Contributors**: portrait, character, corporation, units, value, share
  of the whole. Outside players included. The viewer's rows marked. From
  stage 7a: one row for each claimant (section 6), the main's portrait and
  name; the account's own characters folded below its own row.
- **Portraits** (addition 13): every place that names a character shows
  the portrait before the name: the contributor list, the calls and
  deliveries inside an opened component row, the call dialog, the grant
  notices. The image is `images.evetech.net/characters/{id}/portrait`, as
  on the other pages; a corporation gets no image in this version.
- **Stock** (owner only, above the owner's controls): the stacks
  allocated to the project and where each one is. See below.
- **How to help** (viewer): open Opportunities in game, find the job by
  its name, commit, build, deliver to the office listed.

Mutations are server actions: make, rename, close, delete, bind, unbind,
share, call, withdraw.

**Load time** (measured 2026-12-08 from the database's request log): each
read of the page takes 10 to 150 ms. The one slow read is the walk of the
hangars for the stock panel (`industry_project_stock_stacks`): 70 ms when
the hangar rows are in memory, 1.5 s when they are not, 5 s when the
database is busy. So the stock panel is in a Suspense boundary and the rest
of the page does not wait for it. The link preview (`generateMetadata`,
`generateViewport`) and the page read the project, its share row, its jobs
and its units in hand once for a request (React `cache`).

A page that people open from a link must show in under 500 ms (the owner's
rule, 2026-12-08). Measured that day on production, for a visitor who is not
signed in: 0.65 to 0.85 s for this page, 0.13 s for a page that reads no
database. So a project that everybody can open has a **stored copy**
(`visitorCopy.ts`): all that the visitor's page and the link preview show,
kept in Next's data cache (`unstable_cache`, one key for every bundle and
every deployment, tag `industry-project:<id>`). A visitor's page and the
card are made from the copy with no read of the database (measured against
a stand-in database with 60 ms for each read: 0.39 s with no copy, 0.02 s
with the copy). The rules:

- Only a project whose share row names no one has a copy. Any other project
  is stored as "not open", and its page is made from the database with the
  full access check. The copy holds no secret; the owner's account id in it
  tells the page that the viewer is the owner and is never sent to a page.
  The owner's own page is always made from the database.
- A visit to a copy that is more than 60 s old gets that copy at once, and
  the copy is made again after the answer is sent.
- Each write by the owner (`actions.ts`, `shareActions.ts`) drops the copy
  (`updateTag`); the owner's page, which comes next, makes it again.
- After each freelance pull, the workflow opens the page of each open
  project of the corporation (`warmCopies.ts`), so the first visitor after a
  pull gets a fast page with what the pull brought.
- A read that fails is never stored (`src/utils/supabase/readCheck.ts`: the
  builder throws when a Supabase request got no good answer), and the copy
  that was there stays. So the page of a public project still shows while
  the database does not answer.
- The page must not set `dynamic = 'force-dynamic'`: that turns the data
  cache off. It is made for each request all the same (session cookie).

No summary table is written by the pull: it would add a write to the
database each 5 minutes, and the copy needs none.

### Stock: where the components are (owner only)

Additions 14 and 17. Built in stage 5. A panel of the project page, for
the owner: the stock **allocated to this project**, stack by stack, with
the place of each stack.

```sql
industry_project_stock (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references industry_project on delete cascade,
  type_id bigint not null,               -- with project_id → industry_project_need, on delete cascade
  item_id bigint not null,               -- the asset stack
  corporation_id bigint, registration_id uuid,     -- the holder: exactly one of the two
  quantity bigint not null check (quantity > 0),   -- units of the stack held for this project
  root_location_id bigint, root_location_type text,  -- the root place, as last seen
  location_flag text,                    -- the stack's own flag
  division_flag text,                    -- the hangar nearest the root: CorpSAG1-7, CorpDeliveries, Hangar
  seen_at timestamptz not null,          -- the last time the stack was seen in the assets
  status text not null check (status in ('held', 'lost')),
  source text not null check (source in ('auto', 'manual')),
  allocated_by uuid, allocated_at timestamptz not null,
  unique (project_id, item_id, source)
)
```

There is no system column: the page gets the system of a root place from
`resolveLocations.ts`, as the asset pages do. An `auto` row and a `manual`
row can be on one stack, so the key holds `source`.

- **One unit, one project.** For one stack, the sum of `quantity` of the
  `held` rows over every project of every account is never more than the
  stack holds. A stack can be split between projects ("120 of this stack
  of 170 are for the Sotiyo, 50 for the Athanor"). Each writer below takes
  one advisory lock for the whole table
  (`hashtextextended('industry_project_stock', 0)`) before it reads the
  free units, so two writes cannot give the same units twice. The writes
  are few and short, so one lock is sufficient. `authenticated` has only
  `select` and `delete` on the table; each insert and update is by a
  function that only the service role can run.
- **Rows that follow the deliveries (`auto`).**
  `industry_project_stock_reconcile(p_corporation_id, p_registration_id)`
  takes exactly one holder: a corporation or a character. It works on the
  rows of that holder and the rows whose stack that holder has now.
  1. **Follow.** Each row gets the place of its stack, by `item_id`. A
     stack that moved keeps its allocation; the place is new. A stack that
     changed hands between the project's corporation and a character of
     the project's owner keeps it too. A `lost` row whose stack is seen
     again is `held` again.
  2. **Shrunk.** A stack that has fewer units than its rows: the project
     made first keeps its units (`auto` before `manual` in one project),
     the later ones lose the difference.
  3. **Gone.** A stack whose id is gone (stacked into another, split,
     repackaged) loses all its units.
  The units that steps 2 and 3 took away are looked for among the free
  units of the type, of the same holder, in the same root place. Units
  that are not found: an `auto` row is removed (step 4 gives it stock
  again), a `manual` row of a stack that is gone stays with its last place
  and `status = 'lost'`, and a `manual` row of a shrunk stack keeps what
  is left.
  4. **Equal to the deliveries** (a corporation only). For each open
     project of the corporation, oldest first, and each need, the `auto`
     rows are made equal to `min(need, D)`. Short: it allocates free stock
     of the type that the corporation holds, first the stacks whose root
     place is a delivery office of the need's freelance jobs, then the
     stacks with the most free units. Too many (a job was taken off the
     need): it trims the smallest rows first. So delivered units get a
     stack and a place with no work by the owner, and the function never
     allocates more than `D` by itself: stock above the delivered count
     can be for anything.
  It runs, best-effort as `recordAssetValue` does
  (`src/jobs/projectStock.js`), after each `corp-assets` and
  `character-assets` reconcile, after the auto-bind of each
  `corp-freelance-jobs` pull, and from the page when a job is linked or
  taken off or a project is made or opened again. For a holder with no
  stock row and no open project it ends at once.
- **By hand (`manual`).** In the panel the owner can allocate free stock
  (a stack of the project's corporation or of the owner's characters, all
  of the free units or a quantity), release it, or move it to another open
  project of the owner that has the type on its bill. This is how stock
  that no pilot delivered counts: the Marines bought in Jita, parts left
  from an older build. It replaces a typed "in hand" number **(Q 11)**,
  which two projects can both claim. Allocate is
  `industry_project_stock_allocate(user, project, item, quantity)` (null =
  every free unit, 0 = release) and move is
  `industry_project_stock_move(user, stock row, target project)`; the
  server action gives the account id of the cookie session. Release is a
  plain delete under the owner's policy. The functions refuse a project or
  a stack that is not the account's (`42501`), a closed project or more
  than the free units (`PT409`), a stack that is not in the assets
  (`P0002`) and a type that is not on the bill (`22023`).
- **The counts.** `A` of a need is the sum of its `held` rows, `auto` and
  `manual`; `H = max(D, A)` (section 6). "Not found" is
  `min(D, need) − A of the auto rows`: units that pilots delivered and
  that no stack holds yet.
- **What the panel shows.** One group per component that has stock: need,
  delivered, allocated, in hand, and the "not found" and "lost" counts.
  Then one line per stack that the project holds: quantity, place
  ("C-J6MT - Sotiyo › office › hangar 3"), a "delivered" or "by hand" tag, the
  holder's portrait when a character holds it, and for a row by hand the
  move and release buttons. Below, in a weaker colour: free stock of the
  type with an "allocate" button, and stock that another project of the
  owner holds, with the project's name. Marks: "other system" with the
  jump count, "system not known", and "lost" with the last place. The
  jumps are from the systems of the delivery offices of the project's
  jobs, or, with no office, from the system that holds the most of the
  project's stock; the stargate graph is read only when something is
  outside those systems.
- **Summary line.** Units allocated and the count of stacks; units per
  main place; units in other systems; units lost or not found; free units
  of the bill's types.
- **Who sees it.** Only the account that owns the project. RLS on the
  table is owner-only. The panel is read on the owner's cookie session
  (`loadStock.ts`), never on the service role that serves a share. A share
  recipient, a signed-out visitor and the link card get nothing of it:
  where the corporation keeps a Keepstar's parts is not for the audience.
  They see only the number `H` in the bars.
- **Source.** The asset tables. `industry_project_stack_place(item_id)`
  climbs from a stack to its root and gives the holder, the units, the
  root place and the hangar; `industry_project_stock_stacks(corporation,
  registrations, types)` lists the stacks of the bill's types with the
  units that the caller's projects hold of each. Both run with the
  caller's rights. No new extract.
- **End of a project.** A trigger on `industry_project` deletes the stock
  rows of a project when its status becomes `done`: the build used the
  items. A deleted project takes its rows with it.
- **Limits.** `corp-assets` runs one time each day, so the panel shows the
  age of the pull and a refresh button (the existing on-demand corp job).
  Items in a pilot's hands before delivery do not show; the site reads
  only the owner's hangars. When two accounts run projects on one
  corporation, the free count on the page subtracts only the caller's own
  projects (RLS hides the other account's rows); the allocate function
  counts every project and refuses the units that are not free. Stock by
  hand is in the bars and not in the value timeline.

Pure module `src/app/industry/project/stock.ts` (the counts, the place
text, the jumps, the panel rows, the marks, the summary), tested.
`test/sql/industry_project_stock.sql`: the places, the top-up order and
the trim, the rules by hand across three accounts with each error code,
move, a moved, shrunk, split, merged, lost and seen-again stack, a stack
that changed hands, who can do what as `authenticated`, a closed and a
deleted project. The test runs in one session, so it proves the
arithmetic of each writer and not two writers at the same time.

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
5. **Stock.** Built: `industry_project_stock`, the reconcile function and
   its SQL test, the hand writes (allocate, release, move), the owner's
   stock panel, `H` in the bars of the project page and of the list.
6. **Sharing.** Built, with the thank-you mail of section 6: the share
   table with the public default, the dialog, `access.ts`, the card,
   `industry_project_thanks` and the mail step. "Shared with you" is not
   built (section 8).
7. **Calls**, in two PRs (design of 2026-12-09):
   - **7a. Claimants and the bar hover.** No migration. `loadClaimants.ts`,
     `claimantRows`, `slices.ts`, the slices and the tooltip of the large
     bar, the contributors list by claimant, the folded rows in the stored
     copy. Built 2026-12-10. Checks: the unit tests, the
     page at 768 px, the tap on an iPad, the visitor's page under 500 ms.
   - **7b. Calls.** Built 2026-12-10, with the differences that section 7
     lists. The call table (no `registration_id`), `calls.ts`, the
     call dialog, the in-build and called parts of each bar and of the
     overall bar with their slices, pushed-out calls, builds from the
     pilot's characters and altcorps, the character grant notice. A call
     needs an account, so the visitor's stored copy holds the calls and the
     dialog is the one part that a signed-in pilot reads live.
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
   shows only the signed-up character. **Changed (philihp, 2026-12-09):**
   the page shows the account's main character as the claimant.
8. **Who sees names.** Answered: everyone who can open the project sees
   every contributor and every call, a signed-out visitor with a link
   included.
9. **Pull rate.** Answered: `corp-freelance-jobs` hourly, only for
   corporations with an open project, plus the refresh button. Changed
   2026-12-08: every 5 minutes.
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
16. **Credit and the main character.** Answered (philihp, 2026-12-09): the
    delivery has the credit on the board, also when a different pilot
    called the units. The main character is shown as the claimant of the
    slice when one of its alts fills the freelance job. A pointer over a
    delivered slice of the overall bar shows a small card below it with
    the portrait and the name. The design's readings, to confirm:
    (a) "the person who ran the job" is the pilot who delivered to the
    freelance job, not the pilot who ran the industry job;
    (b) the contributors list folds under the main too, and the name of
    the alt is shown to its own account only;
    (c) there is no switch for an account to show its alts by their own
    names (a manager of the corporation can match an alt in game with the
    main on this page);
    (d) the card also has one line of numbers (value and share).
