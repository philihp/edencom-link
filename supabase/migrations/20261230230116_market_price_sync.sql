-- market_price_sync(): the hourly market price write, with the comparison in
-- the database (docs/market-prices/README.md).
--
-- The market-prices job read every open row of a market (22 pages through
-- PostgREST), compared the feed with them in memory, and sent the two lists of
-- changes to market_price_apply(). Now it sends the feed's prices, and this
-- function finds the changes.
--
-- market_price_apply() is not dropped here. The deployment before this one
-- calls it, and it must work until the new deployment is live. A later
-- migration drops it.
--
-- Load: one new function. No table changes, and no lock on one.

-- One call for each market and run, one transaction. p_prices is the whole
-- feed of the market: [{ type_id, buy_max, sell_min, strategy }], prices at
-- two decimals (normalizePrices in src/jobs/marketPriceReconcile.js). The
-- comparison with the open rows is here, so the job never reads them:
--
--   a price or a strategy moved, or the type is new: a version, and the open row
--   a type is not in p_prices: an end mark (strategy 0), and no open row
--   nothing moved: no write
--
-- Absence means that the feed stopped pricing the type, so p_prices must be
-- complete. Do not call this with a part of a feed. The job refuses a
-- truncated feed (MIN_PLAUSIBLE_TYPES in src/gnfMarket.js), and an empty list
-- is refused here.
create or replace function public.market_price_sync(
  p_market text,
  p_prices jsonb,
  p_now    timestamptz default now()
)
returns json
language plpgsql
set search_path to 'public'
as $$
declare
  v_market    smallint;
  v_confirmed timestamptz;
  v_types     integer;
  v_opened    integer;
  v_gone      integer;
begin
  if jsonb_typeof(p_prices) is distinct from 'array' or jsonb_array_length(p_prices) = 0 then
    raise exception 'market_price_sync: no prices for %, refusing to close every type', p_market
      using errcode = '22023';
  end if;

  -- One writer at a time. The key is the one of market_price_apply(), so a run
  -- of an old deployment waits too. The open rows are read after the lock, so
  -- the comparison always sees the result of the run before it.
  perform pg_advisory_xact_lock(hashtext('market_price_apply'));

  select m.id, m.confirmed_at into v_market, v_confirmed
    from public.market_price_market m where m.name = p_market;
  if v_market is null then
    insert into public.market_price_market (id, name)
    select coalesce(max(m.id), 0) + 1, p_market from public.market_price_market m
    returning id into v_market;
  end if;

  -- Two runs side by side: the one with the older feed got the lock last. A
  -- newer feed is stored already, so the older one has nothing to add.
  if v_confirmed >= p_now then
    return json_build_object('types', jsonb_array_length(p_prices), 'opened', 0, 'gone', 0, 'stale', true);
  end if;

  with feed as (
    -- One row for each type. The last entry of a repeated type wins.
    select distinct on (x.type_id)
           x.type_id, public.market_price_strategy_code(x.strategy) as strategy, x.buy_max, x.sell_min
      from rows from (
             jsonb_to_recordset(p_prices) as (type_id integer, buy_max numeric, sell_min numeric, strategy text)
           ) with ordinality as x(type_id, buy_max, sell_min, strategy, n)
     order by x.type_id, x.n desc
  ), changes as (
    -- A full join, because Postgres has no statistics for the feed: it can
    -- only be a hash or a merge, never 20,000 passes over 20,000 rows.
    select coalesce(f.type_id, c.type_id) as type_id, f.type_id is null as gone,
           f.strategy, f.buy_max, f.sell_min
      from feed f
      full join (select o.* from public.market_price_current o where o.market_id = v_market) c
        on c.type_id = f.type_id
     where f.type_id is null
        or c.type_id is null
        or (f.strategy, round(f.buy_max, 2), round(f.sell_min, 2))
           is distinct from (c.strategy, round(c.buy_max, 2), round(c.sell_min, 2))
  ), versions as (
    insert into public.market_price_version (valid_from, type_id, market_id, strategy, buy_max, sell_min)
    select p_now, x.type_id, v_market, case when x.gone then 0 else x.strategy end, x.buy_max, x.sell_min
      from changes x
  ), opened as (
    insert into public.market_price_current (valid_from, type_id, market_id, strategy, buy_max, sell_min)
    select p_now, x.type_id, v_market, x.strategy, x.buy_max, x.sell_min from changes x where not x.gone
    on conflict (market_id, type_id) do update
      set valid_from = excluded.valid_from, strategy = excluded.strategy,
          buy_max = excluded.buy_max, sell_min = excluded.sell_min
  ), closed as (
    delete from public.market_price_current c
     where c.market_id = v_market and c.type_id = any (array(select x.type_id from changes x where x.gone))
  )
  select (select count(*) from feed), count(*) filter (where not x.gone), count(*) filter (where x.gone)
    into v_types, v_opened, v_gone
    from changes x;

  update public.market_price_market set confirmed_at = p_now where id = v_market;
  return json_build_object('types', v_types, 'opened', v_opened, 'gone', v_gone, 'stale', false);
end;
$$;

revoke execute on function public.market_price_sync(text, jsonb, timestamptz) from public, anon, authenticated;
grant execute on function public.market_price_sync(text, jsonb, timestamptz) to service_role;

notify pgrst, 'reload schema';
