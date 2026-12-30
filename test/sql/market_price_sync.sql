-- SQL-level coverage for market_price_sync() (migration
-- 20261230230116, docs/market-prices/README.md): the comparison of a feed
-- with the open rows, which the market-prices job did in memory before.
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

-- Stand-in for the table that the slim migration copies, in its real shape.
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

insert into public.market_price_over_time (type_id, market, strategy, valid_from, valid_until, buy_max, sell_min) values
  (34, 'jita',   'orders', '2026-09-01T08:03:00Z', '2026-09-03T00:03:00Z', 4.00, 4.20),
  (35, 'jita',   'ccp',    '2026-09-01T08:03:00Z', '2026-09-03T00:03:00Z', null, 12.5),
  (36, 'jita',   'orders', '2026-09-01T08:03:00Z', '2026-09-03T00:03:00Z', 1.00, 2.00),
  (37, 'jita',   null,     '2026-09-01T08:03:00Z', '2026-09-03T00:03:00Z', 7.00, 8.00),
  (34, 'C-J6MT', 'orders', '2026-09-01T08:03:05Z', '2026-09-03T00:03:05Z', 3.50, 5.00);

-- The two asset value functions read tables that this test does not make.
set local check_function_bodies = off;
\i supabase/migrations/20261213173030_market_price_slim.sql
\i supabase/migrations/20261230230116_market_price_sync.sql

do $$
declare
  n integer;
  v record;
  answer json;
  same constant jsonb := '[{"type_id": 34, "buy_max": 4.00, "sell_min": 4.20, "strategy": "orders"},
                           {"type_id": 35, "buy_max": null, "sell_min": 12.5, "strategy": "ccp"},
                           {"type_id": 36, "buy_max": 1, "sell_min": 2, "strategy": "orders"},
                           {"type_id": 37, "buy_max": 7, "sell_min": 8, "strategy": null}]';
begin
  -- ── A run with no change writes only the stamp. An empty side of the book,
  -- and a type with no strategy, are equal to themselves.
  select count(*) into n from public.market_price_version;
  answer := public.market_price_sync('jita', same, '2026-09-03T01:03:00Z');
  if answer::jsonb <> '{"types": 4, "opened": 0, "gone": 0, "stale": false}' then
    raise exception 'a run with no change answered %', answer;
  end if;
  if (select count(*) from public.market_price_version) <> n
     or exists (select 1 from public.market_price where market = 'jita'
                 and (valid_from <> '2026-09-01T08:03:00Z' or valid_until <> '2026-09-03T01:03:00Z')) then
    raise exception 'a run with no change must write the stamp and nothing more';
  end if;

  -- ── A strategy with no code is stored as null, so it is not a change when
  -- the row is null already. A difference below a hundredth is not one either.
  answer := public.market_price_sync('jita',
    jsonb_set(jsonb_set(same, '{3,strategy}', '"something_new"'), '{0,buy_max}', '4.0000000001'), '2026-09-03T02:03:00Z');
  if (answer->>'opened')::int <> 0 or (answer->>'gone')::int <> 0 then
    raise exception 'an unknown strategy or a drift below a hundredth opened a version: %', answer;
  end if;

  -- ── One of each: 34 moved, 35 changed only its strategy, 36 left the feed,
  -- 37 stands, 38 is new.
  answer := public.market_price_sync('jita',
    '[{"type_id": 34, "buy_max": 4.01, "sell_min": 4.20, "strategy": "orders"},
      {"type_id": 35, "buy_max": null, "sell_min": 12.5, "strategy": "orders_universe"},
      {"type_id": 37, "buy_max": 7, "sell_min": 8, "strategy": null},
      {"type_id": 38, "buy_max": 9, "sell_min": null, "strategy": "orders"}]', '2026-09-03T03:03:00Z');
  if answer::jsonb <> '{"types": 4, "opened": 3, "gone": 1, "stale": false}' then
    raise exception 'the run with one of each answered %', answer;
  end if;
  if (select array_agg(type_id order by type_id) from public.market_price where market = 'jita') <> array[34, 35, 37, 38]
     or (select array_agg(type_id order by type_id) from public.market_price
          where market = 'jita' and valid_from = '2026-09-03T03:03:00Z') <> array[34, 35, 38] then
    raise exception 'the open rows after the run are wrong';
  end if;
  if (select array_agg(array[type_id, strategy::integer] order by type_id) from public.market_price_version
       where market_id = 1 and valid_from = '2026-09-03T03:03:00Z')
     <> array[array[34, 1], array[35, 2], array[36, 0], array[38, 1]] then
    raise exception 'the versions of the run are wrong';
  end if;
  select * into v from public.market_price where market = 'jita' and type_id = 34;
  if v.buy_max <> 4.01 or v.sell_min <> 4.20 or v.strategy <> 'orders' then
    raise exception 'the open row of the moved price is wrong: %', v;
  end if;

  -- ── An empty side of the book is not a price of zero.
  answer := public.market_price_sync('jita',
    '[{"type_id": 34, "buy_max": 4.01, "sell_min": 4.20, "strategy": "orders"},
      {"type_id": 35, "buy_max": 0, "sell_min": 12.5, "strategy": "orders_universe"},
      {"type_id": 37, "buy_max": 7, "sell_min": 8, "strategy": null},
      {"type_id": 38, "buy_max": 9, "sell_min": null, "strategy": "orders"}]', '2026-09-03T04:03:00Z');
  if (answer->>'opened')::int <> 1 or (answer->>'gone')::int <> 0 then
    raise exception 'null to 0 must be a change: %', answer;
  end if;

  -- ── A type that comes back opens again. The last entry of a repeated type
  -- wins, whichever of them is the open price.
  answer := public.market_price_sync('jita', same || '[{"type_id": 38, "buy_max": 9, "sell_min": null, "strategy": "orders"},
                                                       {"type_id": 38, "buy_max": 10, "sell_min": null, "strategy": "orders"}]',
                                     '2026-09-03T05:03:00Z');
  if (answer->>'types')::int <> 5 or (answer->>'opened')::int <> 4
     or (select buy_max from public.market_price where market = 'jita' and type_id = 38) <> 10
     or (select sell_min from public.market_price where market = 'jita' and type_id = 36) <> 2 then
    raise exception 'a type that came back, or a repeated type, is wrong: %', answer;
  end if;

  -- ── An older feed that gets the lock after a newer one writes nothing, and
  -- neither does the same run again.
  select count(*) into n from public.market_price_version;
  answer := public.market_price_sync('jita', '[{"type_id": 34, "buy_max": 1, "sell_min": 1, "strategy": "orders"}]', '2026-09-03T05:02:59Z');
  if not (answer->>'stale')::boolean
     or not (public.market_price_sync('jita', same, '2026-09-03T05:03:00Z')->>'stale')::boolean
     or (select count(*) from public.market_price_version) <> n
     or (select confirmed_at from public.market_price_market where name = 'jita') <> '2026-09-03T05:03:00Z'
     or (select count(*) from public.market_price where market = 'jita') <> 5 then
    raise exception 'an older feed changed a newer one: %', answer;
  end if;

  -- ── No prices is a fault of the caller, not a mass delisting.
  for v in select * from (values ('[]'::jsonb), (null), ('null'), ('{}')) as t(prices) loop
    begin
      perform public.market_price_sync('jita', v.prices, '2026-09-03T06:03:00Z');
      raise exception 'market_price_sync accepted %', v.prices using errcode = 'P0002';
    exception when invalid_parameter_value then null;
    end;
  end loop;
  if (select count(*) from public.market_price where market = 'jita') <> 5 then
    raise exception 'a refused call closed a type';
  end if;

  -- ── The job of the old deployment works between the two, on the same rows.
  perform public.market_price_apply('jita', '[{"type_id": 34, "buy_max": 5, "sell_min": 6, "strategy": "orders"}]', array[38], '2026-09-03T07:03:00Z');
  answer := public.market_price_sync('jita', jsonb_set(jsonb_set(same, '{0,buy_max}', '5'), '{0,sell_min}', '6'), '2026-09-03T08:03:00Z');
  if (answer->>'opened')::int <> 0 or (answer->>'gone')::int <> 0 then
    raise exception 'market_price_sync does not agree with market_price_apply: %', answer;
  end if;

  -- ── Another market keeps its rows, and a new market gets the next id.
  select * into v from public.market_price where market = 'C-J6MT';
  if v.type_id <> 34 or v.buy_max <> 3.5 or v.valid_until <> '2026-09-03T00:03:05Z' then
    raise exception 'a write to one market changed another: %', v;
  end if;
  perform public.market_price_sync('dodixie', '[{"type_id": 34, "buy_max": 4, "sell_min": 5, "strategy": "orders"}]');
  if (select id from public.market_price_market where name = 'dodixie') <> 3
     or (select count(*) from public.market_price where market = 'dodixie') <> 1 then
    raise exception 'a new market did not get the next id and its row';
  end if;

  -- ── Only the service role writes.
  if has_function_privilege('authenticated', 'public.market_price_sync(text, jsonb, timestamptz)', 'execute')
     or has_function_privilege('anon', 'public.market_price_sync(text, jsonb, timestamptz)', 'execute')
     or not has_function_privilege('service_role', 'public.market_price_sync(text, jsonb, timestamptz)', 'execute') then
    raise exception 'market_price_sync must be service-role only';
  end if;
end $$;

rollback;
