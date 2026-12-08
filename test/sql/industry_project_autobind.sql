-- SQL-level coverage for stage 4 of the industry projects (docs/industry-
-- project/design.md sections 5 and 6): the rules Postgres holds for the link
-- from a freelance job to a need of a project.
--
--   * industry_project_autobind() links a new job to the OLDEST open project
--     whose need is not yet covered, so a second job of a type goes to the
--     second project, and a third one to nothing;
--   * a job that finished short counts only for what it took in, so the next
--     job of the type goes back to the first project;
--   * a job that is held, not active, not an item delivery, for an item group
--     or for several types is never linked by the function, and a project
--     that is done takes no new job;
--   * one job, one project: a second run links nothing again;
--   * a job that ended with nothing taken in loses its link at the next run,
--     and a job that ended with units keeps it;
--   * only the service role runs the function;
--   * a stored change of a job's progress writes one point of its history,
--     and a write that leaves the progress alone writes none;
--   * the owner links by hand a job of the need's type and of the project's
--     corporation, and no other; a stranger reads and writes no link, no
--     hold, and no progress row.
--
-- Run against a THROWAWAY database from the repo root (it creates stand-in
-- tables named after the real ones): DATABASE_URL='postgresql://…/throwaway'
-- pnpm run test:sql. Everything runs in one transaction and rolls back.
begin;

do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
do $$ begin create role service_role nologin bypassrls; exception when duplicate_object then null; end $$;

create schema if not exists auth;
create or replace function auth.uid() returns uuid
language sql stable
as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;

-- Stand-ins for the tables the policies read, with only the columns they use.
create table public.registration (
  id             uuid primary key,
  user_id        uuid not null,
  corporation_id bigint
);
create table public.corp_job_access (
  registration_id uuid   not null,
  corporation_id  bigint not null,
  job             text   not null
);
grant select on public.registration, public.corp_job_access to authenticated;

-- The project and its bill (migration 20261201055700), with the columns the
-- function reads and the owner policy.
create table public.industry_project (
  id             uuid        primary key,
  user_id        uuid        not null,
  corporation_id bigint,
  status         text        not null default 'open' check (status in ('open', 'done')),
  created_at     timestamptz not null default now()
);
alter table public.industry_project enable row level security;
create policy "Users manage own industry projects"
  on public.industry_project for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.industry_project to authenticated;

create table public.industry_project_need (
  project_id uuid   not null references public.industry_project(id) on delete cascade,
  type_id    bigint not null,
  quantity   bigint not null check (quantity > 0),
  primary key (project_id, type_id)
);
alter table public.industry_project_need enable row level security;
create policy "Users manage needs of own industry projects"
  on public.industry_project_need for all to authenticated
  using (exists (select 1 from public.industry_project p
                 where p.id = industry_project_need.project_id and p.user_id = (select auth.uid())));
grant select, insert, delete on public.industry_project_need to authenticated;

-- The freelance job (migration 20261201061943), with the columns the function
-- and the policies read, and its read policy verbatim.
create table public.corp_freelance_job (
  job_id                uuid        primary key,
  corporation_id        bigint      not null,
  state                 text        not null,
  progress_current      bigint      not null default 0,
  progress_desired      bigint      not null default 0,
  last_modified         timestamptz not null default now(),
  method                text,
  item_type_ids         bigint[]    not null default '{}',
  item_group_ids        bigint[]    not null default '{}',
  submission_multiplier numeric,
  created_at            timestamptz,
  observed_at           timestamptz not null default now()
);
alter table public.corp_freelance_job enable row level security;
create policy "Managers read freelance jobs of own corps"
  on public.corp_freelance_job
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.corp_job_access a
      join public.registration r on r.id = a.registration_id
      where a.corporation_id = corp_freelance_job.corporation_id
        and a.job in ('corp-freelance-jobs', 'corp-assets')
        and r.user_id = (select auth.uid())
        and r.corporation_id = a.corporation_id
    )
  );
grant select on public.corp_freelance_job to authenticated;

-- The tables and the function under test, verbatim from migration
-- 20261203161449 minus the auth.users foreign keys and the seed.

-- ── corp_freelance_job_progress ───────────────────────────────────────────
-- The progress of a freelance job over time: one row each time the
-- corp-freelance-jobs extract stored a new progress_current. modified_at is the
-- job's last_modified at that pull, which ESI moves when the progress moves,
-- so it is the time of the change to within one pull. Append-only: the
-- trigger below inserts, and nothing is updated or deleted. The project page
-- reads it to draw how the delivered value of a project grew
-- (src/app/industry/project/timeline.ts). corporation_id is the job's, copied
-- so the policy needs no join.
create table public.corp_freelance_job_progress (
  job_id           uuid        not null references public.corp_freelance_job(job_id) on delete cascade,
  modified_at      timestamptz not null,
  corporation_id   bigint      not null,
  progress_current bigint      not null,
  observed_at      timestamptz not null default now(),
  primary key (job_id, modified_at)
);

alter table public.corp_freelance_job_progress enable row level security;
-- The same readers as corp_freelance_job.
create policy "Managers read freelance job progress of own corps"
  on public.corp_freelance_job_progress
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.corp_job_access a
      join public.registration r on r.id = a.registration_id
      where a.corporation_id = corp_freelance_job_progress.corporation_id
        and a.job in ('corp-freelance-jobs', 'corp-assets')
        and r.user_id = (select auth.uid())
        and r.corporation_id = a.corporation_id
    )
  );

grant select on public.corp_freelance_job_progress to authenticated;
grant all    on public.corp_freelance_job_progress to service_role;

-- The history is written by the table itself, in the transaction of the
-- write that moved the progress, so no pull can store a new progress and
-- lose its point. A new job with no progress writes no point: the history of
-- a job starts at its first delivery.
create or replace function public.corp_freelance_job_record_progress()
returns trigger
language plpgsql
set search_path to 'public'
as $$
begin
  if (tg_op = 'INSERT' and new.progress_current > 0)
     or (tg_op = 'UPDATE' and new.progress_current is distinct from old.progress_current) then
    insert into corp_freelance_job_progress (job_id, modified_at, corporation_id, progress_current, observed_at)
    values (new.job_id, new.last_modified, new.corporation_id, new.progress_current, new.observed_at)
    on conflict (job_id, modified_at) do update
      set progress_current = excluded.progress_current,
          observed_at      = excluded.observed_at;
  end if;
  return null;
end;
$$;

create trigger corp_freelance_job_record_progress
  after insert or update on public.corp_freelance_job
  for each row execute function public.corp_freelance_job_record_progress();

-- ── industry_project_binding ──────────────────────────────────────────────
-- "This freelance job fills this need of this project." The primary key on
-- job_id is the rule that one freelance job counts for one project at most,
-- across every project of every account. A need can hold several jobs; its
-- delivered count is their sum. source says who made the link: 'auto' is
-- industry_project_autobind() below, 'manual' is the owner on the project
-- page. A project that is deleted takes its links with it (through the need);
-- a project that is marked done keeps them.
create table public.industry_project_binding (
  job_id     uuid        primary key references public.corp_freelance_job(job_id) on delete cascade,
  project_id uuid        not null,
  type_id    bigint      not null,
  source     text        not null check (source in ('auto', 'manual')),
  bound_by   uuid,
  bound_at   timestamptz not null default now(),
  foreign key (project_id, type_id)
    references public.industry_project_need(project_id, type_id) on delete cascade
);
create index industry_project_binding_need_idx
  on public.industry_project_binding (project_id, type_id);

alter table public.industry_project_binding enable row level security;
-- The owner of the project reads and changes its links. A link that the owner
-- writes must be a real one: a job of the project's corporation that takes
-- deliveries of exactly the need's item type (no item group, one type), and
-- it is signed 'manual' by the writer. The job is read under the caller's
-- own rights, so a caller who cannot read the corporation's jobs links none.
create policy "Users manage bindings of own industry projects"
  on public.industry_project_binding
  for all
  to authenticated
  using (
    exists (
      select 1 from public.industry_project p
      where p.id = industry_project_binding.project_id
        and p.user_id = (select auth.uid())
    )
  )
  with check (
    source = 'manual'
    and bound_by = (select auth.uid())
    and exists (
      select 1
      from public.industry_project p
      join public.corp_freelance_job j on j.corporation_id = p.corporation_id
      where p.id = industry_project_binding.project_id
        and p.user_id = (select auth.uid())
        and j.job_id = industry_project_binding.job_id
        and j.method = 'DeliverItem'
        and j.item_type_ids = array[industry_project_binding.type_id]
        and cardinality(j.item_group_ids) = 0
    )
  );

grant select, insert, update, delete on public.industry_project_binding to authenticated;
grant all                            on public.industry_project_binding to service_role;

-- ── industry_project_binding_hold ─────────────────────────────────────────
-- A job that the owner took off a project by hand. industry_project_autobind()
-- does not link a held job again; a link made by hand removes the hold. Read
-- and written by whoever can read the job, which is the corporation's
-- managers and directors (the policy of corp_freelance_job decides).
create table public.industry_project_binding_hold (
  job_id  uuid        primary key references public.corp_freelance_job(job_id) on delete cascade,
  held_by uuid,
  held_at timestamptz not null default now()
);

alter table public.industry_project_binding_hold enable row level security;
create policy "Managers hold freelance jobs of own corps"
  on public.industry_project_binding_hold
  for all
  to authenticated
  using (
    exists (
      select 1 from public.corp_freelance_job j
      where j.job_id = industry_project_binding_hold.job_id
    )
  )
  with check (
    held_by = (select auth.uid())
    and exists (
      select 1 from public.corp_freelance_job j
      where j.job_id = industry_project_binding_hold.job_id
    )
  );

grant select, insert, delete on public.industry_project_binding_hold to authenticated;
grant all                    on public.industry_project_binding_hold to service_role;

-- ── industry_project_autobind ─────────────────────────────────────────────
-- Keep the links of the corporation's freelance jobs right.
--
-- First, a job that ended with nothing taken in is taken off its project: a
-- job that is not active any more and has no progress (the owner's rule
-- 2026-12-08: most often the director made it by mistake and closed it). It
-- counts nothing, so the link only filled the page. This is for a link made
-- by the function and for one made by hand. No hold is written: the function
-- links only active jobs, so the job is not linked again by itself.
--
-- Then, link the corporation's new freelance jobs to its open projects. For each
-- ACTIVE job that takes deliveries of exactly one item type, and that has no
-- link and no hold, oldest job first:
--
--   1. take the corporation's open projects that need the type, oldest first;
--   2. link the job to the first one whose need is not yet covered;
--   3. if every such need is covered, link nothing: the job stays in the
--      project page's "not linked" list for the owner to place.
--
-- A need is covered when the jobs linked to it promise its whole quantity: an
-- active job counts for its target, a job that is not active any more (it
-- finished or expired) counts only for what it took in. So a second job for
-- a type goes to the second project while the first job runs, and comes back
-- to the first project when the first job expired short.
--
-- Counts are in units of the item: a job counts submission_multiplier of
-- progress for each unit.
--
-- Service role only. It runs after each corp-freelance-jobs pull of the
-- corporation and when a project is made or opened again. The advisory lock
-- makes two runs for one corporation go one after the other, and the insert
-- skips a job that a person linked in between. Returns the links it made
-- (the links it took off are not in the count).
create or replace function public.industry_project_autobind(p_corporation_id bigint)
returns integer
language plpgsql
set search_path to 'public'
as $$
declare
  v_job     record;
  v_project uuid;
  v_rows    integer;
  v_bound   integer := 0;
begin
  perform pg_advisory_xact_lock(hashtextextended('industry_project_autobind:' || p_corporation_id::text, 0));

  delete from industry_project_binding b
  using corp_freelance_job j
  where j.job_id = b.job_id
    and j.corporation_id = p_corporation_id
    and j.state <> 'Active'
    and j.progress_current = 0;

  for v_job in
    select j.job_id, j.item_type_ids[1] as type_id
    from corp_freelance_job j
    where j.corporation_id = p_corporation_id
      and j.state = 'Active'
      and j.method = 'DeliverItem'
      and cardinality(j.item_type_ids) = 1
      and cardinality(j.item_group_ids) = 0
      and not exists (select 1 from industry_project_binding b where b.job_id = j.job_id)
      and not exists (select 1 from industry_project_binding_hold h where h.job_id = j.job_id)
    order by j.created_at nulls last, j.job_id
  loop
    select p.id
    into v_project
    from industry_project p
    join industry_project_need n on n.project_id = p.id and n.type_id = v_job.type_id
    where p.corporation_id = p_corporation_id
      and p.status = 'open'
      and n.quantity > coalesce((
        select sum(
          case
            when bj.submission_multiplier > 0
              then floor((case when bj.state = 'Active' then bj.progress_desired else bj.progress_current end)
                         / bj.submission_multiplier)
            else (case when bj.state = 'Active' then bj.progress_desired else bj.progress_current end)
          end
        )
        from industry_project_binding b
        join corp_freelance_job bj on bj.job_id = b.job_id
        where b.project_id = p.id
          and b.type_id = n.type_id
      ), 0)
    order by p.created_at, p.id
    limit 1;

    if v_project is not null then
      insert into industry_project_binding (job_id, project_id, type_id, source)
      values (v_job.job_id, v_project, v_job.type_id, 'auto')
      on conflict (job_id) do nothing;
      get diagnostics v_rows = row_count;
      v_bound := v_bound + v_rows;
    end if;
  end loop;

  return v_bound;
end;
$$;

revoke execute on function public.industry_project_autobind(bigint) from public, anon, authenticated;
grant execute on function public.industry_project_autobind(bigint) to service_role;

grant usage on schema public to authenticated;

-- ── Fixtures ──────────────────────────────────────────────────────────────
-- Alice (a…) directs corporation 98000001 and owns three projects there: P1
-- (oldest), P2, and P3, which is done. Bob (b…) is a stranger. Type 100 is
-- the component under test, 10 units a project; type 200 is on P1 only.
insert into public.registration (id, user_id, corporation_id) values
  ('a1000000-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000000', 98000001),
  ('b1000000-0000-0000-0000-000000000000', 'b0000000-0000-0000-0000-000000000000', 98000002);
insert into public.corp_job_access (registration_id, corporation_id, job) values
  ('a1000000-0000-0000-0000-000000000000', 98000001, 'corp-assets'),
  ('b1000000-0000-0000-0000-000000000000', 98000002, 'corp-assets');

insert into public.industry_project (id, user_id, corporation_id, status, created_at) values
  ('00000000-0000-0000-0000-0000000000a1', 'a0000000-0000-0000-0000-000000000000', 98000001, 'open', '2026-12-01'),
  ('00000000-0000-0000-0000-0000000000a2', 'a0000000-0000-0000-0000-000000000000', 98000001, 'open', '2026-12-02'),
  ('00000000-0000-0000-0000-0000000000a3', 'a0000000-0000-0000-0000-000000000000', 98000001, 'done', '2026-11-01'),
  ('00000000-0000-0000-0000-0000000000b1', 'b0000000-0000-0000-0000-000000000000', 98000002, 'open', '2026-11-15');
insert into public.industry_project_need (project_id, type_id, quantity) values
  ('00000000-0000-0000-0000-0000000000a1', 100, 10),
  ('00000000-0000-0000-0000-0000000000a1', 200, 5),
  ('00000000-0000-0000-0000-0000000000a2', 100, 10),
  ('00000000-0000-0000-0000-0000000000a3', 100, 10),
  ('00000000-0000-0000-0000-0000000000b1', 100, 10);

-- Jobs of corporation 98000001. j1 and j2 each cover one project; j3 is one
-- too many. j2 counts 2 progress for a unit, so its target of 20 is 10 units.
insert into public.corp_freelance_job
  (job_id, corporation_id, state, progress_desired, method, item_type_ids, item_group_ids, submission_multiplier, created_at)
values
  ('00000000-0000-0000-0000-000000000001', 98000001, 'Active', 10, 'DeliverItem', '{100}', '{}', 1,    '2026-12-03 01:00'),
  ('00000000-0000-0000-0000-000000000002', 98000001, 'Active', 20, 'DeliverItem', '{100}', '{}', 2,    '2026-12-03 02:00'),
  ('00000000-0000-0000-0000-000000000003', 98000001, 'Active', 10, 'DeliverItem', '{100}', '{}', null, '2026-12-03 03:00'),
  -- Never linked by the function: held, an item group, two types, not a
  -- delivery, not active, no detail yet.
  ('00000000-0000-0000-0000-000000000004', 98000001, 'Active', 5,  'DeliverItem', '{200}',     '{}',   1, '2026-12-03 00:10'),
  ('00000000-0000-0000-0000-000000000005', 98000001, 'Active', 5,  'DeliverItem', '{}',        '{54}', 1, '2026-12-03 00:20'),
  ('00000000-0000-0000-0000-000000000006', 98000001, 'Active', 5,  'DeliverItem', '{100,200}', '{}',   1, '2026-12-03 00:30'),
  ('00000000-0000-0000-0000-000000000007', 98000001, 'Active', 5,  'MineMaterial', '{}',       '{}',   1, '2026-12-03 00:40'),
  ('00000000-0000-0000-0000-000000000008', 98000001, 'Closed', 5,  'DeliverItem', '{200}',     '{}',   1, '2026-12-03 00:50'),
  ('00000000-0000-0000-0000-000000000009', 98000001, 'Active', 5,  null,          '{}',        '{}',   null, null);
insert into public.industry_project_binding_hold (job_id) values ('00000000-0000-0000-0000-000000000004');

-- ── The function ──────────────────────────────────────────────────────────
do $$
declare
  n int;
  p uuid;
begin
  n := public.industry_project_autobind(98000001);
  if n <> 2 then raise exception 'first run linked % jobs, expected 2', n; end if;

  select project_id into p from public.industry_project_binding where job_id = '00000000-0000-0000-0000-000000000001';
  if p is distinct from '00000000-0000-0000-0000-0000000000a1' then raise exception 'j1 went to %, expected P1', p; end if;

  select project_id into p from public.industry_project_binding where job_id = '00000000-0000-0000-0000-000000000002';
  if p is distinct from '00000000-0000-0000-0000-0000000000a2' then
    raise exception 'j2 went to %, expected P2 (P1 is covered by j1)', p;
  end if;

  if exists (select 1 from public.industry_project_binding where job_id = '00000000-0000-0000-0000-000000000003') then
    raise exception 'j3 was linked, but both needs are covered';
  end if;
  if exists (
    select 1 from public.industry_project_binding
    where job_id::text ~ '00000000000[4-9]$'
  ) then
    raise exception 'a job that cannot be linked by the function was linked';
  end if;
  if exists (select 1 from public.industry_project_binding where project_id = '00000000-0000-0000-0000-0000000000a3') then
    raise exception 'a done project took a job';
  end if;
  if exists (select 1 from public.industry_project_binding where source <> 'auto' or bound_by is not null) then
    raise exception 'the function did not sign its links auto';
  end if;

  -- A second run finds nothing new to do.
  n := public.industry_project_autobind(98000001);
  if n <> 0 then raise exception 'second run linked % jobs, expected 0', n; end if;

  -- j1 expired with 4 of 10 delivered: P1 needs 6 more, so j3 goes there.
  update public.corp_freelance_job set state = 'Expired', progress_current = 4
  where job_id = '00000000-0000-0000-0000-000000000001';
  n := public.industry_project_autobind(98000001);
  if n <> 1 then raise exception 'after j1 expired the run linked % jobs, expected 1', n; end if;
  select project_id into p from public.industry_project_binding where job_id = '00000000-0000-0000-0000-000000000003';
  if p is distinct from '00000000-0000-0000-0000-0000000000a1' then raise exception 'j3 went to %, expected P1', p; end if;

  -- Another corporation's run touches nothing here.
  n := public.industry_project_autobind(98000002);
  if n <> 0 then raise exception 'the run of another corporation linked % jobs', n; end if;
end $$;

-- A job that ended with nothing taken in loses its link at the next run, with
-- no hold, whoever made the link. A job that ended with units keeps its link.
do $$
declare n int;
begin
  insert into public.corp_freelance_job
    (job_id, corporation_id, state, progress_desired, method, item_type_ids, item_group_ids, submission_multiplier, created_at)
  values
    ('00000000-0000-0000-0000-000000000010', 98000001, 'Active', 5, 'DeliverItem', '{200}', '{}', 1, '2026-12-03 04:00');
  n := public.industry_project_autobind(98000001);
  if n <> 1 then raise exception 'the run linked % jobs, expected 1 (j10)', n; end if;

  -- Closed by the director with no delivery.
  update public.corp_freelance_job set state = 'Closed' where job_id = '00000000-0000-0000-0000-000000000010';
  n := public.industry_project_autobind(98000001);
  if n <> 0 then raise exception 'the run after the close linked % jobs, expected 0', n; end if;
  if exists (select 1 from public.industry_project_binding where job_id = '00000000-0000-0000-0000-000000000010') then
    raise exception 'a job that closed with no delivery kept its link';
  end if;
  if exists (select 1 from public.industry_project_binding_hold where job_id = '00000000-0000-0000-0000-000000000010') then
    raise exception 'the function wrote a hold';
  end if;

  -- The same for a link made by hand.
  insert into public.industry_project_binding (job_id, project_id, type_id, source)
  values ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-0000000000a1', 200, 'manual');
  perform public.industry_project_autobind(98000001);
  if exists (select 1 from public.industry_project_binding where job_id = '00000000-0000-0000-0000-000000000010') then
    raise exception 'a link made by hand to a job that closed with no delivery was kept';
  end if;

  -- j1 expired with 4 delivered: its link stays. An active job with no
  -- delivery (j2) keeps its link too. Another corporation's run takes nothing off.
  perform public.industry_project_autobind(98000002);
  select count(*) into n from public.industry_project_binding;
  if n <> 3 then raise exception '% links are left, expected 3 (j1, j2, j3)', n; end if;

  delete from public.corp_freelance_job where job_id = '00000000-0000-0000-0000-000000000010';
end $$;

-- ── Who can do what ───────────────────────────────────────────────────────
set local role authenticated;

-- Only the service role runs the function.
do $$
begin
  perform set_config('test.uid', 'a0000000-0000-0000-0000-000000000000', true);
  perform public.industry_project_autobind(98000001);
  raise exception 'an account ran industry_project_autobind';
exception when insufficient_privilege then
  null;
end $$;

-- Alice reads her links; Bob reads none of them, no hold and no job.
do $$
declare n int;
begin
  perform set_config('test.uid', 'a0000000-0000-0000-0000-000000000000', true);
  select count(*) into n from public.industry_project_binding;
  if n <> 3 then raise exception 'alice reads % links, expected 3', n; end if;
  select count(*) into n from public.industry_project_binding_hold;
  if n <> 1 then raise exception 'alice reads % holds, expected 1', n; end if;

  perform set_config('test.uid', 'b0000000-0000-0000-0000-000000000000', true);
  select (select count(*) from public.industry_project_binding)
       + (select count(*) from public.industry_project_binding_hold)
       + (select count(*) from public.corp_freelance_job) into n;
  if n <> 0 then raise exception 'bob reads % rows of alice''s corporation', n; end if;
end $$;

-- Alice links the closed job j8 (type 200) to P1's need for type 200 by hand,
-- and takes the hold off j4 the same way.
do $$
begin
  perform set_config('test.uid', 'a0000000-0000-0000-0000-000000000000', true);
  insert into public.industry_project_binding (job_id, project_id, type_id, source, bound_by)
  values ('00000000-0000-0000-0000-000000000008', '00000000-0000-0000-0000-0000000000a1', 200, 'manual',
          'a0000000-0000-0000-0000-000000000000');
  delete from public.industry_project_binding_hold where job_id = '00000000-0000-0000-0000-000000000004';
  if exists (select 1 from public.industry_project_binding_hold) then
    raise exception 'alice could not take the hold off';
  end if;
  insert into public.industry_project_binding_hold (job_id, held_by)
  values ('00000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000000');
  -- A second hold of the same job changes nothing (the page's write).
  insert into public.industry_project_binding_hold (job_id, held_by)
  values ('00000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000000')
  on conflict (job_id) do nothing;
end $$;

-- She moves j2 from P2 to P1 (an upsert on the job, as the page does it).
do $$
declare p uuid;
begin
  perform set_config('test.uid', 'a0000000-0000-0000-0000-000000000000', true);
  insert into public.industry_project_binding (job_id, project_id, type_id, source, bound_by)
  values ('00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000a1', 100, 'manual',
          'a0000000-0000-0000-0000-000000000000')
  on conflict (job_id) do update
    set project_id = excluded.project_id, type_id = excluded.type_id, source = excluded.source,
        bound_by = excluded.bound_by, bound_at = now();
  select project_id into p from public.industry_project_binding where job_id = '00000000-0000-0000-0000-000000000002';
  if p is distinct from '00000000-0000-0000-0000-0000000000a1' then raise exception 'j2 did not move to P1'; end if;
end $$;

-- A job of another type than the need is refused.
do $$
begin
  perform set_config('test.uid', 'a0000000-0000-0000-0000-000000000000', true);
  insert into public.industry_project_binding (job_id, project_id, type_id, source, bound_by)
  values ('00000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-0000000000a1', 100, 'manual',
          'a0000000-0000-0000-0000-000000000000');
  raise exception 'a job for type 200 was linked to the need for type 100';
exception when insufficient_privilege then
  null;
end $$;

-- So is a job for an item group, and a link signed auto.
do $$
begin
  perform set_config('test.uid', 'a0000000-0000-0000-0000-000000000000', true);
  insert into public.industry_project_binding (job_id, project_id, type_id, source, bound_by)
  values ('00000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-0000000000a1', 100, 'manual',
          'a0000000-0000-0000-0000-000000000000');
  raise exception 'a job for two types was linked';
exception when insufficient_privilege then
  null;
end $$;
do $$
begin
  perform set_config('test.uid', 'a0000000-0000-0000-0000-000000000000', true);
  insert into public.industry_project_binding (job_id, project_id, type_id, source, bound_by)
  values ('00000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-0000000000a1', 200, 'auto',
          'a0000000-0000-0000-0000-000000000000');
  raise exception 'an account signed a link auto';
exception when insufficient_privilege then
  null;
end $$;

-- Bob cannot link a job of Alice's corporation to his project (he cannot
-- read the job, and it is not of his corporation), cannot link to her
-- project, cannot hold her job, and deletes none of her links.
do $$
begin
  perform set_config('test.uid', 'b0000000-0000-0000-0000-000000000000', true);
  insert into public.industry_project_binding (job_id, project_id, type_id, source, bound_by)
  values ('00000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-0000000000b1', 100, 'manual',
          'b0000000-0000-0000-0000-000000000000');
  raise exception 'bob linked a job of another corporation to his project';
exception when insufficient_privilege then
  null;
end $$;
do $$
begin
  perform set_config('test.uid', 'b0000000-0000-0000-0000-000000000000', true);
  insert into public.industry_project_binding (job_id, project_id, type_id, source, bound_by)
  values ('00000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-0000000000a1', 200, 'manual',
          'b0000000-0000-0000-0000-000000000000');
  raise exception 'bob linked a job to alice''s project';
exception when insufficient_privilege then
  null;
end $$;
do $$
begin
  perform set_config('test.uid', 'b0000000-0000-0000-0000-000000000000', true);
  insert into public.industry_project_binding_hold (job_id, held_by)
  values ('00000000-0000-0000-0000-000000000003', 'b0000000-0000-0000-0000-000000000000');
  raise exception 'bob held a job of alice''s corporation';
exception when insufficient_privilege then
  null;
end $$;
do $$
declare n int;
begin
  perform set_config('test.uid', 'b0000000-0000-0000-0000-000000000000', true);
  delete from public.industry_project_binding;
  perform set_config('test.uid', 'a0000000-0000-0000-0000-000000000000', true);
  select count(*) into n from public.industry_project_binding;
  if n <> 4 then raise exception 'alice has % links after bob''s delete, expected 4', n; end if;
end $$;

reset role;

-- ── The progress history ──────────────────────────────────────────────────
-- The trigger has written one point so far: j1 went from 0 to 4 when it
-- expired. A job that was stored with no progress wrote none.
do $$
declare n int;
begin
  select count(*) into n from public.corp_freelance_job_progress;
  if n <> 1 then raise exception '% progress rows before the test writes, expected 1', n; end if;

  -- A new progress writes a point at the job's last_modified.
  update public.corp_freelance_job set progress_current = 6, last_modified = '2026-12-03 05:00'
  where job_id = '00000000-0000-0000-0000-000000000002';
  -- A write that does not move the progress writes none.
  update public.corp_freelance_job set state = 'Active', last_modified = '2026-12-03 05:30'
  where job_id = '00000000-0000-0000-0000-000000000002';
  select count(*) into n from public.corp_freelance_job_progress
  where job_id = '00000000-0000-0000-0000-000000000002';
  if n <> 1 then raise exception 'j2 has % progress rows, expected 1', n; end if;
  if not exists (
    select 1 from public.corp_freelance_job_progress
    where job_id = '00000000-0000-0000-0000-000000000002'
      and modified_at = '2026-12-03 05:00' and progress_current = 6 and corporation_id = 98000001
  ) then
    raise exception 'the progress row of j2 is not the one expected';
  end if;

  -- A job first seen with deliveries starts its history there.
  insert into public.corp_freelance_job (job_id, corporation_id, state, progress_current, progress_desired, last_modified)
  values ('00000000-0000-0000-0000-00000000000a', 98000001, 'Active', 3, 9, '2026-12-03 06:00');
  select count(*) into n from public.corp_freelance_job_progress;
  if n <> 3 then raise exception '% progress rows, expected 3', n; end if;
end $$;

set local role authenticated;
do $$
declare n int;
begin
  perform set_config('test.uid', 'a0000000-0000-0000-0000-000000000000', true);
  select count(*) into n from public.corp_freelance_job_progress;
  if n <> 3 then raise exception 'alice reads % progress rows, expected 3', n; end if;
  perform set_config('test.uid', 'b0000000-0000-0000-0000-000000000000', true);
  select count(*) into n from public.corp_freelance_job_progress;
  if n <> 0 then raise exception 'bob reads % progress rows of alice''s corporation', n; end if;
end $$;
-- An account cannot write the history.
do $$
begin
  perform set_config('test.uid', 'a0000000-0000-0000-0000-000000000000', true);
  insert into public.corp_freelance_job_progress (job_id, modified_at, corporation_id, progress_current)
  values ('00000000-0000-0000-0000-000000000001', '2026-12-03 06:00', 98000001, 10);
  raise exception 'an account wrote a progress row';
exception when insufficient_privilege then
  null;
end $$;
reset role;

-- Deleting a project takes its links with it, and the next run can give the
-- jobs to the next project.
do $$
declare n int;
begin
  delete from public.industry_project where id = '00000000-0000-0000-0000-0000000000a1';
  select count(*) into n from public.industry_project_binding;
  if n <> 0 then raise exception '% links are left after the project was deleted', n; end if;
  n := public.industry_project_autobind(98000001);
  -- j2 (10 units) covers P2; j3 finds nothing open. j1 is expired, j4 held.
  if n <> 1 then raise exception 'after the delete the run linked % jobs, expected 1', n; end if;
end $$;

select 'industry_project_autobind: ok' as result;

rollback;
