-- SQL-level coverage for migration 20261129054623_ledger_trade_link.sql
-- (ledger stage 3, docs/ledger/stage-3.md): the view ledger_trade_link and
-- ledger_sales().
--
-- Pinned here:
--   the view has exactly one row for each trade /market counts (a second
--   matching journal row makes no second view row; a character's trade for
--   the corporation is left out);
--   each link rule: sell_context, buy_escrow, buy_order_fill, none;
--   I-8   agrees, with the one-cent rule; two journal rows → false;
--   T1    exact (one pair, several pairs of one rate), shared, none;
--   B1    a broker fee reaches a trade through its order;
--   Fees  allocated + unallocated = the fee lines of ledger_cash_statement();
--   I-11  an outsider reads zero rows and gets an empty result; a member who
--         is not a director gets no corporation trade in the group result;
--   the window rules, the 20,000-trade limit, the rollback.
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

create schema if not exists auth;
create or replace function auth.uid() returns uuid
language sql stable
as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;

-- Stand-ins with the production policies.
create table public.registration (
  id uuid primary key,
  user_id uuid,
  character_id bigint not null,
  corporation_id bigint
);
alter table public.registration enable row level security;
create policy "own registrations" on public.registration for select to authenticated
  using (user_id = (select auth.uid()));
grant select on public.registration to anon, authenticated;

create or replace function public.my_corporation_ids()
returns setof bigint
language sql
stable
as $$
  select r.corporation_id
  from public.registration r
  where r.user_id = (select auth.uid()) and r.corporation_id is not null;
$$;
grant execute on function public.my_corporation_ids() to authenticated;

create table public.character_wallet_journal (
  registration_id uuid not null references public.registration (id),
  entry_id bigint not null,
  date timestamptz not null,
  ref_type text not null,
  amount numeric(20, 2),
  balance numeric(20, 2),
  first_party_id bigint,
  second_party_id bigint,
  context_id bigint,
  context_id_type text,
  primary key (registration_id, entry_id)
);
alter table public.character_wallet_journal enable row level security;
create policy "Users read own journal" on public.character_wallet_journal for select to authenticated
  using (registration_id in (select id from public.registration where user_id = (select auth.uid())));
grant select on public.character_wallet_journal to authenticated;

create table public.corp_wallet_journal (
  corporation_id bigint not null,
  division smallint not null,
  entry_id bigint not null,
  date timestamptz not null,
  ref_type text not null,
  amount numeric(20, 2),
  balance numeric(20, 2),
  first_party_id bigint,
  second_party_id bigint,
  context_id bigint,
  context_id_type text,
  primary key (corporation_id, division, entry_id)
);
alter table public.corp_wallet_journal enable row level security;
create policy "Users read journal for own corps" on public.corp_wallet_journal for select to authenticated
  using (corporation_id in (
    select corporation_id from public.registration
    where user_id = (select auth.uid()) and corporation_id is not null
  ));
grant select on public.corp_wallet_journal to authenticated;

create table public.corp_job_access (
  registration_id uuid not null references public.registration (id),
  corporation_id bigint not null,
  job text not null,
  primary key (registration_id, corporation_id, job)
);
alter table public.corp_job_access enable row level security;
create policy "Users read own corp job access" on public.corp_job_access for select to authenticated
  using (registration_id in (select id from public.registration where user_id = (select auth.uid())));
grant select on public.corp_job_access to authenticated;

create table public.character_wallet_transaction (
  transaction_id bigint primary key,
  registration_id uuid not null references public.registration (id),
  date timestamptz not null,
  type_id bigint not null,
  quantity bigint not null,
  unit_price numeric(20, 2) not null,
  is_buy boolean not null,
  is_personal boolean not null,
  client_id bigint not null,
  location_id bigint not null,
  journal_ref_id bigint not null
);
alter table public.character_wallet_transaction enable row level security;
create policy "Users read own transactions" on public.character_wallet_transaction for select to authenticated
  using (registration_id in (select id from public.registration where user_id = (select auth.uid())));
create index on public.character_wallet_transaction (registration_id, date desc);
grant select on public.character_wallet_transaction to authenticated;

create table public.corp_wallet_transaction (
  transaction_id bigint primary key,
  registration_id uuid not null references public.registration (id),
  corporation_id bigint not null,
  division smallint not null,
  date timestamptz not null,
  type_id bigint not null,
  quantity bigint not null,
  unit_price numeric(20, 2) not null,
  is_buy boolean not null,
  client_id bigint not null,
  location_id bigint not null,
  journal_ref_id bigint not null
);
alter table public.corp_wallet_transaction enable row level security;
create policy "Users read own corp transactions" on public.corp_wallet_transaction for select to authenticated
  using (registration_id in (select id from public.registration where user_id = (select auth.uid())));
create index on public.corp_wallet_transaction (registration_id, date desc);
grant select on public.corp_wallet_transaction to authenticated;

create table public.character_order_over_time (
  id bigint generated always as identity primary key,
  order_id bigint not null,
  registration_id uuid not null references public.registration (id),
  type_id bigint not null,
  location_id bigint not null,
  is_buy boolean not null,
  is_corporation boolean not null,
  price numeric(20, 2) not null,
  issued timestamptz not null,
  is_current boolean not null default true,
  valid_from timestamptz not null default now(),
  valid_until timestamptz not null default now()
);
alter table public.character_order_over_time enable row level security;
create policy "Users read own orders" on public.character_order_over_time for select to authenticated
  using (registration_id in (select id from public.registration where user_id = (select auth.uid())));
grant select on public.character_order_over_time to authenticated;

create index on public.character_wallet_journal (registration_id, date desc);
create index on public.corp_wallet_journal (corporation_id, date desc);

\ir ../../supabase/migrations/20261119091512_ledger_check.sql
\ir ../../supabase/migrations/20261120104657_ledger_hidden_credits.sql
\ir ../../supabase/migrations/20261126210114_ledger_cash.sql
\ir ../../supabase/migrations/20261129054623_ledger_trade_link.sql

-- Account A: characters a1 (char 9001) and a2 (char 9002), both in corp
-- 98000001; a1 directs it. Account B: b1 (char 9101), a member of 98000001
-- who is not a director. Account C: no character (the outsider).
insert into public.registration values
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000000a', 9001, 98000001),
  ('00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-00000000000a', 9002, 98000001),
  ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-00000000000b', 9101, 98000001);
insert into public.corp_job_access values
  ('00000000-0000-0000-0000-0000000000a1', 98000001, 'corp-structures');

-- a1's trades in November 2026. Type 34 at 60003760 is the one order's.
insert into public.character_wallet_transaction
  (transaction_id, registration_id, date, type_id, quantity, unit_price, is_buy, is_personal, client_id, location_id, journal_ref_id)
values
  -- One sell, one tax row in its second, a broker fee through order 7001.
  (101, '00000000-0000-0000-0000-0000000000a1', '2026-11-03 12:00:00Z', 34, 1000, 5.10, false, true, 5001, 60003760, 0),
  -- Two sells in one second, two tax rows of one rate (4%).
  (102, '00000000-0000-0000-0000-0000000000a1', '2026-11-04 12:00:00Z', 35, 10, 100.00, false, true, 5001, 60003760, 0),
  (103, '00000000-0000-0000-0000-0000000000a1', '2026-11-04 12:00:00Z', 35, 20, 100.00, false, true, 5001, 60003760, 0),
  -- Two sells in one second, two tax rows of two rates: shared.
  (104, '00000000-0000-0000-0000-0000000000a1', '2026-11-05 12:00:00Z', 36, 10, 100.00, false, true, 5001, 60003760, 0),
  (105, '00000000-0000-0000-0000-0000000000a1', '2026-11-05 12:00:00Z', 36, 30, 100.00, false, true, 5001, 60003760, 0),
  -- A sell with no journal row and no tax row.
  (106, '00000000-0000-0000-0000-0000000000a1', '2026-11-06 12:00:00Z', 37, 1, 500.00, false, true, 5001, 60003760, 0),
  -- A buy from a sell order: its escrow row.
  (107, '00000000-0000-0000-0000-0000000000a1', '2026-11-07 12:00:00Z', 38, 10, 100.00, true, true, 5001, 60003760, 170),
  -- A buy with no escrow row, inside the journal's span: a buy-order fill.
  (108, '00000000-0000-0000-0000-0000000000a1', '2026-11-08 12:00:00Z', 39, 2, 50.00, true, true, 5001, 60003760, 999),
  -- A buy after the journal's last row: no link.
  (109, '00000000-0000-0000-0000-0000000000a1', '2026-11-20 12:00:00Z', 39, 1, 10.00, true, true, 5001, 60003760, 998),
  -- A trade a1 made for the corporation: the corporation row counts it.
  (110, '00000000-0000-0000-0000-0000000000a1', '2026-11-09 12:00:00Z', 40, 1, 1000.00, false, false, 5001, 60003760, 0),
  -- b1's own sell.
  (301, '00000000-0000-0000-0000-0000000000b1', '2026-11-03 12:00:00Z', 34, 1, 5.00, false, true, 5001, 60003760, 0);

insert into public.corp_wallet_transaction
  (transaction_id, registration_id, corporation_id, division, date, type_id, quantity, unit_price, is_buy, client_id, location_id, journal_ref_id)
values
  -- Scanned by a1: the corporation's sell, with its tax row.
  (201, '00000000-0000-0000-0000-0000000000a1', 98000001, 1, '2026-11-09 12:00:00Z', 40, 1, 1000.00, false, 5001, 60003760, 0),
  -- Scanned by b1, who reads it but does not direct the corporation.
  (202, '00000000-0000-0000-0000-0000000000b1', 98000001, 1, '2026-11-09 13:00:00Z', 40, 1, 900.00, false, 5001, 60003760, 0);

insert into public.character_wallet_journal
  (registration_id, entry_id, date, ref_type, amount, balance, first_party_id, second_party_id, context_id, context_id_type)
values
  ('00000000-0000-0000-0000-0000000000a1', 190, '2026-11-01 08:00:00Z', 'brokers_fee',       -76.50, 0, 9001, 1000132, null, null),
  ('00000000-0000-0000-0000-0000000000a1', 191, '2026-11-02 08:00:00Z', 'brokers_fee',       -10.00, 0, 9001, 1000132, null, null),
  ('00000000-0000-0000-0000-0000000000a1', 101, '2026-11-03 12:00:00Z', 'market_transaction', 5100.00, 0, 5001, 9001, 101, 'market_transaction_id'),
  ('00000000-0000-0000-0000-0000000000a1', 102, '2026-11-03 12:00:00Z', 'transaction_tax',   -229.50, 0, 9001, 1000132, null, null),
  ('00000000-0000-0000-0000-0000000000a1', 120, '2026-11-04 12:00:00Z', 'market_transaction', 1000.00, 0, 5001, 9001, 102, 'market_transaction_id'),
  -- One cent over quantity × price: rounding, agrees.
  ('00000000-0000-0000-0000-0000000000a1', 121, '2026-11-04 12:00:00Z', 'market_transaction', 2000.01, 0, 5001, 9001, 103, 'market_transaction_id'),
  ('00000000-0000-0000-0000-0000000000a1', 122, '2026-11-04 12:00:00Z', 'transaction_tax',    -40.00, 0, 9001, 1000132, null, null),
  ('00000000-0000-0000-0000-0000000000a1', 123, '2026-11-04 12:00:00Z', 'transaction_tax',    -80.00, 0, 9001, 1000132, null, null),
  -- One ISK under: disagrees.
  ('00000000-0000-0000-0000-0000000000a1', 140, '2026-11-05 12:00:00Z', 'market_transaction',  999.00, 0, 5001, 9001, 104, 'market_transaction_id'),
  -- Two rows name trade 105: one view row, the lower entry, disagrees.
  ('00000000-0000-0000-0000-0000000000a1', 150, '2026-11-05 12:00:00Z', 'market_transaction', 3000.00, 0, 5001, 9001, 105, 'market_transaction_id'),
  ('00000000-0000-0000-0000-0000000000a1', 151, '2026-11-05 12:00:00Z', 'market_transaction', 3000.00, 0, 5001, 9001, 105, 'market_transaction_id'),
  ('00000000-0000-0000-0000-0000000000a1', 152, '2026-11-05 12:00:00Z', 'transaction_tax',    -50.00, 0, 9001, 1000132, null, null),
  ('00000000-0000-0000-0000-0000000000a1', 153, '2026-11-05 12:00:00Z', 'transaction_tax',    -90.00, 0, 9001, 1000132, null, null),
  ('00000000-0000-0000-0000-0000000000a1', 170, '2026-11-07 12:00:00Z', 'market_escrow',    -1000.00, 0, 9001, 5001, null, null),
  -- A contract sales tax: on the Sales tax line, but no market trade takes it.
  ('00000000-0000-0000-0000-0000000000a1', 180, '2026-11-08 09:00:00Z', 'contract_sales_tax',  -7.00, 0, 9001, 1000132, null, null),
  ('00000000-0000-0000-0000-0000000000a1', 199, '2026-11-10 12:00:00Z', 'bounty_prizes',      100.00, 0, 1000125, 9001, null, null),
  ('00000000-0000-0000-0000-0000000000b1', 301, '2026-11-03 12:00:00Z', 'market_transaction',    5.00, 0, 5001, 9101, 301, 'market_transaction_id');

insert into public.corp_wallet_journal
  (corporation_id, division, entry_id, date, ref_type, amount, balance, first_party_id, second_party_id, context_id, context_id_type)
values
  (98000001, 1, 201, '2026-11-09 12:00:00Z', 'market_transaction', 1000.00, 0, 5001, 98000001, 201, 'market_transaction_id'),
  (98000001, 1, 202, '2026-11-09 12:00:00Z', 'transaction_tax',     -36.00, 0, 98000001, 1000132, null, null),
  (98000001, 1, 203, '2026-11-09 13:00:00Z', 'market_transaction',  900.00, 0, 5001, 98000001, 202, 'market_transaction_id');

-- a1's sell order of type 34: placed 2026-11-01 08:00, its fee is row 190.
insert into public.character_order_over_time
  (order_id, registration_id, type_id, location_id, is_buy, is_corporation, price, issued, is_current, valid_from, valid_until)
values
  (7001, '00000000-0000-0000-0000-0000000000a1', 34, 60003760, false, false, 5.10, '2026-11-01 08:00:00Z', false,
   '2026-11-01 09:00Z', '2026-11-03 06:00Z');

-- A helper: fail with a message unless the condition holds.
create or replace function pg_temp.check(ok boolean, message text) returns void
language plpgsql as $$ begin if not coalesce(ok, false) then raise exception 'FAILED: %', message; end if; end $$;

-- ── The view, as the table owner (who reads every row) ────────────────────
select pg_temp.check(
  (select count(*) from public.ledger_trade_link)
    = (select count(*) from public.character_wallet_transaction where is_personal)
      + (select count(*) from public.corp_wallet_transaction),
  'one view row for each trade /market counts');
select pg_temp.check(
  (select count(*) from (select transaction_id from public.ledger_trade_link group by 1 having count(*) > 1) x) = 0,
  'no trade has two view rows (trade 105 has two journal rows)');
select pg_temp.check(
  (select count(*) from public.ledger_trade_link where transaction_id = 110) = 0,
  'a character''s trade for the corporation is left out');

create temp table v on commit drop as select * from public.ledger_trade_link;
select pg_temp.check(
  (select json_agg(json_build_array(transaction_id, link_rule, entry_id, agrees) order by transaction_id)::text from v)
    = '[[101, "sell_context", 101, true], [102, "sell_context", 120, true], [103, "sell_context", 121, true], '
      '[104, "sell_context", 140, false], [105, "sell_context", 150, false], [106, "none", null, null], '
      '[107, "buy_escrow", 170, true], [108, "buy_order_fill", null, null], [109, "none", null, null], '
      '[201, "sell_context", 201, true], [202, "sell_context", 203, true], [301, "sell_context", 301, true]]',
  'the link rule, the journal row and I-8 of each trade');
select pg_temp.check(
  (select wallet_key from v where transaction_id = 201) = '98000001:1'
  and (select scope from v where transaction_id = 201) = 'corporation'
  and (select scope from v where transaction_id = 101) = 'character'
  and (select wallet_key from v where transaction_id = 101) = '00000000-0000-0000-0000-0000000000a1'
  and (select gross from v where transaction_id = 101) = 5100.00
  and (select side from v where transaction_id = 107) = 'buy'
  and (select journal_amount from v where transaction_id = 107) = -1000.00,
  'the wallet key, the scope, gross, side and journal amount');

-- ── As account A, the director ────────────────────────────────────────────
set local role authenticated;
select set_config('test.uid', '00000000-0000-0000-0000-00000000000a', true);

create temp table s on commit drop as select public.ledger_sales('2026-11-01', '2026-12-01') as doc;
grant select on s to authenticated;
create temp table st on commit drop as
  select (t->>'transaction_id')::bigint as id, t
  from s, json_array_elements(doc->'trades') t;
grant select on st to authenticated;

select pg_temp.check((select doc->'window'->>'from' from s) = '2026-11-01'
  and (select doc->>'scope' from s) = 'group'
  and (select (doc->>'truncated')::boolean from s) = false, 'the window, the scope, not truncated');
select pg_temp.check(
  (select json_agg(id order by id)::text from st) = '[101, 102, 103, 104, 105, 106, 107, 108, 109, 201]',
  'the group''s trades: a1''s and the directed corporation''s, not b1''s scan');
select pg_temp.check(
  (select json_agg((t->>'transaction_id')::bigint)::text from s, json_array_elements(doc->'trades') t)
    = '[109, 201, 108, 107, 106, 105, 104, 103, 102, 101]',
  'newest first');

-- T1 and B1, trade by trade: [id, sales_tax, tax_basis, broker_fee, fee_basis, net]
select pg_temp.check(
  (select json_agg(json_build_array(id, (t->>'sales_tax')::numeric, t->>'tax_basis',
                                    (t->>'broker_fee')::numeric, t->>'fee_basis', (t->>'net')::numeric) order by id)::text
   from st)
    = '[[101, 229.50, "exact", 76.50, "order", 4794.00], '
      '[102, 40.00, "exact", 0, "none", 960.00], [103, 80.00, "exact", 0, "none", 1920.00], '
      '[104, 35.00, "shared", 0, "none", 965.00], [105, 105.00, "shared", 0, "none", 2895.00], '
      '[106, 0, "none", 0, "none", 500.00], '
      '[107, 0, "none", 0, "none", 1000.00], [108, 0, "none", 0, "none", 100.00], [109, 0, "none", 0, "none", 10.00], '
      '[201, 36.00, "exact", 0, "none", 964.00]]',
  'T1 and B1 on each trade, and the net');
select pg_temp.check(
  (select t->>'link_rule' from st where id = 108) = 'buy_order_fill'
  and (select (t->>'agrees') from st where id = 104) = 'false'
  and (select (t->'agrees')::text from st where id = 106) = 'null'
  and (select (t->>'gross')::numeric from st where id = 101) = 5100
  and (select t->>'wallet_key' from st where id = 201) = '98000001:1',
  'the trade fields');

-- The totals.
select pg_temp.check(
  (select json_build_array(
     (doc->'totals'->>'trades')::int, (doc->'totals'->>'linked')::int, (doc->'totals'->>'no_journal_row')::int,
     (doc->'totals'->>'unlinked')::int, (doc->'totals'->>'disagree')::int,
     (doc->'totals'->>'gross_sold')::numeric, (doc->'totals'->>'gross_bought')::numeric,
     (doc->'totals'->>'sales_tax')::numeric, (doc->'totals'->>'broker_fee')::numeric,
     (doc->'totals'->>'net_sold')::numeric)::text from s)
    = '[10, 7, 1, 2, 2, 13600.00, 1110.00, 525.50, 76.50, 12998.00]',
  'the totals');
select pg_temp.check(
  (select (doc->'unallocated'->>'sales_tax')::numeric from s) = 7.00
  and (select (doc->'unallocated'->>'broker_fee')::numeric from s) = 10.00,
  'unallocated: the contract sales tax and the broker fee with no order');

-- Fees: allocated + unallocated = the fee lines of the cash statement.
select pg_temp.check(
  (select (doc->'totals'->>'sales_tax')::numeric + (doc->'unallocated'->>'sales_tax')::numeric from s)
    = (select sum((l->>'amount')::numeric)
       from json_array_elements(public.ledger_cash_statement('2026-11-01', '2026-12-01')->'months') m,
            json_array_elements(m->'lines') l
       where l->>'account_code' = '5110')
  and (select (doc->'totals'->>'broker_fee')::numeric + (doc->'unallocated'->>'broker_fee')::numeric from s)
    = (select sum((l->>'amount')::numeric)
       from json_array_elements(public.ledger_cash_statement('2026-11-01', '2026-12-01')->'months') m,
            json_array_elements(m->'lines') l
       where l->>'account_code' = '5100'),
  'Fees: allocated + unallocated = the Sales tax and Broker fees lines');

-- One wallet.
select pg_temp.check(
  (select json_agg((t->>'transaction_id')::bigint)::text
   from json_array_elements(public.ledger_sales('2026-11-01', '2026-12-01', 'wallet', '98000001:1')->'trades') t)
    = '[201]'
  and (public.ledger_sales('2026-11-01', '2026-12-01', 'wallet', '98000001:1')->'unallocated'->>'sales_tax')::numeric = 0,
  'the wallet scope');

-- A window that leaves a trade's second out leaves its fees out.
select pg_temp.check(
  (select (doc->'totals'->>'trades')::int from (select public.ledger_sales('2026-11-04', '2026-11-05') as doc) x) = 2,
  'a narrow window');

-- The window rules.
do $$
begin
  begin
    perform public.ledger_sales('2026-01-01', '2027-01-03');
    raise exception 'FAILED: a window over 366 days was accepted';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.ledger_sales('2026-11-01', '2026-11-01');
    raise exception 'FAILED: an empty window was accepted';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.ledger_sales('2026-11-01', '2026-12-01', 'everything');
    raise exception 'FAILED: an unknown scope was accepted';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.ledger_sales('2026-11-01', '2026-12-01', 'wallet', '98000777:1');
    raise exception 'FAILED: a wallet outside the group was accepted';
  exception when insufficient_privilege then null;
  end;
end $$;

-- ── I-11: account B, a member who is not a director ──────────────────────
select set_config('test.uid', '00000000-0000-0000-0000-00000000000b', true);
select pg_temp.check(
  (select json_agg(transaction_id order by transaction_id)::text from public.ledger_trade_link) = '[202, 301]',
  'B reads its own rows of the view (its personal sell and its corporation scan)');
select pg_temp.check(
  (select json_agg((t->>'transaction_id')::bigint)::text
   from json_array_elements(public.ledger_sales('2026-11-01', '2026-12-01')->'trades') t) = '[301]',
  'I-11: a member who is not a director gets no corporation trade in the group result');

-- ── I-11: account C, the outsider ─────────────────────────────────────────
select set_config('test.uid', '00000000-0000-0000-0000-00000000000c', true);
select pg_temp.check((select count(*) from public.ledger_trade_link) = 0, 'I-11: the outsider reads zero rows');
select pg_temp.check(
  (select json_array_length(doc->'trades') = 0
          and (doc->'totals'->>'trades')::int = 0
          and (doc->'unallocated'->>'sales_tax')::numeric = 0
          and (doc->'unallocated'->>'broker_fee')::numeric = 0
   from (select public.ledger_sales('2026-11-01', '2026-12-01') as doc) x),
  'I-11: the outsider gets an empty result');

-- ── The 20,000-trade limit ────────────────────────────────────────────────
reset role;
insert into public.character_wallet_transaction
  (transaction_id, registration_id, date, type_id, quantity, unit_price, is_buy, is_personal, client_id, location_id, journal_ref_id)
select 1000000 + n, '00000000-0000-0000-0000-0000000000a2', '2026-09-01'::timestamptz + n * interval '1 second',
       34, 1, 1.00, false, true, 5001, 60003760, 0
from generate_series(1, 20001) n;
analyze public.character_wallet_transaction;
set local role authenticated;
select set_config('test.uid', '00000000-0000-0000-0000-00000000000a', true);
select pg_temp.check(
  (select (doc->>'truncated')::boolean
          and json_array_length(doc->'trades') = 20000
          and (doc->'totals'->>'trades')::int = 20001
          and (doc->'totals'->>'gross_sold')::numeric = 20001
          and (doc->'trades'->0->>'transaction_id')::bigint = 1020001
   from (select public.ledger_sales('2026-09-01', '2026-10-01') as doc) x),
  'at most 20,000 trades, newest first; the totals cover all');

-- ── anon ──────────────────────────────────────────────────────────────────
reset role;
select pg_temp.check(not has_table_privilege('anon', 'public.ledger_trade_link', 'select'), 'anon: no ledger_trade_link');
select pg_temp.check(
  not has_function_privilege('anon', 'public.ledger_sales(date, date, text, text)', 'execute'),
  'anon: no ledger_sales');

-- ── The rollback ──────────────────────────────────────────────────────────
\ir ../../docs/ledger/rollback-stage-3.sql
select pg_temp.check(to_regclass('public.ledger_trade_link') is null, 'rollback drops ledger_trade_link');
select pg_temp.check(
  to_regprocedure('public.ledger_sales(date, date, text, text)') is null, 'rollback drops ledger_sales');
select pg_temp.check(
  to_regclass('public.ledger_cash_line') is not null
  and to_regprocedure('public.ledger_cash_statement(date, date, text, text)') is not null
  and (select count(*) from public.character_wallet_transaction) = 11 + 20001
  and (select count(*) from public.corp_wallet_transaction) = 2,
  'rollback leaves stage 2 and the source tables alone');

\echo 'ledger_sales: all checks passed'
rollback;
