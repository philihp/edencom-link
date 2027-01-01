-- SQL-level coverage for asset_folder_lines()
-- (supabase/migrations/20270101215300_asset_folder_lines.sql): the asset
-- browser's per-folder value lines — each item directly in a parent with every
-- type in its subtree, the item itself included.
--
-- Run against a THROWAWAY database from the repo root, like the other suites:
--
--   DATABASE_URL='postgresql://…/throwaway' pnpm run test:sql
--
-- Stand-in tables carry only the columns the function reads. Everything rolls
-- back.
begin;

create table public.character_asset (item_id bigint, type_id bigint, location_id bigint, quantity bigint, is_singleton boolean);
create table public.character_asset_version (item_id bigint, type_id bigint, location_id bigint, quantity bigint, is_singleton boolean, is_current boolean);
create table public.corp_asset (item_id bigint, type_id bigint, location_id bigint, quantity bigint, is_singleton boolean);
create table public.corp_asset_version (item_id bigint, type_id bigint, location_id bigint, quantity bigint, is_singleton boolean, is_current boolean);

--   60003760 (station)
--   ├── 100 Rifter (singleton)
--   │   ├── 101 Damage Control (fitted)
--   │   ├── 103 Tritanium ×1000
--   │   └── 104 Station Container
--   │       └── 105 Tritanium ×500
--   ├── 110 Tritanium ×250
--   └── 400 Office (corp)
--       └── 402 Tritanium ×700
-- The view holds every current item: a root with its place, the rest with
-- their parent.
insert into public.character_asset values
  (100, 587, 60003760, null, true),
  (101, 2046, 100, null, true),
  (103, 34, 100, 1000, false),
  (104, 3465, 100, -1, true),
  (105, 34, 104, 500, false),
  (110, 34, 60003760, 250, false);
insert into public.character_asset_version values
  (100, 587, null, null, true, true),
  (101, 2046, 100, null, true, true),
  (103, 34, 100, 1000, false, true),
  (104, 3465, 100, -1, true, true),
  (105, 34, 104, 500, false, true),
  -- a closed version is history, never walked
  (106, 34, 104, 9999, false, false),
  (110, 34, null, 250, false, true);
insert into public.corp_asset values (400, 27, 60003760, null, true), (402, 34, 400, 700, false);
insert into public.corp_asset_version values
  (400, 27, null, null, true, true),
  (402, 34, 400, 700, false, true);

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated;
  end if;
end $$;

\i supabase/migrations/20270101215300_asset_folder_lines.sql

do $$
declare
  q bigint;
  n int;
begin
  select quantity into q from public.asset_folder_lines(60003760) where item_id = 100 and type_id = 587;
  assert q = 1, 'the folder item itself is one of its lines';

  select quantity into q from public.asset_folder_lines(60003760) where item_id = 100 and type_id = 34;
  assert q = 1500, 'the walk reaches into nested containers and skips closed rows';

  select quantity into q from public.asset_folder_lines(60003760) where item_id = 100 and type_id = 3465;
  assert q = 1, 'a singleton counts as one whatever quantity ESI reports';

  select quantity into q from public.asset_folder_lines(60003760) where item_id = 110;
  assert q = 250, 'a loose stack is its own only line';

  select quantity into q from public.asset_folder_lines(60003760) where item_id = 400 and type_id = 34;
  assert q = 700, 'the corp hangar is walked in the same call';

  select sum(items) into q from public.asset_folder_lines(60003760) where item_id = 100;
  assert q = 5, 'items counts the asset rows of the subtree, the folder item included';

  select count(distinct item_id) into n from public.asset_folder_lines(60003760);
  assert n = 3, 'one set of lines per item directly in the parent';

  select count(distinct item_id) into n from public.asset_folder_lines(100);
  assert n = 3, 'a container is a folder too: one set of lines per item in it';

  select quantity into q from public.asset_folder_lines(100) where item_id = 104 and type_id = 34;
  assert q = 500, 'inside a container, each child carries its own subtree';

  raise notice 'asset_folder_lines: all checks passed';
end $$;

rollback;
