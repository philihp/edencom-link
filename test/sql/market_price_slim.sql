-- SQL-level coverage for the slim market price tables and the statements of
-- their load (migration 20261213173030, docs/market-prices/compression.md):
-- each row of the export file goes into market_price_version one time, with
-- the strategy as a code, and a second send of a chunk changes nothing.
--
-- Run against a THROWAWAY database from the repo root:
--
--   DATABASE_URL='postgresql://…/throwaway' pnpm run test:sql
--
-- Everything runs inside one transaction and rolls back.
begin;

do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
do $$ begin create role service_role nologin; exception when duplicate_object then null; end $$;

\i supabase/migrations/20261213173030_market_price_slim.sql

-- A chunk of the export file, in the table that
-- src/jobs/marketPriceArchivePlan.js makes for it (LOAD_STAGE_SQL).
create temp table market_price_load (market_id smallint not null, type_id bigint not null,
  valid_from timestamptz not null, market text not null, strategy text, buy_max numeric,
  sell_min numeric, valid_until timestamptz, is_current boolean);

insert into market_price_load values
  (1, 34, '2026-09-01T08:03:00Z', 'jita',   'orders',          4.00, 4.20, '2026-09-01T20:03:00Z', false),
  (1, 34, '2026-09-01T20:03:00Z', 'jita',   'orders',          4.01, 4.20, '2026-09-02T09:03:00Z', false),
  (1, 34, '2026-09-02T09:03:00Z', 'jita',   'orders',          4.02, 4.20, '2026-09-03T00:00:00Z', true),
  -- An empty bid.
  (1, 35, '2026-09-01T23:59:59Z', 'jita',   'ccp',             null, 12.5, '2026-09-03T00:00:00Z', true),
  -- A strategy the code table does not know.
  (1, 36, '2026-09-02T10:03:00Z', 'jita',   'something_new',   1.00, 2.00, '2026-09-03T00:00:00Z', true),
  (2, 34, '2026-09-01T08:03:05Z', 'C-J6MT', 'orders_universe', 3.50, 5.00, '2026-09-03T00:00:00Z', true);

do $$
declare
  n integer;
  v record;
  -- LOAD_INSERT_SQL of src/jobs/marketPriceArchivePlan.js, word for word.
  load_insert constant text :=
    'insert into public.market_price_version (valid_from, type_id, market_id, strategy, buy_max, sell_min) '
    'select l.valid_from, l.type_id::integer, '
    '(select m.id from public.market_price_market m where m.name = l.market and m.id = l.market_id), '
    'public.market_price_strategy_code(l.strategy), l.buy_max, l.sell_min '
    'from market_price_load l order by 3, 2, 1 '
    'on conflict do nothing';
begin
  -- ── The codes round-trip, and an unknown name is null, never a wrong code.
  if public.market_price_strategy_name(public.market_price_strategy_code('orders')) <> 'orders'
     or public.market_price_strategy_name(public.market_price_strategy_code('orders_universe')) <> 'orders_universe'
     or public.market_price_strategy_name(public.market_price_strategy_code('ccp')) <> 'ccp' then
    raise exception 'a strategy name did not survive its code';
  end if;
  if public.market_price_strategy_code('something_new') is not null
     or public.market_price_strategy_code(null) is not null
     or public.market_price_strategy_name(0::smallint) is not null then
    raise exception 'an unknown strategy, a null and the end mark must have no name or code';
  end if;

  -- ── The switch kept the open row of Tritanium at Jita: the load leaves it.
  insert into public.market_price_version (valid_from, type_id, market_id, strategy, buy_max, sell_min)
  values ('2026-09-02T09:03:00Z', 34, 1, 1, 4.02, 4.20);

  -- ── A chunk goes in: 6 rows, 1 of them there already.
  execute load_insert;
  get diagnostics n = row_count;
  if n <> 5 then
    raise exception 'the chunk added % versions, not 5', n;
  end if;

  -- ── The same chunk again adds nothing.
  execute load_insert;
  get diagnostics n = row_count;
  if n <> 0 then
    raise exception 'a second send of the chunk added % versions', n;
  end if;
  select count(*) into n from public.market_price_version;
  if n <> 6 then
    raise exception 'market_price_version has % rows, not 6', n;
  end if;

  -- ── The columns arrive as designed.
  select * into v from public.market_price_version where market_id = 2 and type_id = 34;
  if v.strategy <> 2 or v.buy_max <> 3.50 or v.sell_min <> 5.00 or v.valid_from <> '2026-09-01T08:03:05Z' then
    raise exception 'the C-J6MT version is not as exported: %', v;
  end if;
  select * into v from public.market_price_version where market_id = 1 and type_id = 35;
  if v.strategy <> 3 or v.buy_max is not null or v.sell_min <> 12.5 then
    raise exception 'the empty bid did not stay empty: %', v;
  end if;
  select * into v from public.market_price_version where market_id = 1 and type_id = 36;
  if v.strategy is not null then
    raise exception 'an unknown strategy got the code %', v.strategy;
  end if;

  -- ── A row whose market id is not the id of its market stops the chunk.
  truncate market_price_load;
  insert into market_price_load values
    (2, 40, '2026-09-01T08:03:00Z', 'jita', 'orders', 1, 2, '2026-09-03T00:00:00Z', true);
  begin
    execute load_insert;
    raise exception 'a row with the wrong market id went in';
  exception when not_null_violation then null;
  end;

  -- ── The record of the export is one row, and takes only a whole SHA-256.
  insert into public.market_price_export (cutoff, versions, sha256) values (now(), 6, repeat('a', 64));
  begin
    insert into public.market_price_export (cutoff, versions, sha256) values (now(), 6, repeat('b', 64));
    raise exception 'a second export row went in';
  exception when unique_violation then null;
  end;
  begin
    update public.market_price_export set sha256 = 'abc';
    raise exception 'a short hash went in';
  exception when check_violation then null;
  end;

  -- ── Everyone reads the price tables; the export record is the service role's.
  if not has_table_privilege('anon', 'public.market_price_version', 'select')
     or has_table_privilege('anon', 'public.market_price_version', 'insert')
     or has_table_privilege('authenticated', 'public.market_price_export', 'select')
     or not has_table_privilege('service_role', 'public.market_price_export', 'insert') then
    raise exception 'the grants on the slim tables are not as designed';
  end if;
end $$;

rollback;
