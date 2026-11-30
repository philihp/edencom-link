-- asset_value_price took one listing at its word.
--
-- The price was the Jita split: the midpoint of best bid and best ask, one
-- side when the book had one. A thin book makes that number swing on one
-- order. An Epithal book with only 0.01 ISK buy orders and one 1B ISK sell
-- order has a split of 500M ISK, for a hull that trades near 1M ISK. When
-- the cheap sell orders come back, the split drops again, and the /asset
-- chart draws a crash that never happened.
--
-- Now the book only bounds the price. The price is CCP's adjusted price for
-- the type (a smoothed average of what the type traded for, published daily
-- and kept in market_adjusted_price_over_time), clamped into the book:
--
--   both sides:   the median of best bid, adjusted price, best ask
--   ask only:     the lower of best ask and adjusted price
--   bid only:     the higher of best bid and adjusted price
--   no adjusted:  the split, as before
--
-- A tight book keeps its price within the spread, so a liquid type moves
-- little. A wide or one-sided book takes the adjusted price, which one order
-- cannot move. A crossed book (the feed's universe fallback can list a bid
-- from one region above an ask from another) is read with its two ends
-- sorted.
--
-- The adjusted price is the version in effect at the moment. Before its
-- record began (migration 20261102235206), the earliest version stands in:
-- it only picks a point inside that moment's book, never the book itself.
--
-- After this applies, `pnpm run asset-values` rewrites the stored days.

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
        from public.market_price_over_time
       where market = 'jita' and type_id = p_type_id and valid_from <= p_at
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
