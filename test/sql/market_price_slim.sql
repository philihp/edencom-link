-- SQL-level coverage for the slim market price tables (migration
-- 20261213173030, docs/market-prices/compression.md): the copy of
-- market_price_over_time, the readers on the new tables, and the hourly write
-- market_price_apply(). test/sql/market_price_at.sql and asset_value_day.sql
-- run their own probes through the same migration.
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

-- Stand-in for the table the migration copies, in the real table's shape.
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
grant all on public.market_price_over_time to service_role;

insert into public.market_price_over_time (type_id, market, strategy, valid_from, valid_until, buy_max, sell_min, is_current) values
  -- Tritanium at Jita: three versions, the last one open.
  (34, 'jita',   'orders',          '2026-09-01T08:03:00Z', '2026-09-01T20:03:00Z', 4.00, 4.20, false),
  (34, 'jita',   'orders',          '2026-09-01T20:03:00Z', '2026-09-02T09:03:00Z', 4.01, 4.20, false),
  (34, 'jita',   'orders',          '2026-09-02T09:03:00Z', '2026-09-03T00:03:00Z', 4.02, 4.20, true),
  (34, 'C-J6MT', 'orders_universe', '2026-09-01T08:03:05Z', '2026-09-03T00:03:05Z', 3.50, 5.00, true),
  -- An empty bid.
  (35, 'jita',   'ccp',             '2026-09-01T23:59:59Z', '2026-09-03T00:03:00Z', null, 12.5, true),
  -- A type the feed stopped pricing on the 2nd: no open row.
  (36, 'jita',   'orders',          '2026-09-01T10:03:00Z', '2026-09-02T00:03:00Z', 1.00, 2.00, false),
  -- A market that the migration does not seed.
  (37, 'amarr',  'orders',          '2026-09-02T10:03:10Z', '2026-09-03T00:03:10Z', 4.10, 4.30, true);

-- The two asset value functions read tables that this test does not make.
set local check_function_bodies = off;
\i supabase/migrations/20261213173030_market_price_slim.sql

do $$
declare
  n integer;
  v record;
  answer json;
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

  -- ── The copy: each version one time, the open rows, one end mark.
  select count(*) into n from public.market_price_version where strategy is distinct from 0;
  if n <> 7 then raise exception '% versions copied, not 7', n; end if;
  select count(*) into n from public.market_price_current;
  if n <> 4 then raise exception '% open rows, not 4', n; end if;
  if (select id from public.market_price_market where name = 'amarr') <> 3 then
    raise exception 'the new market did not get the next id';
  end if;
  select * into v from public.market_price_version where strategy = 0;
  if v.market_id <> 1 or v.type_id <> 36 or v.valid_from <> '2026-09-02T00:03:00Z' or v.buy_max is not null then
    raise exception 'the end mark of the type that left the feed is not as designed: %', v;
  end if;
  if (select confirmed_at from public.market_price_market where name = 'jita') <> '2026-09-03T00:03:00Z' then
    raise exception 'confirmed_at is not the last touch of the open rows';
  end if;
  select count(*) into n from public.market_price_over_time;
  if n <> 7 then raise exception 'the migration changed market_price_over_time (% rows)', n; end if;

  -- ── The view has the columns and the values it always had.
  select * into v from public.market_price where market = 'jita' and type_id = 34;
  if v.buy_max <> 4.02 or v.sell_min <> 4.20 or v.strategy <> 'orders'
     or v.valid_from <> '2026-09-02T09:03:00Z' or v.valid_until <> '2026-09-03T00:03:00Z' then
    raise exception 'market_price is not the open row: %', v;
  end if;
  select count(*) into n from public.market_price where market = 'jita';
  if n <> 2 then raise exception 'market_price has % Jita rows, not 2', n; end if;

  -- ── The live snapshot.
  answer := public.market_price_snapshot('jita');
  if json_array_length(answer) <> 2
     or (answer->0->>'type_id')::int <> 34 or (answer->0->>'buy_max')::numeric <> 4.02
     or answer->0->>'strategy' <> 'orders'
     or (answer->0->>'since')::timestamptz <> '2026-09-02T09:03:00Z'
     or (answer->0->>'updated')::timestamptz <> '2026-09-03T00:03:00Z'
     or (answer->1->>'type_id')::int <> 35 or answer->1->>'buy_max' is not null then
    raise exception 'the live snapshot is wrong: %', answer;
  end if;

  -- ── A past snapshot: the version in effect then, and a type only while the
  -- feed priced it.
  answer := public.market_price_snapshot('jita', '2026-09-01T12:00:00Z');
  if json_array_length(answer) <> 2
     or (answer->0->>'type_id')::int <> 34 or (answer->0->>'buy_max')::numeric <> 4.00
     or (answer->0->>'updated')::timestamptz <> '2026-09-01T20:03:00Z'
     or (answer->1->>'type_id')::int <> 36 or (answer->1->>'sell_min')::numeric <> 2.00
     or (answer->1->>'updated')::timestamptz <> '2026-09-02T00:03:00Z' then
    raise exception 'the snapshot of the 1st is wrong: %', answer;
  end if;
  answer := public.market_price_snapshot('jita', '2026-09-02T12:00:00Z');
  if json_array_length(answer) <> 2
     or (answer->0->>'buy_max')::numeric <> 4.02
     or (answer->0->>'updated')::timestamptz <> '2026-09-03T00:03:00Z'
     or (answer->1->>'type_id')::int <> 35 then
    raise exception 'the snapshot of the 2nd is wrong (type 36 had left the feed): %', answer;
  end if;
  if public.market_price_snapshot('nowhere')::text <> '[]'
     or public.market_price_snapshot('nowhere', now())::text <> '[]' then
    raise exception 'an unknown market must answer an empty list';
  end if;

  -- ── The Sheets read of a past moment: only the types asked for.
  answer := public.market_price_history('jita', array[34, 36, 999], '2026-09-02T12:00:00Z');
  if json_array_length(answer) <> 1
     or (answer->0->>'type_id')::int <> 34 or (answer->0->>'buy_max')::numeric <> 4.02
     or answer->0->>'strategy' <> 'orders'
     or (answer->0->>'valid_from')::timestamptz <> '2026-09-02T09:03:00Z'
     or (answer->0->>'valid_until')::timestamptz <> '2026-09-03T00:03:00Z' then
    raise exception 'market_price_history is wrong: %', answer;
  end if;

  -- ── market_price_at never answers with an end mark: the last real price.
  answer := public.market_price_at('jita', '[{"type_id": 36, "as_of": "2026-09-02T12:00:00Z"},
                                             {"type_id": 34, "as_of": "2026-08-01T00:00:00Z"}]');
  if (answer->0->>'type_id')::int <> 34 or (answer->0->>'buy_max')::numeric <> 4.00 or (answer->0->>'exact')::boolean
     or (answer->1->>'type_id')::int <> 36 or (answer->1->>'buy_max')::numeric <> 1.00
     or not (answer->1->>'exact')::boolean then
    raise exception 'market_price_at is wrong: %', answer;
  end if;

  -- ── The hourly write: one price moved, one type left, the others untouched.
  answer := public.market_price_apply(
    'jita',
    '[{"type_id": 34, "buy_max": 4.5, "sell_min": 4.6, "strategy": "orders_universe", "market": "jita"}]',
    array[35],
    '2026-09-03T01:03:00Z'
  );
  if (answer->>'opened')::int <> 1 or (answer->>'gone')::int <> 1 then
    raise exception 'market_price_apply answered %', answer;
  end if;
  select * into v from public.market_price where market = 'jita';
  if v.type_id <> 34 or v.buy_max <> 4.5 or v.strategy <> 'orders_universe'
     or v.valid_from <> '2026-09-03T01:03:00Z' or v.valid_until <> '2026-09-03T01:03:00Z' then
    raise exception 'the open row after the write is wrong: %', v;
  end if;
  select count(*) into n from public.market_price_version where market_id = 1 and valid_from = '2026-09-03T01:03:00Z';
  if n <> 2 then raise exception 'the write added % versions, not 2', n; end if;
  if (select strategy from public.market_price_version where market_id = 1 and type_id = 35 order by valid_from desc limit 1) <> 0 then
    raise exception 'the type that left the feed has no end mark';
  end if;
  if (select count(*) from public.market_price where market = 'C-J6MT') <> 1
     or (select confirmed_at from public.market_price_market where name = 'C-J6MT') <> '2026-09-03T00:03:05Z' then
    raise exception 'a write to one market changed another';
  end if;

  -- A run with no change writes only the stamp.
  select count(*) into n from public.market_price_version;
  perform public.market_price_apply('jita', '[]', '{}', '2026-09-03T02:03:00Z');
  if (select count(*) from public.market_price_version) <> n
     or (select valid_until from public.market_price where market = 'jita' and type_id = 34) <> '2026-09-03T02:03:00Z' then
    raise exception 'a run with no change must write the stamp and nothing more';
  end if;

  -- A type that comes back opens again, and a new market gets the next id.
  perform public.market_price_apply('jita', '[{"type_id": 35, "buy_max": null, "sell_min": 13, "strategy": "ccp"}]', null, '2026-09-03T03:03:00Z');
  if (select sell_min from public.market_price where market = 'jita' and type_id = 35) <> 13 then
    raise exception 'a type that came back did not open again';
  end if;
  perform public.market_price_apply('dodixie', '[{"type_id": 34, "buy_max": 4, "sell_min": 5, "strategy": "orders"}]', null);
  if (select id from public.market_price_market where name = 'dodixie') <> 4 then
    raise exception 'a new market did not get the next id';
  end if;

  -- ── Only the service role writes, and nobody writes the old table.
  if has_function_privilege('authenticated', 'public.market_price_apply(text, jsonb, integer[], timestamptz)', 'execute')
     or has_function_privilege('anon', 'public.market_price_apply(text, jsonb, integer[], timestamptz)', 'execute')
     or not has_function_privilege('service_role', 'public.market_price_apply(text, jsonb, integer[], timestamptz)', 'execute') then
    raise exception 'market_price_apply must be service-role only';
  end if;
  if not has_table_privilege('anon', 'public.market_price_version', 'select')
     or has_table_privilege('anon', 'public.market_price_version', 'insert')
     or not has_table_privilege('anon', 'public.market_price', 'select')
     or has_table_privilege('service_role', 'public.market_price_over_time', 'insert')
     or has_table_privilege('service_role', 'public.market_price_over_time', 'update') then
    raise exception 'the grants are not as designed';
  end if;
end $$;

rollback;
