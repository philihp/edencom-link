-- The slim market price tables, step 1 of docs/market-prices/compression.md.
--
-- market_price_over_time costs about 183 bytes for each version (98 in the
-- heap, 85 in its covering index) and grows by about 3.1 M versions a month.
-- This migration adds the tables that will replace it, at about 100 bytes for
-- each version, and the function that copies the history into them in a few
-- slices. NOTHING READS THE NEW TABLES YET and the old table is not
-- changed: the hourly job, the functions and the Sheets routes stay on
-- market_price_over_time until a later migration makes the switch.
--
--   market_price_market   one row for each tracked market: its 2-byte id, its
--                         name, and when a run last confirmed its prices (the
--                         "Updated" stamp that the hourly valid_until touch
--                         writes onto ~40,000 rows today)
--   market_price_version  the history, append-only: one row each time a best
--                         bid, a best ask or the strategy of a type moved
--   market_price_current  the open row of each (market, type), ~47,000 rows,
--                         for the live readers and the hourly reconcile
--
-- What went from the row: valid_until (a closed row repeats the next
-- valid_from; an open row's stamp is market_price_market.confirmed_at) and
-- is_current (the open row is in market_price_current). market is a smallint
-- and type_id an integer, so the two ids share 8 bytes in the heap and in the
-- index key; strategy is a 2-byte code.

-- ── Strategy codes ──────────────────────────────────────────────────────────
-- 0 is not a strategy of the feed: it marks the row that ends a type the feed
-- stopped pricing (both prices null), since no next version closes it.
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
  -- When a run last saw this market's whole feed. Null until the switch.
  confirmed_at timestamptz
);

insert into public.market_price_market (id, name) values (1, 'jita'), (2, 'C-J6MT');

-- Fixed-width columns first, widest first, so no padding opens between them:
-- 8 + 4 + 2 + 2 = 16 bytes, then the two short numerics.
--
-- NO INDEX YET, on purpose. The copy appends rows in the old heap's order,
-- and an index on (market_id, type_id, valid_from) would take them at random
-- leaf pages, each dirtied and logged many times. The switch migration builds
-- the primary key one time, sorted, after the last row is in.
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

-- The state of the copy. No unique index exists to lean on while it runs, so
-- these rows, written in the same transaction as a slice's rows, are what
-- makes a second run of a slice a no-op.
--
-- One row fixes the plan at the first call: `cutoff` (only versions that
-- began before it are copied; the switch migration copies the rest under a
-- lock) and `slices` (how many parts the history is cut into).
create table public.market_price_backfill (
  id boolean primary key default true check (id),
  cutoff timestamptz not null,
  slices integer not null check (slices between 1 and 256)
);

create table public.market_price_backfill_slice (
  slice integer primary key,
  versions integer not null,
  copied_at timestamptz not null default now()
);

-- Public third-party market data, world-readable like the table they replace.
alter table public.market_price_market  enable row level security;
alter table public.market_price_version enable row level security;
alter table public.market_price_current enable row level security;
alter table public.market_price_backfill enable row level security;
alter table public.market_price_backfill_slice enable row level security;

create policy "Everyone reads markets" on public.market_price_market
  for select to anon, authenticated using (true);
create policy "Everyone reads market price versions" on public.market_price_version
  for select to anon, authenticated using (true);
create policy "Everyone reads current market prices" on public.market_price_current
  for select to anon, authenticated using (true);

grant select on public.market_price_market  to anon, authenticated;
grant select on public.market_price_version to anon, authenticated;
grant select on public.market_price_current to anon, authenticated;
grant all on public.market_price_market       to service_role;
grant all on public.market_price_version      to service_role;
grant all on public.market_price_current      to service_role;
grant all on public.market_price_backfill       to service_role;
grant all on public.market_price_backfill_slice to service_role;

-- ── The copy, one slice for each call ───────────────────────────────────────
-- A slice is the versions whose type_id leaves the remainder p_slice when
-- divided by the number of slices. Each call is ONE sequential pass over
-- market_price_over_time (measured 2026-12-13: 6.7 s for its 1.1 GB) and one
-- append to market_price_version.
--
-- Why not one day for each call through the BRIN index on valid_from: the
-- hourly touch moves long-lived open rows into new pages, so recent block
-- ranges hold rows that began months ago, and the index answers "every range"
-- for an old day. A day would cost most of a pass anyway, 120 times.
--
-- Only versions that began before the cutoff are copied, so every slice reads
-- the same set while the hourly job goes on. The cutoff is the start of the
-- hour before the first call: no write that began that long ago is still
-- open, so no slice can miss a row that a later one would have seen.
--
-- Answers { slice, slices, cutoff, copied, versions }: copied is false when
-- the slice was there already.
create or replace function public.market_price_backfill_copy_slice(p_slice integer, p_slices integer default 16)
returns json
language plpgsql
set search_path to 'public'
as $$
declare
  v_plan public.market_price_backfill;
  v_versions integer;
begin
  -- One copy at a time: two runs of a slice wait for each other here, so the
  -- second sees the first one's row.
  perform pg_advisory_xact_lock(hashtext('market_price_backfill'));

  insert into public.market_price_backfill (cutoff, slices)
  values (date_trunc('hour', now()) - interval '1 hour', p_slices)
  on conflict (id) do nothing;
  select * into v_plan from public.market_price_backfill;

  if p_slice < 0 or p_slice >= v_plan.slices then
    raise exception 'slice % is not one of the % slices of this copy', p_slice, v_plan.slices using errcode = '22023';
  end if;

  select versions into v_versions from public.market_price_backfill_slice where slice = p_slice;
  if found then
    return json_build_object('slice', p_slice, 'slices', v_plan.slices, 'cutoff', v_plan.cutoff,
                             'copied', false, 'versions', v_versions);
  end if;

  -- A market that is not in the table yet gets the next id. Only the first
  -- slice looks, and through the open rows alone (one small partial index):
  -- every market the job tracks has open rows.
  if not exists (select 1 from public.market_price_backfill_slice) then
    insert into public.market_price_market (id, name)
    select (select coalesce(max(id), 0) from public.market_price_market) + row_number() over (order by d.market),
           d.market
      from (select distinct o.market from public.market_price_over_time o where o.is_current) d
     where not exists (select 1 from public.market_price_market m where m.name = d.market);
  end if;

  insert into public.market_price_version (valid_from, type_id, market_id, strategy, buy_max, sell_min)
  select o.valid_from, o.type_id::integer, m.id, public.market_price_strategy_code(o.strategy), o.buy_max, o.sell_min
    from public.market_price_over_time o
    join public.market_price_market m on m.name = o.market
   where o.type_id % v_plan.slices = p_slice
     and o.valid_from < v_plan.cutoff;
  get diagnostics v_versions = row_count;

  insert into public.market_price_backfill_slice (slice, versions) values (p_slice, v_versions);
  return json_build_object('slice', p_slice, 'slices', v_plan.slices, 'cutoff', v_plan.cutoff,
                           'copied', true, 'versions', v_versions);
end;
$$;

revoke execute on function public.market_price_backfill_copy_slice(integer, integer) from public, anon, authenticated;
grant execute on function public.market_price_backfill_copy_slice(integer, integer) to service_role;
