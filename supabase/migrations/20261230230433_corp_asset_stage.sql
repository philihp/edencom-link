-- Stream the corp-assets pull through the database (docs/corp-assets-stream.md).
--
-- The corp-assets job held each corporation's hangar in memory two times: the
-- whole ESI listing, and a map of every open row, to compare the two. Now it
-- writes each ESI page to corp_asset_stage as the page arrives and forgets it.
-- After the last page, one call of corp_asset_reconcile() compares the staged
-- listing with the open rows, closes and opens what changed, and deletes the
-- staged rows, all in one transaction.
--
-- This migration only adds a table and a function. The job of the deployment
-- before it does not use them and is not affected, so apply this first. If the
-- new job runs before this migration, its first page fails (PGRST205), and the
-- run stops there and changes nothing.

-- ── The staging table ───────────────────────────────────────────────────────
-- UNLOGGED: each row lives for one run, so it needs no WAL. The price is that
-- Postgres empties the table after a crash. A pull that was in progress then
-- has only its later pages here, and without a check the reconcile would close
-- each item of the lost pages. For this reason the reconcile gets the number of
-- rows that the job sent, and refuses a run that does not have all of them.
--
-- run_id is new for each pull, so two runs never mix their rows, and the rows
-- that a crashed run leaves behind belong to no later run. seq is the place of
-- the row in the listing: of two sightings of one item, the higher seq wins.
create unlogged table public.corp_asset_stage (
  run_id uuid not null,
  item_id bigint not null,
  type_id bigint not null,
  location_id bigint,
  quantity bigint,
  staged_at timestamptz not null default now(),
  seq integer not null,
  is_singleton boolean,
  is_blueprint_copy boolean,
  location_flag text,
  location_type text,
  primary key (run_id, seq)
);

-- A corporation's private hangar, for the service role only: RLS is on with no
-- policy, and there is no grant for anon or authenticated.
alter table public.corp_asset_stage enable row level security;
revoke all on public.corp_asset_stage from public, anon, authenticated;
grant all on public.corp_asset_stage to service_role;

-- ── The reconcile ───────────────────────────────────────────────────────────
-- Compare one staged run with the open rows of its corporation:
--
--   unchanged  the same attributes as the open row     no write
--   changed    an attribute differs                    close, and open a version
--   debut      no open row under this corporation      open a version
--   vanished   an open row that the listing lacks      close
--
-- Each close is stamped with p_now, the clock of the run. New versions open
-- through corp_asset_claim(), which also closes the open row of any other
-- holder, so the rules of a claim stay in one place.
--
-- Everything is one transaction: a reader never sees the hangar half changed,
-- and a run that fails changes nothing. Both advisory locks of the claims come
-- first, in their order (character, then corp). A claim for a character can
-- close a row of this corporation, so the compare must not run beside one; and
-- a row lock taken before the advisory lock could deadlock with it.
--
-- The open rows are read through the view corp_asset_over_time, as the job
-- did: a link to a parent with no open row reads as null there, so the item
-- counts as changed and the claim files its place again.
--
-- The answer: { unchanged, opened, closed, changes }. `changes` is what the
-- reassembly step reads (recordReassembly in src/jobs/lib.js, docs/ship-memory.md
-- "Reassembly"), in the shape of its pure fold, and it holds only the rows that
-- the fold can use: those of a type that a pending pack or a vanished item with
-- a memory has, and the stacks that a pending pack names. That is almost always
-- nothing, also for the first run of a corporation, which opens every row.
create or replace function public.corp_asset_reconcile(
  p_run_id         uuid,
  p_corporation_id bigint,
  p_rows           integer,
  p_now            timestamptz
)
returns json
language plpgsql
security invoker
set search_path to 'public'
as $$
declare
  c_chunk     constant integer := 1000;
  v_staged    integer;
  v_unchanged integer;
  v_changed   integer;
  v_vanished  bigint[];
  v_open      integer[];
  v_opened    integer := 0;
  v_changes   json;
begin
  perform pg_advisory_xact_lock(hashtext('public.character_asset_over_time')::bigint);
  perform pg_advisory_xact_lock(hashtext('public.corp_asset_over_time')::bigint);

  select count(*) into v_staged from public.corp_asset_stage s where s.run_id = p_run_id;
  if v_staged is distinct from p_rows then
    raise exception 'corp_asset_reconcile: run % has % staged row(s), and the job sent %', p_run_id, v_staged, p_rows
      using hint = 'Nothing was changed. The next run pulls the whole listing again.';
  end if;

  with fetched as (
    select distinct on (s.item_id)
           s.seq, s.item_id, s.type_id, s.location_id, s.location_flag, s.location_type,
           s.quantity, s.is_singleton, coalesce(s.is_blueprint_copy, false) as is_blueprint_copy
      from public.corp_asset_stage s
     where s.run_id = p_run_id
     order by s.item_id, s.seq desc
  ), held as (
    select o.id, o.item_id, o.type_id, o.location_id, o.location_flag, o.location_type,
           o.quantity, o.is_singleton, coalesce(o.is_blueprint_copy, false) as is_blueprint_copy
      from public.corp_asset_over_time o
     where o.corporation_id = p_corporation_id
       and o.is_current
  ), diff as materialized (
    select f.seq,
           h.id as version_id,
           case
             when f.item_id is null then 'vanished'
             when h.item_id is null then 'debut'
             when (f.type_id, f.location_id, f.location_flag, f.location_type, f.quantity, f.is_singleton, f.is_blueprint_copy)
                  is distinct from
                  (h.type_id, h.location_id, h.location_flag, h.location_type, h.quantity, h.is_singleton, h.is_blueprint_copy)
               then 'changed'
             else 'unchanged'
           end as kind,
           coalesce(f.item_id, h.item_id) as item_id,
           coalesce(f.type_id, h.type_id) as type_id,
           case when f.item_id is null then h.location_id  else f.location_id  end as location_id,
           case when f.item_id is null then h.quantity     else f.quantity     end as quantity,
           case when f.item_id is null then h.is_singleton else f.is_singleton end as is_singleton,
           h.quantity as previous_quantity,
           h.is_singleton as previous_singleton
      from fetched f
      full join held h on h.item_id = f.item_id
  ), pending as (
    select p.type_id, p.stack_item_id from public.item_memory_pack p where p.resolved_at is null
  ), memory_types as (
    select d.type_id
      from diff d
      join public.item_memory m on m.item_id = d.item_id
     where d.kind = 'vanished'
    union
    select p.type_id from pending p
  ), seen as (
    select d.*
      from diff d
     where d.kind <> 'unchanged'
       and (d.type_id in (select t.type_id from memory_types t)
            or d.item_id in (select p.stack_item_id from pending p where p.stack_item_id is not null))
  )
  select (select count(*) from diff d where d.kind = 'unchanged'),
         (select count(*) from diff d where d.kind = 'changed'),
         (select coalesce(array_agg(d.version_id), '{}') from diff d where d.kind = 'vanished'),
         (select coalesce(array_agg(d.seq order by d.seq), '{}') from diff d where d.kind in ('changed', 'debut')),
         json_build_object(
           'vanished', (select coalesce(json_agg(json_build_object(
                                'itemId', s.item_id, 'typeId', s.type_id, 'locationId', s.location_id,
                                'quantity', coalesce(s.quantity, 1), 'isSingleton', s.is_singleton)), '[]')
                          from seen s where s.kind = 'vanished'),
           'debuts',   (select coalesce(json_agg(json_build_object(
                                'itemId', s.item_id, 'typeId', s.type_id, 'locationId', s.location_id,
                                'quantity', coalesce(s.quantity, 1), 'isSingleton', s.is_singleton)
                                order by s.seq), '[]')
                          from seen s where s.kind = 'debut'),
           'changed',  (select coalesce(json_agg(json_build_object(
                                'itemId', s.item_id, 'typeId', s.type_id, 'locationId', s.location_id,
                                'quantity', coalesce(s.quantity, 1), 'isSingleton', s.is_singleton,
                                'previousQuantity', coalesce(s.previous_quantity, 1),
                                'previousSingleton', s.previous_singleton)
                                order by s.seq), '[]')
                          from seen s where s.kind = 'changed')
         )
    into v_unchanged, v_changed, v_vanished, v_open, v_changes;

  -- The vanished rows close before the claims, so an item whose parent left
  -- the listing finds no open parent and is filed at its place.
  update public.corp_asset_version v
     set is_current = false, valid_until = p_now
   where v.id = any (v_vanished)
     and v.is_current;

  -- The claim closes the old row of each changed item, on the same clock. A
  -- chunk at a time keeps each jsonb argument small on the first run of a
  -- large corporation.
  for v_from in 1 .. cardinality(v_open) by c_chunk loop
    v_opened := v_opened + public.corp_asset_claim((
      select jsonb_agg(jsonb_build_object(
               'item_id', s.item_id, 'corporation_id', p_corporation_id, 'type_id', s.type_id,
               'location_id', s.location_id, 'location_flag', s.location_flag, 'location_type', s.location_type,
               'quantity', s.quantity, 'is_singleton', s.is_singleton,
               'is_blueprint_copy', coalesce(s.is_blueprint_copy, false), 'valid_until', p_now)
               order by s.seq)
        from public.corp_asset_stage s
       where s.run_id = p_run_id
         and s.seq = any (v_open[v_from : v_from + c_chunk - 1])
    ));
  end loop;

  -- This run is done, and so is any run that stopped without a clean end more
  -- than a day ago: no pull lasts that long.
  delete from public.corp_asset_stage s
   where s.run_id = p_run_id
      or s.staged_at < now() - interval '1 day';

  return json_build_object(
    'unchanged', v_unchanged,
    'opened',    v_opened,
    'closed',    v_changed + cardinality(v_vanished),
    'changes',   v_changes
  );
end
$$;

revoke execute on function public.corp_asset_reconcile(uuid, bigint, integer, timestamptz) from public, anon, authenticated;
grant execute on function public.corp_asset_reconcile(uuid, bigint, integer, timestamptz) to service_role;
