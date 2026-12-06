-- Stage 5 of the industry projects (docs/industry-project/design.md, section
-- 10 "Stock"): the stock that a project holds, stack by stack, with the place
-- of each stack.
--
--   * industry_project_stock: "these units of this asset stack are for this
--     project". One unit is for one project at most.
--   * industry_project_stack_place(), industry_project_stock_stacks(): where a
--     stack is now, and the stacks of a holder with what is allocated of each.
--   * industry_project_stock_reconcile(): after each asset pull, follow the
--     stacks, and give the delivered units of each need a stack.
--   * industry_project_stock_allocate(), industry_project_stock_move(): the
--     owner's writes by hand.
--   * a trigger that releases the stock of a project that is closed.

-- ── industry_project_stock ────────────────────────────────────────────────
-- One row: `quantity` units of the asset stack `item_id` are held for the
-- need (project_id, type_id). A stack can be split between projects, and
-- between an 'auto' row and a 'manual' row of one project:
--
--   * 'auto'   the reconcile function made it, for units that pilots delivered
--              to a freelance job of the need. The auto rows of a need follow
--              its delivered count, and never hold more.
--   * 'manual' the owner allocated it on the project page: stock that came in
--              another way (bought, built by the owner, left from an older
--              build).
--
-- The holder of the stack is a corporation or a character (one of the two).
-- The place columns are the place of the stack when it was last seen: the
-- root place (station, structure or system), the stack's own flag, and the
-- flag of the hangar it is in (division_flag: a corporation hangar division,
-- the deliveries hangar, or a personal hangar). status 'lost' is a manual row
-- whose stack is gone and whose units were not found again: it keeps its last
-- place, and it does not count.
--
-- THE RULE: for one stack, the sum of quantity over every 'held' row of every
-- project is never more than the stack holds. Every writer below takes one
-- advisory lock first, so two writes cannot give the same units twice. RLS
-- cannot hold this rule (a caller does not see the rows of another account),
-- so `authenticated` has no insert or update grant.
create table public.industry_project_stock (
  id                 uuid        primary key default gen_random_uuid(),
  project_id         uuid        not null,
  type_id            bigint      not null,
  item_id            bigint      not null,
  corporation_id     bigint,
  registration_id    uuid        references public.registration(id) on delete cascade,
  quantity           bigint      not null check (quantity > 0),
  root_location_id   bigint,
  root_location_type text,
  location_flag      text,
  division_flag      text,
  seen_at            timestamptz not null default now(),
  status             text        not null default 'held' check (status in ('held', 'lost')),
  source             text        not null check (source in ('auto', 'manual')),
  allocated_by       uuid        references auth.users(id) on delete set null,
  allocated_at       timestamptz not null default now(),
  constraint industry_project_stock_one_holder
    check ((corporation_id is null) <> (registration_id is null)),
  constraint industry_project_stock_stack_key unique (project_id, item_id, source),
  foreign key (project_id, type_id)
    references public.industry_project_need(project_id, type_id) on delete cascade
);
create index industry_project_stock_item_idx on public.industry_project_stock (item_id);
create index industry_project_stock_need_idx on public.industry_project_stock (project_id, type_id);
create index industry_project_stock_corporation_idx
  on public.industry_project_stock (corporation_id) where corporation_id is not null;
create index industry_project_stock_registration_idx
  on public.industry_project_stock (registration_id) where registration_id is not null;

alter table public.industry_project_stock enable row level security;
-- Only the account that owns the project reads its stock: where a corporation
-- keeps the parts of a Keepstar is not for a share's audience. The owner can
-- delete a row (release it); an 'auto' row that is deleted comes back with the
-- next reconcile, so the page offers the release for 'manual' rows only.
create policy "Users read stock of own industry projects"
  on public.industry_project_stock
  for select
  to authenticated
  using (
    exists (
      select 1 from public.industry_project p
      where p.id = industry_project_stock.project_id
        and p.user_id = (select auth.uid())
    )
  );
create policy "Users release stock of own industry projects"
  on public.industry_project_stock
  for delete
  to authenticated
  using (
    exists (
      select 1 from public.industry_project p
      where p.id = industry_project_stock.project_id
        and p.user_id = (select auth.uid())
    )
  );

grant select, delete on public.industry_project_stock to authenticated;
grant all            on public.industry_project_stock to service_role;

-- ── industry_project_stack_place ──────────────────────────────────────────
-- Where one asset stack is now: its holder, type and quantity, the root place
-- above it, its own flag, and the flag of the hangar it is in. No row when no
-- current asset row has the item id. It reads the two asset tables directly
-- (a walk through the views scans the table at each step) and climbs from the
-- stack to its root item; the root's place is in the owner-only location
-- table. Invoker rights: a signed-in caller gets the stacks that the asset
-- policies let them read, the service role gets every stack.
create or replace function public.industry_project_stack_place(p_item_id bigint)
returns table (
  corporation_id     bigint,
  registration_id    uuid,
  type_id            bigint,
  quantity           bigint,
  root_location_id   bigint,
  root_location_type text,
  location_flag      text,
  division_flag      text
)
language sql
stable
set search_path to 'public'
as $$
  with recursive climb as (
    (
      select v.id as version_id, v.corporation_id, null::uuid as registration_id,
             v.type_id, coalesce(v.quantity, 1) as quantity,
             v.location_id, v.location_flag, array[v.location_flag] as flags, 1 as depth
      from corp_asset_version v
      where v.item_id = p_item_id and v.is_current
      union all
      select v.id, null::bigint, v.registration_id,
             v.type_id, coalesce(v.quantity, 1),
             v.location_id, v.location_flag, array[v.location_flag], 1
      from character_asset_version v
      where v.item_id = p_item_id and v.is_current
    )
    union all
    select p.id, c.corporation_id, c.registration_id,
           c.type_id, c.quantity,
           p.location_id, c.location_flag, c.flags || p.location_flag, c.depth + 1
    from climb c
    cross join lateral (
      (
        select pv.id, pv.location_id, pv.location_flag
        from corp_asset_version pv
        where c.corporation_id is not null
          and pv.item_id = c.location_id
          and pv.is_current
      )
      union all
      (
        select pv.id, pv.location_id, pv.location_flag
        from character_asset_version pv
        where c.registration_id is not null
          and pv.item_id = c.location_id
          and pv.is_current
      )
      limit 1
    ) p
    where c.location_id is not null
      and c.depth < 16
  ),
  root as (
    select c.depth, c.flags,
           coalesce(cl.location_id, hl.location_id)     as location_id,
           coalesce(cl.location_type, hl.location_type) as location_type,
           coalesce(cl.location_flag, hl.location_flag) as location_flag
    from climb c
    left join corp_asset_location cl
      on c.corporation_id is not null and cl.asset_id = c.version_id
    left join character_asset_location hl
      on c.registration_id is not null and hl.asset_id = c.version_id
    where c.location_id is null
    limit 1
  )
  select s.corporation_id, s.registration_id, s.type_id, s.quantity,
         r.location_id, r.location_type,
         -- A root item has its flag in the location table.
         case when r.depth = 1 then r.location_flag else s.location_flag end,
         -- The hangar nearest to the root: the root's own flag (deliveries, a
         -- personal hangar), else the flag of the item nearest to the root.
         coalesce(
           case when r.location_flag ~ '^(CorpSAG[1-7]|CorpDeliveries|Hangar)$' then r.location_flag end,
           (
             select u.flag
             from unnest(r.flags) with ordinality as u(flag, ord)
             where u.flag ~ '^(CorpSAG[1-7]|CorpDeliveries|Hangar)$'
             order by u.ord desc
             limit 1
           )
         )
  from climb s
  left join root r on true
  where s.depth = 1
  limit 1;
$$;

grant execute on function public.industry_project_stack_place(bigint) to authenticated, service_role;

-- ── industry_project_stock_stacks ─────────────────────────────────────────
-- The current stacks of some item types that a corporation and some
-- characters hold, each with its place and the units that the projects hold of
-- it. The free units of a stack are quantity - allocated. Invoker rights: the
-- project page calls it on the owner's session (the asset policies decide the
-- stacks, and `allocated` counts the owner's projects only); the functions
-- below call it as the service role, where `allocated` counts every project.
create or replace function public.industry_project_stock_stacks(
  p_corporation_id   bigint,
  p_registration_ids uuid[],
  p_type_ids         bigint[]
)
returns table (
  item_id            bigint,
  corporation_id     bigint,
  registration_id    uuid,
  type_id            bigint,
  quantity           bigint,
  allocated          bigint,
  root_location_id   bigint,
  root_location_type text,
  location_flag      text,
  division_flag      text
)
language sql
stable
set search_path to 'public'
as $$
  with stacks as (
    select v.item_id
    from corp_asset_version v
    where v.corporation_id = p_corporation_id
      and v.is_current
      and v.type_id = any(p_type_ids)
    union all
    select v.item_id
    from character_asset_version v
    where v.registration_id = any(p_registration_ids)
      and v.is_current
      and v.type_id = any(p_type_ids)
  )
  select s.item_id, pl.corporation_id, pl.registration_id, pl.type_id, pl.quantity,
         coalesce((
           select sum(k.quantity)
           from industry_project_stock k
           where k.item_id = s.item_id and k.status = 'held'
         ), 0)::bigint,
         pl.root_location_id, pl.root_location_type, pl.location_flag, pl.division_flag
  from stacks s
  cross join lateral industry_project_stack_place(s.item_id) pl;
$$;

grant execute on function public.industry_project_stock_stacks(bigint, uuid[], bigint[])
  to authenticated, service_role;

-- ── industry_project_stock_place_units ────────────────────────────────────
-- Give up to p_quantity free units of one item type, held by one holder, to
-- one need: the shared step of the reconcile function. With p_root_location_id
-- it takes only stacks in that place; the stacks in p_prefer_roots come first,
-- then the stack with the most free units. Returns the units it placed. The
-- caller holds the stock lock. Service role only.
create or replace function public.industry_project_stock_place_units(
  p_project_id       uuid,
  p_type_id          bigint,
  p_source           text,
  p_corporation_id   bigint,
  p_registration_id  uuid,
  p_root_location_id bigint,
  p_prefer_roots     bigint[],
  p_quantity         bigint
)
returns bigint
language plpgsql
set search_path to 'public'
as $$
declare
  v_stack record;
  v_left  bigint := coalesce(p_quantity, 0);
  v_take  bigint;
begin
  if v_left <= 0 then
    return 0;
  end if;

  for v_stack in
    select f.*, f.quantity - f.allocated as free
    from industry_project_stock_stacks(
           p_corporation_id,
           case when p_registration_id is null then '{}'::uuid[] else array[p_registration_id] end,
           array[p_type_id]
         ) f
    where f.quantity - f.allocated > 0
      and (p_root_location_id is null or f.root_location_id = p_root_location_id)
    order by coalesce(f.root_location_id = any(coalesce(p_prefer_roots, '{}'::bigint[])), false) desc,
             f.quantity - f.allocated desc,
             f.item_id
  loop
    exit when v_left <= 0;
    v_take := least(v_left, v_stack.free);
    insert into industry_project_stock
      (project_id, type_id, item_id, corporation_id, registration_id, quantity,
       root_location_id, root_location_type, location_flag, division_flag, status, source)
    values
      (p_project_id, p_type_id, v_stack.item_id, v_stack.corporation_id, v_stack.registration_id, v_take,
       v_stack.root_location_id, v_stack.root_location_type, v_stack.location_flag, v_stack.division_flag,
       'held', p_source)
    on conflict on constraint industry_project_stock_stack_key do update
      set quantity = industry_project_stock.quantity + excluded.quantity,
          status   = 'held',
          seen_at  = now();
    v_left := v_left - v_take;
  end loop;

  return coalesce(p_quantity, 0) - v_left;
end;
$$;

revoke execute on function public.industry_project_stock_place_units(uuid, bigint, text, bigint, uuid, bigint, bigint[], bigint)
  from public, anon, authenticated;
grant execute on function public.industry_project_stock_place_units(uuid, bigint, text, bigint, uuid, bigint, bigint[], bigint)
  to service_role;

-- ── industry_project_stock_reconcile ──────────────────────────────────────
-- Bring the stock rows level with the assets of one holder, after an asset
-- pull of that holder: a corporation (corp-assets) or a character
-- (character-assets). Name exactly one of the two.
--
--   1. Follow. Each row of the holder, and each row whose stack the holder has
--      now, is looked up by item id. A stack that is there keeps its
--      allocation and gets its new place (and its new holder, when the stack
--      went between the corporation of the project and a character of the
--      project's owner). A 'lost' row whose stack is seen again is 'held'
--      again.
--   2. Shrunk. A stack that holds fewer units than its rows: the project that
--      was made first keeps its units, and the later rows lose the difference
--      ('auto' before 'manual' in one project).
--   3. Gone. A row whose stack is not there any more (stacked into another
--      stack, split, repackaged, moved out).
--      The units that steps 2 and 3 took away are looked for among the free
--      units of the type that the same holder has in the same place, and the
--      allocation goes there. Units that are not found: an 'auto' row is
--      removed (step 4 finds delivered units again), a 'manual' row stays with
--      its last place and status 'lost' when its stack is gone.
--   4. Delivered units (a corporation only). For each open project of the
--      corporation, oldest first, and each need: the 'auto' rows are made
--      equal to D, the units delivered to the freelance jobs of the need (not
--      more than the need). Too few: free stock of the corporation is
--      allocated, first the stacks in a delivery office of the need's jobs,
--      then the stack with the most free units. Too many (a job was taken off
--      the need): the smallest rows go first. The function never allocates
--      more than D by itself: stock above the delivered count can be for
--      anything.
--
-- Service role only. It runs after each asset reconcile, and from the project
-- page when a link or the status of a project changed. Returns the count of
-- rows it changed in steps 2 to 4.
create or replace function public.industry_project_stock_reconcile(
  p_corporation_id  bigint default null,
  p_registration_id uuid   default null
)
returns integer
language plpgsql
set search_path to 'public'
as $$
declare
  v_ids       uuid[];
  v_found     uuid[];
  v_displaced jsonb := '[]'::jsonb;
  v_row       record;
  v_unit      jsonb;
  v_keep      bigint;
  v_placed    bigint;
  v_left      bigint;
  v_take      bigint;
  v_auto      bigint;
  v_changed   integer := 0;
begin
  if (p_corporation_id is null) = (p_registration_id is null) then
    raise exception 'name one holder: a corporation or a registration' using errcode = '22023';
  end if;

  -- Most asset pulls are of a holder with no project and no stock row.
  if not exists (
       select 1 from industry_project_stock s
       where s.corporation_id = p_corporation_id
          or s.registration_id = p_registration_id
          or exists (select 1 from corp_asset_version v
                     where v.item_id = s.item_id and v.is_current and v.corporation_id = p_corporation_id)
          or exists (select 1 from character_asset_version v
                     where v.item_id = s.item_id and v.is_current and v.registration_id = p_registration_id)
     )
     and not exists (
       select 1 from industry_project p
       where p.corporation_id = p_corporation_id and p.status = 'open'
     )
  then
    return 0;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('industry_project_stock', 0));

  select coalesce(array_agg(s.id), '{}'::uuid[])
  into v_ids
  from industry_project_stock s
  where s.corporation_id = p_corporation_id
     or s.registration_id = p_registration_id
     or exists (select 1 from corp_asset_version v
                where v.item_id = s.item_id and v.is_current and v.corporation_id = p_corporation_id)
     or exists (select 1 from character_asset_version v
                where v.item_id = s.item_id and v.is_current and v.registration_id = p_registration_id);

  -- 1. Follow.
  with place as (
    select s.id, pl.corporation_id, pl.registration_id,
           pl.root_location_id, pl.root_location_type, pl.location_flag, pl.division_flag
    from industry_project_stock s
    join industry_project p on p.id = s.project_id
    cross join lateral industry_project_stack_place(s.item_id) pl
    where s.id = any(v_ids)
      and pl.type_id = s.type_id
      and (
        pl.corporation_id = p.corporation_id
        or pl.registration_id in (select r.id from registration r where r.user_id = p.user_id)
      )
  ),
  moved as (
    update industry_project_stock s
    set corporation_id     = place.corporation_id,
        registration_id    = place.registration_id,
        root_location_id   = place.root_location_id,
        root_location_type = place.root_location_type,
        location_flag      = place.location_flag,
        division_flag      = place.division_flag,
        seen_at            = now(),
        status             = 'held'
    from place
    where s.id = place.id
    returning s.id
  )
  select coalesce(array_agg(m.id), '{}'::uuid[]) into v_found from moved m;

  -- 2. Shrunk.
  for v_row in
    select s.id, s.project_id, s.type_id, s.source, s.quantity,
           s.corporation_id, s.registration_id, s.root_location_id,
           pl.quantity - coalesce(sum(s.quantity) over (
             partition by s.item_id
             order by p.created_at, p.id, s.source
             rows between unbounded preceding and 1 preceding
           ), 0) as room
    from industry_project_stock s
    join industry_project p on p.id = s.project_id
    cross join lateral industry_project_stack_place(s.item_id) pl
    where s.id = any(v_found)
    order by p.created_at, p.id, s.source
  loop
    v_keep := greatest(0, least(v_row.quantity, v_row.room));
    continue when v_keep = v_row.quantity;
    if v_keep = 0 then
      delete from industry_project_stock where id = v_row.id;
    else
      update industry_project_stock set quantity = v_keep where id = v_row.id;
    end if;
    v_changed := v_changed + 1;
    v_displaced := v_displaced || jsonb_build_object(
      'project_id', v_row.project_id, 'type_id', v_row.type_id, 'source', v_row.source,
      'corporation_id', v_row.corporation_id, 'registration_id', v_row.registration_id,
      'root_location_id', v_row.root_location_id, 'quantity', v_row.quantity - v_keep
    );
  end loop;

  -- 3. Gone.
  for v_row in
    select s.id, s.project_id, s.type_id, s.source, s.quantity,
           s.corporation_id, s.registration_id, s.root_location_id
    from industry_project_stock s
    join industry_project p on p.id = s.project_id
    where s.id = any(v_ids)
      and not (s.id = any(v_found))
      and s.status = 'held'
    order by p.created_at, p.id, s.source
  loop
    v_placed := case
      when v_row.root_location_id is null then 0
      else industry_project_stock_place_units(
             v_row.project_id, v_row.type_id, v_row.source,
             v_row.corporation_id, v_row.registration_id,
             v_row.root_location_id, null, v_row.quantity)
    end;
    v_left := v_row.quantity - v_placed;
    if v_left > 0 and v_row.source = 'manual' then
      update industry_project_stock set quantity = v_left, status = 'lost' where id = v_row.id;
    else
      delete from industry_project_stock where id = v_row.id;
    end if;
    v_changed := v_changed + 1;
  end loop;

  -- The units that step 2 took away, in the same place.
  for v_unit in select * from jsonb_array_elements(v_displaced)
  loop
    continue when v_unit->>'root_location_id' is null;
    perform industry_project_stock_place_units(
      (v_unit->>'project_id')::uuid, (v_unit->>'type_id')::bigint, v_unit->>'source',
      (v_unit->>'corporation_id')::bigint, (v_unit->>'registration_id')::uuid,
      (v_unit->>'root_location_id')::bigint, null, (v_unit->>'quantity')::bigint);
  end loop;

  -- 4. Delivered units.
  if p_corporation_id is not null then
    for v_row in
      select p.id as project_id, n.type_id,
             least(n.quantity, coalesce((
               select sum(case
                            when j.submission_multiplier > 0
                              then floor(j.progress_current / j.submission_multiplier)
                            else j.progress_current
                          end)
               from industry_project_binding b
               join corp_freelance_job j on j.job_id = b.job_id
               where b.project_id = p.id and b.type_id = n.type_id
             ), 0))::bigint as delivered,
             array(
               select distinct o.id
               from industry_project_binding b
               join corp_freelance_job j on j.job_id = b.job_id
               cross join lateral unnest(j.office_location_ids) as o(id)
               where b.project_id = p.id and b.type_id = n.type_id
             ) as offices
      from industry_project p
      join industry_project_need n on n.project_id = p.id
      where p.corporation_id = p_corporation_id
        and p.status = 'open'
      order by p.created_at, p.id, n.position, n.type_id
    loop
      select coalesce(sum(s.quantity), 0)
      into v_auto
      from industry_project_stock s
      where s.project_id = v_row.project_id
        and s.type_id = v_row.type_id
        and s.source = 'auto'
        and s.status = 'held';

      if v_auto < v_row.delivered then
        v_placed := industry_project_stock_place_units(
          v_row.project_id, v_row.type_id, 'auto',
          p_corporation_id, null, null, v_row.offices, v_row.delivered - v_auto);
        v_changed := v_changed + (v_placed > 0)::integer;
      elsif v_auto > v_row.delivered then
        v_left := v_auto - v_row.delivered;
        for v_unit in
          select to_jsonb(s) from industry_project_stock s
          where s.project_id = v_row.project_id
            and s.type_id = v_row.type_id
            and s.source = 'auto'
            and s.status = 'held'
          order by s.quantity, s.id
        loop
          exit when v_left <= 0;
          v_take := least(v_left, (v_unit->>'quantity')::bigint);
          if v_take = (v_unit->>'quantity')::bigint then
            delete from industry_project_stock where id = (v_unit->>'id')::uuid;
          else
            update industry_project_stock set quantity = quantity - v_take where id = (v_unit->>'id')::uuid;
          end if;
          v_left := v_left - v_take;
          v_changed := v_changed + 1;
        end loop;
      end if;
    end loop;
  end if;

  return v_changed;
end;
$$;

revoke execute on function public.industry_project_stock_reconcile(bigint, uuid) from public, anon, authenticated;
grant execute on function public.industry_project_stock_reconcile(bigint, uuid) to service_role;

-- ── industry_project_stock_allocate ───────────────────────────────────────
-- The owner's allocation by hand: set the 'manual' row of one stack in one
-- project to p_quantity units; null is every free unit of the stack, 0 is a
-- release. p_user_id is the account that asks, checked by the caller (the
-- server action, from the cookie session): the function refuses a project
-- that is not that account's, a project that is closed, a stack that is not
-- held by the project's corporation or by a character of the account, an item
-- that is not on the bill, and more units than the stack has free. Service
-- role only, since the free count reads the rows of every account. Returns
-- the units the row holds after.
create or replace function public.industry_project_stock_allocate(
  p_user_id    uuid,
  p_project_id uuid,
  p_item_id    bigint,
  p_quantity   bigint default null
)
returns bigint
language plpgsql
set search_path to 'public'
as $$
declare
  v_project record;
  v_stack   record;
  v_taken   bigint;
  v_free    bigint;
  v_want    bigint;
begin
  perform pg_advisory_xact_lock(hashtextextended('industry_project_stock', 0));

  select p.id, p.corporation_id, p.status
  into v_project
  from industry_project p
  where p.id = p_project_id and p.user_id = p_user_id;
  if not found then
    raise exception 'not a project of this account' using errcode = '42501';
  end if;
  if v_project.status <> 'open' then
    raise exception 'the project is closed' using errcode = 'PT409';
  end if;

  select * into v_stack from industry_project_stack_place(p_item_id);
  if not found then
    raise exception 'the stack is not in the assets now' using errcode = 'P0002';
  end if;
  if not (
    coalesce(v_stack.corporation_id = v_project.corporation_id, false)
    or exists (select 1 from registration r where r.id = v_stack.registration_id and r.user_id = p_user_id)
  ) then
    raise exception 'not a stack of this project''s corporation or of this account' using errcode = '42501';
  end if;
  if not exists (
    select 1 from industry_project_need n
    where n.project_id = p_project_id and n.type_id = v_stack.type_id
  ) then
    raise exception 'the item is not on the bill of the project' using errcode = '22023';
  end if;

  select coalesce(sum(s.quantity), 0)
  into v_taken
  from industry_project_stock s
  where s.item_id = p_item_id
    and s.status = 'held'
    and not (s.project_id = p_project_id and s.source = 'manual');
  v_free := v_stack.quantity - v_taken;
  v_want := coalesce(p_quantity, greatest(v_free, 0));

  if v_want < 0 then
    raise exception 'the quantity must be 0 or more' using errcode = '22023';
  end if;
  if v_want > v_free then
    raise exception 'only % units of the stack are free', greatest(v_free, 0) using errcode = 'PT409';
  end if;

  if v_want = 0 then
    delete from industry_project_stock
    where project_id = p_project_id and item_id = p_item_id and source = 'manual';
    return 0;
  end if;

  insert into industry_project_stock
    (project_id, type_id, item_id, corporation_id, registration_id, quantity,
     root_location_id, root_location_type, location_flag, division_flag, status, source, allocated_by)
  values
    (p_project_id, v_stack.type_id, p_item_id, v_stack.corporation_id, v_stack.registration_id, v_want,
     v_stack.root_location_id, v_stack.root_location_type, v_stack.location_flag, v_stack.division_flag,
     'held', 'manual', p_user_id)
  on conflict on constraint industry_project_stock_stack_key do update
    set quantity           = excluded.quantity,
        type_id            = excluded.type_id,
        corporation_id     = excluded.corporation_id,
        registration_id    = excluded.registration_id,
        root_location_id   = excluded.root_location_id,
        root_location_type = excluded.root_location_type,
        location_flag      = excluded.location_flag,
        division_flag      = excluded.division_flag,
        status             = 'held',
        seen_at            = now(),
        allocated_by       = excluded.allocated_by,
        allocated_at       = now();
  return v_want;
end;
$$;

revoke execute on function public.industry_project_stock_allocate(uuid, uuid, bigint, bigint) from public, anon, authenticated;
grant execute on function public.industry_project_stock_allocate(uuid, uuid, bigint, bigint) to service_role;

-- ── industry_project_stock_move ───────────────────────────────────────────
-- Move one 'manual' row to another open project of the same account that has
-- the item on its bill. The units stay on their stack, so the rule holds with
-- no count. A 'lost' row is not moved: its stack is gone. Service role only;
-- p_user_id as above. Returns the units the row of the other project holds
-- after.
create or replace function public.industry_project_stock_move(
  p_user_id       uuid,
  p_stock_id      uuid,
  p_to_project_id uuid
)
returns bigint
language plpgsql
set search_path to 'public'
as $$
declare
  v_row   record;
  v_total bigint;
begin
  perform pg_advisory_xact_lock(hashtextextended('industry_project_stock', 0));

  select s.*
  into v_row
  from industry_project_stock s
  join industry_project p on p.id = s.project_id
  where s.id = p_stock_id and p.user_id = p_user_id;
  if not found then
    raise exception 'not stock of a project of this account' using errcode = '42501';
  end if;
  if v_row.source <> 'manual' or v_row.status <> 'held' then
    raise exception 'only stock that was allocated by hand, and is not lost, can be moved' using errcode = 'PT409';
  end if;
  if v_row.project_id = p_to_project_id then
    return v_row.quantity;
  end if;
  if not exists (
    select 1 from industry_project p
    where p.id = p_to_project_id and p.user_id = p_user_id and p.status = 'open'
  ) then
    raise exception 'not an open project of this account' using errcode = '42501';
  end if;
  if not exists (
    select 1 from industry_project_need n
    where n.project_id = p_to_project_id and n.type_id = v_row.type_id
  ) then
    raise exception 'the item is not on the bill of the other project' using errcode = '22023';
  end if;

  delete from industry_project_stock where id = p_stock_id;
  insert into industry_project_stock
    (project_id, type_id, item_id, corporation_id, registration_id, quantity,
     root_location_id, root_location_type, location_flag, division_flag,
     seen_at, status, source, allocated_by)
  values
    (p_to_project_id, v_row.type_id, v_row.item_id, v_row.corporation_id, v_row.registration_id, v_row.quantity,
     v_row.root_location_id, v_row.root_location_type, v_row.location_flag, v_row.division_flag,
     v_row.seen_at, 'held', 'manual', p_user_id)
  on conflict on constraint industry_project_stock_stack_key do update
    set quantity     = industry_project_stock.quantity + excluded.quantity,
        status       = 'held',
        allocated_by = excluded.allocated_by,
        allocated_at = now()
  returning quantity into v_total;
  return v_total;
end;
$$;

revoke execute on function public.industry_project_stock_move(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.industry_project_stock_move(uuid, uuid, uuid) to service_role;

-- ── a closed project releases its stock ───────────────────────────────────
-- Closing a project (status 'done') releases its allocations: the build used
-- the items, and what is left is free for the next project. Invoker rights:
-- the owner's update runs it, and the delete policy above lets the owner
-- remove the rows.
create or replace function public.industry_project_release_stock()
returns trigger
language plpgsql
set search_path to 'public'
as $$
begin
  delete from industry_project_stock where project_id = new.id;
  return null;
end;
$$;

create trigger industry_project_release_stock
  after update of status on public.industry_project
  for each row
  when (new.status = 'done' and old.status is distinct from new.status)
  execute function public.industry_project_release_stock();
