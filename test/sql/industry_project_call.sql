-- SQL-level coverage for the calls of an industry project
-- (docs/industry-project/design.md section 7):
--
--   * an account reads and deletes its own calls, and no account inserts or
--     updates one (only the service role writes);
--   * one call for each account and need of a project;
--   * industry_project_call_builds(): a personal job counts; a corporation
--     job that a character of the account installed counts, in a corporation
--     that is not an altcorp too; every job of an altcorp counts, whoever
--     installed it, and names the directing account; a job in both lists is
--     one row; a delivered job, a job of another type and research do not
--     count; units are runs x the product quantity; no account calls it.
--
-- Run against a THROWAWAY database from the repo root (it creates stand-in
-- tables named after the real ones): DATABASE_URL='postgresql://…/throwaway'
-- pnpm run test:sql. Everything runs in one transaction and rolls back.
begin;

do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
do $$ begin create role service_role nologin bypassrls; exception when duplicate_object then null; end $$;

create schema if not exists auth;
create table auth.users (id uuid primary key);
create or replace function auth.uid() returns uuid
language sql stable
as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;

-- Stand-ins with the columns the function and the table read.
create table public.registration (
  id uuid primary key, user_id uuid not null, character_id bigint, corporation_id bigint,
  created_at timestamptz not null default now()
);
create table public.corp_job_access (registration_id uuid, corporation_id bigint, job text);
create table public.industry_project_need (project_id uuid, type_id bigint, primary key (project_id, type_id));
create table public.sde_blueprint_product (
  blueprint_type_id bigint, activity_id int, product_type_id bigint, product_quantity bigint
);
create table public.character_industry_job_over_time (
  job_id bigint, registration_id uuid, installer_id bigint, activity_id smallint, blueprint_type_id bigint,
  product_type_id bigint, runs integer, status text, is_current boolean default true
);
create table public.corp_industry_job_over_time (
  job_id bigint, corporation_id bigint, installer_id bigint, activity_id smallint, blueprint_type_id bigint,
  product_type_id bigint, runs integer, status text, is_current boolean default true
);

\ir ../../supabase/migrations/20261210013646_industry_project_call.sql

-- Accounts: A (two characters; directs corporation 500), B (one character, a
-- member of corporation 900), C (a stranger).
insert into auth.users values
  ('aaaaaaaa-0000-0000-0000-000000000000'), ('bbbbbbbb-0000-0000-0000-000000000000'),
  ('cccccccc-0000-0000-0000-000000000000');
insert into public.registration (id, user_id, character_id, corporation_id) values
  ('a1000000-0000-0000-0000-000000000000', 'aaaaaaaa-0000-0000-0000-000000000000', 11, 900),
  ('a2000000-0000-0000-0000-000000000000', 'aaaaaaaa-0000-0000-0000-000000000000', 12, 500),
  ('b1000000-0000-0000-0000-000000000000', 'bbbbbbbb-0000-0000-0000-000000000000', 21, 900);
insert into public.corp_job_access values ('a2000000-0000-0000-0000-000000000000', 500, 'corp-assets');
-- A proof for a corporation the character left is not an altcorp.
insert into public.corp_job_access values ('a1000000-0000-0000-0000-000000000000', 777, 'corp-assets');
insert into public.industry_project_need values ('99999999-0000-0000-0000-000000000000', 100);
insert into public.sde_blueprint_product values (1100, 1, 100, 3);

insert into public.character_industry_job_over_time
  (job_id, registration_id, installer_id, activity_id, blueprint_type_id, product_type_id, runs, status) values
  (1, 'a1000000-0000-0000-0000-000000000000', 11, 1, 1100, 100, 5, 'active'),    -- counts: 15 units
  (2, 'a1000000-0000-0000-0000-000000000000', 11, 1, 1100, 100, 5, 'delivered'), -- delivered
  (3, 'a1000000-0000-0000-0000-000000000000', 11, 3, 1100, 100, 5, 'active'),    -- research
  (4, 'a1000000-0000-0000-0000-000000000000', 11, 1, 1100, 101, 5, 'active'),    -- another type
  (5, 'b1000000-0000-0000-0000-000000000000', 21, 1, 1100, 100, 2, 'ready'),     -- B's: 6 units
  (7, 'b1000000-0000-0000-0000-000000000000', 21, 1, 1100, 100, 1, 'active');    -- also a corp job
insert into public.corp_industry_job_over_time
  (job_id, corporation_id, installer_id, activity_id, blueprint_type_id, product_type_id, runs, status) values
  (6, 500, 999, 1, 1100, 100, 4, 'paused'),  -- A's altcorp, a stranger installed it: 12 units
  (7, 900, 21, 1, 1100, 100, 1, 'active'),   -- B installed it in the large corporation: 3 units
  (8, 900, 998, 1, 1100, 100, 9, 'active'),  -- the large corporation, nobody of ours
  (9, 777, 997, 1, 1100, 100, 9, 'active');  -- the corporation A's character left

do $$
declare
  n int;
  r record;
begin
  select count(*) into n from public.industry_project_call_builds(
    array['aaaaaaaa-0000-0000-0000-000000000000', 'bbbbbbbb-0000-0000-0000-000000000000']::uuid[], array[100]::bigint[]);
  if n <> 4 then raise exception 'expected 4 build jobs, got %', n; end if;

  select * into r from public.industry_project_call_builds(
    array['aaaaaaaa-0000-0000-0000-000000000000', 'bbbbbbbb-0000-0000-0000-000000000000']::uuid[], array[100]::bigint[])
    where job_id = 1;
  if r.units <> 15 or r.installer_user_id <> 'aaaaaaaa-0000-0000-0000-000000000000' or r.director_user_ids <> '{}' then
    raise exception 'personal job is wrong: %', r;
  end if;

  select * into r from public.industry_project_call_builds(
    array['aaaaaaaa-0000-0000-0000-000000000000', 'bbbbbbbb-0000-0000-0000-000000000000']::uuid[], array[100]::bigint[])
    where job_id = 6;
  if r.units <> 12 or r.installer_user_id is not null
     or r.director_user_ids <> array['aaaaaaaa-0000-0000-0000-000000000000']::uuid[] then
    raise exception 'altcorp job is wrong: %', r;
  end if;

  select * into r from public.industry_project_call_builds(
    array['aaaaaaaa-0000-0000-0000-000000000000', 'bbbbbbbb-0000-0000-0000-000000000000']::uuid[], array[100]::bigint[])
    where job_id = 7;
  if r.units <> 3 or r.installer_user_id <> 'bbbbbbbb-0000-0000-0000-000000000000' or r.director_user_ids <> '{}' then
    raise exception 'installed corp job is wrong: %', r;
  end if;

  -- Asked for B only: B's two jobs, and not A's.
  select count(*) into n from public.industry_project_call_builds(
    array['bbbbbbbb-0000-0000-0000-000000000000']::uuid[], array[100]::bigint[]);
  if n <> 2 then raise exception 'expected 2 build jobs for B, got %', n; end if;
end $$;

-- The service role writes; an account reads and deletes its own rows only.
set local role service_role;
insert into public.industry_project_call (project_id, type_id, user_id, quantity) values
  ('99999999-0000-0000-0000-000000000000', 100, 'aaaaaaaa-0000-0000-0000-000000000000', 50),
  ('99999999-0000-0000-0000-000000000000', 100, 'bbbbbbbb-0000-0000-0000-000000000000', 29);
do $$
begin
  begin
    insert into public.industry_project_call (project_id, type_id, user_id, quantity)
    values ('99999999-0000-0000-0000-000000000000', 100, 'aaaaaaaa-0000-0000-0000-000000000000', 1);
    raise exception 'a second call of one account for one need was stored';
  exception when unique_violation then null;
  end;
end $$;
reset role;

set local role authenticated;
select set_config('test.uid', 'aaaaaaaa-0000-0000-0000-000000000000', true);
do $$
declare
  n int;
begin
  select count(*) into n from public.industry_project_call;
  if n <> 1 then raise exception 'an account reads % calls, expected its own 1', n; end if;

  begin
    insert into public.industry_project_call (project_id, type_id, user_id, quantity)
    values ('99999999-0000-0000-0000-000000000000', 100, 'aaaaaaaa-0000-0000-0000-000000000000', 5);
    raise exception 'an account inserted a call';
  exception when insufficient_privilege then null;
  end;

  begin
    update public.industry_project_call set quantity = 9999;
    raise exception 'an account updated a call';
  exception when insufficient_privilege then null;
  end;

  begin
    perform public.industry_project_call_builds(array[]::uuid[], array[]::bigint[]);
    raise exception 'an account called industry_project_call_builds';
  exception when insufficient_privilege then null;
  end;

  delete from public.industry_project_call;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'an account deleted % calls, expected its own 1', n; end if;
end $$;
reset role;

do $$
declare
  n int;
begin
  select count(*) into n from public.industry_project_call;
  if n <> 1 then raise exception 'expected the call of B to stay, got % rows', n; end if;
  -- The need goes: its calls go with it.
  delete from public.industry_project_need;
  select count(*) into n from public.industry_project_call;
  if n <> 0 then raise exception 'calls outlived their need'; end if;
end $$;

rollback;
