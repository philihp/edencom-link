-- The slim market price tables, step 1 of docs/market-prices/compression.md.
--
-- market_price_over_time costs about 183 bytes for each version (98 in the
-- heap, 85 in its covering index) and grows by about 3.1 M versions a month.
-- This migration adds the EMPTY tables that will replace it, at about 110
-- bytes for each version. NOTHING READS THE NEW TABLES YET and the old table
-- is not changed: the hourly job, the functions and the Sheets routes stay on
-- market_price_over_time until a later migration makes the switch.
--
-- The history does not move inside the database, because the disk has no
-- room for two copies. `pnpm run market-price-export` writes it to a file on
-- the owner's computer, the switch migration removes the old table, and
-- `pnpm run market-price-load` puts the file into market_price_version.
--
--   market_price_market   one row for each tracked market: its 2-byte id, its
--                         name, and when a run last confirmed its prices (the
--                         "Updated" stamp that the hourly valid_until touch
--                         writes onto ~40,000 rows today)
--   market_price_version  the history, append-only: one row each time a best
--                         bid, a best ask or the strategy of a type moved
--   market_price_current  the open row of each (market, type), ~47,000 rows,
--                         for the live readers and the hourly reconcile
--   market_price_export   the record of the export file: the switch migration
--                         refuses to remove the old table without it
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
-- The primary key carries the prices, so market_price_at() answers from the
-- index alone, as the covering index of the old table does. It is made here,
-- on the empty table: the load sends the history sorted by this key, so the
-- rows go into the index in order, one leaf page after the other.
create table public.market_price_version (
  valid_from timestamptz not null default now(),
  type_id integer not null,
  market_id smallint not null,
  strategy smallint,
  buy_max numeric,
  sell_min numeric,
  constraint market_price_version_pkey
    primary key (market_id, type_id, valid_from) include (strategy, buy_max, sell_min)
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

-- The record of the export file that `pnpm run market-price-export` wrote:
-- every version that began before `cutoff`, `versions` rows, with the SHA-256
-- of the file. The switch migration counts the same rows in the old table and
-- removes the table only when the two counts agree. Service-role only.
create table public.market_price_export (
  id boolean primary key default true check (id),
  cutoff timestamptz not null,
  versions bigint not null check (versions > 0),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  exported_at timestamptz not null default now()
);

-- Public third-party market data, world-readable like the table they replace.
alter table public.market_price_market  enable row level security;
alter table public.market_price_version enable row level security;
alter table public.market_price_current enable row level security;
alter table public.market_price_export  enable row level security;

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
grant all on public.market_price_export  to service_role;
