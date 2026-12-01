-- Industry projects, stage 2 of docs/industry-project/design.md: the project
-- and its stored bill. Both tables are new, so this changes no existing data.
-- Owner-only for now; the share policies come with stage 6.

-- ── industry_project ──────────────────────────────────────────────────────
-- One large build that many pilots supply (docs/industry-project/design.md):
-- a Keepstar, a Sotiyo or a titan, always one run. The row holds the choices
-- of the maker: the blueprint, its ME, and the three structure inputs that
-- cost() of the eve-industry module took when the bill was computed
-- (src/app/industry/project/bill.ts). The bill itself is stored, in
-- industry_project_need below, so a later SDE change does not move a running
-- project.
--
-- user_id-keyed like link and bpo_share: the project belongs to the account.
-- corporation_id is the altcorp whose freelance jobs feed the project (null =
-- none yet). The write check holds the altcorp rule in the database, since a
-- later stage reads that corporation's freelance jobs for the project: the
-- corporation must be one that a character of the caller directs, proved by a
-- corp-assets pull (Director role) from a character that is in it today. This
-- is the predicate of fetchDirectorships(…, 'corp-assets') in
-- src/app/structure/directors.ts.
--
-- created_at is also the order in which a new freelance job looks for a
-- project: the oldest open project that the job does not cover yet.
create table public.industry_project (
  id                  uuid        primary key default gen_random_uuid(),
  user_id             uuid        not null references auth.users(id) on delete cascade,
  corporation_id      bigint,
  name                text        not null check (char_length(btrim(name)) between 1 and 80),
  blueprint_type_id   bigint      not null,
  product_type_id     bigint      not null,
  material_efficiency smallint    not null check (material_efficiency between 0 and 10),
  role_bonus          numeric(6, 4) not null check (role_bonus between 0 and 1),
  rig_bonus           numeric(6, 4) not null check (rig_bonus between 0 and 1),
  security_multiplier numeric(6, 4) not null check (security_multiplier between 1 and 10),
  status              text        not null default 'open' check (status in ('open', 'done')),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index industry_project_user_id_idx on public.industry_project (user_id, created_at);
create index industry_project_corporation_id_idx
  on public.industry_project (corporation_id, created_at)
  where status = 'open';

alter table public.industry_project enable row level security;
create policy "Users manage own industry projects"
  on public.industry_project
  for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and (
      corporation_id is null
      or exists (
        select 1
        from public.corp_job_access a
        join public.registration r on r.id = a.registration_id
        where a.corporation_id = industry_project.corporation_id
          and a.job = 'corp-assets'
          and r.user_id = (select auth.uid())
          and r.corporation_id = a.corporation_id
      )
    )
  );

grant select, insert, update, delete on public.industry_project to authenticated;
grant all                            on public.industry_project to service_role;

-- ── industry_project_need ─────────────────────────────────────────────────
-- The stored bill of a project: one row per material of the blueprint.
-- base_quantity is the SDE quantity for one run at ME 0; quantity is what the
-- build consumes after ME and the structure inputs, with the game's rounding.
-- buildable says a blueprint makes the type (a component that pilots build);
-- a need that is not buildable (Marines and Janitor on a structure) is bought,
-- and is not counted in the overall bar. position is the row order on the
-- page. Rows are written once, with the project, and never change.
create table public.industry_project_need (
  project_id    uuid    not null references public.industry_project(id) on delete cascade,
  type_id       bigint  not null,
  base_quantity bigint  not null check (base_quantity > 0),
  quantity      bigint  not null check (quantity > 0),
  buildable     boolean not null,
  position      integer not null,
  primary key (project_id, type_id)
);

alter table public.industry_project_need enable row level security;
create policy "Users manage needs of own industry projects"
  on public.industry_project_need
  for all
  to authenticated
  using (
    exists (
      select 1 from public.industry_project p
      where p.id = industry_project_need.project_id
        and p.user_id = (select auth.uid())
    )
  )
  with check (
    exists (
      select 1 from public.industry_project p
      where p.id = industry_project_need.project_id
        and p.user_id = (select auth.uid())
    )
  );

grant select, insert, delete on public.industry_project_need to authenticated;
grant all                    on public.industry_project_need to service_role;
