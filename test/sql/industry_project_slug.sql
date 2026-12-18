-- SQL-level coverage for the slugs of an industry project
-- (supabase/migrations/20261217230521_industry_project_slug_history.sql):
--
--   * the slugs a project already had are kept, and a slug set on the
--     project is recorded among its slugs;
--   * industry_project_slug_add() makes the new slug canonical, keeps the old
--     ones, and past 5 pushes off the least recently used (then the oldest),
--     one for one, so a project with more than 5 keeps its count;
--   * a slug of another project, old or canonical, is refused (23505);
--   * taking off the canonical slug makes the newest other one canonical;
--   * an account sees and changes only the slugs of its own projects.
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
grant usage on schema auth to authenticated;

-- A stand-in with the columns the functions read and write, and the owner
-- policy of the real table less its corporation check.
create table public.industry_project (
  id uuid primary key, user_id uuid not null, slug text,
  updated_at timestamptz not null default now()
);
create unique index industry_project_slug_idx on public.industry_project (slug);
alter table public.industry_project enable row level security;
create policy own on public.industry_project for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.industry_project to authenticated;

insert into auth.users values ('aaaaaaaa-0000-0000-0000-000000000000'), ('bbbbbbbb-0000-0000-0000-000000000000');
-- A's project P with a slug before the migration; B's project Q.
insert into public.industry_project (id, user_id, slug, updated_at) values
  ('11111111-0000-0000-0000-000000000000', 'aaaaaaaa-0000-0000-0000-000000000000', 'first', now() - interval '9 days'),
  ('22222222-0000-0000-0000-000000000000', 'bbbbbbbb-0000-0000-0000-000000000000', null, now());

\ir ../../supabase/migrations/20261217230521_industry_project_slug_history.sql

create function pg_temp.slugs(p uuid) returns text
language sql as $$
  select coalesce(string_agg(slug, ',' order by last_used_at desc, created_at desc), '')
  from public.industry_project_slug where project_id = p
$$;
create function pg_temp.canonical(p uuid) returns text
language sql as $$ select slug from public.industry_project where id = p $$;

do $$ begin
  assert pg_temp.slugs('11111111-0000-0000-0000-000000000000') = 'first', 'the old slug is kept';
end $$;

-- The service role sets a slug on Q by hand: it is recorded.
update public.industry_project set slug = 'q-one' where id = '22222222-0000-0000-0000-000000000000';
do $$ begin
  assert pg_temp.slugs('22222222-0000-0000-0000-000000000000') = 'q-one', 'a slug set by hand is recorded';
end $$;

set local role authenticated;
select set_config('test.uid', 'aaaaaaaa-0000-0000-0000-000000000000', true);

-- Each add is canonical, and the old ones stay. The stamps are moved by hand
-- (as the service role does) so the order is fixed.
select public.industry_project_slug_add('11111111-0000-0000-0000-000000000000', 'second');
do $$ begin
  assert pg_temp.canonical('11111111-0000-0000-0000-000000000000') = 'second', 'the new slug is canonical';
  assert pg_temp.slugs('11111111-0000-0000-0000-000000000000') = 'second,first', 'the old slug stays';
end $$;
select public.industry_project_slug_add('11111111-0000-0000-0000-000000000000', 'third');
select public.industry_project_slug_add('11111111-0000-0000-0000-000000000000', 'fourth');
select public.industry_project_slug_add('11111111-0000-0000-0000-000000000000', 'fifth');

reset role;
-- 'first' was used an hour ago; 'second' is the least recently used.
update public.industry_project_slug set created_at = now() - interval '9 days', last_used_at = now() - interval '1 hour' where slug = 'first';
update public.industry_project_slug set created_at = now() - interval '5 days', last_used_at = now() - interval '5 days' where slug = 'second';
update public.industry_project_slug set created_at = now() - interval '4 days', last_used_at = now() - interval '4 days' where slug = 'third';
update public.industry_project_slug set created_at = now() - interval '3 days', last_used_at = now() - interval '3 days' where slug = 'fourth';
update public.industry_project_slug set created_at = now() - interval '2 days', last_used_at = now() - interval '2 days' where slug = 'fifth';
set local role authenticated;

do $$ begin
  assert pg_temp.slugs('11111111-0000-0000-0000-000000000000') = 'first,fifth,fourth,third,second', 'used first, then newest';
  assert public.industry_project_slug_add('11111111-0000-0000-0000-000000000000', 'sixth') = 'second',
    'the 6th pushes off the least recently used';
  assert pg_temp.slugs('11111111-0000-0000-0000-000000000000') = 'sixth,first,fifth,fourth,third', '5 slugs are left';
  assert pg_temp.canonical('11111111-0000-0000-0000-000000000000') = 'sixth', 'the 6th is canonical';
end $$;

-- A slug the project has: canonical again, used now, nothing pushed off.
-- (One transaction has one now(): 'sixth' is moved a minute back first.)
reset role;
update public.industry_project_slug set created_at = now() - interval '1 minute', last_used_at = now() - interval '1 minute' where slug = 'sixth';
set local role authenticated;
do $$ begin
  assert public.industry_project_slug_add('11111111-0000-0000-0000-000000000000', 'third') is null, 'nothing pushed off';
  assert pg_temp.canonical('11111111-0000-0000-0000-000000000000') = 'third', 'an old slug is canonical again';
  assert pg_temp.slugs('11111111-0000-0000-0000-000000000000') = 'third,sixth,first,fifth,fourth', 'and used now';
end $$;

-- More than 5, added by the service role: an add pushes off one, not down to 5.
reset role;
insert into public.industry_project_slug (slug, project_id, created_at, last_used_at)
select 'extra-' || n, '11111111-0000-0000-0000-000000000000', now() - interval '30 days', now() - interval '30 days' - n * interval '1 minute'
from generate_series(1, 5) n;
set local role authenticated;
do $$ begin
  assert public.industry_project_slug_add('11111111-0000-0000-0000-000000000000', 'seventh') = 'extra-5', 'the least recently used of 10';
  assert (select count(*) from public.industry_project_slug where project_id = '11111111-0000-0000-0000-000000000000') = 10, 'one for one';
end $$;

-- A slug of another project, old or canonical, is refused.
do $$ begin
  begin
    perform public.industry_project_slug_add('11111111-0000-0000-0000-000000000000', 'q-one');
    assert false, 'the slug of another project is refused';
  exception when unique_violation then null;
  end;
end $$;
select set_config('test.uid', 'bbbbbbbb-0000-0000-0000-000000000000', true);
do $$ begin
  begin
    perform public.industry_project_slug_add('22222222-0000-0000-0000-000000000000', 'first');
    assert false, 'an old slug of another project is refused';
  exception when unique_violation then null;
  end;
  begin
    update public.industry_project set slug = 'fifth' where id = '22222222-0000-0000-0000-000000000000';
    assert false, 'a slug set on the row is refused too';
  exception when unique_violation then null;
  end;
  -- B sees none of A's slugs, and cannot add to A's project.
  assert (select count(*) from public.industry_project_slug) = 1, 'B sees only its own slug';
  begin
    perform public.industry_project_slug_add('11111111-0000-0000-0000-000000000000', 'mine-now');
    assert false, 'not the caller''s project';
  exception when no_data_found then null;
  end;
  delete from public.industry_project_slug where slug = 'first';
end $$;

select set_config('test.uid', 'aaaaaaaa-0000-0000-0000-000000000000', true);
do $$ begin
  assert exists (select 1 from public.industry_project_slug where slug = 'first'), 'B deletes nothing of A';
  -- Taking off the canonical slug: the newest other one is canonical.
  delete from public.industry_project_slug where slug = 'seventh';
  assert pg_temp.canonical('11111111-0000-0000-0000-000000000000') = 'sixth', 'the newest other slug is canonical';
  -- A plain old slug: the canonical one does not move.
  delete from public.industry_project_slug where slug = 'first';
  assert pg_temp.canonical('11111111-0000-0000-0000-000000000000') = 'sixth', 'canonical stays';
end $$;

-- A deleted project takes its slugs with it.
reset role;
delete from public.industry_project where id = '11111111-0000-0000-0000-000000000000';
do $$ begin
  assert not exists (select 1 from public.industry_project_slug where project_id = '11111111-0000-0000-0000-000000000000'), 'cascade';
end $$;

rollback;
