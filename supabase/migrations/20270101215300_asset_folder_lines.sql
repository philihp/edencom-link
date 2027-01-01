-- The asset browser (/asset/[locationId], docs/asset-browser.md): each item
-- sitting directly in `parent` — a station, structure, system, container, ship
-- or Office — with every type in its subtree, the item itself included, summed
-- to one row per (item, type): `quantity` units in `items` asset rows. The page prices these lines to give a folder's
-- value (a container's value is its own plus everything inside it) in one
-- query, where the contents counts of *_asset_location_contents() only count.
--
-- Both hangars in one call: an item lives in exactly one of them (the claims
-- keep one holder per item id), so the two walks never meet. Invoker rights,
-- so RLS scopes both walks exactly as it scopes the views; seeded from
-- `parent` alone, so the cost follows the subtree, not the hangar. Singletons
-- count as 1, like every other walk. Depth capped at 64, like the others.
create or replace function public.asset_folder_lines(parent bigint)
returns table (item_id bigint, type_id bigint, quantity bigint, items bigint)
language sql
stable
set jit = off
as $$
  with recursive character_walk as (
    select a.item_id as root_child, a.item_id as node, a.type_id, a.quantity, a.is_singleton, 1 as depth
    from public.character_asset a
    where a.location_id = parent
    union all
    select w.root_child, c.item_id, c.type_id, c.quantity, c.is_singleton, w.depth + 1
    from character_walk w
    join public.character_asset_version c on c.location_id = w.node and c.is_current
    where w.depth < 64
  ),
  corp_walk as (
    select a.item_id as root_child, a.item_id as node, a.type_id, a.quantity, a.is_singleton, 1 as depth
    from public.corp_asset a
    where a.location_id = parent
    union all
    select w.root_child, c.item_id, c.type_id, c.quantity, c.is_singleton, w.depth + 1
    from corp_walk w
    join public.corp_asset_version c on c.location_id = w.node and c.is_current
    where w.depth < 64
  ),
  walked as (
    select root_child, type_id, quantity, is_singleton from character_walk
    union all
    select root_child, type_id, quantity, is_singleton from corp_walk
  )
  select
    root_child as item_id,
    type_id,
    sum(case when is_singleton then 1 else coalesce(quantity, 1) end)::bigint as quantity,
    count(*)::bigint as items
  from walked
  group by root_child, type_id;
$$;

grant execute on function public.asset_folder_lines(bigint) to authenticated;
