-- SQL-level coverage for the slim market price tables and their copy
-- (migration 20261213173030, docs/market-prices/compression.md): each version of
-- market_price_over_time that began before the cutoff goes into
-- market_price_version one time, with the market and the strategy as codes.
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

-- Stand-in for the table the copy reads, in the real table's shape.
create table public.market_price_over_time (
  type_id bigint not null,
  valid_from timestamptz not null default now(),
  valid_until timestamptz not null default now(),
  buy_max numeric,
  sell_min numeric,
  market text not null,
  strategy text,
  is_current boolean not null default true
);

insert into public.market_price_over_time (type_id, market, strategy, valid_from, valid_until, buy_max, sell_min, is_current) values
  -- Slice 0 of 2 (even type ids).
  (34, 'jita',   'orders',          '2026-09-01T08:03:00Z', '2026-09-01T20:03:00Z', 4.00, 4.20, false),
  (34, 'jita',   'orders',          '2026-09-01T20:03:00Z', '2026-09-02T09:03:00Z', 4.01, 4.20, false),
  (34, 'jita',   'orders',          '2026-09-02T09:03:00Z', '2026-09-03T00:00:00Z', 4.02, 4.20, true),
  (34, 'C-J6MT', 'orders_universe', '2026-09-01T08:03:05Z', '2026-09-03T00:00:00Z', 3.50, 5.00, true),
  -- A strategy the code table does not know.
  (36, 'jita',   'something_new',   '2026-09-02T10:03:00Z', '2026-09-03T00:00:00Z', 1.00, 2.00, true),
  -- Slice 1 of 2 (odd type ids): an empty bid, and a market the table does not know.
  (35, 'jita',   'ccp',             '2026-09-01T23:59:59Z', '2026-09-03T00:00:00Z', null, 12.5, true),
  (35, 'amarr',  'orders',          '2026-09-02T10:03:10Z', '2026-09-03T00:00:00Z', 4.10, 4.30, true),
  -- Began after the cutoff (the hourly job goes on while the copy runs).
  (34, 'jita',   'orders',          now(),                  now(),                  4.03, 4.20, false),
  (35, 'jita',   'ccp',             now() - interval '30 minutes', now(),           null, 12.6, false);

\i supabase/migrations/20261213173030_market_price_slim.sql

do $$
declare
  answer json;
  n integer;
  v record;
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

  -- ── The first slice: its rows and no others, and the plan is fixed.
  answer := public.market_price_backfill_copy_slice(0, 2);
  if (answer ->> 'copied')::boolean is not true or (answer ->> 'versions')::int <> 5 or (answer ->> 'slices')::int <> 2 then
    raise exception 'expected 5 versions copied for slice 0 of 2, got %', answer;
  end if;
  select count(*) into n from public.market_price_version;
  if n <> 5 then
    raise exception 'expected 5 rows in market_price_version, found %', n;
  end if;
  if (select cutoff from public.market_price_backfill) <> date_trunc('hour', now()) - interval '1 hour' then
    raise exception 'the cutoff must be the start of the hour before the first call';
  end if;

  -- The market and the strategy became codes; prices and times are untouched.
  select * into v from public.market_price_version where market_id = 2 and type_id = 34;
  if v.valid_from <> '2026-09-01T08:03:05Z' or v.strategy <> 2 or v.buy_max <> 3.50 or v.sell_min <> 5.00 then
    raise exception 'the C-J6MT row did not copy as written: %', v;
  end if;
  select count(*) into n from public.market_price_version where market_id = 1 and type_id = 34;
  if n <> 3 then
    raise exception 'expected the 3 Jita versions of type 34 that began before the cutoff, found %', n;
  end if;
  select strategy into v from public.market_price_version where type_id = 36;
  if v.strategy is not null then
    raise exception 'an unknown strategy must copy as null, got %', v.strategy;
  end if;

  -- ── The same slice again copies nothing.
  answer := public.market_price_backfill_copy_slice(0, 2);
  if (answer ->> 'copied')::boolean is not false or (answer ->> 'versions')::int <> 5 then
    raise exception 'a second run of a slice must be a no-op that reports the first count, got %', answer;
  end if;
  select count(*) into n from public.market_price_version;
  if n <> 5 then
    raise exception 'a second run of a slice added rows: %', n;
  end if;

  -- ── The plan of the first call stands: a later call cannot change the
  -- number of slices, and a slice outside the plan is refused.
  answer := public.market_price_backfill_copy_slice(1, 64);
  if (answer ->> 'slices')::int <> 2 or (answer ->> 'versions')::int <> 2 then
    raise exception 'slice 1 must follow the plan of the first call (2 slices, 2 versions), got %', answer;
  end if;
  begin
    perform public.market_price_backfill_copy_slice(2, 2);
    raise exception 'a slice outside the plan was copied';
  exception when sqlstate '22023' then null;
  end;

  -- An empty bid stays null; a market that was not in the table got the next
  -- id at the first slice (found through its open row), so its row copies.
  select * into v from public.market_price_version where market_id = 1 and type_id = 35;
  if v.valid_from <> '2026-09-01T23:59:59Z' or v.strategy <> 3 or v.buy_max is not null or v.sell_min <> 12.5 then
    raise exception 'the one-sided row did not copy as written: %', v;
  end if;
  select m.id into n from public.market_price_market m where m.name = 'amarr';
  if n is distinct from 3 then
    raise exception 'a market with open rows must get the next id (3), got %', n;
  end if;
  select count(*) into n from public.market_price_version where market_id = 3;
  if n <> 1 then
    raise exception 'the row of the new market did not copy (found %)', n;
  end if;

  -- ── Every version that began before the cutoff is there exactly once, and
  -- none that began after it.
  select count(*) into n from public.market_price_version;
  if n <> 7 then
    raise exception 'expected 7 versions in all, found %', n;
  end if;
  select count(*) into n from (
    select market_id, type_id, valid_from from public.market_price_version group by 1, 2, 3 having count(*) > 1
  ) d;
  if n <> 0 then
    raise exception 'a version was copied twice';
  end if;
  select count(*) into n from public.market_price_version
   where valid_from >= (select cutoff from public.market_price_backfill);
  if n <> 0 then
    raise exception 'a version that began after the cutoff was copied';
  end if;

  -- ── The old table is not changed.
  select count(*) into n from public.market_price_over_time;
  if n <> 9 then
    raise exception 'the copy changed market_price_over_time (% rows)', n;
  end if;

  -- ── Only the service role runs the copy; everyone reads the tables.
  if has_function_privilege('authenticated', 'public.market_price_backfill_copy_slice(integer, integer)', 'execute')
     or has_function_privilege('anon', 'public.market_price_backfill_copy_slice(integer, integer)', 'execute') then
    raise exception 'the copy must be service-role only';
  end if;
  if not has_table_privilege('anon', 'public.market_price_version', 'select')
     or has_table_privilege('anon', 'public.market_price_version', 'insert')
     or has_table_privilege('authenticated', 'public.market_price_backfill_slice', 'select') then
    raise exception 'the grants on the slim tables are not as designed';
  end if;
end $$;

rollback;
