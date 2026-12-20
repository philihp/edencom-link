-- SQL-level coverage for notification_trade_matches()
-- (docs/discord-bot/08-configurable-alerts.md "Trades"): the percentile cutoff
-- over the account's own trades, the 30-trade minimum, the side, the floor, the
-- backfill guard, corp trades only with include_corp, and the rate-limit count.
--
-- Run against a THROWAWAY database from the repo root:
-- DATABASE_URL='postgresql://…/throwaway' pnpm run test:sql
begin;

do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
do $$ begin create role service_role nologin; exception when duplicate_object then null; end $$;

create schema if not exists auth;
create or replace function auth.uid() returns uuid
language sql stable
as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create table auth.users (id uuid primary key);

create table public.registration (id uuid primary key, user_id uuid);
create table public.discord_channel (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  guild_id text not null,
  channel_id text not null,
  linked_by_discord_user_id text not null,
  disabled_at timestamptz
);
create table public.notification (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  source text not null,
  created_at timestamptz not null default now()
);
create table public.character_wallet_transaction (
  transaction_id bigint primary key,
  registration_id uuid not null,
  date timestamptz not null,
  type_id bigint not null,
  quantity bigint not null,
  unit_price numeric(20, 2) not null,
  is_buy boolean not null,
  location_id bigint not null
);
create table public.corp_wallet_transaction (
  transaction_id bigint primary key,
  registration_id uuid not null,
  corporation_id bigint not null,
  date timestamptz not null,
  type_id bigint not null,
  quantity bigint not null,
  unit_price numeric(20, 2) not null,
  is_buy boolean not null,
  location_id bigint not null
);

\i supabase/migrations/20261220174650_notification_rule.sql
\i supabase/migrations/20261220174946_notification_trade_matches.sql

insert into auth.users values
  ('00000000-0000-0000-0000-00000000000a'),
  ('00000000-0000-0000-0000-00000000000b');
insert into public.registration values
  ('aaaaaaaa-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a'),
  ('aaaaaaaa-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a'),
  ('bbbbbbbb-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000b');

-- A: 40 sells over two characters in the last 90 days, worth 1..40 M; 40 buys worth 100 M each.
insert into public.character_wallet_transaction
select g, case when g % 2 = 0 then 'aaaaaaaa-0000-0000-0000-000000000001'::uuid
                              else 'aaaaaaaa-0000-0000-0000-000000000002'::uuid end,
       now() - (g || ' days')::interval, 34, 1, g * 1000000, false, 60003760
from generate_series(1, 40) g;
insert into public.character_wallet_transaction
select 100 + g, 'aaaaaaaa-0000-0000-0000-000000000001', now() - (g || ' days')::interval, 35, 1, 100000000, true, 60003760
from generate_series(1, 40) g;
-- B: only 5 sells.
insert into public.character_wallet_transaction
select 200 + g, 'bbbbbbbb-0000-0000-0000-000000000001', now() - (g || ' days')::interval, 34, 1, g * 1000000, false, 60003760
from generate_series(1, 5) g;

-- The rules, made a week ago so the window predates nothing that matters.
insert into public.notification_rule (id, user_id, kind, side, percentile, min_isk, created_at)
values ('11111111-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'trade', 'sell', 95, null, now() - interval '7 days'),
       ('22222222-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000b', 'trade', 'sell', 95, null, now() - interval '7 days'),
       ('22222222-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000b', 'trade', 'both', null, 20000000, now() - interval '7 days');

-- New trades.
insert into public.character_wallet_transaction values
  (1001, 'aaaaaaaa-0000-0000-0000-000000000001', now() - interval '1 hour', 34, 2, 25000000, false, 60003760), -- A sell 50 M: above
  (1002, 'aaaaaaaa-0000-0000-0000-000000000002', now() - interval '1 hour', 34, 1, 30000000, false, 60003760), -- A sell 30 M: below
  (1003, 'aaaaaaaa-0000-0000-0000-000000000001', now() - interval '1 hour', 35, 1, 900000000, true, 60003760), -- A buy 900 M: sell rule only
  (1004, 'aaaaaaaa-0000-0000-0000-000000000001', now() - interval '2 days', 34, 1, 90000000, false, 60003760), -- A sell 90 M, 2 days old
  (1005, 'bbbbbbbb-0000-0000-0000-000000000001', now() - interval '1 hour', 34, 1, 50000000, false, 60003760), -- B sell 50 M: floor rule only
  (1006, 'bbbbbbbb-0000-0000-0000-000000000001', now() - interval '1 hour', 34, 1, 10000000, true, 60003760);  -- B buy 10 M: under the floor
insert into public.corp_wallet_transaction values
  (2001, 'aaaaaaaa-0000-0000-0000-000000000001', 98000001, now() - interval '1 hour', 34, 1, 5000000000, false, 60003760);

do $$
declare
  got text;
begin
  select string_agg(transaction_id || ':' || rule_id, ',' order by transaction_id) into got
  from public.notification_trade_matches('character', array[1001, 1002, 1003, 1004, 1005, 1006]::bigint[]);
  assert got = '1001:11111111-0000-0000-0000-000000000001,1005:22222222-0000-0000-0000-000000000002',
         'matches: ' || coalesce(got, 'none');

  -- The window: 40 old sells, 1001 itself, 1002 and 1004; only 1004 (90 M) and 1001 are worth 50 M or more.
  assert (select top_share from public.notification_trade_matches('character', array[1001]::bigint[]))
         = 2::numeric / 43, 'the 50 M sell is in the top 2 of 43';

  -- A corp trade alerts only a rule with include_corp.
  assert not exists (select 1 from public.notification_trade_matches('corp', array[2001]::bigint[])), 'corp off';
  update public.notification_rule set include_corp = true, percentile = null, min_isk = 1000000000
  where id = '11111111-0000-0000-0000-000000000001';
  assert (select count(*) from public.notification_trade_matches('corp', array[2001]::bigint[])) = 1, 'corp on';

  -- A rule made after the trade never alerts on it.
  update public.notification_rule set created_at = now() where id = '22222222-0000-0000-0000-000000000002';
  assert not exists (select 1 from public.notification_trade_matches('character', array[1005]::bigint[])), 'backfill';

  -- The rate-limit count is the rule's trade alerts of the last hour.
  insert into public.notification (user_id, source, rule_id)
  values ('00000000-0000-0000-0000-00000000000a', 'trade:9', '11111111-0000-0000-0000-000000000001'),
         ('00000000-0000-0000-0000-00000000000a', 'trade:9', '11111111-0000-0000-0000-000000000001'),
         ('00000000-0000-0000-0000-00000000000a', 'trade:8', '11111111-0000-0000-0000-000000000001');
  assert (select recent_alerts from public.notification_trade_matches('corp', array[2001]::bigint[])) = 2,
         'two trades alerted in the hour, whatever the channels';
end $$;

rollback;
