-- Ledger stage 3: the lab measurements (docs/ledger/stage-3.md "Checks").
-- Run by `pnpm run ledger-lab-stage3 -- measure` on the stage 3 lab database
-- (src/ledger/labStage3.ts). It only reads. The figures are totals and
-- counts; no name is printed. `:lab_uid` is the lab account.
--
-- The windows: the transactions start 2026-05-01 and the order versions
-- 2026-07-13 in the copy, so the fee figures are given for both spans.
\pset footer off
\timing off

\echo '── Size'
select
  (select count(*) from public.character_wallet_transaction) as character_trades,
  (select count(*) from public.character_wallet_transaction where not is_personal) as for_the_corporation,
  (select count(*) from public.corp_wallet_transaction) as corporation_trades,
  (select min(date) from public.character_wallet_transaction) as first_trade,
  (select count(*) from public.character_order_over_time) as order_versions,
  (select count(distinct order_id) from public.character_order_over_time) as orders,
  (select count(*) from public.character_order_over_time where is_corporation) as corporation_order_versions,
  (select min(valid_from) from public.character_order_over_time) as order_history_starts;

\echo '── One view row for each trade /market counts'
select
  (select count(*) from public.ledger_trade_link) as view_rows,
  (select count(*) from public.character_wallet_transaction where is_personal)
    + (select count(*) from public.corp_wallet_transaction) as market_trades,
  (select count(*) from (select transaction_id from public.ledger_trade_link group by 1 having count(*) > 1) x)
    as trades_with_two_rows;

\echo '── Link coverage by rule (every trade of the copy)'
select scope, side, link_rule, count(*) as trades,
       round(100.0 * count(*) / sum(count(*)) over (partition by scope, side), 2) as percent_of_side,
       round(sum(gross) / 1e9, 2) as gross_billion
from public.ledger_trade_link
group by 1, 2, 3 order by 1, 2, 3;

\echo '── sell_context: the journal row and the trade, seconds apart (no date bound)'
select count(*) as sells,
       count(j.entry_id) as named_by_context,
       count(*) filter (where j.date <> t.date) as not_same_second,
       max(abs(extract(epoch from j.date - t.date))) as max_seconds_apart
from public.character_wallet_transaction t
left join public.character_wallet_journal j
  on j.registration_id = t.registration_id and j.ref_type = 'market_transaction' and j.context_id = t.transaction_id
where not t.is_buy and t.is_personal;

\echo '── buy_order_fill: does journal_ref_id name a row of any wallet?'
select count(*) as fills, count(j.entry_id) as names_a_row
from public.ledger_trade_link l
join public.character_wallet_transaction t using (transaction_id)
left join public.character_wallet_journal j on j.entry_id = t.journal_ref_id
where l.link_rule = 'buy_order_fill';

\echo '── none: each trade no rule links, with the newest journal row of its wallet'
select l.scope, l.side, l.date,
       (select max(j.date) from public.character_wallet_journal j where j.registration_id = l.registration_id)
         as journal_ends
from public.ledger_trade_link l
where l.link_rule = 'none'
order by l.date;

\echo '── I-8: trades with a journal row that does not agree (listed)'
select count(*) filter (where agrees) as agree,
       count(*) filter (where not agrees) as disagree,
       count(*) filter (where agrees and journal_amount <> case when side = 'buy' then -gross else gross end)
         as agree_by_one_cent
from public.ledger_trade_link
where entry_id is not null;
select scope, side, date, link_rule, gross, journal_amount
from public.ledger_trade_link
where agrees = false
order by date;

-- ── As the lab account ───────────────────────────────────────────────────
set role authenticated;
select set_config('lab.uid', :'lab_uid', false);

create temp table s_all as select public.ledger_sales('2026-05-01', '2026-11-30') as doc;
create temp table s_orders as select public.ledger_sales('2026-07-13', '2026-11-30') as doc;
create temp table t_all as
  select t.* from s_all, json_to_recordset(doc->'trades') as t (
    wallet_key text, transaction_id bigint, side text, date timestamptz, gross numeric,
    link_rule text, agrees boolean, sales_tax numeric, tax_basis text, broker_fee numeric, fee_basis text, net numeric);

\echo '── The group result, 2026-05-01 to 2026-11-30: totals and unallocated'
select doc->'totals' as totals, doc->'unallocated' as unallocated, doc->>'truncated' as truncated from s_all;

\echo '── T1: sells by tax basis'
select tax_basis, count(*) as sells,
       round(100.0 * count(*) / sum(count(*)) over (), 2) as percent_of_sells,
       round(sum(gross) / 1e9, 2) as gross_billion, round(sum(sales_tax) / 1e9, 3) as tax_billion
from t_all where side = 'sell' group by 1 order by 1;

\echo '── T1: the rates it finds (sales tax ÷ gross, percent)'
select round(100 * sales_tax / gross, 2) as rate_percent, tax_basis, count(*) as sells
from t_all where side = 'sell' and gross > 0
group by 1, 2 order by 3 desc;

\echo '── T1: transaction_tax ISK that no sell takes'
with tax as (
  select -sum(amount) as isk
  from public.ledger_cash_line
  where side = 'cash' and ref_type = 'transaction_tax'
    and date >= '2026-05-01' and date < '2026-11-30'
)
select tax.isk as transaction_tax_isk,
       (select sum(sales_tax) from t_all) as taken_by_sells,
       tax.isk - (select sum(sales_tax) from t_all) as not_taken,
       round(100 * (tax.isk - (select sum(sales_tax) from t_all)) / tax.isk, 3) as percent_not_taken
from tax;

\echo '── B1 step 1: broker fee rows (brokers_fee, market_provider_tax) that name an order version'
-- The rule of ledger_sales(): the version of the same owner issued in the
-- fee row's second. Split at the start of the order history.
reset role;
with fee as (
  select l.registration_id, l.corporation_id, l.entry_id, l.date, l.ref_type, -l.amount as fee
  from public.ledger_cash_line l
  where l.side = 'cash' and l.ref_type in ('brokers_fee', 'market_provider_tax')
    and l.date >= '2026-05-01' and l.date < '2026-11-30'
),
v as (
  select distinct o.order_id, o.issued,
         case when o.is_corporation then null else o.registration_id end as owner_registration_id,
         case when o.is_corporation then r.corporation_id end as owner_corporation_id
  from public.character_order_over_time o join public.registration r on r.id = o.registration_id
),
m as (
  select f.*,
         (select count(*) from v
          where v.issued = f.date
            and ((f.registration_id is not null and v.owner_registration_id = f.registration_id)
                 or (f.corporation_id is not null and v.owner_corporation_id = f.corporation_id))) as versions
  from fee f
)
select ref_type,
       case when registration_id is null then 'corporation' else 'character' end as wallet,
       date >= (select min(valid_from) from public.character_order_over_time) as with_order_history,
       count(*) as rows, round(sum(fee) / 1e9, 3) as isk_billion,
       count(*) filter (where versions > 0) as linked_rows,
       round(100 * coalesce(sum(fee) filter (where versions > 0), 0) / sum(fee), 1) as linked_isk_percent,
       count(*) filter (where versions > 1) as several_versions
from m group by 1, 2, 3 order by 1, 2, 3;

\echo '── B1 step 2: broker fee ISK on a trade, and sell value with fee_basis order'
set role authenticated;
select set_config('lab.uid', :'lab_uid', false);
select x.span,
       (x.doc->'totals'->>'broker_fee')::numeric as on_trades,
       (x.doc->'unallocated'->>'broker_fee')::numeric as unallocated,
       round(100 * (x.doc->'totals'->>'broker_fee')::numeric
             / nullif((x.doc->'totals'->>'broker_fee')::numeric + (x.doc->'unallocated'->>'broker_fee')::numeric, 0), 1)
         as percent_on_trades,
       (select round(100 * sum((t->>'gross')::numeric) filter (where t->>'fee_basis' = 'order')
                     / sum((t->>'gross')::numeric), 1)
        from json_array_elements(x.doc->'trades') t where t->>'side' = 'sell') as sell_value_percent_order
from (
  select 'since 2026-05-01' as span, doc from s_all
  union all
  select 'since 2026-07-13 (order history)', doc from s_orders
  union all
  select 'last 90 days', public.ledger_sales('2026-08-31', '2026-11-29')
  union all
  select 'last 30 days', public.ledger_sales('2026-10-30', '2026-11-29')
) x;

\echo '── B1: the broker fee rate of the trades that take one (percent of gross)'
select side, width_bucket(100 * broker_fee / gross, 0, 10, 10) - 1 as from_percent, count(*) as trades,
       round(sum(gross) / 1e9, 1) as gross_billion
from (select t.* from s_orders, json_to_recordset(doc->'trades') as t (side text, gross numeric, broker_fee numeric, fee_basis text)) t
where fee_basis = 'order' and gross > 0
group by 1, 2 order by 1, 2;

\echo '── Fees: allocated + unallocated = the fee lines of ledger_cash_statement()'
with s as (select public.ledger_sales('2025-12-01', '2026-12-01')::jsonb as doc),
lines as (
  select l->>'account_code' as code, sum((l->>'amount')::numeric) as amount
  from json_array_elements(public.ledger_cash_statement('2025-12-01', '2026-12-01')->'months') m,
       json_array_elements(m->'lines') l
  where l->>'account_code' in ('5100', '5110')
  group by 1
)
select l.code, l.amount as cash_statement_line,
       case l.code when '5110' then (s.doc->'totals'->>'sales_tax')::numeric + (s.doc->'unallocated'->>'sales_tax')::numeric
                   else (s.doc->'totals'->>'broker_fee')::numeric + (s.doc->'unallocated'->>'broker_fee')::numeric end
         as allocated_plus_unallocated
from lines l, s order by l.code;

\echo '── Parallel run: turnover with the flag on (ledger_sales) and off (the /market rule), by month'
-- /market: personal rows of character_wallet_transaction and every row of
-- corp_wallet_transaction the caller reads; value = quantity × unit price.
with ledger as (
  select to_char(date at time zone 'utc', 'YYYY-MM') as month, side, sum(gross) as gross, count(*) as trades
  from t_all group by 1, 2
),
market as (
  select to_char(date at time zone 'utc', 'YYYY-MM') as month, case when is_buy then 'buy' else 'sell' end as side,
         sum(quantity * unit_price) as gross, count(*) as trades
  from (
    select date, is_buy, quantity, unit_price from public.character_wallet_transaction
    where is_personal and date >= '2026-05-01' and date < '2026-11-30'
    union all
    select date, is_buy, quantity, unit_price from public.corp_wallet_transaction
    where date >= '2026-05-01' and date < '2026-11-30'
  ) t group by 1, 2
)
select coalesce(l.month, k.month) as month, coalesce(l.side, k.side) as side,
       l.trades as ledger_trades, k.trades as market_trades,
       coalesce(l.gross, 0) - coalesce(k.gross, 0) as difference
from ledger l full join market k on k.month = l.month and k.side = l.side
order by 1, 2;

\echo '── Read time: the group, 30, 90 and 366 days, three runs each (JIT off in the function)'
\timing on
select length(public.ledger_sales('2026-10-30', '2026-11-29')::text) as json_bytes_30;
select length(public.ledger_sales('2026-10-30', '2026-11-29')::text) as json_bytes_30;
select length(public.ledger_sales('2026-10-30', '2026-11-29')::text) as json_bytes_30;
select length(public.ledger_sales('2026-08-31', '2026-11-29')::text) as json_bytes_90;
select length(public.ledger_sales('2026-08-31', '2026-11-29')::text) as json_bytes_90;
select length(public.ledger_sales('2026-08-31', '2026-11-29')::text) as json_bytes_90;
select length(public.ledger_sales('2025-11-28', '2026-11-29')::text) as json_bytes_366;
select length(public.ledger_sales('2025-11-28', '2026-11-29')::text) as json_bytes_366;
select length(public.ledger_sales('2025-11-28', '2026-11-29')::text) as json_bytes_366;
\timing off
reset role;
