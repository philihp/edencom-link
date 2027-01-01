-- SQL-level coverage for the posting_wrapped migration: who can read the
-- Posting Wrapped tables at all, the owner-manage policy on wrapped_share, and
-- its audience-read policy through share_audience_matches().
--
-- The pages behind these tables hold members-only forum content, one page per
-- member, private until its owner shares it. Two things are Postgres's to
-- enforce and are checked here:
--   1. wrapped_poster and wrapped_index answer nobody but the service role.
--   2. A wrapped_share row is its owner's to write, and is visible to exactly
--      the audience it names: corp mates, alliance mates, or everyone for the
--      row that names no one. A link-only row is visible to nobody (the signed
--      link is resolved by the app).
-- Which page a share opens is the app's half (src/app/2026wrapped/gate.ts,
-- test/wrappedGate.test.ts).
--
-- Run against a THROWAWAY database from the repo root (same harness as
-- corpse_share.sql): DATABASE_URL='postgresql://…/throwaway' pnpm run test:sql
begin;

do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
do $$ begin create role service_role nologin bypassrls; exception when duplicate_object then null; end $$;

create schema if not exists auth;
create or replace function auth.uid() returns uuid
language sql stable
as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;

-- Stand-ins for the FK target and the audience helpers' inputs.
create table if not exists auth.users (
  id uuid primary key
);
create table public.registration (
  id uuid primary key,
  user_id uuid,
  corporation_id bigint
);
create table public.corporation (
  corporation_id bigint primary key,
  alliance_id bigint
);
grant select on public.registration to anon, authenticated;
grant select on public.corporation to anon, authenticated;
grant usage on schema auth to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;

create or replace function public.my_corporation_ids()
returns setof bigint
language sql
stable
as $$
  select r.corporation_id
  from public.registration r
  where r.user_id = (select auth.uid()) and r.corporation_id is not null;
$$;

create or replace function public.my_alliance_ids()
returns setof bigint
language sql
stable
as $$
  select c.alliance_id
  from public.registration r
  join public.corporation c on c.corporation_id = r.corporation_id
  where r.user_id = (select auth.uid()) and c.alliance_id is not null;
$$;

create or replace function public.share_audience_matches(
  corporation_ids bigint[], alliance_ids bigint[], secret text
)
returns boolean
language sql
stable
as $$
  select
    (secret is null and corporation_ids = '{}' and alliance_ids = '{}')
    or corporation_ids && array(select public.my_corporation_ids())
    or alliance_ids && array(select public.my_alliance_ids());
$$;

\i supabase/migrations/20270101025244_posting_wrapped.sql

-- Fixtures. Alice owns a page; bob is a corp-mate (98001, alliance 99001),
-- carol is in an alliance-mate corp, dave is unaffiliated.
insert into auth.users values
  ('a0000000-0000-0000-0000-000000000000'),
  ('b0000000-0000-0000-0000-000000000000'),
  ('c0000000-0000-0000-0000-000000000000'),
  ('d0000000-0000-0000-0000-000000000000');
insert into public.corporation values (98001, 99001), (98002, 99001), (98003, null);
insert into public.registration values
  ('00000000-0000-0000-0000-0000000000aa', 'a0000000-0000-0000-0000-000000000000', 98001),
  ('00000000-0000-0000-0000-0000000000bb', 'b0000000-0000-0000-0000-000000000000', 98001),
  ('00000000-0000-0000-0000-0000000000cc', 'c0000000-0000-0000-0000-000000000000', 98002),
  ('00000000-0000-0000-0000-0000000000dd', 'd0000000-0000-0000-0000-000000000000', 98003);

insert into public.wrapped_poster (year, slug, forum_member_id, name, place, posts, doc, owner_doc)
  values (2026, 'alice', 1001, 'Alice', 1, 12, '{}', '{}');
insert into public.wrapped_index (year, doc) values (2026, '{}');

do $$
declare
  n int;
  who text;
  t text;
begin
  -- 1. The pages themselves: nobody but the service role, not even the member
  --    whose page it is. The app reads them only after it decided who may look.
  foreach who in array array['anon', 'authenticated'] loop
    foreach t in array array['wrapped_poster', 'wrapped_index'] loop
      execute format('set local role %I', who);
      perform set_config('test.uid', 'a0000000-0000-0000-0000-000000000000', true);
      begin
        execute format('select count(*) from public.%I', t) into n;
        assert false, format('%s must not read %s, got %s rows', who, t, n);
      exception when insufficient_privilege then null;
      end;
      begin
        execute format('delete from public.%I', t);
        assert false, format('%s must not write %s', who, t);
      exception when insufficient_privilege then null;
      end;
      reset role;
    end loop;
  end loop;

  set local role service_role;
  select count(*) into n from public.wrapped_poster;
  assert n = 1, format('the service role reads the pages, got %s', n);
  select count(*) into n from public.wrapped_index;
  assert n = 1, format('the service role reads the index, got %s', n);
  reset role;

  -- Member number 0 is the archive's guests and deleted members: never a page.
  begin
    insert into public.wrapped_poster (year, slug, forum_member_id, name, place, posts, doc, owner_doc)
      values (2026, 'guest', 0, 'Guest', 2, 10, '{}', '{}');
    assert false, 'member number 0 must not get a page';
  exception when check_violation then null;
  end;

  -- One page per member and year.
  begin
    insert into public.wrapped_poster (year, slug, forum_member_id, name, place, posts, doc, owner_doc)
      values (2026, 'alice-again', 1001, 'Alice', 2, 12, '{}', '{}');
    assert false, 'a member must not get two pages in one year';
  exception when unique_violation then null;
  end;

  -- 2. Nobody sees a share while the owner has not shared: no row at all.
  set local role authenticated;
  perform set_config('test.uid', 'b0000000-0000-0000-0000-000000000000', true);
  select count(*) into n from public.wrapped_share;
  assert n = 0, format('an unshared page has no row to find, got %s', n);

  -- Alice shares with her own corporation.
  perform set_config('test.uid', 'a0000000-0000-0000-0000-000000000000', true);
  insert into public.wrapped_share (user_id, year, corporation_ids)
    values ('a0000000-0000-0000-0000-000000000000', 2026, '{98001}');

  -- An outsider cannot mint a share on someone else's behalf...
  perform set_config('test.uid', 'd0000000-0000-0000-0000-000000000000', true);
  begin
    insert into public.wrapped_share (user_id, year) values ('a0000000-0000-0000-0000-000000000000', 2027);
    assert false, 'an outsider must not be able to share another account''s page';
  exception when insufficient_privilege then null;
  end;

  -- ...nor widen or revoke one. RLS makes the row invisible to the write
  -- rather than raising: what matters is that it survives unchanged.
  update public.wrapped_share set corporation_ids = '{}' where user_id = 'a0000000-0000-0000-0000-000000000000';
  get diagnostics n = row_count;
  assert n = 0, 'an outsider cannot make another account''s share public';
  delete from public.wrapped_share where user_id = 'a0000000-0000-0000-0000-000000000000';
  get diagnostics n = row_count;
  assert n = 0, 'an outsider cannot revoke another account''s share';

  -- Audience: the row names corp 98001, so the corp-mate reads it; the
  -- alliance-mate in another corp and the unaffiliated caller do not.
  perform set_config('test.uid', 'b0000000-0000-0000-0000-000000000000', true);
  select count(*) into n from public.wrapped_share;
  assert n = 1, format('a corp-mate reads the share aimed at them, got %s', n);

  perform set_config('test.uid', 'c0000000-0000-0000-0000-000000000000', true);
  select count(*) into n from public.wrapped_share;
  assert n = 0, format('a corp share does not reach the rest of the alliance, got %s', n);

  perform set_config('test.uid', 'd0000000-0000-0000-0000-000000000000', true);
  select count(*) into n from public.wrapped_share;
  assert n = 0, format('an outsider reads nothing, got %s', n);

  -- A signed-out visitor reads nothing of a corp share.
  reset role;
  set local role anon;
  perform set_config('test.uid', '', true);
  select count(*) into n from public.wrapped_share;
  assert n = 0, format('anon reads nothing of a corp share, got %s', n);
  reset role;
  set local role authenticated;

  -- An alliance share reaches the alliance-mate in the other corporation.
  perform set_config('test.uid', 'a0000000-0000-0000-0000-000000000000', true);
  update public.wrapped_share
    set corporation_ids = '{}', alliance_ids = '{99001}'
    where user_id = 'a0000000-0000-0000-0000-000000000000';

  perform set_config('test.uid', 'c0000000-0000-0000-0000-000000000000', true);
  select count(*) into n from public.wrapped_share;
  assert n = 1, format('an alliance-mate reads an alliance share, got %s', n);

  perform set_config('test.uid', 'd0000000-0000-0000-0000-000000000000', true);
  select count(*) into n from public.wrapped_share;
  assert n = 0, format('an outsider reads nothing of an alliance share, got %s', n);

  -- A link-only row (secret set, audience empty) matches NOBODY under RLS —
  -- the token is invisible to the database, so the app layer resolves it.
  perform set_config('test.uid', 'a0000000-0000-0000-0000-000000000000', true);
  update public.wrapped_share
    set alliance_ids = '{}', secret = 'deadbeef'
    where user_id = 'a0000000-0000-0000-0000-000000000000';

  perform set_config('test.uid', 'c0000000-0000-0000-0000-000000000000', true);
  select count(*) into n from public.wrapped_share;
  assert n = 0, format('a link-only share matches nobody under RLS, got %s', n);

  -- The owner still reads and manages their own row throughout.
  perform set_config('test.uid', 'a0000000-0000-0000-0000-000000000000', true);
  select count(*) into n from public.wrapped_share;
  assert n = 1, format('the owner reads their own share, got %s', n);

  -- Fully public: the row that names no one is visible to everyone, signed in
  -- or not.
  update public.wrapped_share set secret = null where user_id = 'a0000000-0000-0000-0000-000000000000';
  perform set_config('test.uid', 'd0000000-0000-0000-0000-000000000000', true);
  select count(*) into n from public.wrapped_share;
  assert n = 1, format('a public share is visible to any member, got %s', n);
  reset role;
  set local role anon;
  perform set_config('test.uid', '', true);
  select count(*) into n from public.wrapped_share;
  assert n = 1, format('a public share is visible to anon, got %s', n);
  reset role;
  set local role authenticated;

  -- One row per account and year; a second year is its own row.
  perform set_config('test.uid', 'a0000000-0000-0000-0000-000000000000', true);
  begin
    insert into public.wrapped_share (user_id, year) values ('a0000000-0000-0000-0000-000000000000', 2026);
    assert false, 'one share row per account and year';
  exception when unique_violation then null;
  end;

  -- Stopping the share takes the row away, and with it everyone's access.
  delete from public.wrapped_share where user_id = 'a0000000-0000-0000-0000-000000000000';
  perform set_config('test.uid', 'b0000000-0000-0000-0000-000000000000', true);
  select count(*) into n from public.wrapped_share;
  assert n = 0, format('a revoked share is gone for its audience, got %s', n);

  reset role;
end $$;

rollback;
