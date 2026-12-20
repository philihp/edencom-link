-- Trade alerts (docs/discord-bot/08-configurable-alerts.md "Trades"): which of
-- some just-inserted wallet transactions an enabled trade rule of their account
-- matches. The extract composes the messages and writes the outbox rows
-- (src/jobs/tradeAlertNotification.js).
--
-- A trade's value is quantity × unit price. A rule with a percentile compares
-- it with the account's own trades of the same scope and side in the 90 days
-- before the trade, and matches only with at least 30 of them; min_isk is a
-- floor that applies also. No match for a trade before the rule existed or
-- more than a day old, so a first pull or an import never alerts.
--
-- p_scope: 'character' (character_wallet_transaction, every trade rule) or
-- 'corp' (corp_wallet_transaction, rules with include_corp; the account is the
-- one whose token scanned the row, as RLS has it).
--
-- top_share: the part of the window worth as much or more, for "top 2 %".
-- recent_alerts: trade alerts the rule made in the last hour, for the rate limit.
--
-- Service role only.
create or replace function public.notification_trade_matches(
  p_scope text,
  p_transaction_ids bigint[],
  p_now timestamptz default now()
)
returns table (
  transaction_id bigint,
  rule_id uuid,
  user_id uuid,
  registration_id uuid,
  type_id bigint,
  quantity bigint,
  value numeric,
  is_buy boolean,
  location_id bigint,
  corporation_id bigint,
  top_share numeric,
  recent_alerts int
)
language sql
stable
security invoker
set search_path = public
as $$
  with trades as (
    select t.transaction_id, t.registration_id, t.date, t.type_id, t.quantity,
           t.quantity * t.unit_price as value, t.is_buy, t.location_id,
           null::bigint as corporation_id
    from character_wallet_transaction t
    where p_scope = 'character' and t.transaction_id = any (p_transaction_ids)
    union all
    select t.transaction_id, t.registration_id, t.date, t.type_id, t.quantity,
           t.quantity * t.unit_price, t.is_buy, t.location_id, t.corporation_id
    from corp_wallet_transaction t
    where p_scope = 'corp' and t.transaction_id = any (p_transaction_ids)
  ),
  candidates as (
    select t.*, r.user_id, n.id as rule_id, n.percentile, n.min_isk
    from trades t
    join registration r on r.id = t.registration_id
    join notification_rule n
      on n.user_id = r.user_id
     and n.kind = 'trade'
     and n.enabled
     and (n.side = 'both' or (n.side = 'buy') = t.is_buy)
     and (p_scope = 'character' or n.include_corp)
    where t.date >= n.created_at
      and t.date >= p_now - interval '1 day'
      and t.value >= coalesce(n.min_isk, 0)
  ),
  ranked as (
    select c.*, w.n, w.at_or_above, w.cutoff
    from candidates c
    cross join lateral (
      select count(*) as n,
             count(*) filter (where x.value >= c.value) as at_or_above,
             percentile_cont(coalesce(c.percentile, 0) / 100) within group (order by x.value) as cutoff
      from (
        select h.quantity * h.unit_price as value
        from character_wallet_transaction h
        where p_scope = 'character'
          and h.registration_id in (select id from registration where user_id = c.user_id)
          and h.is_buy = c.is_buy
          and h.date > c.date - interval '90 days'
          and h.date <= c.date
        union all
        select h.quantity * h.unit_price
        from corp_wallet_transaction h
        where p_scope = 'corp'
          and h.registration_id in (select id from registration where user_id = c.user_id)
          and h.is_buy = c.is_buy
          and h.date > c.date - interval '90 days'
          and h.date <= c.date
      ) x
    ) w
  )
  select k.transaction_id, k.rule_id, k.user_id, k.registration_id, k.type_id, k.quantity,
         k.value, k.is_buy, k.location_id, k.corporation_id,
         case when k.n > 0 then k.at_or_above::numeric / k.n end as top_share,
         (select count(distinct s.source)::int
            from notification s
           where s.rule_id = k.rule_id
             and s.source like 'trade:%'
             and s.created_at > p_now - interval '1 hour') as recent_alerts
  from ranked k
  where k.percentile is null or (k.n >= 30 and k.value > k.cutoff)
  order by k.rule_id, k.value desc
$$;

revoke execute on function public.notification_trade_matches(text, bigint[], timestamptz) from public, anon, authenticated;
grant execute on function public.notification_trade_matches(text, bigint[], timestamptz) to service_role;
