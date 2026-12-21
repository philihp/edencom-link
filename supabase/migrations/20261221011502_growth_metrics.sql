-- Growth metrics for the Chancellor page (/account/settings/chancellor/growth):
-- one row per established account (its sign-up day, last sign-in day, how it
-- signs in and how many characters it links), plus how many characters and
-- accounts hold each ESI scope. No user id, email or character leaves it.
--
-- An established account is the is_established_account() rule from the
-- outside: not anonymous, or owning a character. An anonymous account mid
-- character-add is not a member yet, and anon-sweep deletes it.
--
-- SECURITY DEFINER because auth.users and auth.identities aren't reachable
-- from PostgREST (the sweepable_anonymous_users() shape); service-role-only,
-- and the revoke is load-bearing.
create or replace function public.growth_metrics()
returns json
language sql
stable
security definer
set search_path = public, auth, pg_temp
as $$
  with characters as (
    select r.user_id, count(*)::int as n
    from public.registration r
    group by r.user_id
  ),
  accounts as (
    select
      (u.created_at at time zone 'utc')::date as created,
      (u.last_sign_in_at at time zone 'utc')::date as last_sign_in,
      coalesce(c.n, 0) as characters,
      case
        when exists (select 1 from public.gice_account g where g.user_id = u.id) then 'gice'
        when exists (select 1 from auth.identities i where i.user_id = u.id and i.provider = 'discord') then 'discord'
        when u.is_anonymous or u.email like 'eve-%@sso.edencom.link' then 'eve'
        else 'email'
      end as via
    from auth.users u
    left join characters c on c.user_id = u.id
    where not u.is_anonymous or c.n is not null
  ),
  scopes as (
    select s.scope, count(*)::int as characters, count(distinct t.user_id)::int as accounts
    from public.token t
    cross join lateral unnest(t.scope) as s(scope)
    group by s.scope
  )
  select json_build_object(
    'accounts', coalesce((select json_agg(a order by a.created) from accounts a), '[]'::json),
    'characters', coalesce((
      select json_agg(json_build_object('day', d.day, 'n', d.n) order by d.day)
      from (
        select (r.created_at at time zone 'utc')::date as day, count(*)::int as n
        from public.registration r
        group by 1
      ) d
    ), '[]'::json),
    'tokens', (select count(*)::int from public.token),
    'scopes', coalesce((select json_agg(s order by s.characters desc) from scopes s), '[]'::json)
  );
$$;

revoke execute on function public.growth_metrics() from public, anon, authenticated;
grant   execute on function public.growth_metrics() to service_role;
