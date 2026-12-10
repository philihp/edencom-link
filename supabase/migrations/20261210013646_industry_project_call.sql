-- ── industry_project_call ─────────────────────────────────────────────────
-- A call: an account says "I will deliver this many units of this need"
-- (docs/industry-project/design.md section 7). One row for each account and
-- need of a project. A call is a courtesy: it reserves nothing, and the
-- delivery to the freelance job has the credit whoever called. The page
-- shows a call under the main character of its account and never names the
-- account, so the readers of a project get the calls through the service
-- role, after the share check (src/app/industry/project/loadCalls.ts).
--
-- An account reads and deletes its own rows. Only the service role inserts
-- and updates (src/app/industry/project/callActions.ts): the action checks
-- that the caller can open the project, that a character of the account
-- signed up in game for a freelance job of the need, and the quantity that
-- is still open. A direct write could put a call on the page of any project.
create table public.industry_project_call (
  id         uuid        primary key default gen_random_uuid(),
  project_id uuid        not null,
  type_id    bigint      not null,
  user_id    uuid        not null references auth.users(id) on delete cascade,
  quantity   bigint      not null check (quantity > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, type_id, user_id),
  foreign key (project_id, type_id)
    references public.industry_project_need (project_id, type_id) on delete cascade
);
create index industry_project_call_user_type_idx on public.industry_project_call (user_id, type_id);

alter table public.industry_project_call enable row level security;

create policy "Users read own industry project calls"
  on public.industry_project_call
  for select
  to authenticated
  using (user_id = (select auth.uid()));

create policy "Users withdraw own industry project calls"
  on public.industry_project_call
  for delete
  to authenticated
  using (user_id = (select auth.uid()));

grant select, delete on public.industry_project_call to authenticated;
grant all            on public.industry_project_call to service_role;

-- The manufacturing jobs in progress that can stand behind the calls of
-- these accounts for these types (design section 7, "What counts as in
-- build"): a personal job of a character of the account; a corporation job
-- that a character of the account installed, in any corporation; any job of
-- an altcorp of the account (a corporation that a character of the account,
-- in it today, directs: the corp-assets proof, as for a project). In status
-- active, paused or ready. A job that both lists hold is one row, the
-- corporation's. `units` = runs x the product quantity of the blueprint.
-- `installer_user_id` is the account that holds the installer (the newest
-- registration), `director_user_ids` the accounts, among those asked for,
-- that direct the job's corporation. Which call a job counts for is decided
-- by src/app/industry/project/calls.ts. Service role only: it reads the jobs
-- of accounts that are not the caller's.
create or replace function public.industry_project_call_builds(p_user_ids uuid[], p_type_ids bigint[])
returns table (
  job_id            bigint,
  type_id           bigint,
  units             bigint,
  installer_user_id uuid,
  director_user_ids uuid[]
)
language sql
stable
set search_path = ''
as $$
  with regs as (
    select r.id, r.user_id, r.character_id, r.corporation_id, r.created_at
    from public.registration r
    where r.user_id = any (p_user_ids)
  ),
  altcorp as (
    select distinct r.user_id, a.corporation_id
    from public.corp_job_access a
    join regs r on r.id = a.registration_id
    where a.job = 'corp-assets'
      and r.corporation_id = a.corporation_id
  ),
  corp as (
    select j.job_id, j.product_type_id, j.blueprint_type_id, j.runs, j.installer_id, j.corporation_id
    from public.corp_industry_job_over_time j
    where j.is_current
      and j.activity_id = 1
      and j.status in ('active', 'paused', 'ready')
      and j.product_type_id = any (p_type_ids)
      and (
        j.installer_id in (select r.character_id from regs r)
        or j.corporation_id in (select a.corporation_id from altcorp a)
      )
  ),
  personal as (
    select j.job_id, j.product_type_id, j.blueprint_type_id, j.runs, j.installer_id, null::bigint as corporation_id
    from public.character_industry_job_over_time j
    join regs r on r.id = j.registration_id
    where j.is_current
      and j.activity_id = 1
      and j.status in ('active', 'paused', 'ready')
      and j.product_type_id = any (p_type_ids)
      and j.job_id not in (select c.job_id from corp c)
  ),
  jobs as (
    select * from corp
    union all
    select * from personal
  )
  select
    j.job_id,
    j.product_type_id,
    j.runs::bigint * coalesce(
      (
        select bp.product_quantity
        from public.sde_blueprint_product bp
        where bp.blueprint_type_id = j.blueprint_type_id
          and bp.activity_id = 1
          and bp.product_type_id = j.product_type_id
      ),
      1
    ),
    (select r.user_id from regs r where r.character_id = j.installer_id order by r.created_at desc limit 1),
    coalesce(
      (select array_agg(a.user_id order by a.user_id) from altcorp a where a.corporation_id = j.corporation_id),
      '{}'::uuid[]
    )
  from jobs j
$$;

revoke execute on function public.industry_project_call_builds(uuid[], bigint[]) from public, anon, authenticated;
grant  execute on function public.industry_project_call_builds(uuid[], bigint[]) to service_role;

