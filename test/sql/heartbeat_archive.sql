-- SQL-level coverage for the heartbeat retention (migration
-- 20270102013211_heartbeat_archive.sql): the rules Postgres carries out.
--
--   * the migration keeps every run of the last 8 days and the latest ended
--     run of each (job, owner), however old, and moves every other run to
--     heartbeat_archive as one thin row;
--   * an open run older than 8 days moves too, with no duration;
--   * heartbeat_archive_sweep() does the same later, adds a new job name to
--     heartbeat_job, and answers how many rows moved;
--   * only the service role reads the archive or runs the sweep;
--   * unlinking a character deletes its archived runs (on delete cascade).
--
-- Runs the real migration file. Run against a THROWAWAY database from the repo
-- root: DATABASE_URL='postgresql://…/throwaway' pnpm run test:sql. Everything
-- runs in one transaction and rolls back.
begin;

do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
do $$ begin create role service_role nologin; exception when duplicate_object then null; end $$;

-- Stand-ins. heartbeat is the real table minus the auth.users FK.
create table public.registration (id uuid primary key);
create table public.heartbeat (
  id uuid primary key default gen_random_uuid(),
  job text not null,
  run_id bigint,
  run_attempt integer,
  run_url text,
  registration_id uuid references public.registration(id) on delete cascade,
  corporation_id bigint,
  user_id uuid,
  owner_key text generated always as (coalesce(registration_id::text, '') || '|' || coalesce(corporation_id::text, '')) stored,
  source text,
  ok boolean,
  error text,
  skipped_reason text,
  started_at timestamptz,
  ended_at timestamptz,
  duration interval generated always as (ended_at - started_at) stored,
  ran_at timestamptz not null default now()
);
grant select on public.heartbeat to authenticated;

insert into public.registration values
  ('00000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-000000000002');

-- label → row, so the checks read by name.
create temp table fixture (label text primary key, id uuid);
create function pg_temp.hb(label text, job text, reg int, corp bigint, days numeric, ended boolean, ok boolean default true, error text default null)
returns void language plpgsql as $$
declare new_id uuid;
begin
  insert into public.heartbeat (job, run_id, run_attempt, registration_id, corporation_id, ok, error, started_at, ended_at, ran_at)
  values (job, (random() * 1e12)::bigint, 1,
          case when reg is null then null else ('00000000-0000-0000-0000-00000000000' || reg)::uuid end,
          corp, case when ended then ok end, error,
          now() - days * interval '1 day',
          case when ended then now() - days * interval '1 day' + interval '90 seconds' end,
          now() - days * interval '1 day')
  returning id into new_id;
  insert into fixture values (label, new_id);
end $$;

select pg_temp.hb('a_old',      'character-assets', 1, null, 20, true);
select pg_temp.hb('b_failed',   'character-assets', 1, null, 10, true, false, 'boom');
select pg_temp.hb('c_recent',   'character-assets', 1, null, 1,  true);
select pg_temp.hb('d_weekly',   'sde-moons',        1, null, 20, true);
select pg_temp.hb('e_weekly',   'sde-moons',        1, null, 27, true);
select pg_temp.hb('f_corp',     'character-assets', null, 99, 15, true);
select pg_temp.hb('g_open',     'character-assets', 2, null, 12, false);
select pg_temp.hb('h_r2latest', 'character-assets', 2, null, 13, true);

\ir ../../supabase/migrations/20270102013211_heartbeat_archive.sql

do $$
declare kept text[]; n int; r record;
begin
  select array_agg(f.label order by f.label) into kept
  from public.heartbeat h join fixture f on f.id = h.id;
  if kept is distinct from array['c_recent', 'd_weekly', 'f_corp', 'h_r2latest'] then
    raise exception 'kept %', kept;
  end if;

  select count(*) into n from public.heartbeat_archive;
  if n <> 4 then raise exception 'archived % rows, expected 4', n; end if;

  select a.*, j.name into r
  from public.heartbeat_archive a join public.heartbeat_job j on j.id = a.job_id
  where a.error = 'boom';
  if r.name <> 'character-assets' or r.ok is distinct from false or r.duration_ms <> 90000
     or r.registration_id <> '00000000-0000-0000-0000-000000000001' then
    raise exception 'failed run archived as %', r;
  end if;

  select count(*) into n from public.heartbeat_archive
  where registration_id = '00000000-0000-0000-0000-000000000002' and duration_ms is null and ok is null;
  if n <> 1 then raise exception 'open run: % rows', n; end if;
end $$;

-- The nightly sweep: a new job's old run moves, its latest stays.
select pg_temp.hb('i_newjob_old', 'character-mining', 1, null, 30, true);
select pg_temp.hb('j_newjob_new', 'character-mining', 1, null, 2,  true);
do $$
declare n int;
begin
  n := public.heartbeat_archive_sweep();
  if n <> 1 then raise exception 'sweep moved %', n; end if;
  if not exists (select 1 from public.heartbeat_job where name = 'character-mining') then
    raise exception 'new job name not added';
  end if;
  if exists (select 1 from public.heartbeat h join fixture f on f.id = h.id where f.label = 'i_newjob_old') then
    raise exception 'old run still in heartbeat';
  end if;
  n := public.heartbeat_archive_sweep();
  if n <> 0 then raise exception 'second sweep moved %', n; end if;
end $$;

-- Only the service role.
set local role authenticated;
do $$
begin
  begin
    perform 1 from public.heartbeat_archive;
    raise exception 'authenticated read the archive';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.heartbeat_archive_sweep();
    raise exception 'authenticated ran the sweep';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- Unlinking a character deletes its archived runs.
delete from public.registration where id = '00000000-0000-0000-0000-000000000001';
do $$
begin
  if exists (select 1 from public.heartbeat_archive where registration_id = '00000000-0000-0000-0000-000000000001') then
    raise exception 'archived runs outlived the registration';
  end if;
end $$;

\echo heartbeat_archive ok
rollback;
