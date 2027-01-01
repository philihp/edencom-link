-- SQL-level coverage for the corp-assets stream
-- (supabase/migrations/20261230230433_corp_asset_stage.sql, docs/corp-assets-stream.md):
-- corp_asset_reconcile() over the pages that the job staged.
--
--   * an unchanged item gets no write; a changed one closes and opens; a new one
--     opens; one that the listing lacks closes; all on the clock of the run;
--   * an item listed on two pages counts once, and the later one wins;
--   * an item of another corporation or of a character closes there;
--   * a run with fewer staged rows than the job sent is refused and changes
--     nothing, so a lost page never closes an item;
--   * two runs never mix: a reconcile reads and deletes only its own rows, and
--     the ones that a dead run left more than a day ago;
--   * the changes in the answer are only those the reassembly step can use;
--   * anon and authenticated reach neither the table nor the function.
--
-- Run against a THROWAWAY database from the repo root (it creates stand-in
-- tables named after the real ones): DATABASE_URL='postgresql://…/throwaway'
-- pnpm run test:sql. Everything runs in one transaction and rolls back.
begin;

do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
do $$ begin create role service_role nologin; exception when duplicate_object then null; end $$;
-- As on Supabase: the service role passes RLS (rolled back with the rest).
alter role service_role bypassrls;

-- What Supabase hands every new table and function: the migration must take
-- it back.
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

-- Stand-ins with the columns that the claim and the reconcile touch.
create table public.character_asset_version (
  id bigint generated always as identity primary key,
  item_id bigint not null,
  registration_id uuid not null,
  type_id bigint not null,
  location_id bigint,
  location_flag text,
  location_type text,
  quantity bigint,
  is_singleton boolean,
  is_blueprint_copy boolean,
  is_current boolean not null default true,
  valid_from timestamptz not null default now(),
  valid_until timestamptz not null default now(),
  name text
);
create unique index on public.character_asset_version (item_id) where is_current;
create table public.character_asset_location (
  asset_id bigint primary key references public.character_asset_version (id) on delete cascade,
  registration_id uuid not null,
  location_id bigint not null,
  location_flag text,
  location_type text
);
create table public.corp_asset_version (
  id bigint generated always as identity primary key,
  item_id bigint not null,
  corporation_id bigint not null,
  type_id bigint not null,
  location_id bigint,
  location_flag text,
  location_type text,
  quantity bigint,
  is_singleton boolean,
  is_blueprint_copy boolean,
  is_current boolean not null default true,
  valid_from timestamptz not null default now(),
  valid_until timestamptz not null default now()
);
create unique index on public.corp_asset_version (item_id) where is_current;
create table public.corp_asset_location (
  asset_id bigint primary key references public.corp_asset_version (id) on delete cascade,
  corporation_id bigint not null,
  location_id bigint not null,
  location_flag text,
  location_type text
);
-- The three branches of the real view, with the last two as one.
create view public.corp_asset_over_time with (security_invoker = on) as
  select v.id, v.item_id, v.corporation_id, v.type_id,
         case when v.location_id is null then l.location_id   when p.id is not null then v.location_id   end as location_id,
         case when v.location_id is null then l.location_flag when p.id is not null then v.location_flag end as location_flag,
         case when v.location_id is null then l.location_type when p.id is not null then v.location_type end as location_type,
         v.quantity, v.is_singleton, v.is_blueprint_copy, v.is_current, v.valid_from, v.valid_until
    from public.corp_asset_version v
    left join public.corp_asset_location l on l.asset_id = v.id
    left join public.corp_asset_version p on p.item_id = v.location_id and p.is_current;
create table public.item_memory (item_id bigint primary key, type_id bigint not null);
create table public.item_memory_pack (type_id bigint not null, stack_item_id bigint, resolved_at timestamptz);

\ir ../../supabase/migrations/20261101065555_asset_claim_cross_hangar.sql
\ir ../../supabase/migrations/20261230230433_corp_asset_stage.sql

-- One listing as the job stages it: rows of (item, type, location, flag, quantity,
-- singleton), numbered in order from `p_seq`.
create function pg_temp.stage(p_run uuid, p_seq integer, p_rows jsonb) returns void language sql as $$
  insert into public.corp_asset_stage
    (run_id, seq, item_id, type_id, location_id, location_flag, location_type, quantity, is_singleton, is_blueprint_copy)
  select p_run, p_seq + o - 1, (r->>0)::bigint, (r->>1)::bigint, (r->>2)::bigint, r->>3, 'item',
         (r->>4)::bigint, (r->>5)::boolean, false
    from jsonb_array_elements(p_rows) with ordinality x(r, o)
$$;

set local role service_role;

-- ── The first run ───────────────────────────────────────────────────────────
-- Corp 98001: Office 1 at a station, with a hull 2, its module 3 (listed before
-- the hull), and a stack 4.
select pg_temp.stage('00000000-0000-0000-0000-000000000001', 0,
  '[[1,27,60003760,"OfficeFolder",1,true],[3,2873,2,"HiSlot0",1,true],[2,587,1,"CorpSAG1",1,true],[4,34,1,"CorpSAG1",100,false]]');
create temp table first_run as
  select public.corp_asset_reconcile('00000000-0000-0000-0000-000000000001', 98001, 4, '2026-12-01T00:00:00Z')::jsonb as answer;

do $$
declare
  v_answer jsonb := (select answer from first_run);
begin
  assert v_answer = '{"unchanged":0,"opened":4,"closed":0,"changes":{"vanished":[],"debuts":[],"changed":[]}}',
    format('the first run should open all four and name no debut: %s', v_answer);
  assert (select location_id from public.corp_asset_version where item_id = 3 and is_current) = 2,
    'a module listed before its hull should link to it';
  assert (select location_id from public.corp_asset_over_time where item_id = 1 and is_current) = 60003760,
    'the office should keep its place';
  assert (select count(*) from public.corp_asset_stage) = 0, 'the staged rows should be gone';
end $$;

-- ── Unchanged, changed, new, vanished, seen twice, taken over ───────────────
reset role;
insert into public.corp_asset_version (item_id, corporation_id, type_id, quantity, is_singleton)
  values (5, 98002, 35, 1, false), (9, 98002, 36, 1, false);
insert into public.character_asset_version (item_id, registration_id, type_id, quantity, is_singleton)
  values (6, '00000000-0000-0000-0000-0000000000aa', 37, 1, false);
create temp table before_run as select id, item_id, xmin::text as x from public.corp_asset_version;
grant select on before_run to service_role;
set local role service_role;

-- The hull 2 left and its module stays, now in the hangar; the stack 4 is listed
-- twice with two quantities; 5 comes from corp 98002 and 6 from a character. A
-- second run of the same corporation is in progress, and a dead run left a row.
select pg_temp.stage('00000000-0000-0000-0000-000000000002', 0, '[[1,27,60003760,"OfficeFolder",1,true],[4,34,1,"CorpSAG1",90,false]]');
select pg_temp.stage('00000000-0000-0000-0000-000000000002', 2,
  '[[3,2873,1,"CorpSAG1",1,true],[5,35,1,"CorpSAG2",1,false],[6,37,1,"CorpSAG2",1,false],[4,34,1,"CorpSAG1",80,false]]');
select pg_temp.stage('00000000-0000-0000-0000-000000000003', 0, '[[7,34,1,"CorpSAG1",1,false]]');
select pg_temp.stage('00000000-0000-0000-0000-000000000004', 0, '[[8,34,1,"CorpSAG1",1,false]]');
update public.corp_asset_stage set staged_at = now() - interval '25 hours' where run_id = '00000000-0000-0000-0000-000000000004';

-- A page is lost: the job sent 7 rows and the table holds 6.
do $$
begin
  perform public.corp_asset_reconcile('00000000-0000-0000-0000-000000000002', 98001, 7, '2026-12-02T00:00:00Z');
  raise exception 'a run with a lost page was accepted' using errcode = 'P0099';
exception
  when sqlstate 'P0001' then
    assert not exists (select 1 from public.corp_asset_version where valid_until = '2026-12-02T00:00:00Z'),
      'a refused run changed a row';
end $$;

create temp table second_run as
  select public.corp_asset_reconcile('00000000-0000-0000-0000-000000000002', 98001, 6, '2026-12-02T00:00:00Z')::jsonb as answer;

do $$
declare
  v_answer jsonb := (select answer from second_run);
  v_now timestamptz := '2026-12-02T00:00:00Z';
begin
  assert v_answer - 'changes' = '{"unchanged":1,"opened":4,"closed":3}', format('counts: %s', v_answer);
  assert (select v.xmin::text = b.x from public.corp_asset_version v join before_run b using (id) where v.item_id = 1),
    'the unchanged office got a write';
  assert (select array_agg(quantity order by id) from public.corp_asset_version where item_id = 4) = '{100,80}',
    'the later of two sightings should win, as one version';
  assert (select count(*) from public.corp_asset_version where item_id in (2, 3, 4, 5) and not is_current and valid_until = v_now) = 4,
    'each close should carry the clock of the run';
  assert not exists (select 1 from public.corp_asset_version where item_id = 2 and is_current), 'the vanished hull is still open';
  assert (select array_agg(corporation_id) from public.corp_asset_version where item_id = 5 and is_current) = '{98001}',
    'the item of the other corporation has two holders';
  assert (select valid_until = v_now and not is_current from public.character_asset_version where item_id = 6),
    'the item of the character is still open there';
  assert (select is_current from public.corp_asset_version where item_id = 9), 'an item of another corporation was closed';
  assert (select array_agg(item_id) from public.corp_asset_stage) = '{7}',
    'only the rows of the run in progress should stay';
end $$;

-- ── The changes for the reassembly step ─────────────────────────────────────
-- Hull 10 (type 587) has a memory and goes into the stack 11; a pending pack
-- names the stack 12 (type 591), which becomes a hull. The tritanium stack 4
-- changes too, and is of no use to the step.
reset role;
insert into public.item_memory values (10, 587);
insert into public.item_memory_pack values (591, 12, null), (600, null, now());
insert into public.corp_asset_version (item_id, corporation_id, type_id, location_id, location_flag, location_type, quantity, is_singleton, is_blueprint_copy)
  values (10, 98001, 587, 1, 'CorpSAG1', 'item', null, true, false), (12, 98001, 591, 1, 'CorpSAG1', 'item', 1, false, null);
set local role service_role;

select pg_temp.stage('00000000-0000-0000-0000-000000000005', 0,
  '[[1,27,60003760,"OfficeFolder",1,true],[3,2873,1,"CorpSAG1",1,true],[5,35,1,"CorpSAG2",1,false],[6,37,1,"CorpSAG2",1,false],
    [4,34,1,"CorpSAG1",70,false],[11,587,1,"CorpSAG1",1,false],[12,591,1,"CorpSAG1",1,true],[13,600,1,"CorpSAG1",1,false]]');
do $$
declare
  v_changes jsonb := public.corp_asset_reconcile('00000000-0000-0000-0000-000000000005', 98001, 8, '2026-12-03T00:00:00Z')::jsonb->'changes';
begin
  assert v_changes->'vanished' = '[{"itemId":10,"typeId":587,"locationId":1,"quantity":1,"isSingleton":true}]',
    format('vanished: %s', v_changes->'vanished');
  assert v_changes->'debuts' = '[{"itemId":11,"typeId":587,"locationId":1,"quantity":1,"isSingleton":false}]',
    format('debuts: %s', v_changes->'debuts');
  assert v_changes->'changed' =
    '[{"itemId":12,"typeId":591,"locationId":1,"quantity":1,"isSingleton":true,"previousQuantity":1,"previousSingleton":false}]',
    format('changed: %s', v_changes->'changed');
end $$;

-- ── An empty listing closes the hangar, as an empty answer always did ───────
do $$
begin
  assert (public.corp_asset_reconcile('00000000-0000-0000-0000-000000000006', 98001, 0, '2026-12-04T00:00:00Z')->>'closed')::int = 8;
  assert not exists (select 1 from public.corp_asset_version where corporation_id = 98001 and is_current);
end $$;

-- ── Who may reach it ────────────────────────────────────────────────────────
reset role;
do $$
declare
  v_role text;
begin
  assert (select relrowsecurity and relpersistence = 'u' from pg_class where oid = 'public.corp_asset_stage'::regclass),
    'the staging table should be unlogged with RLS on';
  assert not exists (select 1 from pg_policy where polrelid = 'public.corp_asset_stage'::regclass), 'a policy opens the staging table';
  foreach v_role in array array['anon', 'authenticated'] loop
    assert not has_table_privilege(v_role, 'public.corp_asset_stage', 'select, insert, update, delete, truncate'),
      format('%s can reach the staging table', v_role);
    assert not has_function_privilege(v_role, 'public.corp_asset_reconcile(uuid, bigint, integer, timestamptz)', 'execute'),
      format('%s can call the reconcile', v_role);
  end loop;
  assert has_function_privilege('service_role', 'public.corp_asset_reconcile(uuid, bigint, integer, timestamptz)', 'execute');
end $$;

rollback;
