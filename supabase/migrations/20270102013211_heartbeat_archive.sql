-- heartbeat keeps about a week; older runs move to a thin archive.
--
-- heartbeat was 656 MB for 1.06 M rows on 2027-01-02 (about 620 bytes a run:
-- 216 in the heap, 400 in seven indexes), growing about 230 k rows a month
-- with no retention. Nothing reads a run older than a week except "the latest
-- run of this job for this owner", which several pages and jobs ask with no
-- floor (the ship sighting line, the header, ledger-check, latest_heartbeats()).
--
-- So heartbeat now holds:
--   * every run of the last 8 days (the 7-day role-denial memory in
--     src/jobs/lib.js reads that far back, plus a day of margin), and
--   * the latest ended run of each (job, owner), however old,
-- and every other run moves to heartbeat_archive, one thin row each: when it
-- started, whose it was, how long it took, the job (a 2-byte code from
-- heartbeat_job), whether it worked, and the error or skip reason. What is not
-- kept: the uuid id, run_id/run_attempt (only pair start with end), run_url,
-- source, user_id (the registration names it), owner_key and duration
-- (generated), ran_at (about started_at). About 60 bytes a run, one BRIN index.
--
-- The nightly heartbeat-archive job calls heartbeat_archive_sweep() for the
-- runs that age out after this. This migration does the first move itself and
-- then rewrites heartbeat with TRUNCATE, so the ~0.6 GB comes back at once
-- instead of waiting for a VACUUM FULL. heartbeat is locked while it runs
-- (expected well under a minute): a job that records a heartbeat then waits.
-- Merge it outside 09:30 to 13:00 UTC and not in the first ten minutes of an
-- hour.

set statement_timeout = 0;

-- ── heartbeat_job ───────────────────────────────────────────────────────────
create table if not exists public.heartbeat_job (
  id smallint generated always as identity primary key,
  name text not null unique
);
alter table public.heartbeat_job enable row level security;
revoke all on public.heartbeat_job from anon, authenticated;
grant all on public.heartbeat_job to service_role;

-- ── heartbeat_archive ───────────────────────────────────────────────────────
-- Columns ordered widest first so the row packs without padding.
create table if not exists public.heartbeat_archive (
  started_at timestamptz not null,
  registration_id uuid references public.registration(id) on delete cascade,
  corporation_id bigint,
  duration_ms integer,
  job_id smallint not null references public.heartbeat_job(id),
  ok boolean,
  error text,
  skipped_reason text
);
create index if not exists heartbeat_archive_started_at_brin
  on public.heartbeat_archive using brin (started_at);
alter table public.heartbeat_archive enable row level security;
revoke all on public.heartbeat_archive from anon, authenticated;
grant all on public.heartbeat_archive to service_role;

-- ── heartbeat_archive_sweep() ───────────────────────────────────────────────
-- Moves every run that started more than `keep` ago, except the latest ended
-- run of its (job, owner), from heartbeat into heartbeat_archive, in one
-- transaction. Answers how many moved. Service-role only.
create or replace function public.heartbeat_archive_sweep(keep interval default '8 days')
returns integer
language plpgsql
set search_path = public, pg_temp
as $$
declare
  moved integer;
begin
  insert into public.heartbeat_job (name)
  select distinct h.job from public.heartbeat h
  where h.ran_at < now() - keep
  on conflict (name) do nothing;

  with latest as (
    select distinct on (h.job, h.owner_key) h.id
    from public.heartbeat h
    where h.ended_at is not null
    order by h.job, h.owner_key, h.ended_at desc
  ),
  gone as (
    delete from public.heartbeat h
    where h.ran_at < now() - keep
      and h.id not in (select id from latest)
    returning h.*
  )
  insert into public.heartbeat_archive
    (started_at, registration_id, corporation_id, duration_ms, job_id, ok, error, skipped_reason)
  select
    coalesce(g.started_at, g.ran_at),
    g.registration_id,
    g.corporation_id,
    case when g.duration is not null
      then least(extract(epoch from g.duration) * 1000, 2147483647)::integer end,
    j.id,
    g.ok,
    g.error,
    g.skipped_reason
  from gone g
  join public.heartbeat_job j on j.name = g.job
  order by coalesce(g.started_at, g.ran_at);

  get diagnostics moved = row_count;
  return moved;
end;
$$;

revoke execute on function public.heartbeat_archive_sweep(interval) from public, anon, authenticated;
grant execute on function public.heartbeat_archive_sweep(interval) to service_role;

-- ── The first move, and the rewrite ─────────────────────────────────────────
-- Same rule as the function, written as a copy plus TRUNCATE rather than a
-- delete of ~1 M rows, so the table's file shrinks now.
lock table public.heartbeat in access exclusive mode;

insert into public.heartbeat_job (name)
select distinct h.job from public.heartbeat h
on conflict (name) do nothing;

create temp table heartbeat_keep as
with latest as (
  select distinct on (h.job, h.owner_key) h.id
  from public.heartbeat h
  where h.ended_at is not null
  order by h.job, h.owner_key, h.ended_at desc
)
select h.*
from public.heartbeat h
where h.ran_at >= now() - interval '8 days'
   or h.id in (select id from latest);

insert into public.heartbeat_archive
  (started_at, registration_id, corporation_id, duration_ms, job_id, ok, error, skipped_reason)
select
  coalesce(h.started_at, h.ran_at),
  h.registration_id,
  h.corporation_id,
  case when h.duration is not null
      then least(extract(epoch from h.duration) * 1000, 2147483647)::integer end,
  j.id,
  h.ok,
  h.error,
  h.skipped_reason
from public.heartbeat h
join public.heartbeat_job j on j.name = h.job
where not exists (select 1 from heartbeat_keep k where k.id = h.id)
order by coalesce(h.started_at, h.ran_at);

truncate public.heartbeat;

insert into public.heartbeat
  (id, job, run_id, run_attempt, run_url, registration_id, corporation_id, user_id,
   source, ok, error, skipped_reason, started_at, ended_at, ran_at)
select
  id, job, run_id, run_attempt, run_url, registration_id, corporation_id, user_id,
  source, ok, error, skipped_reason, started_at, ended_at, ran_at
from heartbeat_keep
order by ran_at;

drop table heartbeat_keep;

analyze public.heartbeat;
analyze public.heartbeat_archive;
