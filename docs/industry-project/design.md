# Industry projects: a group build tracker

Status: design, written 2026-11-30. Nothing is built. Section 12 has the
questions for the owner. Where a question is open, the text gives the
recommended answer and marks it **(Q n)**.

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
| A pilot's builds | `character_industry_job`, `corp_industry_job` (`product_type_id`, `runs`, `status`, `start_date`, `end_date`, `installer_id`) | None. Product quantity per run comes from the SDE. |
| Sharing | The Revision 3 audience row (`bpo_share`), `src/app/shareLadder.ts`, the generic `ShareDialog` (`src/app/asset/shareDialog.tsx`), `summaryCard.tsx` for the link preview | One new share table. |
| A value for a component | `asset_value_price(type, at)`: CCP's adjusted price clamped into the Jita book | It is service-role only. The page loader calls it after access is decided. |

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

A project stores: the blueprint, the runs, the ME, and the structure
bonuses. The needs are computed once and **stored**, so a later SDE change
does not move a running project.

- **Blueprint choices.** One rule, from the SDE: the blueprints whose
  product is in group Titan (30), plus the Keepstar and the Sotiyo by type
  id. More choices later are more entries in that rule. The Upwell
  Palatine Keepstar is not a choice.
- **ME.** 0 to 10. When the blueprint has no `research_material` activity,
  the control is fixed at 0.
- **Runs.** A field, default 1 **(Q 2)**.
- **Structure.** Fixed for the first version: a Sotiyo (role bonus 1%)
  with the Tech II material rig that covers the product, in nullsec
  (2.4% × 2.1 = 5.04%). Together about 5.99% **(Q 1)**. The three values
  are stored on the project row, so a later version can let the maker pick
  a real structure, the way MCP `blueprint_for_product` takes
  `structure_id`.
- **Rounding.** The game's: `max(runs, ceil(round(runs × base × (1 − ME) × (1 − role) × (1 − rig × sec), 2)))`,
  which is what `cost()` does.

Example, Keepstar, ME 10: Structure Market Network 800 → 677, Structure
Medical Center 200 → 170, Structure Laboratory 80 → 68, Structure
Acceleration Coils 8 → 7.

Every material of the blueprint is a **need**. A material that no
blueprint makes (Marines and Janitor on a structure) is marked "buy, not
build". It can still have a freelance job **(Q 3)**.

Pure module `src/app/industry/project/bill.ts` (choices rule, ME limit,
needs), tested. The MCP tool's cost mapping moves to a shared module and
both use it.

## 4. Freelance jobs: the extract

New job **`corp-freelance-jobs`**, in the per-corporation shape
(`forEachCorporation`, one step per corporation, role denial is a skip).

- Scope `esi-corporations.read_freelance_jobs.v1`. A successful pull writes
  a `corp_job_access` row for `corp-freelance-jobs`, as every corp job
  does.
- It runs only for corporations that have an **open project**. A
  corporation with no project is never pulled. Hourly **(Q 9)**. A refresh
  button on the project page starts the same workflow for that corporation
  (coalesced, as every on-demand job is).
- Per corporation: page the listing. For each job whose `last_modified`
  changed since the stored row: get the detail and page the participants.
  A job with no change costs no further call.
- A job is written in place (its facts are fixed at creation; progress and
  state are overwritten). A participant row is written only when
  `contributed` or `state` changed. Nothing is deleted.
- Fallback with no manager token: the public listing shows the
  corporation's public jobs and their progress, but no participants. The
  page then shows progress per job and no names, and the owner sees the
  warning (section 9).

Tables (service-role writes):

```sql
corp_freelance_job (
  job_id uuid primary key,
  corporation_id bigint not null,
  name text, state text, method text,
  item_type_ids bigint[], item_group_ids bigint[],   -- from the DeliverItem parameters
  office_location_ids bigint[],
  progress_current bigint, progress_desired bigint,
  submission_multiplier numeric,
  reward_initial numeric, reward_remaining numeric, reward_per_contribution numeric,
  participant_limit bigint, acl_protected boolean,
  creator_character_id bigint,
  created_at timestamptz, expires_at timestamptz, finished_at timestamptz,
  last_modified timestamptz, observed_at timestamptz
)

corp_freelance_job_participant (
  job_id uuid references corp_freelance_job,
  character_id bigint, name text,
  contributed bigint, state text,
  observed_at timestamptz,
  primary key (job_id, character_id)
)
```

RLS: an account reads the rows of a corporation for which one of its
registrations has the `corp_job_access` row (`corp-freelance-jobs`). This
is the line the structure fuel policy uses. Everyone else reads through
the project page, on the service role, after the share check.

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
2. Bind to the first one whose need is **not yet covered**: the sum of
   `progress_desired` of the jobs already bound to the need is less than
   the need's quantity.
3. If every such need is covered, bind to nothing. The job shows in the
   project's "not linked" list for a manual choice.

The function runs after each `corp-freelance-jobs` reconcile and when a
project is made or reopened. `insert … on conflict (job_id) do nothing`
makes a race between the two harmless. A finished or expired job is never
bound by the function; the owner can bind it by hand.

Rule 2 is what sends a second "Capital Armor Plates" job to the second
project. Without it, every job of a type goes to the oldest project.

**By hand.** The owner clicks a need and picks from the corporation's
jobs: jobs of the need's type first, then the rest. A job bound elsewhere
shows "linked to *project* · *component*" and offers "move here". Unbind
writes the hold row, so the auto-bind does not put the job back. Bind
again by hand removes the hold.

When a project is deleted, its bindings go with it and the next auto-bind
run can give the jobs to the next project. When a project is marked done,
its bindings stay.

Tests: `test/sql/industry_project_autobind.sql` (oldest first, covered
needs skipped, held jobs skipped, one project per job under a race).

## 6. Contributions

For one need: `delivered = Σ delivered of its bound jobs`.

The contributor list of a project is the participants of its bound jobs,
grouped by character: units per component and a value
(`units × asset_value_price(type, now)`). It comes from the corporation
pull, so it needs nothing from the contributor.

- A character with no account here shows by name (addition 7).
- A participant in state Committed with nothing delivered shows as
  "signed up".
- "Yours": the rows whose `character_id` is one of the viewer's
  registrations are marked and summed at the top of the page.
- Everyone who can open the project sees the whole list **(Q 8)**.

## 7. Calls and build checks

A **call** is a pilot's statement: "I will deliver Q of this component".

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
- a personal job of one of the account's characters, or a corp job that
  one of its characters installed (a job in both lists counts once),
- in status active, paused or ready, or delivered at most **7 days** ago
  **(Q 6)**. The 7 days are the time to haul the items to the office.

Its units are `runs × product quantity`.

The account's characters are pooled **(Q 7)**: an alt builds, the
signed-up character delivers. The page shows only a number under the
call's character. It never shows which character builds, the job, or where
it runs. This keeps the rule that a page does not link a pilot's alts.

One build job counts for one call only. The account's build units for T go
to its calls for T in the order the calls were made, each up to its
quantity. This is the same "no double count" rule as section 5, for the
case of one pilot in two projects.

### The arithmetic

For one need: required `R`, delivered `D`. For each call `c`: quantity
`Q`, delivered by the account's characters to this need's jobs `C`, build
units given to this call `B`.

```
locked(c)    = max(0, min(Q, B) − C)          the part in build, not yet delivered
tentative(c) = max(0, Q − C − locked(c))      the part with no build behind it
open         = max(0, R − D − Σ locked)       what anyone can still call
```

- A pilot can call, or raise a call, up to `open` plus the pilot's own
  locked part.
- Tentative parts reserve nothing. Any number of pilots can each call up
  to `open`.
- When a build is seen, its units move from tentative to locked and `open`
  falls for everyone else. A tentative call that no longer fits is
  **pushed out**: the row stays, the page shows it struck through with
  "only N still open", and the pilot can lower it or withdraw it **(Q 6)**.
- When two builds together are more than `R − D`, the build job with the
  earlier `start_date` is locked first. The later pilot's extra is shown
  as surplus. The start date decides, not the time the site saw the job.
- A delivery lowers `locked` and raises `D` by the same amount, so `open`
  does not move.
- A build that ended more than 7 days ago with no delivery stops counting.
  Its units go back to tentative and can be pushed out.

The owner's example: 79 needed. A calls 50 with 50 in build: locked 50,
open 29. B, C and D each call 29: all tentative. C starts a job of 29:
locked 29, open 0, and the calls of B and D are pushed out.

How fresh: `character-industry-jobs` runs every 6 hours. Saving a call
starts that job for the account's characters (the existing on-demand
dispatch, coalesced), so a build is seen in about a minute. The call shows
the age of the job data with the usual freshness dot.

Pure module `src/app/industry/project/calls.ts` (build allocation, locked,
tentative, open, pushed out, precedence), tested hard: the arithmetic is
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
shows only to the account it is about, so it can name the characters:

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

On `/industry/project/[projectId]`:

- **Owner.** The corporation notice for the project's corporation. Until
  the grant is there, the page shows public progress only, with no names.
- **Owner.** The account has no altcorp: a project can still be made, as a
  bill with no jobs.
- **Pilot, in the call dialog.** No character has the industry jobs scope:
  "Your builds cannot be checked. Your call stays tentative and locks
  nothing." No character has the character freelance scope: "Your sign-up
  shows after the next corporation pull."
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
- **New project** (one `.primary` button): blueprint, ME, runs, the
  altcorp (only when the account has more than one), a name. The bill
  shows below the form as the choices change, before the save.
- The two grant notices of section 9, above the lists, when they apply.

### `/industry/project/[projectId]`

- **Identity strip**: product icon, name, blueprint, ME, the structure
  assumption, runs, the corporation, Share, Refresh, freshness.
- **Totals**: value of the bill, percent delivered, in build, open,
  contributors, and "yours".
- **Components**: one row per need. Icon, name, required, the bound jobs
  (name, state, reward per unit), a four-part bar (delivered, in build,
  called, open), the counts, and the viewer's own part. A row opens to
  show the calls and deliveries of that component. Owner: a need with no
  job shows "link a job". Pilot: "call" where the pilot is signed up, else
  "sign up in game first", with the job name and the delivery place.
- **Not linked** (owner): the corporation's active freelance jobs with no
  project, each with the reason (no matching need, item group, held).
- **Contributors**: character, corporation, units, value, share of the
  whole. Outside players included. The viewer's rows marked.
- **How to help** (viewer): open Opportunities in game, find the job by
  its name, commit, build, deliver to the office listed.

Mutations are server actions: make, rename, close, delete, bind, unbind,
share, call, withdraw.

## 11. Stages

Each is one PR. Each leaves the site working.

1. **Scopes.** The two scopes in `scopes.ts`, the registry column, this
   document.
2. **Projects and the bill.** `industry_project`, `industry_project_need`,
   `bill.ts`, both pages for the owner only. No ESI.
3. **The extract.** `corp-freelance-jobs`, its two tables, the workflow,
   the cron entry, the owner warning, the "not linked" list.
4. **Binding and contributions.** The binding tables, the auto-bind
   function and its SQL test, the bind dialog, progress on each need, the
   contributor list.
5. **Sharing.** The share table, the dialog, `access.ts`, the card,
   "shared with you".
6. **Calls.** The call table, `calls.ts`, the call dialog, the bar's
   in-build and called parts, pushed-out calls.
7. **Later, if wanted.** `character-freelance-jobs` for the pilot-side
   sign-up check; a progress history for a burn-up chart; a real structure
   in place of the fixed assumption; GraphQL and MCP read surfaces.

`industry_project` and `industry_project_need`:

```sql
industry_project (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  corporation_id bigint,                 -- the altcorp whose freelance jobs feed it; null = none
  name text not null,
  blueprint_type_id bigint not null, product_type_id bigint not null,
  runs int not null default 1,
  material_efficiency smallint not null check (material_efficiency between 0 and 10),
  role_bonus numeric not null, rig_bonus numeric not null, security_multiplier numeric not null,
  status text not null default 'open' check (status in ('open', 'done')),
  created_at timestamptz not null default now()      -- the auto-bind order
)

industry_project_need (
  project_id uuid references industry_project on delete cascade,
  type_id bigint,
  quantity bigint not null,              -- the stored bill
  quantity_on_hand bigint not null default 0,        -- (Q 11)
  buildable boolean not null,
  position int not null,
  primary key (project_id, type_id)
)
```

Write load: small. A project is a few rows. The extract writes a job row
or a participant row only when ESI's value changed, and runs only for
corporations with an open project.

## 12. Questions for the owner

Each has a recommended answer. The build follows the recommendation when
the owner says nothing against it.

1. **Structure bonus.** Fixed at Sotiyo role bonus 1% plus the Tech II rig
   in nullsec 5.04% (about 5.99% together), or only the rig's 5.04%?
   Recommended: both, since these hulls are built in a Sotiyo.
2. **Runs.** A runs field (default 1), or always one run? Recommended: a
   field.
3. **Materials nobody builds** (Marines, Janitor). Show them as needs,
   marked "buy"? Recommended: yes.
4. **Several jobs on one need, and the fill rule.** A need can hold
   several freelance jobs, and a new job goes to the oldest project whose
   need is not yet covered by its jobs' targets. Recommended: yes. The
   strict reading ("always the oldest project") sends every job of a type
   to one project.
5. **Jobs that name an item group or several types.** Not linkable, shown
   with the reason. Recommended: yes.
6. **Calls.** (a) A finished build holds its lock for 7 days before
   delivery. (b) A pushed-out call stays on the page, struck through,
   until its pilot changes it. (c) Between two builds, the earlier job
   start wins. Recommended: all three.
7. **Alts.** A build by any character of the account counts for the call,
   and a delivery by any of them counts as the account's. The page shows
   only the signed-up character. Recommended: yes.
8. **Who sees names.** Everyone who can open the project sees every
   contributor and every call, a signed-out visitor with a link included.
   Recommended: yes.
9. **Pull rate.** `corp-freelance-jobs` hourly, only for corporations with
   an open project, plus the refresh button. Recommended: yes.
10. **Scopes.** Add the corporation scope and the character scope in one
    PR, so pilots re-auth once. The character scope is used only for the
    quick sign-up check. Recommended: yes.
11. **Stock on hand.** The owner can type a quantity already in hand for a
    component; it counts as delivered. Recommended: yes, in stage 2.
12. **Corp projects.** Corp projects (members only) also have a deliver
    method, on other ESI routes. Leave them out? Recommended: yes,
    freelance jobs only.
