-- Ledger stage 3: the links and the sales net of fees (docs/ledger/plan.md
-- layer 3; docs/ledger/stage-3.md is the contract).
--
-- DO NOT MERGE BEFORE GATE 2. On merge day this file gets a new timestamp
-- from the clock (check-migrations.mjs refuses one older than main's newest).
--
-- One view and one function. No row is stored, no job is added, no index is
-- added, and nothing here writes to a source table (I-1): both objects only
-- read the transactions, the journals and the orders.
--
--   ledger_trade_link  one row for each market trade, with the journal row
--                      that the link rule finds (view)
--   ledger_sales()     the trades of the caller's group in a window, with
--                      their sales tax, broker fee and net ISK, as one JSON
--                      document
--
-- RLS: both run with the caller's rights, so the policies of the source
-- tables decide what a caller reads.
--
-- Rollback: docs/ledger/rollback-stage-3.sql (tested in test/sql/ledger_sales.sql).

-- ── ledger_trade_link ─────────────────────────────────────────────────────
-- One row for each market trade that /market counts: each personal row of
-- character_wallet_transaction, and each row of corp_wallet_transaction. A
-- character row with is_personal false is a trade the character made for the
-- corporation; the corporation's own row of the same trade is in
-- corp_wallet_transaction, so the view leaves it out (as /market does).
--
-- The link rules (stage 0, H6):
--   sell_context    a sell, and the market_transaction row of the same wallet
--                   whose context_id is the transaction id. The probe reads
--                   the wallet's journal one hour each side of the trade, so
--                   that it uses the (owner, date) index.
--   buy_escrow      a buy, and the market_escrow row of the same wallet that
--                   its journal_ref_id names (a primary key probe).
--   buy_order_fill  a buy with no such row, inside the span of the wallet's
--                   journal: it filled our buy order, whose ISK left the
--                   wallet as escrow when the order was placed.
--   none            all else (a sell with no row; a buy outside the journal).
--
-- agrees (I-8): one journal row, and its amount is ±quantity × unit price
-- within one cent (the one-cent rule of stage 1). Two journal rows: the view
-- takes the lowest entry id, and agrees is false. Null with no journal row.
create view public.ledger_trade_link
with (security_invoker = true)
as
select
  t.registration_id::text as wallet_key,
  'character'::text as scope,
  t.registration_id,
  null::bigint as corporation_id,
  null::smallint as division,
  t.transaction_id,
  case when t.is_buy then 'buy' else 'sell' end as side,
  t.date,
  t.type_id,
  t.quantity,
  t.unit_price,
  t.quantity * t.unit_price as gross,
  t.client_id,
  t.location_id,
  case
    when m.entry_id is not null and t.is_buy then 'buy_escrow'
    when m.entry_id is not null then 'sell_context'
    when t.is_buy and f.covered then 'buy_order_fill'
    else 'none'
  end as link_rule,
  m.entry_id,
  m.amount as journal_amount,
  case
    when m.entry_id is null then null
    else m.matches = 1
         and abs(m.amount - case when t.is_buy then -1 else 1 end * t.quantity * t.unit_price) <= 0.01
  end as agrees
from public.character_wallet_transaction t
left join lateral (
  select x.entry_id, x.amount, count(*) over () as matches
  from (
    select j.entry_id, j.amount
    from public.character_wallet_journal j
    where not t.is_buy
      and j.registration_id = t.registration_id
      and j.date >= t.date - interval '1 hour'
      and j.date <= t.date + interval '1 hour'
      and j.ref_type = 'market_transaction'
      and j.context_id_type = 'market_transaction_id'
      and j.context_id = t.transaction_id
    union all
    select j.entry_id, j.amount
    from public.character_wallet_journal j
    where t.is_buy
      and j.registration_id = t.registration_id
      and j.entry_id = t.journal_ref_id
      and j.ref_type = 'market_escrow'
  ) x
  order by x.entry_id
  limit 1
) m on true
left join lateral (
  select exists (
           select 1 from public.character_wallet_journal j
           where j.registration_id = t.registration_id and j.date <= t.date
         )
         and exists (
           select 1 from public.character_wallet_journal j
           where j.registration_id = t.registration_id and j.date >= t.date
         ) as covered
  where t.is_buy and m.entry_id is null
) f on true
where t.is_personal
union all
select
  t.corporation_id::text || ':' || t.division::text,
  'corporation'::text,
  null::uuid,
  t.corporation_id,
  t.division,
  t.transaction_id,
  case when t.is_buy then 'buy' else 'sell' end,
  t.date,
  t.type_id,
  t.quantity,
  t.unit_price,
  t.quantity * t.unit_price,
  t.client_id,
  t.location_id,
  case
    when m.entry_id is not null and t.is_buy then 'buy_escrow'
    when m.entry_id is not null then 'sell_context'
    when t.is_buy and f.covered then 'buy_order_fill'
    else 'none'
  end,
  m.entry_id,
  m.amount,
  case
    when m.entry_id is null then null
    else m.matches = 1
         and abs(m.amount - case when t.is_buy then -1 else 1 end * t.quantity * t.unit_price) <= 0.01
  end
from public.corp_wallet_transaction t
left join lateral (
  select x.entry_id, x.amount, count(*) over () as matches
  from (
    select j.entry_id, j.amount
    from public.corp_wallet_journal j
    where not t.is_buy
      and j.corporation_id = t.corporation_id
      and j.division = t.division
      and j.date >= t.date - interval '1 hour'
      and j.date <= t.date + interval '1 hour'
      and j.ref_type = 'market_transaction'
      and j.context_id_type = 'market_transaction_id'
      and j.context_id = t.transaction_id
    union all
    select j.entry_id, j.amount
    from public.corp_wallet_journal j
    where t.is_buy
      and j.corporation_id = t.corporation_id
      and j.division = t.division
      and j.entry_id = t.journal_ref_id
      and j.ref_type = 'market_escrow'
  ) x
  order by x.entry_id
  limit 1
) m on true
left join lateral (
  select exists (
           select 1 from public.corp_wallet_journal j
           where j.corporation_id = t.corporation_id and j.division = t.division and j.date <= t.date
         )
         and exists (
           select 1 from public.corp_wallet_journal j
           where j.corporation_id = t.corporation_id and j.division = t.division and j.date >= t.date
         ) as covered
  where t.is_buy and m.entry_id is null
) f on true;

grant select on public.ledger_trade_link to authenticated;
grant select on public.ledger_trade_link to service_role;

-- ── ledger_sales() ────────────────────────────────────────────────────────
-- The market trades of the caller's group, or of one wallet of it, in a
-- window, with the fees of each trade, as the JSON document of
-- docs/ledger/stage-3.md "The trades". The arguments and their limits are
-- those of ledger_cash_statement().
--
-- Sales tax, rule T1: a transaction_tax row belongs to the sells of the same
-- wallet in the same second. One sell and one row: `exact`. As many rows as
-- sells: pair them by size (the largest tax with the largest gross); `exact`
-- when every pair has the same rate within 0.01 percentage point. Else
-- `shared`: the second's tax divided over its sells by gross. No row: 0 and
-- `none`. A buy pays no sales tax.
--
-- Broker fee, rule B1: the fee rows posted when an order was placed or
-- changed, divided over the order's trades by quantity (below, and
-- docs/ledger/stage-3.md "Broker fee"). An estimate: `order`, or 0 and `none`.
--
-- `unallocated` is the window's Sales tax (5110) and Broker fees (5100) lines
-- of the cash ledger, less the fees the window's trades take, so that the
-- totals agree with ledger_cash_statement(). A trade takes the broker fee of
-- its order also when the order was placed before the window, so in a short
-- window unallocated.broker_fee can be below zero.
create or replace function public.ledger_sales(
  p_from date,
  p_to date,
  p_scope text default 'group',
  p_wallet_key text default null
)
returns json
language plpgsql
stable
security invoker
set search_path = public
-- Measured on the lab (docs/ledger/stage-3.md "Lab result"). The CTEs over
-- the view are estimated at one row, so the planner chose nested loops for
-- the pair joins: 1.2 s for 90 days. With nested loops off (the view's
-- lateral probes still run as they must) the read is 0.2 s. JIT off as in
-- ledger_cash_statement().
set jit = off
set enable_nestloop = off
as $$
declare
  v_regs uuid[];
  v_corps bigint[];
  v_result json;
begin
  if p_from is null or p_to is null or p_to <= p_from then
    raise exception 'ledger_sales: p_from must be before p_to' using errcode = '22023';
  end if;
  if p_to - p_from > 366 then
    raise exception 'ledger_sales: the window is at most 366 days' using errcode = '22023';
  end if;
  if p_scope is null or p_scope not in ('group', 'wallet') then
    raise exception 'ledger_sales: p_scope is group or wallet' using errcode = '22023';
  end if;
  if (p_scope = 'wallet') <> (p_wallet_key is not null) then
    raise exception 'ledger_sales: p_wallet_key is given with the wallet scope, and only then'
      using errcode = '22023';
  end if;

  select
    coalesce(array_agg(g.registration_id) filter (where g.registration_id is not null), '{}'),
    coalesce(array_agg(g.corporation_id) filter (where g.corporation_id is not null), '{}')
  into v_regs, v_corps
  from public.ledger_group() g;

  if p_scope = 'wallet' and not (
    p_wallet_key = any (select r::text from unnest(v_regs) r)
    or exists (
      select 1
      from unnest(v_corps) c, generate_series(1, 7) d
      where p_wallet_key = c::text || ':' || d::text
    )
  ) then
    raise exception 'ledger_sales: the wallet is not in your group' using errcode = '42501';
  end if;

  with
  -- The trades of the window. Two reads, so that each names its owner column
  -- and keeps the transaction table's (registration_id, date) index.
  trades as materialized (
    select l.*
    from (
      select l.* from public.ledger_trade_link l
      where l.registration_id = any (v_regs) and l.date >= p_from and l.date < p_to
      union all
      select l.* from public.ledger_trade_link l
      where l.corporation_id = any (v_corps) and l.date >= p_from and l.date < p_to
    ) l
    where p_scope = 'group' or l.wallet_key = p_wallet_key
  ),
  -- The sales tax rows of the window (cash lines: the amount is the journal's).
  fees as materialized (
    select f.*
    from (
      select l.wallet_key, l.registration_id, l.corporation_id, l.entry_id, l.date, l.ref_type,
             -l.amount as fee
      from public.ledger_cash_line l
      where l.side = 'cash'
        and l.ref_type = 'transaction_tax'
        and l.registration_id = any (v_regs)
        and l.date >= p_from and l.date < p_to
      union all
      select l.wallet_key, l.registration_id, l.corporation_id, l.entry_id, l.date, l.ref_type,
             -l.amount
      from public.ledger_cash_line l
      where l.side = 'cash'
        and l.ref_type = 'transaction_tax'
        and l.corporation_id = any (v_corps)
        and l.date >= p_from and l.date < p_to
    ) f
    where p_scope = 'group' or f.wallet_key = p_wallet_key
  ),
  -- The window's two fee lines of the cash ledger (debit positive).
  fee_lines as (
    select
      coalesce(sum(x.amount) filter (where x.account_code = '5110'), 0) as sales_tax,
      coalesce(sum(x.amount) filter (where x.account_code = '5100'), 0) as broker_fee
    from (
      select l.wallet_key, l.account_code, l.amount
      from public.ledger_cash_line l
      where l.side = 'other' and l.account_code in ('5100', '5110')
        and l.registration_id = any (v_regs)
        and l.date >= p_from and l.date < p_to
      union all
      select l.wallet_key, l.account_code, l.amount
      from public.ledger_cash_line l
      where l.side = 'other' and l.account_code in ('5100', '5110')
        and l.corporation_id = any (v_corps)
        and l.date >= p_from and l.date < p_to
    ) x
    where p_scope = 'group' or x.wallet_key = p_wallet_key
  ),
  -- ── T1: sales tax ──
  sells as (
    select t.wallet_key, t.date, t.transaction_id, t.gross,
           row_number() over (partition by t.wallet_key, t.date order by t.gross desc, t.transaction_id) as rank,
           count(*) over (partition by t.wallet_key, t.date) as sells_in_second,
           sum(t.gross) over (partition by t.wallet_key, t.date) as gross_in_second
    from trades t
    where t.side = 'sell'
  ),
  taxes as (
    select f.wallet_key, f.date, f.fee as tax,
           row_number() over (partition by f.wallet_key, f.date order by f.fee desc, f.entry_id) as rank,
           count(*) over (partition by f.wallet_key, f.date) as taxes_in_second,
           sum(f.fee) over (partition by f.wallet_key, f.date) as tax_in_second
    from fees f
    where f.ref_type = 'transaction_tax'
  ),
  -- Each sell with the tax row of its rank in its second. The tax row of
  -- rank 1 carries the second's count and sum, so one window pass over the
  -- pairs knows each second.
  tax_pairs as (
    select s.*, x.tax,
           max(x.taxes_in_second) over w as taxes_in_second,
           max(x.tax_in_second) over w as tax_in_second,
           count(x.tax) over w as pairs_in_second,
           max(x.tax / nullif(s.gross, 0)) over w - min(x.tax / nullif(s.gross, 0)) over w as rate_spread
    from sells s
    left join taxes x
      on x.wallet_key = s.wallet_key and x.date = s.date and x.rank = s.rank
    window w as (partition by s.wallet_key, s.date)
  ),
  sell_tax as (
    select p.transaction_id, p.wallet_key,
           case
             when p.tax_in_second is null then 0
             when p.taxes_in_second = p.sells_in_second and p.pairs_in_second = p.sells_in_second
                  and p.rate_spread <= 0.0001 then p.tax
             else round(p.tax_in_second * p.gross / nullif(p.gross_in_second, 0), 2)
           end as sales_tax,
           case
             when p.tax_in_second is null then 'none'
             when p.taxes_in_second = p.sells_in_second and p.pairs_in_second = p.sells_in_second
                  and p.rate_spread <= 0.0001 then 'exact'
             else 'shared'
           end as tax_basis
    from tax_pairs p
  ),
  -- ── B1: broker fee ──
  -- The fee of a trade must not depend on the window: an order placed before
  -- the window still has trades in it. An order lives at most 90 days, so B1
  -- reads its fee rows and its trades 90 days each side of the window.
  --
  -- Step 1, fee to order: the order version of the same owner whose issued
  -- time is the fee row's second. A character pays the fee of its own
  -- order; a corporation division pays the fee of an order a member placed
  -- for the corporation (is_corporation). Several versions in one second
  -- share the fee equally. The fee rows are brokers_fee and
  -- market_provider_tax (the structure owner's share of the broker fee,
  -- posted with it), the two ref_types of the Broker fees line.
  order_versions as materialized (
    select distinct o.order_id, o.issued, o.is_buy, o.type_id, o.location_id, o.price,
           o.is_corporation,
           case when o.is_corporation then null else o.registration_id end as owner_registration_id,
           case when o.is_corporation then r.corporation_id end as owner_corporation_id,
           o.valid_until, o.is_current
    from public.character_order_over_time o
    join public.registration r on r.id = o.registration_id
    where o.registration_id = any (
            select r2.id from public.registration r2
            where r2.id = any (v_regs) or r2.corporation_id = any (v_corps)
          )
      and o.issued >= p_from - 90 and o.issued < p_to + 90
      and (not o.is_corporation or r.corporation_id = any (v_corps))
  ),
  issued_versions as (
    select distinct v.order_id, v.issued, v.owner_registration_id, v.owner_corporation_id
    from order_versions v
  ),
  broker_rows as materialized (
    select l.registration_id, l.corporation_id, l.wallet_key, l.entry_id, l.date, -l.amount as fee
    from public.ledger_cash_line l
    where l.side = 'cash'
      and l.ref_type in ('brokers_fee', 'market_provider_tax')
      and l.registration_id = any (v_regs)
      and l.date >= p_from - 90 and l.date < p_to + 90
    union all
    select l.registration_id, l.corporation_id, l.wallet_key, l.entry_id, l.date, -l.amount
    from public.ledger_cash_line l
    where l.side = 'cash'
      and l.ref_type in ('brokers_fee', 'market_provider_tax')
      and l.corporation_id = any (v_corps)
      and l.date >= p_from - 90 and l.date < p_to + 90
  ),
  fee_to_order as (
    select b.entry_id, b.wallet_key, b.fee, v.order_id,
           count(*) over (partition by b.wallet_key, b.entry_id) as orders_in_second
    from broker_rows b
    join issued_versions v
      on v.issued = b.date
     and (
       (b.registration_id is not null and v.owner_registration_id = b.registration_id)
       or (b.corporation_id is not null and v.owner_corporation_id = b.corporation_id)
     )
  ),
  order_fees as (
    select x.order_id, sum(x.fee / x.orders_in_second) as fee
    from fee_to_order x
    group by x.order_id
  ),
  -- Step 2, order to trades: the trades of the owner with the order's type,
  -- place and side, at one of the order's prices, from its first issued
  -- time to a day after it was last seen. The fees of the order are divided
  -- over these trades by quantity. A trade that two orders take shares in
  -- both. The trades are read from the transaction tables (the rows the view
  -- has), 90 days each side of the window.
  order_span as (
    select v.order_id, min(v.issued) as first_issued, bool_or(v.is_current) as open,
           max(v.valid_until) as last_seen,
           bool_or(v.is_buy) as is_buy, min(v.type_id) as type_id, min(v.location_id) as location_id,
           min(v.owner_registration_id::text)::uuid as owner_registration_id,
           min(v.owner_corporation_id) as owner_corporation_id,
           array_agg(distinct v.price) as prices
    from order_versions v
    where v.order_id in (select order_id from order_fees)
    group by v.order_id
  ),
  near_trades as materialized (
    select t.registration_id::text as wallet_key, t.registration_id, null::bigint as corporation_id,
           t.transaction_id, t.date, t.type_id, t.location_id, t.is_buy, t.unit_price, t.quantity
    from public.character_wallet_transaction t
    where t.registration_id = any (v_regs) and t.is_personal
      and t.date >= p_from - 90 and t.date < p_to + 90
    union all
    select t.corporation_id::text || ':' || t.division::text, null::uuid, t.corporation_id,
           t.transaction_id, t.date, t.type_id, t.location_id, t.is_buy, t.unit_price, t.quantity
    from public.corp_wallet_transaction t
    where t.corporation_id = any (v_corps)
      and t.date >= p_from - 90 and t.date < p_to + 90
  ),
  order_trades as (
    select o.order_id, t.transaction_id, t.wallet_key, t.quantity
    from order_span o
    join near_trades t
      on t.type_id = o.type_id
     and t.location_id = o.location_id
     and t.is_buy = o.is_buy
     and t.unit_price = any (o.prices)
     and t.date >= o.first_issued
     and (o.open or t.date <= o.last_seen + interval '1 day')
     and (
       (o.owner_registration_id is not null and t.registration_id = o.owner_registration_id)
       or (o.owner_corporation_id is not null and t.corporation_id = o.owner_corporation_id)
     )
  ),
  order_quantity as (
    select x.order_id, sum(x.quantity) as quantity from order_trades x group by x.order_id
  ),
  trade_fee as (
    select x.transaction_id, x.wallet_key,
           round(sum(f.fee * x.quantity / q.quantity), 2) as broker_fee
    from order_trades x
    join order_fees f on f.order_id = x.order_id
    join order_quantity q on q.order_id = x.order_id
    group by x.transaction_id, x.wallet_key
  ),
  -- ── each trade with its fees ──
  rows as materialized (
    select t.*,
           coalesce(st.sales_tax, 0) as sales_tax,
           coalesce(st.tax_basis, 'none') as tax_basis,
           coalesce(tf.broker_fee, 0) as broker_fee,
           case when tf.transaction_id is null then 'none' else 'order' end as fee_basis
    from trades t
    left join sell_tax st on st.transaction_id = t.transaction_id and st.wallet_key = t.wallet_key
    left join trade_fee tf on tf.transaction_id = t.transaction_id and tf.wallet_key = t.wallet_key
  ),
  totals as (
    select
      count(*) as trades,
      count(*) filter (where r.link_rule in ('sell_context', 'buy_escrow')) as linked,
      count(*) filter (where r.link_rule = 'buy_order_fill') as no_journal_row,
      count(*) filter (where r.link_rule = 'none') as unlinked,
      count(*) filter (where r.agrees = false) as disagree,
      coalesce(sum(r.gross) filter (where r.side = 'sell'), 0) as gross_sold,
      coalesce(sum(r.gross) filter (where r.side = 'buy'), 0) as gross_bought,
      coalesce(sum(r.sales_tax), 0) as sales_tax,
      coalesce(sum(r.broker_fee), 0) as broker_fee,
      coalesce(sum(r.gross - r.sales_tax - r.broker_fee) filter (where r.side = 'sell'), 0) as net_sold
    from rows r
  )
  select json_build_object(
    'window', json_build_object('from', p_from::text, 'to', p_to::text),
    'scope', p_scope,
    'truncated', (select trades > 20000 from totals),
    'trades', coalesce((
      select json_agg(json_build_object(
               'wallet_key', r.wallet_key,
               'transaction_id', r.transaction_id,
               'side', r.side,
               'date', r.date,
               'type_id', r.type_id,
               'quantity', r.quantity,
               'unit_price', r.unit_price,
               'gross', r.gross,
               'client_id', r.client_id,
               'location_id', r.location_id,
               'link_rule', r.link_rule,
               'agrees', r.agrees,
               'sales_tax', r.sales_tax,
               'tax_basis', r.tax_basis,
               'broker_fee', r.broker_fee,
               'fee_basis', r.fee_basis,
               'net', case when r.side = 'sell' then r.gross - r.sales_tax - r.broker_fee
                           else r.gross + r.broker_fee end
             ) order by r.date desc, r.transaction_id desc)
      from (select * from rows order by date desc, transaction_id desc limit 20000) r
    ), '[]'::json),
    'totals', (
      select json_build_object(
        'trades', t.trades, 'linked', t.linked, 'no_journal_row', t.no_journal_row,
        'unlinked', t.unlinked, 'disagree', t.disagree,
        'gross_sold', t.gross_sold, 'gross_bought', t.gross_bought,
        'sales_tax', t.sales_tax, 'broker_fee', t.broker_fee, 'net_sold', t.net_sold
      )
      from totals t
    ),
    'unallocated', (
      select json_build_object(
        'sales_tax', l.sales_tax - t.sales_tax,
        'broker_fee', l.broker_fee - t.broker_fee
      )
      from fee_lines l, totals t
    )
  )
  into v_result;

  return v_result;
end;
$$;

revoke execute on function public.ledger_sales(date, date, text, text) from public, anon;
grant execute on function public.ledger_sales(date, date, text, text) to authenticated, service_role;
