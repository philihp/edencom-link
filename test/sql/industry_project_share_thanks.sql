-- SQL-level coverage for the sharing of an industry project and its
-- thank-you mail ledger (docs/industry-project/design.md sections 6 and 8):
--
--   * a new project is PUBLIC BY DEFAULT: the trigger writes the share row
--     that names no one, under the owner's own rights;
--   * that row is read by every account and by a visitor who is not signed
--     in, and written by the owner only;
--   * the owner narrows the audience to a corporation: then only an account
--     with a character in it reads the row; "stop sharing" removes the row;
--   * the thanks ledger holds one row for each mail of a pilot for a
--     project, numbered, each with its own request id; one number is not
--     written twice; the owner reads it, no account writes it, and a
--     stranger reads nothing;
--   * deleting a project takes its share row and its ledger with it.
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

-- Stand-ins for what the policies read. my_corporation_ids() and
-- my_alliance_ids() answer from a setting, in place of the registrations.
create or replace function public.my_corporation_ids() returns setof bigint
language sql stable
as $$ select unnest(coalesce(nullif(current_setting('test.corps', true), ''), '{}')::bigint[]) $$;
create or replace function public.my_alliance_ids() returns setof bigint
language sql stable
as $$ select null::bigint where false $$;

-- Verbatim from schema.sql.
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
grant execute on function public.share_audience_matches(bigint[], bigint[], text) to anon, authenticated;
grant execute on function public.my_corporation_ids(), public.my_alliance_ids() to anon, authenticated;

-- The project, with the columns the policies read and the owner policy.
create table public.industry_project (
  id                 uuid    primary key,
  user_id            uuid    not null,
  thank_contributors boolean not null default true
);
alter table public.industry_project enable row level security;
create policy "Users manage own industry projects"
  on public.industry_project for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.industry_project to authenticated;

create table public.mail_send_log (
  id bigint generated always as identity primary key
);

-- The tables and the trigger under test, verbatim from migration
-- 20261207180632.

-- ── industry_project_share ────────────────────────────────────────────────
-- Who can open a project that is not theirs (docs/industry-project/design.md
-- section 8). One row per project, the Revision 3 audience shape of
-- bpo_share: corporation_ids / alliance_ids / secret; the row that names no
-- one is fully public; no row is the owner only.
--
-- A project is PUBLIC BY DEFAULT (the owner's rule, 2026-12-07): the trigger
-- below gives each new project the row that names no one, so the bare
-- /industry/project/<id> link opens for a visitor who is not signed in. The
-- owner changes the audience, or stops the sharing, in the share dialog.
--
-- The project tables keep their owner-only policies. The page reads a shared
-- project on the service role, for the one project, after the share ladder
-- (src/app/shareLadder.ts) says how the visitor got in.
create table public.industry_project_share (
  id              uuid primary key default gen_random_uuid(),
  project_id      uuid not null unique references public.industry_project(id) on delete cascade,
  corporation_ids bigint[] not null default '{}',
  alliance_ids    bigint[] not null default '{}',
  secret          text,
  created_at      timestamptz not null default now()
);

alter table public.industry_project_share enable row level security;

create policy "Users manage shares of own industry projects"
  on public.industry_project_share
  for all
  to authenticated
  using (
    exists (
      select 1 from public.industry_project p
      where p.id = industry_project_share.project_id
        and p.user_id = (select auth.uid())
    )
  )
  with check (
    exists (
      select 1 from public.industry_project p
      where p.id = industry_project_share.project_id
        and p.user_id = (select auth.uid())
    )
  );

-- The audience policy that every Revision 3 share table has: the page asks
-- this table, as the viewer, if a share is aimed at them. A link-only row
-- matches nobody here; the page resolves a signed link and the fully public
-- row through the service role.
create policy "Audience reads industry project shares aimed at them"
  on public.industry_project_share
  for select
  to anon, authenticated
  using (public.share_audience_matches(corporation_ids, alliance_ids, secret));

grant select                         on public.industry_project_share to anon;
grant select, insert, update, delete on public.industry_project_share to authenticated;
grant all                            on public.industry_project_share to service_role;

-- Public by default. Invoker rights: the insert is the owner's own, under the
-- policy above (the new project row is there when an AFTER trigger runs).
create or replace function public.industry_project_share_default()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  insert into public.industry_project_share (project_id) values (new.id);
  return new;
end;
$$;

create trigger industry_project_share_default
  after insert on public.industry_project
  for each row execute function public.industry_project_share_default();

-- ── industry_project_thanks ───────────────────────────────────────────────
-- Who got the thank-you EVE mail of a project (design section 6, "Thank-you
-- mail"): one row per project and pilot, so no pilot gets the mail twice and
-- a later run can find everyone who has none. The row is written BEFORE the
-- mail is queued; request_id is the use-once id of the mail in mail_send_log,
-- so a run that stopped between the two is finished by the next run with the
-- same id and never sends a second mail. queued_at says the mail is in
-- mail_send_log; mail_log_id points at it (null again if that row goes with
-- its sender's registration).
--
-- character_id is the EVE id of the pilot. units is what the pilot had
-- delivered to the project when the mail was written.
--
-- The owner of the project reads its rows. Only the service role writes
-- (src/app/industry/project/sendThanks.ts).
create table public.industry_project_thanks (
  project_id   uuid    not null references public.industry_project(id) on delete cascade,
  character_id bigint  not null,
  mail_number  integer not null default 1 check (mail_number > 0),
  name         text    not null,
  units        bigint  not null check (units > 0),
  reward       numeric not null default 0 check (reward >= 0),
  lines        jsonb   not null default '[]'::jsonb,
  request_id   uuid    not null default gen_random_uuid(),
  mail_log_id  bigint references public.mail_send_log(id) on delete set null,
  queued_at    timestamptz,
  created_at   timestamptz not null default now(),
  primary key (project_id, character_id, mail_number)
);

alter table public.industry_project_thanks enable row level security;

create policy "Users read thanks of own industry projects"
  on public.industry_project_thanks
  for select
  to authenticated
  using (
    exists (
      select 1 from public.industry_project p
      where p.id = industry_project_thanks.project_id
        and p.user_id = (select auth.uid())
    )
  );

grant select on public.industry_project_thanks to authenticated;
grant all    on public.industry_project_thanks to service_role;

-- alice (a…) owns the project; bob (b…) is a stranger.
set local role authenticated;
select set_config('test.uid', 'a0000000-0000-0000-0000-000000000000', true);
insert into public.industry_project (id, user_id)
values ('00000000-0000-0000-0000-0000000000a1', 'a0000000-0000-0000-0000-000000000000');

-- Public by default: the trigger wrote the row that names no one.
do $$
declare r record;
begin
  select * into r from public.industry_project_share where project_id = '00000000-0000-0000-0000-0000000000a1';
  if not found then raise exception 'a new project has no share row'; end if;
  if r.secret is not null or r.corporation_ids <> '{}' or r.alliance_ids <> '{}' then
    raise exception 'the share row of a new project is not public';
  end if;
end $$;

-- A stranger reads the public row, and cannot change or remove it.
do $$
declare n int;
begin
  perform set_config('test.uid', 'b0000000-0000-0000-0000-000000000000', true);
  select count(*) into n from public.industry_project_share;
  if n <> 1 then raise exception 'bob reads % public share rows, expected 1', n; end if;
  update public.industry_project_share set corporation_ids = '{1}';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'bob changed the share of alice''s project'; end if;
  delete from public.industry_project_share;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'bob removed the share of alice''s project'; end if;
end $$;

-- A stranger cannot share a project that is not theirs.
do $$
begin
  perform set_config('test.uid', 'b0000000-0000-0000-0000-000000000000', true);
  delete from public.industry_project_share;
  insert into public.industry_project_share (project_id) values ('00000000-0000-0000-0000-0000000000a1');
  raise exception 'bob wrote a share row for alice''s project';
exception
  when insufficient_privilege then null;
  when unique_violation then null;
end $$;

-- A visitor who is not signed in reads the public row.
reset role;
set local role anon;
select set_config('test.uid', '', true);
do $$
declare n int;
begin
  select count(*) into n from public.industry_project_share;
  if n <> 1 then raise exception 'a signed-out visitor reads % public share rows, expected 1', n; end if;
end $$;
reset role;

-- The owner narrows the audience to corporation 98000001.
set local role authenticated;
select set_config('test.uid', 'a0000000-0000-0000-0000-000000000000', true);
update public.industry_project_share set corporation_ids = '{98000001}'
where project_id = '00000000-0000-0000-0000-0000000000a1';
do $$
declare n int;
begin
  select count(*) into n from public.industry_project_share;
  if n <> 1 then raise exception 'the owner reads % rows of the own share, expected 1', n; end if;

  perform set_config('test.uid', 'b0000000-0000-0000-0000-000000000000', true);
  select count(*) into n from public.industry_project_share;
  if n <> 0 then raise exception 'bob, in no corporation, reads % narrowed share rows', n; end if;

  perform set_config('test.corps', '{98000001}', true);
  select count(*) into n from public.industry_project_share;
  if n <> 1 then raise exception 'bob, in the corporation, reads % narrowed share rows, expected 1', n; end if;
  perform set_config('test.corps', '', true);
end $$;

-- "Stop sharing": the owner removes the row, and nobody else reads the
-- project's share.
do $$
declare n int;
begin
  perform set_config('test.uid', 'a0000000-0000-0000-0000-000000000000', true);
  delete from public.industry_project_share where project_id = '00000000-0000-0000-0000-0000000000a1';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'the owner removed % share rows, expected 1', n; end if;
  -- And shares it again, public.
  insert into public.industry_project_share (project_id) values ('00000000-0000-0000-0000-0000000000a1');
end $$;
reset role;

-- ── The thanks ledger ──────────────────────────────────────────────────────
-- The service role writes one row for each mail: the first mail of a pilot
-- for a project is number 1.
insert into public.industry_project_thanks (project_id, character_id, name, units)
values ('00000000-0000-0000-0000-0000000000a1', 2110000001, 'Pilot One', 22),
       ('00000000-0000-0000-0000-0000000000a1', 2110000002, 'Pilot Two', 3);
do $$
declare n int;
begin
  select count(distinct request_id) into n from public.industry_project_thanks;
  if n <> 2 then raise exception 'the two rows have % request ids, expected 2', n; end if;
end $$;
-- A second row for the same mail of one pilot is refused: two runs at one
-- time cannot write the same mail twice.
do $$
begin
  insert into public.industry_project_thanks (project_id, character_id, name, units)
  values ('00000000-0000-0000-0000-0000000000a1', 2110000001, 'Pilot One', 30);
  raise exception 'one mail of a pilot got a second thanks row';
exception when unique_violation then
  null;
end $$;
-- The next mail of the pilot is the next number, with what it covers.
insert into public.industry_project_thanks (project_id, character_id, mail_number, name, units, reward, lines)
values ('00000000-0000-0000-0000-0000000000a1', 2110000001, 2, 'Pilot One', 30, 2082600,
        '[{"type_id": 3810, "units": 30, "reward": 2082600}]');
do $$
declare n int;
begin
  select count(distinct request_id) into n from public.industry_project_thanks where character_id = 2110000001;
  if n <> 2 then raise exception 'the two mails of a pilot have % request ids, expected 2', n; end if;
end $$;

set local role authenticated;
do $$
declare n int;
begin
  perform set_config('test.uid', 'a0000000-0000-0000-0000-000000000000', true);
  select count(*) into n from public.industry_project_thanks;
  if n <> 3 then raise exception 'the owner reads % thanks rows, expected 3', n; end if;

  perform set_config('test.uid', 'b0000000-0000-0000-0000-000000000000', true);
  select count(*) into n from public.industry_project_thanks;
  if n <> 0 then raise exception 'bob reads % thanks rows of alice''s project', n; end if;
end $$;
-- No account writes the ledger, the owner included.
do $$
begin
  perform set_config('test.uid', 'a0000000-0000-0000-0000-000000000000', true);
  insert into public.industry_project_thanks (project_id, character_id, name, units)
  values ('00000000-0000-0000-0000-0000000000a1', 2110000003, 'Pilot Three', 1);
  raise exception 'an account wrote a thanks row';
exception when insufficient_privilege then
  null;
end $$;
do $$
begin
  perform set_config('test.uid', 'a0000000-0000-0000-0000-000000000000', true);
  delete from public.industry_project_thanks;
  raise exception 'an account removed thanks rows';
exception when insufficient_privilege then
  null;
end $$;
reset role;

-- Deleting the project takes its share row and its ledger with it.
do $$
declare n int;
begin
  delete from public.industry_project where id = '00000000-0000-0000-0000-0000000000a1';
  select count(*) into n from public.industry_project_share;
  if n <> 0 then raise exception '% share rows are left after the project was deleted', n; end if;
  select count(*) into n from public.industry_project_thanks;
  if n <> 0 then raise exception '% thanks rows are left after the project was deleted', n; end if;
end $$;

select 'industry_project_share_thanks: ok' as result;

rollback;
