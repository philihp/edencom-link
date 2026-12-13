-- The slim market price tables (docs/market-prices/compression.md).
--
-- market_price_over_time costs about 183 bytes for each version (98 in the
-- heap, 85 in its covering index), grows by about 3.1 M versions a month, and
-- takes an hourly write to each of its ~43,000 open rows. This migration moves
-- its history into tables at about 110 bytes for each version, with no hourly
-- touch, and moves every reader to them:
--
--   market_price_market   one row for each tracked market: its 2-byte id, its
--                         name, and when a run last confirmed its prices
--   market_price_version  the history, append-only: one row each time a best
--                         bid, a best ask or the strategy of a type moved
--   market_price_current  the open row of each (market, type)
--
-- What went from the row: valid_until (a closed row repeats the next
-- valid_from; an open row's stamp is market_price_market.confirmed_at) and
-- is_current (the open row is in market_price_current). market is a smallint
-- and type_id an integer, so the two ids share 8 bytes in the heap and in the
-- index key; strategy is a 2-byte code.
--
-- The view market_price and the functions market_price_snapshot(),
-- market_price_at() and asset_value_price() keep their names, arguments and
-- answers.
--
-- market_price_over_time IS NOT DROPPED HERE. It stays, read-only and not
-- read by anything, until the owner says it can go; a later migration drops
-- it. So this migration needs about 1.4 GB of free disk, and it can be undone
-- by putting the old function bodies back.
--
-- Load: three sequential passes over the old table (1.1 GB each, 6.7 s
-- measured), one sort of 11.6 M rows, one write of about 0.75 GB of heap and
-- 0.65 GB of index. Merge it outside 09:30 to 13:00 UTC and not in the first
-- ten minutes of an hour (the hourly market-prices run waits for the lock for
-- 30 s and then fails).

-- ── Strategy codes ──────────────────────────────────────────────────────────
-- 0 is not a strategy of the feed: it marks the row that ends a type the feed
-- stopped pricing (both prices null), since no next version closes it. A name
-- that is not in this list has no code (null): add it here before the feed
-- uses it, or the job stores the type with no strategy.
create or replace function public.market_price_strategy_code(p_name text)
returns smallint
language sql
immutable
as $$
  select case p_name
           when 'orders' then 1
           when 'orders_universe' then 2
           when 'ccp' then 3
         end::smallint
$$;

create or replace function public.market_price_strategy_name(p_code smallint)
returns text
language sql
immutable
as $$
  select case p_code
           when 1 then 'orders'
           when 2 then 'orders_universe'
           when 3 then 'ccp'
         end
$$;

grant execute on function public.market_price_strategy_code(text) to anon, authenticated, service_role;
grant execute on function public.market_price_strategy_name(smallint) to anon, authenticated, service_role;

-- ── Tables ──────────────────────────────────────────────────────────────────
create table public.market_price_market (
  id smallint primary key,
  -- The appraisal service's own market id ('jita', 'C-J6MT', …).
  name text not null unique,
  -- When a run last saw this market's whole feed: the "Updated" stamp of each
  -- open price, in place of an hourly write to each open row.
  confirmed_at timestamptz
);

insert into public.market_price_market (id, name) values (1, 'jita'), (2, 'C-J6MT');

-- Fixed-width columns first, widest first, so no padding opens between them:
-- 8 + 4 + 2 + 2 = 16 bytes, then the two short numerics.
--
-- Append-only. The primary key carries the prices, so market_price_at()
-- answers from the index alone. It is made below, after the copy: one sorted
-- build, not 11.6 M single inserts into the index.
create table public.market_price_version (
  valid_from timestamptz not null default now(),
  type_id integer not null,
  market_id smallint not null,
  strategy smallint,
  buy_max numeric,
  sell_min numeric
) with (
  -- Append-only, so only the insert trigger ever fires. The default (20% of
  -- the table) never reached market_price_over_time, which left its
  -- visibility map stale and its index-only scans going to the heap.
  autovacuum_vacuum_insert_scale_factor = 0,
  autovacuum_vacuum_insert_threshold = 250000
);

create table public.market_price_current (
  valid_from timestamptz not null,
  type_id integer not null,
  market_id smallint not null references public.market_price_market (id),
  strategy smallint,
  buy_max numeric,
  sell_min numeric,
  primary key (market_id, type_id)
);

-- Public third-party market data, no player data in it, the same for every
-- caller: world-readable like the sde_* mirror. Writes stay service-role.
alter table public.market_price_market  enable row level security;
alter table public.market_price_version enable row level security;
alter table public.market_price_current enable row level security;

create policy "Everyone reads markets" on public.market_price_market
  for select to anon, authenticated using (true);
create policy "Everyone reads market price versions" on public.market_price_version
  for select to anon, authenticated using (true);
create policy "Everyone reads current market prices" on public.market_price_current
  for select to anon, authenticated using (true);

grant select on public.market_price_market  to anon, authenticated;
grant select on public.market_price_version to anon, authenticated;
grant select on public.market_price_current to anon, authenticated;
grant all on public.market_price_market  to service_role;
grant all on public.market_price_version to service_role;
grant all on public.market_price_current to service_role;

-- ── The copy ────────────────────────────────────────────────────────────────
-- One DO block is one statement, so it is one transaction whatever the
-- migration runner does: the lock holds from the first read to the last
-- write, and a failure leaves the new tables empty.
--
-- The time limit must be off BEFORE the block starts: Postgres arms the timer
-- when a statement begins, so a SET inside the block does not stop the timer
-- of the block itself. The first run on production (2026-12-13) was cancelled
-- at the 2 minute limit of the migration role for this reason.
set statement_timeout = 0;

do $$
declare
  v_versions bigint;
  v_unknown  bigint;
begin
  set local work_mem = '64MB';
  set local maintenance_work_mem = '256MB';

  -- Readers go on; the hourly job waits.
  lock table public.market_price_over_time in exclusive mode;

  -- A strategy with no code would be stored as null. Stop here and add the
  -- code, so no information is lost without a decision.
  select count(*) into v_unknown
    from public.market_price_over_time o
   where o.strategy is not null and public.market_price_strategy_code(o.strategy) is null;
  if v_unknown > 0 then
    raise exception '% version(s) have a strategy with no code: add it to market_price_strategy_code()', v_unknown;
  end if;

  -- A market that is not in the table yet gets the next id. Through the open
  -- rows alone (one small partial index): every market the job tracks has
  -- open rows.
  insert into public.market_price_market (id, name)
  select (select coalesce(max(id), 0) from public.market_price_market) + row_number() over (order by d.market),
         d.market
    from (select distinct o.market from public.market_price_over_time o where o.is_current) d
   where not exists (select 1 from public.market_price_market m where m.name = d.market);

  -- Every version, in the order of the primary key, so the heap is in that
  -- order too and a read of one type's history stays in a few pages. Two rows
  -- of one (market, type, valid_from) cannot be told apart by a reader; the
  -- open one wins.
  insert into public.market_price_version (valid_from, type_id, market_id, strategy, buy_max, sell_min)
  select distinct on (m.id, o.type_id, o.valid_from)
         o.valid_from, o.type_id::integer, m.id, public.market_price_strategy_code(o.strategy), o.buy_max, o.sell_min
    from public.market_price_over_time o
    join public.market_price_market m on m.name = o.market
   order by m.id, o.type_id, o.valid_from, o.is_current desc;
  get diagnostics v_versions = row_count;

  alter table public.market_price_version
    add constraint market_price_version_pkey
    primary key (market_id, type_id, valid_from) include (strategy, buy_max, sell_min);

  insert into public.market_price_current (valid_from, type_id, market_id, strategy, buy_max, sell_min)
  select o.valid_from, o.type_id::integer, m.id, public.market_price_strategy_code(o.strategy), o.buy_max, o.sell_min
    from public.market_price_over_time o
    join public.market_price_market m on m.name = o.market
   where o.is_current;

  -- A (market, type) with no open row: the feed stopped pricing it. Its end
  -- mark begins where its last version was last confirmed.
  insert into public.market_price_version (valid_from, type_id, market_id, strategy)
  select greatest(g.ended, g.last_from + interval '1 microsecond'), g.type_id, g.market_id, 0
    from (
      select m.id as market_id, o.type_id::integer as type_id,
             max(o.valid_until) as ended, max(o.valid_from) as last_from
        from public.market_price_over_time o
        join public.market_price_market m on m.name = o.market
       group by m.id, o.type_id
      having not bool_or(o.is_current)
    ) g;

  update public.market_price_market m
     set confirmed_at = (
       select max(o.valid_until) from public.market_price_over_time o where o.market = m.name and o.is_current
     );

  -- The old table takes no more writes: a job of an old deployment fails and
  -- cannot write to the table that nothing reads.
  revoke insert, update, delete, truncate on public.market_price_over_time from service_role;

  raise notice 'market_price_version: % version(s) copied', v_versions;
end $$;

reset statement_timeout;

analyze public.market_price_version;
analyze public.market_price_current;

-- ── The readers move ────────────────────────────────────────────────────────
drop view if exists public.market_price;

-- ── The current prices, in the columns the view always had ─────────────────
-- valid_until is when a run last confirmed the market (it was a stamp on each
-- row). type_id is the table's own integer column, with no cast, so a filter
-- on it goes to the primary key.
create view public.market_price as
  select c.type_id, c.valid_from, m.confirmed_at as valid_until, c.buy_max, c.sell_min,
         m.name as market, public.market_price_strategy_name(c.strategy) as strategy
    from public.market_price_current c
    join public.market_price_market m on m.id = c.market_id;

grant select on public.market_price to anon, authenticated;

-- ── The version of each type in effect at a moment ─────────────────────────
-- For each type of the list: its latest version that began at or before
-- p_as_of, with the old table's columns. valid_until is where the next
-- version begins, or the market's confirmed_at for the open one. A type that
-- the feed had stopped pricing by then (its latest version is the end mark,
-- strategy 0) gives no row. Two index probes for each type.
create or replace function public.market_price_versions_at(p_market_id smallint, p_type_ids integer[], p_as_of timestamptz)
returns table (type_id integer, valid_from timestamptz, valid_until timestamptz, buy_max numeric, sell_min numeric, strategy text)
language sql
stable
as $$
  select t.type_id, v.valid_from,
         coalesce(n.valid_from, (select m.confirmed_at from public.market_price_market m where m.id = p_market_id)),
         v.buy_max, v.sell_min, public.market_price_strategy_name(v.strategy)
    from unnest(p_type_ids) as t(type_id)
    cross join lateral (
      select x.valid_from, x.buy_max, x.sell_min, x.strategy
        from public.market_price_version x
       where x.market_id = p_market_id and x.type_id = t.type_id and x.valid_from <= p_as_of
       order by x.valid_from desc
       limit 1
    ) v
    left join lateral (
      select x.valid_from
        from public.market_price_version x
       where x.market_id = p_market_id and x.type_id = t.type_id and x.valid_from > v.valid_from
       order by x.valid_from
       limit 1
    ) n on true
   where v.strategy is distinct from 0
$$;

grant execute on function public.market_price_versions_at(smallint, integer[], timestamptz) to anon, authenticated, service_role;

-- The same for the Sheets price_data route with `at=`: some types of one
-- market at a past moment, as one json array.
create or replace function public.market_price_history(market_id text, type_ids integer[], as_of timestamptz)
returns json
language sql
stable
as $$
  select coalesce(
    json_agg(
      json_build_object(
        'type_id',     p.type_id,
        'buy_max',     p.buy_max,
        'sell_min',    p.sell_min,
        'strategy',    p.strategy,
        'valid_from',  p.valid_from,
        'valid_until', p.valid_until
      )
      order by p.type_id
    ),
    '[]'::json
  )
  from public.market_price_market m
  cross join lateral public.market_price_versions_at(m.id, type_ids, as_of) p
  where m.name = market_price_history.market_id
$$;

grant execute on function public.market_price_history(text, integer[], timestamptz) to anon, authenticated, service_role;

-- market_price_snapshot: one market's prices as of a moment, as one json array
-- (PostgREST's max_rows cap never cuts a json value).
--
-- as_of null means live, and the two cases are separate branches on purpose.
-- Live is the market's rows of market_price_current, about 20,000, read
-- through its primary key. A past moment is market_price_versions_at() for
-- each type the market ever priced; the list of types comes from a skip scan
-- of the primary key (one probe for each type), never a pass over the
-- history.
--
-- SECURITY INVOKER, like every other function here; safe because the tables
-- are world-readable by design.
create or replace function public.market_price_snapshot(market_id text, as_of timestamptz default null)
returns json
language plpgsql
stable
as $$
declare
  result json;
  v_market smallint;
  v_confirmed timestamptz;
begin
  select m.id, m.confirmed_at into v_market, v_confirmed
    from public.market_price_market m
   where m.name = market_price_snapshot.market_id;

  if as_of is null then
    select coalesce(
      json_agg(
        json_build_object(
          'type_id',  c.type_id,
          'buy_max',  c.buy_max,
          'sell_min', c.sell_min,
          'strategy', public.market_price_strategy_name(c.strategy),
          -- When this price took effect (how long it has stood unchanged) and
          -- when a run last confirmed it still stands.
          'since',    c.valid_from,
          'updated',  v_confirmed
        )
        order by c.type_id
      ),
      '[]'::json
    )
    into result
    from public.market_price_current c
    where c.market_id = v_market;
  else
    with recursive types as (
      (select v.type_id from public.market_price_version v
        where v.market_id = v_market order by v.type_id limit 1)
      union all
      select (select v.type_id from public.market_price_version v
               where v.market_id = v_market and v.type_id > t.type_id order by v.type_id limit 1)
        from types t
       where t.type_id is not null
    )
    select coalesce(
      json_agg(
        json_build_object(
          'type_id',  p.type_id,
          'buy_max',  p.buy_max,
          'sell_min', p.sell_min,
          'strategy', p.strategy,
          'since',    p.valid_from,
          'updated',  p.valid_until
        )
        order by p.type_id
      ),
      '[]'::json
    )
    into result
    from public.market_price_versions_at(
      v_market,
      array(select t.type_id from types t where t.type_id is not null),
      market_price_snapshot.as_of
    ) p;
  end if;
  return result;
end;
$$;

grant execute on function public.market_price_snapshot(text, timestamptz) to anon, authenticated, service_role;

-- market_price_at: one market's price for many (type, moment) pairs at once —
-- what /industry needs to price each job's material bill and product at the
-- moment the job was installed ("lift", docs/design-system/Industry.dc.html).
--
-- Each probe resolves to the version in effect at its moment: the row with the
-- latest valid_from at or before it. A moment before the capture began — the
-- market-prices job started 2026-08 and a job can be older — falls back to the
-- EARLIEST version instead, reported with exact = false so the caller can say
-- so rather than present a guess as a reading. An end mark (strategy 0, the
-- feed stopped pricing the type) is never an answer: the probe gets the last
-- real price before it, as it always did.
--
-- One index-only probe for each pair over the primary key of
-- market_price_version, which carries the prices; the LIMIT over the UNION
-- ALL stops after the first branch answers, so the fallback is read only when
-- nothing came before. An earlier shape, one sequential pass, ran past the
-- authenticated role's 8s statement_timeout on its first day.
--
-- Returns json rather than setof so PostgREST's max_rows cap (1000) never
-- truncates an answer. SECURITY INVOKER; safe because the tables are
-- world-readable by design.
create or replace function public.market_price_at(market_id text, probes jsonb)
returns json
language sql
stable
as $$
  select coalesce(
    json_agg(
      json_build_object(
        'type_id',  q.type_id,
        'as_of',    q.as_of,
        'buy_max',  p.buy_max,
        'sell_min', p.sell_min,
        'since',    p.valid_from,
        'exact',    (p.valid_from <= q.as_of)
      )
      order by q.type_id, q.as_of
    ),
    '[]'::json
  )
  from (
    select distinct type_id, as_of
    from jsonb_to_recordset(probes) as x(type_id bigint, as_of timestamptz)
  ) q
  cross join (
    select m.id from public.market_price_market m where m.name = market_price_at.market_id
  ) k
  cross join lateral (
    (
      select v.buy_max, v.sell_min, v.valid_from
      from public.market_price_version v
      where v.market_id = k.id and v.type_id = q.type_id and v.valid_from <= q.as_of
        and v.strategy is distinct from 0
      order by v.valid_from desc
      limit 1
    )
    union all
    (
      select v.buy_max, v.sell_min, v.valid_from
      from public.market_price_version v
      where v.market_id = k.id and v.type_id = q.type_id and v.valid_from > q.as_of
        and v.strategy is distinct from 0
      order by v.valid_from asc
      limit 1
    )
    limit 1
  ) p;
$$;

grant execute on function public.market_price_at(text, jsonb) to anon, authenticated, service_role;

-- ── The hourly write ────────────────────────────────────────────────────────
-- One call for each market and run, one transaction: a version for each type
-- whose price or strategy moved (p_opened: [{ type_id, buy_max, sell_min,
-- strategy }]), the same rows as the market's open rows, an end mark for each
-- type the feed stopped pricing (p_gone), and the market's confirmed_at. A
-- type whose price did not move gets no write at all. The job
-- (src/jobs/marketPrices.js) works out the two lists; a new market gets the
-- next id here.
create or replace function public.market_price_apply(
  p_market text,
  p_opened jsonb,
  p_gone   integer[],
  p_now    timestamptz default now()
)
returns json
language plpgsql
set search_path to 'public'
as $$
declare
  v_market smallint;
  v_opened integer;
  v_gone   integer;
begin
  -- One writer at a time, so two runs cannot give a new market the same id or
  -- write one type twice.
  perform pg_advisory_xact_lock(hashtext('market_price_apply'));

  select m.id into v_market from public.market_price_market m where m.name = p_market;
  if v_market is null then
    insert into public.market_price_market (id, name)
    select coalesce(max(m.id), 0) + 1, p_market from public.market_price_market m
    returning id into v_market;
  end if;

  with opened as (
    select x.type_id, public.market_price_strategy_code(x.strategy) as strategy, x.buy_max, x.sell_min
      from jsonb_to_recordset(coalesce(p_opened, '[]'::jsonb))
           as x(type_id integer, buy_max numeric, sell_min numeric, strategy text)
  ), versions as (
    insert into public.market_price_version (valid_from, type_id, market_id, strategy, buy_max, sell_min)
    select p_now, o.type_id, v_market, o.strategy, o.buy_max, o.sell_min from opened o
  )
  insert into public.market_price_current (valid_from, type_id, market_id, strategy, buy_max, sell_min)
  select p_now, o.type_id, v_market, o.strategy, o.buy_max, o.sell_min from opened o
  on conflict (market_id, type_id) do update
    set valid_from = excluded.valid_from, strategy = excluded.strategy,
        buy_max = excluded.buy_max, sell_min = excluded.sell_min;
  get diagnostics v_opened = row_count;

  with gone as (
    delete from public.market_price_current c
     where c.market_id = v_market and c.type_id = any (coalesce(p_gone, '{}'::integer[]))
    returning c.type_id
  )
  insert into public.market_price_version (valid_from, type_id, market_id, strategy)
  select p_now, g.type_id, v_market, 0 from gone g;
  get diagnostics v_gone = row_count;

  update public.market_price_market set confirmed_at = p_now where id = v_market;
  return json_build_object('opened', v_opened, 'gone', v_gone);
end;
$$;

revoke execute on function public.market_price_apply(text, jsonb, integer[], timestamptz) from public, anon, authenticated;
grant execute on function public.market_price_apply(text, jsonb, integer[], timestamptz) to service_role;

-- ── The two asset value functions that read the Jita history ───────────────
-- Their bodies are the ones of migrations 20261130071545 and 20261130080258,
-- with the price read from market_price_version.
create or replace function public.asset_value_price(p_type_id bigint, p_at timestamptz)
returns numeric
language sql
stable
set search_path to 'public'
as $$
  select case
           when a.ref is null then
             case
               when m.buy_max is null then m.sell_min
               when m.sell_min is null then m.buy_max
               else (m.buy_max + m.sell_min) / 2
             end
           when m.buy_max is null then least(m.sell_min, a.ref)
           when m.sell_min is null then greatest(m.buy_max, a.ref)
           else greatest(least(m.buy_max, m.sell_min), least(greatest(m.buy_max, m.sell_min), a.ref))
         end
    from (
      select buy_max, sell_min
        from public.market_price_version
       where market_id = (select id from public.market_price_market where name = 'jita')
         and type_id = p_type_id and valid_from <= p_at
         and strategy is distinct from 0
       order by valid_from desc
       limit 1
    ) m
    cross join lateral (
      select coalesce(
        (select r.adjusted_price::numeric
           from public.market_adjusted_price_over_time r
          where r.type_id = p_type_id and r.valid_from <= p_at and r.adjusted_price > 0
          order by r.valid_from desc
          limit 1),
        (select r.adjusted_price::numeric
           from public.market_adjusted_price_over_time r
          where r.type_id = p_type_id and r.adjusted_price > 0
          order by r.valid_from
          limit 1)
      ) as ref
    ) a
$$;

revoke execute on function public.asset_value_price(bigint, timestamptz) from public, anon, authenticated;
grant execute on function public.asset_value_price(bigint, timestamptz) to service_role;

create or replace function public.asset_value_day_compute(
  p_registration_id uuid,
  p_corporation_id  bigint,
  p_from            date,
  p_to              date
)
returns integer
language plpgsql
set search_path to 'public'
set plan_cache_mode to 'force_custom_plan'
as $$
declare
  v_today   date := (now() at time zone 'utc')::date;
  v_day     date;
  v_at      timestamptz;
  v_live    boolean;
  v_written integer := 0;
  v_value          numeric;
  v_priced_types   integer;
  v_unpriced_types integer;
  v_unpriced_units bigint;
  v_job_value      numeric;
  v_jobs           integer;
  v_unpriced_jobs  integer;
  v_sell_value     numeric;
  v_unpriced_sell  integer;
  v_escrow         numeric;
  v_contract_value numeric;
  v_wallet         numeric;
  v_character_id   bigint;
  v_user_id        uuid;
begin
  if (p_registration_id is null) = (p_corporation_id is null) then
    raise exception 'asset_value_day_compute: name exactly one owner' using errcode = '22023';
  end if;

  select r.character_id, r.user_id into v_character_id, v_user_id
    from public.registration r where r.id = p_registration_id;

  for v_day in
    select d::date from generate_series(p_from, least(p_to, v_today), interval '1 day') d
  loop
    v_live := v_day = v_today;
    v_at := case when v_live then now() else (v_day + 1)::timestamp at time zone 'utc' end;

    continue when not exists (
      select 1 from public.market_price_version
       where market_id = (select id from public.market_price_market where name = 'jita')
         and type_id = 34 and valid_from <= v_at
    );

    -- ── The hangar ──────────────────────────────────────────────────────
    with versions as (
      select distinct on (v.item_id) v.item_id, v.type_id, v.quantity, v.is_current, v.valid_until
        from (
          select item_id, type_id, quantity, is_current, valid_from, valid_until
            from public.character_asset_version
           where p_registration_id is not null
             and registration_id = p_registration_id
             and valid_from <= v_at
             and (is_current or not v_live)
          union all
          select item_id, type_id, quantity, is_current, valid_from, valid_until
            from public.corp_asset_version
           where p_corporation_id is not null
             and corporation_id = p_corporation_id
             and valid_from <= v_at
             and (is_current or not v_live)
        ) v
       order by v.item_id, v.valid_from desc
    ),
    held as (
      select h.type_id, sum(coalesce(h.quantity, 1))::bigint as units
        from versions h
       where h.is_current
          or h.valid_until > v_at
          or exists (select 1 from public.character_asset_version n
                      where p_registration_id is not null
                        and n.item_id = h.item_id and n.registration_id = p_registration_id and n.valid_from > v_at)
          or exists (select 1 from public.corp_asset_version n
                      where p_corporation_id is not null
                        and n.item_id = h.item_id and n.corporation_id = p_corporation_id and n.valid_from > v_at)
       group by h.type_id
    ),
    priced as (
      select h.units, public.asset_value_price(h.type_id, v_at) as price
        from held h
       where not exists (
         select 1 from public.sde_published_type t where t.type_id = h.type_id and t.category_id = 9
       )
    )
    select round(coalesce(sum(units * price), 0), 2),
           count(*) filter (where price is not null),
           count(*) filter (where price is null),
           coalesce(sum(units) filter (where price is null), 0)
      into v_value, v_priced_types, v_unpriced_types, v_unpriced_units
      from priced;

    -- ── Jobs in progress ────────────────────────────────────────────────
    select round(coalesce(sum(j.value), 0), 2),
           count(*) filter (where j.value is not null),
           count(*) filter (where j.value is null)
      into v_job_value, v_jobs, v_unpriced_jobs
      from public.asset_value_jobs(p_registration_id, p_corporation_id, v_at) j;

    -- ── Market orders ───────────────────────────────────────────────────
    -- Each order at its latest version begun by then, open while current,
    -- not yet closed, or superseded later (the assets rule).
    with ov as (
      select distinct on (o.order_id) o.order_id, o.type_id, o.is_buy, o.volume_remain, o.escrow,
             o.is_current, o.valid_until
        from public.character_order_over_time o
       where p_registration_id is not null
         and o.registration_id = p_registration_id
         and o.valid_from <= v_at
         and (o.is_current or not v_live)
       order by o.order_id, o.valid_from desc
    ),
    open_orders as (
      select ov.*, case when ov.is_buy then null else public.asset_value_price(ov.type_id, v_at) end as price
        from ov
       where ov.is_current
          or ov.valid_until > v_at
          or exists (select 1 from public.character_order_over_time n
                      where n.order_id = ov.order_id and n.registration_id = p_registration_id and n.valid_from > v_at)
    )
    select round(coalesce(sum(volume_remain * price) filter (where not is_buy), 0), 2),
           count(*) filter (where not is_buy and price is null),
           round(coalesce(sum(escrow) filter (where is_buy), 0), 2)
      into v_sell_value, v_unpriced_sell, v_escrow
      from open_orders;

    -- ── Contracts in flight ─────────────────────────────────────────────
    with k as (
      select c.contract_id, c.type, c.collateral, c.issuer_id, c.issuer_corporation_id, c.acceptor_id,
             c.for_corporation,
             (not c.for_corporation and c.issuer_id = v_character_id) as ours_issued,
             (c.acceptor_id = v_character_id) as ours_accepted,
             (select s.status from public.character_contract_status_over_time s
               where s.registration_id = c.registration_id and s.contract_id = c.contract_id and s.valid_from <= v_at
               order by s.valid_from desc limit 1) as status,
             (select sum(i.quantity * public.asset_value_price(i.type_id, v_at))
                from public.character_contract_item i
               where i.registration_id = c.registration_id and i.contract_id = c.contract_id and i.is_included
                 and not exists (select 1 from public.sde_published_type t where t.type_id = i.type_id and t.category_id = 9)
             ) as items_value
        from public.character_contract c
       where p_registration_id is not null
         and c.registration_id = p_registration_id
         and c.date_issued <= v_at
      union all
      select c.contract_id, c.type, c.collateral, c.issuer_id, c.issuer_corporation_id, c.acceptor_id,
             c.for_corporation,
             (c.for_corporation and c.issuer_corporation_id = p_corporation_id) as ours_issued,
             (c.acceptor_id = p_corporation_id) as ours_accepted,
             (select s.status from public.corp_contract_status_over_time s
               where s.corporation_id = c.corporation_id and s.contract_id = c.contract_id and s.valid_from <= v_at
               order by s.valid_from desc limit 1) as status,
             (select sum(i.quantity * public.asset_value_price(i.type_id, v_at))
                from public.corp_contract_item i
               where i.corporation_id = c.corporation_id and i.contract_id = c.contract_id and i.is_included
                 and not exists (select 1 from public.sde_published_type t where t.type_id = i.type_id and t.category_id = 9)
             ) as items_value
        from public.corp_contract c
       where p_corporation_id is not null
         and c.corporation_id = p_corporation_id
         and c.date_issued <= v_at
    ),
    internal as (
      -- An issuer inside the owner's own account (or, for a corporation, one
      -- of its registered members or the corporation itself): that side
      -- already counts the courier's stake.
      select k.contract_id,
             (p_registration_id is not null and (
                (not k.for_corporation and k.issuer_id in (select r.character_id from public.registration r where r.user_id = v_user_id))
                or (k.for_corporation and k.issuer_corporation_id in (
                      select r.corporation_id from public.registration r where r.user_id = v_user_id and r.corporation_id is not null))))
             or (p_corporation_id is not null and (
                (k.for_corporation and k.issuer_corporation_id = p_corporation_id)
                or (not k.for_corporation and k.issuer_id in (
                      select r.character_id from public.registration r where r.corporation_id = p_corporation_id))))
               as is_internal
        from k
       where k.ours_accepted
    )
    select round(coalesce(sum(
             case
               when k.ours_issued and k.type in ('item_exchange', 'auction') and k.status = 'outstanding'
                 then coalesce(k.items_value, 0)
               when k.ours_issued and k.type = 'courier' and k.status in ('outstanding', 'in_progress')
                 then coalesce(k.collateral, 0)
               when k.ours_accepted and not k.ours_issued and k.type = 'courier' and k.status = 'in_progress'
                    and not coalesce((select i.is_internal from internal i where i.contract_id = k.contract_id), false)
                 then coalesce(k.collateral, 0)
               else 0
             end), 0), 2)
      into v_contract_value
      from k;

    -- ── Wallet ──────────────────────────────────────────────────────────
    if p_registration_id is not null then
      select w.balance into v_wallet
        from public.character_wallet w
       where w.registration_id = p_registration_id and w.recorded_at <= v_at
       order by w.recorded_at desc
       limit 1;
    else
      select sum(w.balance) into v_wallet
        from (
          select distinct on (division) balance
            from public.corp_wallet
           where corporation_id = p_corporation_id and recorded_at <= v_at
           order by division, recorded_at desc
        ) w;
    end if;

    insert into public.asset_value_day (
      registration_id, corporation_id, utc_day, as_of,
      value, priced_types, unpriced_types, unpriced_units,
      job_value, jobs, unpriced_jobs,
      sell_order_value, buy_escrow, contract_value, wallet, computed_at
    ) values (
      p_registration_id, p_corporation_id, v_day, v_at,
      v_value, v_priced_types, v_unpriced_types + v_unpriced_sell, v_unpriced_units,
      v_job_value, v_jobs, v_unpriced_jobs,
      v_sell_value, v_escrow, v_contract_value, coalesce(v_wallet, 0), now()
    )
    on conflict (owner_key, utc_day) do update
       set as_of          = excluded.as_of,
           value          = excluded.value,
           priced_types   = excluded.priced_types,
           unpriced_types = excluded.unpriced_types,
           unpriced_units = excluded.unpriced_units,
           job_value      = excluded.job_value,
           jobs           = excluded.jobs,
           unpriced_jobs  = excluded.unpriced_jobs,
           sell_order_value = excluded.sell_order_value,
           buy_escrow     = excluded.buy_escrow,
           contract_value = excluded.contract_value,
           wallet         = excluded.wallet,
           computed_at    = excluded.computed_at;

    v_written := v_written + 1;
  end loop;

  return v_written;
end;
$$;

revoke execute on function public.asset_value_day_compute(uuid, bigint, date, date) from public, anon, authenticated;
grant execute on function public.asset_value_day_compute(uuid, bigint, date, date) to service_role;

notify pgrst, 'reload schema';
