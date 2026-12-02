-- market_price_at() timed out on /industry again (2026-12-02): one call
-- carries a probe per (type, install hour) of the whole job history, and each
-- probe cost about a millisecond, so a history past ~8,000 probes ran past the
-- authenticated role's 8s statement_timeout. Most of that millisecond was the
-- heap fetch: the old btree held only (market, type_id, valid_from), so every
-- probe read a heap page for buy_max and sell_min, scattered across the table.
--
-- This index carries the two prices as INCLUDE columns, so a probe is an
-- index-only scan (once the visibility map is set; the old versions never
-- change, so it stays set for nearly every page). It has the same keys as the
-- old one, so it serves every query the old one did, and the old one is
-- dropped.
--
-- A plain (not CONCURRENTLY) build, as before: migrations run inside a
-- transaction. The SHARE lock lets every reader through and blocks only the
-- hourly market-prices write while it builds; that run fails its hour on the
-- 30s lock_timeout and the next one carries on.
create index if not exists market_price_over_time_type_history_cover_idx
  on public.market_price_over_time (market, type_id, valid_from)
  include (buy_max, sell_min);

drop index if exists public.market_price_over_time_type_history_idx;
