-- ── industry_index_daily_high ──────────────────────────────────────────────
-- The front page's index list (src/app/home/frontPageCopy.ts): for each system
-- asked about, the manufacturing and the reaction index averaged over the
-- HIGH of each UTC day in the last p_days days (the owner's rule, 2026-12-12).
-- A day with no reading does not count. One range scan per system and
-- activity over industry_system_index_system_activity_idx; 27 systems over 90
-- days read ~110k rows (0.23 s warm, 5 s cold), so the page calls it from a
-- stored copy kept for hours, never on a visit. World-readable data, so
-- invoker rights; p_days is held to a year.
create or replace function public.industry_index_daily_high(p_system_ids bigint[], p_days integer default 90)
returns table (system_id bigint, manufacturing real, reaction real, days integer)
language sql
stable
set search_path = public
as $$
  with highs as (
    select
      i.system_id,
      i.activity,
      date_trunc('day', i.recorded_at at time zone 'utc') as day,
      max(i.cost_index) as high
    from public.industry_system_index i
    where i.system_id = any(p_system_ids)
      and i.activity in ('manufacturing', 'reaction')
      and i.recorded_at >= now() - make_interval(days => least(greatest(p_days, 1), 366))
    group by 1, 2, 3
  )
  select
    h.system_id,
    (avg(h.high) filter (where h.activity = 'manufacturing'))::real,
    (avg(h.high) filter (where h.activity = 'reaction'))::real,
    count(distinct h.day)::integer
  from highs h
  group by h.system_id
$$;

grant execute on function public.industry_index_daily_high(bigint[], integer) to anon, authenticated, service_role;
