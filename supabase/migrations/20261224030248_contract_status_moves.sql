-- Contract alerts (docs/discord-bot/08-configurable-alerts.md "Contracts"):
-- the two status writers also answer which contracts moved, as
-- `moved: [{ contract_id, from_status, to_status, at }]`, `at` being when the
-- new status began. A contract seen for the first time is not a move. The
-- rest of the behaviour is unchanged (migration 20261009051339).

create or replace function public.character_contract_status_sync(p_registration_id uuid, p_statuses jsonb)
returns jsonb
language plpgsql
volatile
set search_path = public
as $$
declare
  changed integer;
  opened integer;
  moved jsonb;
begin
  -- The UPDATE does not touch `status`, so RETURNING s.status is the status
  -- the row held before: the "from" of the move.
  with incoming as (
    select distinct on ((e ->> 'contract_id')::bigint)
           (e ->> 'contract_id')::bigint as contract_id, e ->> 'status' as status, (e ->> 'since')::timestamptz as since
      from jsonb_array_elements(p_statuses) as e
  ),
  closed as (
    update public.character_contract_status_over_time s
       set is_current = false,
           valid_until = greatest(i.since, s.valid_from)
      from incoming i
     where s.registration_id = p_registration_id
       and s.contract_id = i.contract_id
       and s.is_current
       and s.status <> i.status
    returning s.contract_id, s.status as from_status, i.status as to_status, s.valid_until as at
  )
  select count(*)::integer,
         coalesce(jsonb_agg(jsonb_build_object(
           'contract_id', contract_id, 'from_status', from_status, 'to_status', to_status, 'at', at
         )), '[]'::jsonb)
    into changed, moved
    from closed;

  with incoming as (
    select distinct on ((e ->> 'contract_id')::bigint)
           (e ->> 'contract_id')::bigint as contract_id, e ->> 'status' as status, (e ->> 'since')::timestamptz as since
      from jsonb_array_elements(p_statuses) as e
  )
  insert into public.character_contract_status_over_time (registration_id, contract_id, status, valid_from, valid_until)
  select p_registration_id, i.contract_id, i.status, starts.at, starts.at
    from incoming i
    join public.character_contract c on c.registration_id = p_registration_id and c.contract_id = i.contract_id
    cross join lateral (
      select greatest(i.since, coalesce(max(p.valid_until), i.since)) as at
        from public.character_contract_status_over_time p
       where p.registration_id = p_registration_id and p.contract_id = i.contract_id and not p.is_current
    ) starts
   where not exists (
     select 1 from public.character_contract_status_over_time s
      where s.registration_id = p_registration_id and s.contract_id = i.contract_id and s.is_current
   );
  get diagnostics opened = row_count;

  return jsonb_build_object('changed', changed, 'opened', opened, 'moved', moved);
end;
$$;

create or replace function public.corp_contract_status_sync(p_corporation_id bigint, p_statuses jsonb)
returns jsonb
language plpgsql
volatile
set search_path = public
as $$
declare
  changed integer;
  opened integer;
  moved jsonb;
begin
  -- The UPDATE does not touch `status`, so RETURNING s.status is the status
  -- the row held before: the "from" of the move.
  with incoming as (
    select distinct on ((e ->> 'contract_id')::bigint)
           (e ->> 'contract_id')::bigint as contract_id, e ->> 'status' as status, (e ->> 'since')::timestamptz as since
      from jsonb_array_elements(p_statuses) as e
  ),
  closed as (
    update public.corp_contract_status_over_time s
       set is_current = false,
           valid_until = greatest(i.since, s.valid_from)
      from incoming i
     where s.corporation_id = p_corporation_id
       and s.contract_id = i.contract_id
       and s.is_current
       and s.status <> i.status
    returning s.contract_id, s.status as from_status, i.status as to_status, s.valid_until as at
  )
  select count(*)::integer,
         coalesce(jsonb_agg(jsonb_build_object(
           'contract_id', contract_id, 'from_status', from_status, 'to_status', to_status, 'at', at
         )), '[]'::jsonb)
    into changed, moved
    from closed;

  with incoming as (
    select distinct on ((e ->> 'contract_id')::bigint)
           (e ->> 'contract_id')::bigint as contract_id, e ->> 'status' as status, (e ->> 'since')::timestamptz as since
      from jsonb_array_elements(p_statuses) as e
  )
  insert into public.corp_contract_status_over_time (corporation_id, contract_id, status, valid_from, valid_until)
  select p_corporation_id, i.contract_id, i.status, starts.at, starts.at
    from incoming i
    join public.corp_contract c on c.corporation_id = p_corporation_id and c.contract_id = i.contract_id
    cross join lateral (
      select greatest(i.since, coalesce(max(p.valid_until), i.since)) as at
        from public.corp_contract_status_over_time p
       where p.corporation_id = p_corporation_id and p.contract_id = i.contract_id and not p.is_current
    ) starts
   where not exists (
     select 1 from public.corp_contract_status_over_time s
      where s.corporation_id = p_corporation_id and s.contract_id = i.contract_id and s.is_current
   );
  get diagnostics opened = row_count;

  return jsonb_build_object('changed', changed, 'opened', opened, 'moved', moved);
end;
$$;

revoke execute on function public.character_contract_status_sync(uuid, jsonb) from public, anon, authenticated;
revoke execute on function public.corp_contract_status_sync(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.character_contract_status_sync(uuid, jsonb) to service_role;
grant execute on function public.corp_contract_status_sync(bigint, jsonb) to service_role;
