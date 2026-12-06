-- SQL-level coverage for stage 5 of the industry projects (docs/industry-
-- project/design.md, section 10 "Stock"): the rules Postgres holds for the
-- stock that a project holds.
--
--   * industry_project_stack_place() finds the root place, the stack's flag
--     and the hangar of a stack, for a corporation and for a character;
--   * industry_project_stock_reconcile() gives the delivered units of a need
--     a stack: the oldest project first, the stacks in the delivery office
--     first, never more than the delivered count, and it takes units back
--     when a job leaves the need;
--   * one unit, one project: an allocation by hand takes only free units,
--     across the projects of every account;
--   * a stack that moved keeps its allocation and gets its new place; a stack
--     that shrank leaves its units to the oldest project; the units of a
--     stack that is gone are found again in the same place, or the row is
--     'lost' (by hand) or removed (automatic);
--   * a stack that went to a character of the owner is followed there, and
--     one that went to another account is lost;
--   * only the service role runs the writers; the owner reads and releases
--     the rows of their projects, and a stranger reads none;
--   * a project that is closed releases its stock, and a project that is
--     deleted takes its rows with it.
--
-- Run against a THROWAWAY database from the repo root (it creates stand-in
-- tables named after the real ones): DATABASE_URL='postgresql://…/throwaway'
-- pnpm run test:sql. Everything runs in one transaction and rolls back.
begin;

do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
do $$ begin create role service_role nologin bypassrls; exception when duplicate_object then null; end $$;

create schema if not exists auth;
create or replace function auth.uid() returns uuid
language sql stable
as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;

-- Stand-ins for the tables the functions and the policies read, with only
-- the columns they use.
create table public.registration (
  id             uuid primary key,
  user_id        uuid not null,
  corporation_id bigint
);
grant select on public.registration to authenticated;

create table public.industry_project (
  id             uuid        primary key,
  user_id        uuid        not null,
  corporation_id bigint,
  status         text        not null default 'open' check (status in ('open', 'done')),
  created_at     timestamptz not null default now()
);
alter table public.industry_project enable row level security;
create policy "Users manage own industry projects"
  on public.industry_project for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.industry_project to authenticated;

create table public.industry_project_need (
  project_id uuid   not null references public.industry_project(id) on delete cascade,
  type_id    bigint not null,
  quantity   bigint not null check (quantity > 0),
  position   int    not null default 0,
  primary key (project_id, type_id)
);
alter table public.industry_project_need enable row level security;
create policy "Users manage needs of own industry projects"
  on public.industry_project_need for all to authenticated
  using (exists (select 1 from public.industry_project p
                 where p.id = industry_project_need.project_id and p.user_id = (select auth.uid())));
grant select, insert, delete on public.industry_project_need to authenticated;

create table public.corp_freelance_job (
  job_id                uuid     primary key,
  corporation_id        bigint   not null,
  progress_current      bigint   not null default 0,
  office_location_ids   bigint[] not null default '{}',
  submission_multiplier numeric
);
create table public.industry_project_binding (
  job_id     uuid   primary key references public.corp_freelance_job(job_id) on delete cascade,
  project_id uuid   not null,
  type_id    bigint not null,
  foreign key (project_id, type_id)
    references public.industry_project_need(project_id, type_id) on delete cascade
);

-- The two asset tables and their place tables (the location split), with the
-- member and owner read policies.
create table public.corp_asset_version (
  id             bigint generated always as identity primary key,
  item_id        bigint not null,
  corporation_id bigint not null,
  type_id        bigint not null,
  location_id    bigint,
  location_flag  text,
  location_type  text,
  quantity       bigint,
  is_current     boolean not null default true
);
create unique index corp_asset_version_current_item_idx on public.corp_asset_version (item_id) where is_current;
create table public.corp_asset_location (
  asset_id       bigint primary key references public.corp_asset_version (id) on delete cascade,
  corporation_id bigint not null,
  location_id    bigint not null,
  location_flag  text,
  location_type  text
);
create table public.character_asset_version (
  id              bigint generated always as identity primary key,
  item_id         bigint not null,
  registration_id uuid   not null,
  type_id         bigint not null,
  location_id     bigint,
  location_flag   text,
  location_type   text,
  quantity        bigint,
  is_current      boolean not null default true
);
create unique index character_asset_version_current_item_idx on public.character_asset_version (item_id) where is_current;
create table public.character_asset_location (
  asset_id        bigint primary key references public.character_asset_version (id) on delete cascade,
  registration_id uuid   not null,
  location_id     bigint not null,
  location_flag   text,
  location_type   text
);
alter table public.corp_asset_version       enable row level security;
alter table public.corp_asset_location      enable row level security;
alter table public.character_asset_version  enable row level security;
alter table public.character_asset_location enable row level security;
create policy "members" on public.corp_asset_version for select to authenticated
  using (corporation_id in (select r.corporation_id from public.registration r where r.user_id = (select auth.uid())));
create policy "members" on public.corp_asset_location for select to authenticated
  using (corporation_id in (select r.corporation_id from public.registration r where r.user_id = (select auth.uid())));
create policy "owner" on public.character_asset_version for select to authenticated
  using (registration_id in (select r.id from public.registration r where r.user_id = (select auth.uid())));
create policy "owner" on public.character_asset_location for select to authenticated
  using (registration_id in (select r.id from public.registration r where r.user_id = (select auth.uid())));
grant select on public.corp_asset_version, public.corp_asset_location,
                public.character_asset_version, public.character_asset_location to authenticated;

-- The table, the functions and the trigger under test, verbatim from
-- migration 20261206175250 minus the auth.users foreign key.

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
  allocated_by       uuid,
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

grant usage on schema public to authenticated;

-- ── Helpers of this test ──────────────────────────────────────────────────
-- An asset pull as the reconcile sees it: the current row of an item is
-- closed and a new one is written.
create function public.test_gone(p_item bigint) returns void
language sql as $$
  update public.corp_asset_version set is_current = false where item_id = p_item and is_current;
  update public.character_asset_version set is_current = false where item_id = p_item and is_current;
$$;
-- An item of corporation 98000001 inside another item of it.
create function public.test_corp_put(p_item bigint, p_type bigint, p_quantity bigint, p_parent bigint, p_flag text)
returns void
language sql as $$
  select public.test_gone(p_item);
  insert into public.corp_asset_version (item_id, corporation_id, type_id, location_id, location_flag, location_type, quantity)
  values (p_item, 98000001, p_type, p_parent, p_flag, 'item', p_quantity);
$$;
-- A root item of corporation 98000001 in a station.
create function public.test_corp_root(p_item bigint, p_type bigint, p_quantity bigint, p_place bigint, p_flag text)
returns void
language sql as $$
  select public.test_gone(p_item);
  with v as (
    insert into public.corp_asset_version (item_id, corporation_id, type_id, quantity)
    values (p_item, 98000001, p_type, p_quantity)
    returning id
  )
  insert into public.corp_asset_location (asset_id, corporation_id, location_id, location_flag, location_type)
  select v.id, 98000001, p_place, p_flag, 'station' from v;
$$;
-- A root item of a character in a station.
create function public.test_char_root(p_item bigint, p_registration uuid, p_type bigint, p_quantity bigint, p_place bigint, p_flag text)
returns void
language sql as $$
  select public.test_gone(p_item);
  with v as (
    insert into public.character_asset_version (item_id, registration_id, type_id, quantity)
    values (p_item, p_registration, p_type, p_quantity)
    returning id
  )
  insert into public.character_asset_location (asset_id, registration_id, location_id, location_flag, location_type)
  select v.id, p_registration, p_place, p_flag, 'station' from v;
$$;
-- The units of one stack that one project holds.
create function public.test_held(p_project uuid, p_item bigint, p_source text) returns bigint
language sql as $$
  select coalesce(sum(s.quantity), 0)::bigint
  from public.industry_project_stock s
  where s.project_id = p_project and s.item_id = p_item and s.source = p_source and s.status = 'held';
$$;
-- One stock row as text, or null.
create function public.test_row(p_project uuid, p_item bigint, p_source text) returns text
language sql as $$
  select (s.quantity, s.status, s.corporation_id, s.registration_id,
          s.root_location_id, s.location_flag, s.division_flag)::text
  from public.industry_project_stock s
  where s.project_id = p_project and s.item_id = p_item and s.source = p_source;
$$;
create function public.test_is(p_label text, p_got text, p_want text) returns void
language plpgsql as $$
begin
  if p_got is distinct from p_want then
    raise exception '%: got %, expected %', p_label, coalesce(p_got, 'null'), coalesce(p_want, 'null');
  end if;
end $$;
-- Run a statement that must fail with one SQLSTATE.
create function public.test_refused(p_label text, p_sql text, p_state text) returns void
language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlstate = p_state then return; end if;
    raise exception '%: failed with % (%), expected %', p_label, sqlstate, sqlerrm, p_state;
  end;
  raise exception '%: was not refused', p_label;
end $$;

-- ── Fixtures ──────────────────────────────────────────────────────────────
-- Alice (a…) has two characters in corporation 98000001 and owns P1 (the
-- oldest project) and P2 there. Bob (b…) is in the same corporation and owns
-- P3 there: another account on the same stacks. Carol (c…) is a stranger.
-- Each scenario below has its own item type (1 to 6), so one does not move
-- the counts of another. Station 60000001 holds office 9001 (with container
-- 9003 in hangar 2), station 60000002 holds office 9002.
insert into public.registration (id, user_id, corporation_id) values
  ('a1000000-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000000', 98000001),
  ('a2000000-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000000', 98000001),
  ('b1000000-0000-0000-0000-000000000000', 'b0000000-0000-0000-0000-000000000000', 98000001),
  ('c1000000-0000-0000-0000-000000000000', 'c0000000-0000-0000-0000-000000000000', 98000009);

insert into public.industry_project (id, user_id, corporation_id, status, created_at) values
  ('00000000-0000-0000-0000-0000000000a1', 'a0000000-0000-0000-0000-000000000000', 98000001, 'open', '2026-12-01'),
  ('00000000-0000-0000-0000-0000000000a2', 'a0000000-0000-0000-0000-000000000000', 98000001, 'open', '2026-12-02'),
  ('00000000-0000-0000-0000-0000000000b1', 'b0000000-0000-0000-0000-000000000000', 98000001, 'open', '2026-12-03');
insert into public.industry_project_need (project_id, type_id, quantity)
select p.id, t, 100
from public.industry_project p
cross join generate_series(1, 6) t
where p.user_id = 'a0000000-0000-0000-0000-000000000000' or t <= 2;

select public.test_corp_root(9001, 27, 1, 60000001, 'OfficeFolder');
select public.test_corp_root(9002, 27, 1, 60000002, 'OfficeFolder');
select public.test_corp_put(9003, 17366, 1, 9001, 'CorpSAG2');

-- ── Where a stack is ──────────────────────────────────────────────────────
select public.test_corp_put(1001, 1, 170, 9001, 'CorpSAG3');
select public.test_corp_put(1002, 1, 300, 9002, 'CorpSAG1');
select public.test_corp_put(1003, 1, 40, 9003, 'Unlocked');
select public.test_corp_root(1004, 2, 20, 60000001, 'CorpDeliveries');
select public.test_char_root(2001, 'a1000000-0000-0000-0000-000000000000', 2, 60, 60000002, 'Hangar');

select public.test_is('a stack in a hangar division',
  (select pl::text from public.industry_project_stack_place(1001) pl),
  '(98000001,,1,170,60000001,station,CorpSAG3,CorpSAG3)');
select public.test_is('a stack in a container in a hangar division',
  (select pl::text from public.industry_project_stack_place(1003) pl),
  '(98000001,,1,40,60000001,station,Unlocked,CorpSAG2)');
select public.test_is('a stack in the deliveries hangar',
  (select pl::text from public.industry_project_stack_place(1004) pl),
  '(98000001,,2,20,60000001,station,CorpDeliveries,CorpDeliveries)');
select public.test_is('a stack of a character',
  (select pl::text from public.industry_project_stack_place(2001) pl),
  '(,a1000000-0000-0000-0000-000000000000,2,60,60000002,station,Hangar,Hangar)');
select public.test_is('an item that is not in the assets',
  (select count(*)::text from public.industry_project_stack_place(424242)), '0');

-- ── Delivered units get a stack (type 1) ──────────────────────────────────
-- j1 gave P1 120 units (the need is 100). j2 gave P2 80 units and j3 gave it
-- 21 progress at 2 for a unit, 10 units. The delivery office is in station
-- 60000001, so stacks there come first, though stack 1002 is the largest.
insert into public.corp_freelance_job (job_id, corporation_id, progress_current, office_location_ids, submission_multiplier) values
  ('00000000-0000-0000-0000-000000000001', 98000001, 120, '{60000001}', 1),
  ('00000000-0000-0000-0000-000000000002', 98000001, 80,  '{60000001}', null),
  ('00000000-0000-0000-0000-000000000003', 98000001, 21,  '{}',         2);
insert into public.industry_project_binding (job_id, project_id, type_id) values
  ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', 1),
  ('00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000a2', 1),
  ('00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000a2', 1);

do $$
declare
  p1 constant uuid := '00000000-0000-0000-0000-0000000000a1';
  p2 constant uuid := '00000000-0000-0000-0000-0000000000a2';
  n int;
begin
  perform public.industry_project_stock_reconcile(98000001);
  perform public.test_is('P1, the oldest, takes 100 of the office stack', public.test_held(p1, 1001, 'auto')::text, '100');
  perform public.test_is('P2 takes what the office stack has left', public.test_held(p2, 1001, 'auto')::text, '70');
  perform public.test_is('P2 takes the rest in the same station', public.test_held(p2, 1003, 'auto')::text, '20');
  perform public.test_is('the stack in the other station is not touched',
    (select count(*)::text from public.industry_project_stock where item_id = 1002), '0');
  perform public.test_is('an automatic row has its place',
    public.test_row(p2, 1003, 'auto'), '(20,held,98000001,,60000001,Unlocked,CorpSAG2)');
  perform public.test_is('never more than the delivered count',
    (select sum(quantity)::text from public.industry_project_stock where source = 'auto'), '190');

  n := public.industry_project_stock_reconcile(98000001);
  perform public.test_is('a second run changes nothing', n::text, '0');

  perform public.test_is('the stacks list counts every project',
    (select allocated::text from public.industry_project_stock_stacks(98000001, '{}', '{1}') where item_id = 1001), '170');

  -- j3 leaves P2: 80 delivered now. The smallest row gives the 10 back.
  delete from public.industry_project_binding where job_id = '00000000-0000-0000-0000-000000000003';
  perform public.industry_project_stock_reconcile(98000001);
  perform public.test_is('trim: the smallest row first', public.test_held(p2, 1003, 'auto')::text, '10');
  perform public.test_is('trim: the other row stays', public.test_held(p2, 1001, 'auto')::text, '70');

  -- The container stack is gone and nothing of the type is free in its
  -- station: the automatic row is removed, and the delivered units get a
  -- stack again, in the other station.
  perform public.test_gone(1003);
  perform public.industry_project_stock_reconcile(98000001);
  perform public.test_is('an automatic row of a stack that is gone is removed',
    (select count(*)::text from public.industry_project_stock where item_id = 1003), '0');
  perform public.test_is('its units get a stack again', public.test_held(p2, 1002, 'auto')::text, '10');

  -- j2 leaves P2 too: nothing is delivered to it, so it holds no automatic row.
  delete from public.industry_project_binding where job_id = '00000000-0000-0000-0000-000000000002';
  perform public.industry_project_stock_reconcile(98000001);
  perform public.test_is('no delivery, no automatic row',
    (select count(*)::text from public.industry_project_stock where project_id = p2), '0');
  perform public.test_is('P1 keeps its units', public.test_held(p1, 1001, 'auto')::text, '100');
end $$;

-- ── One unit, one project: the allocation by hand (type 2) ────────────────
select public.test_corp_put(1101, 2, 300, 9001, 'CorpSAG1');
select public.test_corp_put(1901, 7, 5, 9001, 'CorpSAG1');

do $$
declare
  alice constant text := '''a0000000-0000-0000-0000-000000000000''';
  bob   constant text := '''b0000000-0000-0000-0000-000000000000''';
  p1t   constant text := '''00000000-0000-0000-0000-0000000000a1''';
  p2t   constant text := '''00000000-0000-0000-0000-0000000000a2''';
  p3t   constant text := '''00000000-0000-0000-0000-0000000000b1''';
  a  constant uuid := 'a0000000-0000-0000-0000-000000000000';
  b  constant uuid := 'b0000000-0000-0000-0000-000000000000';
  p1 constant uuid := '00000000-0000-0000-0000-0000000000a1';
  p2 constant uuid := '00000000-0000-0000-0000-0000000000a2';
  p3 constant uuid := '00000000-0000-0000-0000-0000000000b1';
  n bigint;
  r uuid;
begin
  n := public.industry_project_stock_allocate(a, p1, 1101);
  perform public.test_is('no quantity takes every free unit', n::text, '300');
  perform public.test_refused('a project of another account takes units that are held',
    format('select public.industry_project_stock_allocate(%s, %s, 1101, 1)', bob, p3t), 'PT409');

  n := public.industry_project_stock_allocate(a, p1, 1101, 120);
  perform public.test_is('a quantity sets the row', public.test_held(p1, 1101, 'manual')::text, '120');
  n := public.industry_project_stock_allocate(b, p3, 1101, 180);
  perform public.test_is('the other account takes the free units', public.test_held(p3, 1101, 'manual')::text, '180');
  perform public.test_refused('one unit more than the stack has free',
    format('select public.industry_project_stock_allocate(%s, %s, 1101, 181)', bob, p3t), 'PT409');
  perform public.test_refused('a second project of the owner takes a unit that is held',
    format('select public.industry_project_stock_allocate(%s, %s, 1101, 1)', alice, p2t), 'PT409');
  n := public.industry_project_stock_allocate(a, p2, 1101);
  perform public.test_is('every free unit of a full stack is none', n::text, '0');
  perform public.test_is('and it writes no row', public.test_row(p2, 1101, 'manual'), null);
  perform public.test_is('the stack is never given twice',
    (select sum(quantity)::text from public.industry_project_stock where item_id = 1101 and status = 'held'), '300');

  perform public.test_refused('the project of another account',
    format('select public.industry_project_stock_allocate(%s, %s, 1101, 1)', bob, p1t), '42501');
  perform public.test_refused('an item that is not on the bill',
    format('select public.industry_project_stock_allocate(%s, %s, 1901, 1)', alice, p1t), '22023');
  perform public.test_refused('a stack of a character of another account',
    format('select public.industry_project_stock_allocate(%s, %s, 2001, 1)', bob, p3t), '42501');
  perform public.test_refused('a stack that is not in the assets',
    format('select public.industry_project_stock_allocate(%s, %s, 424242, 1)', alice, p1t), 'P0002');
  perform public.test_refused('a quantity below 0',
    format('select public.industry_project_stock_allocate(%s, %s, 1101, -1)', alice, p1t), '22023');

  n := public.industry_project_stock_allocate(a, p1, 1004);
  perform public.test_is('a stack in the deliveries hangar',
    public.test_row(p1, 1004, 'manual'), '(20,held,98000001,,60000001,CorpDeliveries,CorpDeliveries)');
  n := public.industry_project_stock_allocate(a, p1, 2001, 40);
  perform public.test_is('a stack of the owner''s character',
    public.test_row(p1, 2001, 'manual'),
    '(40,held,,a1000000-0000-0000-0000-000000000000,60000002,Hangar,Hangar)');

  n := public.industry_project_stock_allocate(a, p1, 1004, 0);
  perform public.test_is('0 releases the row', public.test_row(p1, 1004, 'manual'), null);

  -- Move: the units stay on their stack and count for the other project.
  select id into r from public.industry_project_stock where project_id = p1 and item_id = 1101 and source = 'manual';
  n := public.industry_project_stock_move(a, r, p2);
  perform public.test_is('a moved row', public.test_held(p2, 1101, 'manual')::text, '120');
  perform public.test_is('leaves its project', public.test_row(p1, 1101, 'manual'), null);

  n := public.industry_project_stock_allocate(a, p2, 2001, 20);
  select id into r from public.industry_project_stock where project_id = p1 and item_id = 2001 and source = 'manual';
  n := public.industry_project_stock_move(a, r, p2);
  perform public.test_is('a move onto a row of the same stack adds', n::text, '60');
  perform public.test_is('and leaves one row',
    (select count(*)::text from public.industry_project_stock where item_id = 2001), '1');

  select id into r from public.industry_project_stock where project_id = p2 and item_id = 1101 and source = 'manual';
  perform public.test_refused('a move by another account',
    format('select public.industry_project_stock_move(%s, %L, %s)', bob, r, p3t), '42501');
  perform public.test_refused('a move to the project of another account',
    format('select public.industry_project_stock_move(%s, %L, %s)', alice, r, p3t), '42501');
  select id into r from public.industry_project_stock where project_id = p1 and item_id = 1001 and source = 'auto';
  perform public.test_refused('a move of an automatic row',
    format('select public.industry_project_stock_move(%s, %L, %s)', alice, r, p2t), 'PT409');
end $$;

-- ── A stack that moved, shrank, merged, is lost, changed hands ────────────
do $$
declare
  a  constant uuid := 'a0000000-0000-0000-0000-000000000000';
  p1 constant uuid := '00000000-0000-0000-0000-0000000000a1';
  p2 constant uuid := '00000000-0000-0000-0000-0000000000a2';
  n bigint;
begin
  -- Moved (type 3): the allocation stays, the place is new.
  perform public.test_corp_put(1201, 3, 50, 9001, 'CorpSAG3');
  n := public.industry_project_stock_allocate(a, p1, 1201);
  perform public.test_corp_put(1201, 3, 50, 9002, 'CorpSAG4');
  perform public.industry_project_stock_reconcile(98000001);
  perform public.test_is('a stack that moved keeps its units and gets its place',
    public.test_row(p1, 1201, 'manual'), '(50,held,98000001,,60000002,CorpSAG4,CorpSAG4)');

  -- Shrunk (type 4): the project that was made first keeps its units.
  perform public.test_corp_put(1301, 4, 100, 9001, 'CorpSAG1');
  n := public.industry_project_stock_allocate(a, p2, 1301, 40);
  n := public.industry_project_stock_allocate(a, p1, 1301, 60);
  perform public.test_corp_put(1301, 4, 70, 9001, 'CorpSAG1');
  perform public.industry_project_stock_reconcile(98000001);
  perform public.test_is('shrunk: the oldest project keeps', public.test_held(p1, 1301, 'manual')::text, '60');
  perform public.test_is('shrunk: the later project loses the difference', public.test_held(p2, 1301, 'manual')::text, '10');
  perform public.test_corp_put(1301, 4, 50, 9001, 'CorpSAG1');
  perform public.industry_project_stock_reconcile(98000001);
  perform public.test_is('shrunk more: the oldest project loses only now', public.test_held(p1, 1301, 'manual')::text, '50');
  perform public.test_is('shrunk more: the later row is removed', public.test_row(p2, 1301, 'manual'), null);
  -- Split: 30 units left the stack for a new stack in the same station.
  perform public.test_corp_put(1302, 4, 30, 9001, 'CorpSAG2');
  perform public.test_corp_put(1301, 4, 20, 9001, 'CorpSAG1');
  perform public.industry_project_stock_reconcile(98000001);
  perform public.test_is('split: the first stack', public.test_held(p1, 1301, 'manual')::text, '20');
  perform public.test_is('split: the units are found in the new stack',
    public.test_row(p1, 1302, 'manual'), '(30,held,98000001,,60000001,CorpSAG2,CorpSAG2)');

  -- Merged (type 5): stack 1401 was put onto stack 1402.
  perform public.test_corp_put(1401, 5, 80, 9001, 'CorpSAG1');
  perform public.test_corp_put(1402, 5, 10, 9001, 'CorpSAG1');
  n := public.industry_project_stock_allocate(a, p1, 1401);
  perform public.test_gone(1401);
  perform public.test_corp_put(1402, 5, 90, 9001, 'CorpSAG1');
  perform public.industry_project_stock_reconcile(98000001);
  perform public.test_is('merged: the allocation goes to the stack that grew', public.test_held(p1, 1402, 'manual')::text, '80');
  perform public.test_is('merged: the row of the old stack is removed', public.test_row(p1, 1401, 'manual'), null);

  -- Lost: the stack is gone and nothing of the type is free in the station.
  perform public.test_gone(1402);
  perform public.industry_project_stock_reconcile(98000001);
  perform public.test_is('lost: the row keeps its units and its last place',
    public.test_row(p1, 1402, 'manual'), '(80,lost,98000001,,60000001,CorpSAG1,CorpSAG1)');
  perform public.test_is('lost: the units do not count', public.test_held(p1, 1402, 'manual')::text, '0');
  n := public.industry_project_stock_reconcile(98000001);
  perform public.test_is('lost: the next run leaves the row', n::text, '0');
  -- Seen again, in the other station.
  perform public.test_corp_put(1402, 5, 80, 9002, 'CorpSAG1');
  perform public.industry_project_stock_reconcile(98000001);
  perform public.test_is('a lost stack that is seen again is held again',
    public.test_row(p1, 1402, 'manual'), '(80,held,98000001,,60000002,CorpSAG1,CorpSAG1)');

  -- Changed hands (type 6): the corporation's stack went to a character of
  -- the owner. The pull of that character follows it.
  perform public.test_corp_put(1501, 6, 25, 9001, 'CorpSAG1');
  n := public.industry_project_stock_allocate(a, p1, 1501);
  perform public.test_char_root(1501, 'a2000000-0000-0000-0000-000000000000', 6, 25, 60000002, 'Hangar');
  perform public.industry_project_stock_reconcile(null, 'a2000000-0000-0000-0000-000000000000');
  perform public.test_is('a stack that went to the owner''s character is followed',
    public.test_row(p1, 1501, 'manual'),
    '(25,held,,a2000000-0000-0000-0000-000000000000,60000002,Hangar,Hangar)');
  -- Then to a character of another account: not this project's any more.
  perform public.test_char_root(1501, 'b1000000-0000-0000-0000-000000000000', 6, 25, 60000002, 'Hangar');
  perform public.industry_project_stock_reconcile(null, 'b1000000-0000-0000-0000-000000000000');
  perform public.test_is('a stack that went to another account is lost',
    public.test_row(p1, 1501, 'manual'),
    '(25,lost,,a2000000-0000-0000-0000-000000000000,60000002,Hangar,Hangar)');

  -- The arguments, and a holder with no project and no stock.
  perform public.test_refused('no holder', 'select public.industry_project_stock_reconcile()', '22023');
  perform public.test_refused('two holders',
    'select public.industry_project_stock_reconcile(98000001, ''a1000000-0000-0000-0000-000000000000'')', '22023');
  n := public.industry_project_stock_reconcile(98000009);
  perform public.test_is('a corporation with no project', n::text, '0');
end $$;

-- ── Who can do what ───────────────────────────────────────────────────────
set local role authenticated;

do $$
declare
  n bigint;
begin
  perform set_config('test.uid', 'a0000000-0000-0000-0000-000000000000', true);

  -- Only the service role runs the writers.
  perform public.test_refused('an account ran the reconcile',
    'select public.industry_project_stock_reconcile(98000001)', '42501');
  perform public.test_refused('an account ran the allocation',
    'select public.industry_project_stock_allocate(''a0000000-0000-0000-0000-000000000000'', ''00000000-0000-0000-0000-0000000000a1'', 1101, 1)',
    '42501');
  perform public.test_refused('an account ran the move',
    'select public.industry_project_stock_move(''a0000000-0000-0000-0000-000000000000'', gen_random_uuid(), ''00000000-0000-0000-0000-0000000000a1'')',
    '42501');
  perform public.test_refused('an account ran the inner step',
    'select public.industry_project_stock_place_units(''00000000-0000-0000-0000-0000000000a1'', 1, ''auto'', 98000001, null, null, null, 1)',
    '42501');
  -- And an account writes no row by itself.
  perform public.test_refused('an account inserted a stock row',
    'insert into public.industry_project_stock (project_id, type_id, item_id, corporation_id, quantity, source)
     values (''00000000-0000-0000-0000-0000000000a1'', 1, 1002, 98000001, 300, ''manual'')', '42501');
  perform public.test_refused('an account changed a stock row',
    'update public.industry_project_stock set quantity = 999', '42501');

  -- Alice reads the rows of her projects, and the stacks with her own part.
  select count(*) into n from public.industry_project_stock;
  perform public.test_is('alice reads the rows of P1 and P2',
    n::text,
    (select count(*)::text from public.industry_project_stock s
     where s.project_id in ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a2')));
  if n < 8 then raise exception 'alice reads % rows, expected 8 or more', n; end if;
  perform public.test_is('alice sees her part of a stack, not the part of another account',
    (select allocated::text
     from public.industry_project_stock_stacks(98000001, array['a1000000-0000-0000-0000-000000000000']::uuid[], '{2}')
     where item_id = 1101), '120');
  perform public.test_is('alice sees the stacks of her character',
    (select (quantity, allocated)::text
     from public.industry_project_stock_stacks(98000001, array['a1000000-0000-0000-0000-000000000000']::uuid[], '{2}')
     where item_id = 2001), '(60,60)');

  -- Bob reads the row of his project only, and releases none of Alice's.
  perform set_config('test.uid', 'b0000000-0000-0000-0000-000000000000', true);
  select count(*) into n from public.industry_project_stock;
  perform public.test_is('bob reads the row of P3', n::text, '1');
  delete from public.industry_project_stock where project_id = '00000000-0000-0000-0000-0000000000a1';
  get diagnostics n = row_count;
  perform public.test_is('bob releases no row of alice', n::text, '0');

  -- Carol reads nothing: no row, no stack, no place.
  perform set_config('test.uid', 'c0000000-0000-0000-0000-000000000000', true);
  select count(*) into n from public.industry_project_stock;
  perform public.test_is('carol reads no row', n::text, '0');
  perform public.test_is('carol reads no stack',
    (select count(*)::text from public.industry_project_stock_stacks(98000001, '{}', '{1,2,3,4,5,6}')), '0');
  perform public.test_is('carol reads no place',
    (select count(*)::text from public.industry_project_stack_place(1101)), '0');

  -- Alice releases a row, and closes P2: its stock is released.
  perform set_config('test.uid', 'a0000000-0000-0000-0000-000000000000', true);
  delete from public.industry_project_stock
  where project_id = '00000000-0000-0000-0000-0000000000a1' and item_id = 1201;
  get diagnostics n = row_count;
  perform public.test_is('alice releases a row of hers', n::text, '1');
  select count(*) into n from public.industry_project_stock where project_id = '00000000-0000-0000-0000-0000000000a2';
  if n < 2 then raise exception 'P2 holds % rows before it is closed, expected 2 or more', n; end if;
  update public.industry_project set status = 'done' where id = '00000000-0000-0000-0000-0000000000a2';
  select count(*) into n from public.industry_project_stock where project_id = '00000000-0000-0000-0000-0000000000a2';
  perform public.test_is('a closed project holds no stock', n::text, '0');
end $$;

reset role;

do $$
declare
  n bigint;
begin
  -- A closed project takes no stock: not by itself, not by hand.
  insert into public.industry_project_binding (job_id, project_id, type_id)
  values ('00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000a2', 1);
  perform public.industry_project_stock_reconcile(98000001);
  select count(*) into n from public.industry_project_stock where project_id = '00000000-0000-0000-0000-0000000000a2';
  perform public.test_is('a closed project gets no automatic row', n::text, '0');
  perform public.test_refused('an allocation to a closed project',
    'select public.industry_project_stock_allocate(''a0000000-0000-0000-0000-000000000000'', ''00000000-0000-0000-0000-0000000000a2'', 1101, 1)',
    'PT409');
  perform public.test_is('the units of the closed project are free again',
    (select (quantity - allocated)::text
     from public.industry_project_stock_stacks(98000001, '{}', '{2}') where item_id = 1101), '120');

  -- A project that is deleted takes its rows with it.
  delete from public.industry_project where id = '00000000-0000-0000-0000-0000000000a1';
  select count(*) into n from public.industry_project_stock where project_id = '00000000-0000-0000-0000-0000000000a1';
  perform public.test_is('a deleted project leaves no stock row', n::text, '0');
  select count(*) into n from public.industry_project_stock;
  perform public.test_is('the row of the other account stays', n::text, '1');
end $$;

rollback;
