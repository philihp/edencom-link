-- Industry projects, stage 4 (docs/industry-project/design.md sections 5 and
-- 6): which freelance job fills which need of which project, the jobs the
-- owner took off by hand, the function that links a new job by itself, and
-- the progress history of each job, which the value timeline of a project is
-- drawn from. Mirrors schema.sql. Every table is new; the one write to old
-- data is the seed of the history from the progress each job has now.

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

-- The history starts at what each job holds now: one point at its last
-- change. What was delivered before that shows as one step.
insert into public.corp_freelance_job_progress (job_id, modified_at, corporation_id, progress_current, observed_at)
select job_id, last_modified, corporation_id, progress_current, observed_at
from public.corp_freelance_job
where progress_current > 0
on conflict (job_id, modified_at) do nothing;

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
  bound_by   uuid        references auth.users(id) on delete set null,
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
  held_by uuid        references auth.users(id) on delete set null,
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
-- Link the corporation's new freelance jobs to its open projects. For each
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
-- skips a job that a person linked in between. Returns the links it made.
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
