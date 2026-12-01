-- The /asset total counted a job in progress as (1 − done) × inputs + done ×
-- output, with no install fee and the SDE bill at blueprint ME only. The
-- inputs leave the hangar at install and the fee leaves the wallet, so
-- installing a big batch made net worth drop, then climb back as the jobs
-- ran.
--
-- Now a manufacturing or reaction job holds what it really consumed and what
-- it cost, and gives it back as its product:
--
--   p     = (moment − start) / (end − start), kept in [0, 1]; a paused job
--           stops at its pause_date
--   value = (1 − p) × (inputs + fee) + p × output
--
-- so net worth stays flat on install and a profitable job climbs in a
-- straight line while it runs. A ready job (p = 1) is its output. A
-- delivered, cancelled or reverted job is out from its completed_date (the
-- output is in the hangar; EVE returns neither materials nor fee from a
-- cancel). Copying, invention and research stay out (worth 0), as before.
--
-- inputs: each material line at the quantity the job consumed, after the
--   blueprint's ME, the structure's role bonus (engineering complex
--   building, refinery reacting: 1%), the best fitted material rig covering
--   the product (T1 2%, T2 2.4%, by the rig's name) scaled by the system's
--   security (highsec ×1, lowsec ×1.9, nullsec and wormholes ×2.1), with the
--   game's rounding — the eve-industry cost() rule MCP blueprint_for_product
--   applies. Which rig covers which product is the vendored eveship.fit
--   modifier table, copied into industry_material_rig below. A structure we
--   do not scan has no rigs on record, so only its role bonus applies.
-- output: runs × units per run (sde_blueprint_product) × price.
--   Both at asset_value_price() at the moment, like the hangar.
-- fee: ESI's `cost`. When it is null (new corp jobs), the game's formula
--   EIV × (cost index × hull bonus + facility tax + 4% SCC), EIV being the
--   ME0 bill at CCP's adjusted price at install (src/app/structure/eiv.ts),
--   the index the system's at install (else the earliest after). The
--   facility tax rate: 0.25% in an NPC station; else the account's declared
--   own rate (/settings/tax) where the structure's owner is one of the
--   owner's corporations, else its public rate. A job whose EIV has an
--   unpriced material takes no fee.
--
-- The rule in TypeScript, tested: src/app/asset/jobValue.ts.
--
-- After this applies, `pnpm run asset-values` rewrites the stored days.

-- ── Material rigs ─────────────────────────────────────────────────────
-- One row per (material rig, filter, group or category it covers): the
-- vendored eveship.fit modifier tables (src/app/blueprint/[id]/modifiers.ts
-- filtersForRigs × filters.ts), the same pairs rigsForProduct() reads.
-- test/industryMaterialRig.test.ts keeps the two in step.
create table if not exists public.industry_material_rig (
  rig_type_id bigint not null,
  filter_id   integer not null,
  group_id    bigint,
  category_id bigint,
  constraint industry_material_rig_one_target check ((group_id is null) <> (category_id is null))
);
create index if not exists industry_material_rig_rig_idx on public.industry_material_rig (rig_type_id);

alter table public.industry_material_rig enable row level security;
drop policy if exists "Everyone reads material rigs" on public.industry_material_rig;
create policy "Everyone reads material rigs"
  on public.industry_material_rig
  for select
  to anon, authenticated
  using (true);
grant select on public.industry_material_rig to anon, authenticated;
grant all on public.industry_material_rig to service_role;

delete from public.industry_material_rig;
insert into public.industry_material_rig (rig_type_id, filter_id, group_id, category_id) values
  (37146, 7, 26, null), (37146, 7, 28, null), (37146, 7, 419, null), (37146, 7, 463, null),
  (37146, 7, 1201, null), (37147, 7, 26, null), (37147, 7, 28, null), (37147, 7, 419, null),
  (37147, 7, 463, null), (37147, 7, 1201, null), (37152, 9, 27, null), (37152, 9, 513, null),
  (37152, 9, 941, null), (37154, 5, 25, null), (37154, 5, 31, null), (37154, 5, 420, null),
  (37155, 5, 25, null), (37155, 5, 31, null), (37155, 5, 420, null), (37156, 1, null, 18),
  (37156, 1, null, 87), (37157, 1, null, 18), (37157, 1, null, 87), (37158, 4, null, 8),
  (37159, 4, null, 8), (37164, 4, null, 8), (37165, 4, null, 8), (37166, 9, 27, null),
  (37166, 9, 513, null), (37166, 9, 941, null), (37167, 9, 27, null), (37167, 9, 513, null),
  (37167, 9, 941, null), (37168, 10, 898, null), (37168, 10, 900, null), (37168, 10, 902, null),
  (37169, 10, 898, null), (37169, 10, 900, null), (37169, 10, 902, null), (37170, 2, 12, null),
  (37170, 2, 340, null), (37170, 2, 448, null), (37170, 2, 649, null), (37170, 2, null, 7),
  (37170, 2, null, 20), (37170, 2, null, 22), (37171, 2, 12, null), (37171, 2, 340, null),
  (37171, 2, 448, null), (37171, 2, 649, null), (37171, 2, null, 7), (37171, 2, null, 20),
  (37171, 2, null, 22), (37172, 11, 485, null), (37172, 11, 547, null), (37172, 11, 883, null),
  (37172, 11, 1538, null), (37172, 11, 4594, null), (37173, 11, 485, null), (37173, 11, 547, null),
  (37173, 11, 883, null), (37173, 11, 1538, null), (37173, 11, 4594, null), (37174, 14, 332, null),
  (37174, 14, 334, null), (37174, 14, 716, null), (37174, 14, 964, null), (37174, 15, 913, null),
  (37175, 14, 332, null), (37175, 14, 334, null), (37175, 14, 716, null), (37175, 14, 964, null),
  (37175, 15, 913, null), (37178, 1, null, 18), (37178, 1, null, 87), (37178, 2, 12, null),
  (37178, 2, 340, null), (37178, 2, 448, null), (37178, 2, 649, null), (37178, 2, null, 7),
  (37178, 2, null, 20), (37178, 2, null, 22), (37178, 4, null, 8), (37179, 1, null, 18),
  (37179, 1, null, 87), (37179, 2, 12, null), (37179, 2, 340, null), (37179, 2, 448, null),
  (37179, 2, 649, null), (37179, 2, null, 7), (37179, 2, null, 20), (37179, 2, null, 22),
  (37179, 4, null, 8), (37180, 3, null, 6), (37180, 3, null, 32), (37181, 3, null, 6),
  (37181, 3, null, 32), (43704, 12, 536, null), (43704, 12, 1136, null), (43704, 12, 4736, null),
  (43704, 12, null, 23), (43704, 12, null, 39), (43704, 12, null, 40), (43704, 12, null, 65),
  (43704, 12, null, 66), (43704, 13, 873, null), (43704, 14, 332, null), (43704, 14, 334, null),
  (43704, 14, 716, null), (43704, 14, 964, null), (43704, 15, 913, null), (43705, 12, 536, null),
  (43705, 12, 1136, null), (43705, 12, 4736, null), (43705, 12, null, 23), (43705, 12, null, 39),
  (43705, 12, null, 40), (43705, 12, null, 65), (43705, 12, null, 66), (43705, 13, 873, null),
  (43705, 14, 332, null), (43705, 14, 334, null), (43705, 14, 716, null), (43705, 14, 964, null),
  (43705, 15, 913, null), (43707, 6, 324, null), (43707, 6, 541, null), (43707, 6, 830, null),
  (43707, 6, 831, null), (43707, 6, 834, null), (43707, 6, 893, null), (43707, 6, 1283, null),
  (43707, 6, 1305, null), (43707, 6, 1527, null), (43707, 6, 1534, null), (43708, 6, 324, null),
  (43708, 6, 541, null), (43708, 6, 830, null), (43708, 6, 831, null), (43708, 6, 834, null),
  (43708, 6, 893, null), (43708, 6, 1283, null), (43708, 6, 1305, null), (43708, 6, 1527, null),
  (43708, 6, 1534, null), (43709, 8, 358, null), (43709, 8, 380, null), (43709, 8, 540, null),
  (43709, 8, 543, null), (43709, 8, 832, null), (43709, 8, 833, null), (43709, 8, 894, null),
  (43709, 8, 906, null), (43709, 8, 963, null), (43709, 8, 1202, null), (43709, 8, 1972, null),
  (43709, 8, null, 32), (43711, 8, 358, null), (43711, 8, 380, null), (43711, 8, 540, null),
  (43711, 8, 543, null), (43711, 8, 832, null), (43711, 8, 833, null), (43711, 8, 894, null),
  (43711, 8, 906, null), (43711, 8, 963, null), (43711, 8, 1202, null), (43711, 8, 1972, null),
  (43711, 8, null, 32), (43712, 1, null, 18), (43712, 1, null, 87), (43713, 1, null, 18),
  (43713, 1, null, 87), (43714, 5, 25, null), (43714, 5, 31, null), (43714, 5, 420, null),
  (43715, 5, 25, null), (43715, 5, 31, null), (43715, 5, 420, null), (43716, 7, 26, null),
  (43716, 7, 28, null), (43716, 7, 419, null), (43716, 7, 463, null), (43716, 7, 1201, null),
  (43717, 7, 26, null), (43717, 7, 28, null), (43717, 7, 419, null), (43717, 7, 463, null),
  (43717, 7, 1201, null), (43718, 13, 873, null), (43719, 13, 873, null), (43720, 12, 536, null),
  (43720, 12, 1136, null), (43720, 12, 4736, null), (43720, 12, null, 23), (43720, 12, null, 39),
  (43720, 12, null, 40), (43720, 12, null, 65), (43720, 12, null, 66), (43721, 12, 536, null),
  (43721, 12, 1136, null), (43721, 12, 4736, null), (43721, 12, null, 23), (43721, 12, null, 39),
  (43721, 12, null, 40), (43721, 12, null, 65), (43721, 12, null, 66), (43732, 9, 27, null),
  (43732, 9, 513, null), (43732, 9, 941, null), (43854, 6, 324, null), (43854, 6, 541, null),
  (43854, 6, 830, null), (43854, 6, 831, null), (43854, 6, 834, null), (43854, 6, 893, null),
  (43854, 6, 1283, null), (43854, 6, 1305, null), (43854, 6, 1527, null), (43854, 6, 1534, null),
  (43855, 6, 324, null), (43855, 6, 541, null), (43855, 6, 830, null), (43855, 6, 831, null),
  (43855, 6, 834, null), (43855, 6, 893, null), (43855, 6, 1283, null), (43855, 6, 1305, null),
  (43855, 6, 1527, null), (43855, 6, 1534, null), (43858, 8, 358, null), (43858, 8, 380, null),
  (43858, 8, 540, null), (43858, 8, 543, null), (43858, 8, 832, null), (43858, 8, 833, null),
  (43858, 8, 894, null), (43858, 8, 906, null), (43858, 8, 963, null), (43858, 8, 1202, null),
  (43858, 8, 1972, null), (43858, 8, null, 32), (43859, 8, 358, null), (43859, 8, 380, null),
  (43859, 8, 540, null), (43859, 8, 543, null), (43859, 8, 832, null), (43859, 8, 833, null),
  (43859, 8, 894, null), (43859, 8, 906, null), (43859, 8, 963, null), (43859, 8, 1202, null),
  (43859, 8, 1972, null), (43859, 8, null, 32), (43862, 10, 898, null), (43862, 10, 900, null),
  (43862, 10, 902, null), (43863, 10, 898, null), (43863, 10, 900, null), (43863, 10, 902, null),
  (43866, 14, 332, null), (43866, 14, 334, null), (43866, 14, 716, null), (43866, 14, 964, null),
  (43866, 15, 913, null), (43867, 14, 332, null), (43867, 14, 334, null), (43867, 14, 716, null),
  (43867, 14, 964, null), (43867, 15, 913, null), (43870, 13, 873, null), (43871, 13, 873, null),
  (43874, 12, 536, null), (43874, 12, 1136, null), (43874, 12, 4736, null), (43874, 12, null, 23),
  (43874, 12, null, 39), (43874, 12, null, 40), (43874, 12, null, 65), (43874, 12, null, 66),
  (43875, 12, 536, null), (43875, 12, 1136, null), (43875, 12, 4736, null), (43875, 12, null, 23),
  (43875, 12, null, 39), (43875, 12, null, 40), (43875, 12, null, 65), (43875, 12, null, 66),
  (43920, 2, 12, null), (43920, 2, 340, null), (43920, 2, 448, null), (43920, 2, 649, null),
  (43920, 2, null, 7), (43920, 2, null, 20), (43920, 2, null, 22), (43921, 2, 12, null),
  (43921, 2, 340, null), (43921, 2, 448, null), (43921, 2, 649, null), (43921, 2, null, 7),
  (43921, 2, null, 20), (43921, 2, null, 22), (45544, 13, 873, null), (45546, 13, 873, null),
  (45548, 12, 536, null), (45548, 12, 1136, null), (45548, 12, 4736, null), (45548, 12, null, 23),
  (45548, 12, null, 39), (45548, 12, null, 40), (45548, 12, null, 65), (45548, 12, null, 66),
  (45548, 13, 873, null), (45548, 14, 332, null), (45548, 14, 334, null), (45548, 14, 716, null),
  (45548, 14, 964, null), (45548, 15, 913, null), (45640, 14, 332, null), (45640, 14, 334, null),
  (45640, 14, 716, null), (45640, 14, 964, null), (45640, 15, 913, null), (45641, 14, 332, null),
  (45641, 14, 334, null), (45641, 14, 716, null), (45641, 14, 964, null), (45641, 15, 913, null),
  (46486, 18, 428, null), (46486, 18, 429, null), (46487, 18, 428, null), (46487, 18, 429, null),
  (46490, 16, 974, null), (46491, 16, 974, null), (46494, 17, 712, null), (46494, 17, 4096, null),
  (46495, 17, 712, null), (46495, 17, 4096, null), (46496, 16, 974, null), (46496, 17, 712, null),
  (46496, 17, 4096, null), (46496, 18, 428, null), (46496, 18, 429, null), (46497, 16, 974, null),
  (46497, 17, 712, null), (46497, 17, 4096, null), (46497, 18, 428, null), (46497, 18, 429, null);

-- ── One owner's jobs at a moment ──────────────────────────────────────
-- Each manufacturing (activity 1) or reaction (9) job of the owner installed
-- by p_at and not yet gone, at its latest version, with its parts and value.
-- A job both extracts list is the corporation's, as on /industry. `value`
-- is null when the product or a material has no price (the job is left out
-- and counted as unpriced). Service role only.
create or replace function public.asset_value_jobs(
  p_registration_id uuid,
  p_corporation_id  bigint,
  p_at              timestamptz
)
returns table (
  job_id       bigint,
  activity_id  smallint,
  status       text,
  done         numeric,
  input_value  numeric,
  output_value numeric,
  fee          numeric,
  fee_source   text,
  value        numeric
)
language sql
stable
set search_path to 'public'
as $$
  with owner_user as (
    select coalesce(
             (select r.user_id from public.registration r where r.id = p_registration_id),
             (select r.user_id from public.registration r
               where r.corporation_id = p_corporation_id order by r.user_id limit 1)
           ) as user_id
  ),
  own_corps as (
    select p_corporation_id as corporation_id where p_corporation_id is not null
    union
    select r.corporation_id
      from public.registration r
      join owner_user o on o.user_id = r.user_id
     where p_registration_id is not null and r.corporation_id is not null
  ),
  rates as (
    select coalesce(s.industry_tax_rate_own, 0.001)::numeric as own_rate,
           coalesce(s.industry_tax_rate_public, 0.01)::numeric as public_rate
      from owner_user o
      left join public.user_settings s on s.user_id = o.user_id
  ),
  latest as (
    select distinct on (j.job_id) j.*
      from (
        select c.job_id, c.activity_id, c.blueprint_id, c.blueprint_type_id, c.runs, c.cost, c.status,
               c.start_date, c.end_date, c.pause_date, c.completed_date, c.is_current, c.valid_from, c.valid_until,
               coalesce(c.station_id, c.facility_id) as facility_id
          from public.character_industry_job_over_time c
         where p_registration_id is not null
           and c.registration_id = p_registration_id
           and c.activity_id in (1, 9)
           and c.start_date <= p_at
           and not exists (select 1 from public.corp_industry_job_over_time o where o.job_id = c.job_id)
        union all
        select c.job_id, c.activity_id, c.blueprint_id, c.blueprint_type_id, c.runs, c.cost, c.status,
               c.start_date, c.end_date, c.pause_date, c.completed_date, c.is_current, c.valid_from, c.valid_until,
               coalesce(c.station_id, c.facility_id) as facility_id
          from public.corp_industry_job_over_time c
         where p_corporation_id is not null
           and c.corporation_id = p_corporation_id
           and c.activity_id in (1, 9)
           and c.start_date <= p_at
      ) j
     order by j.job_id, j.valid_from desc
  ),
  running as (
    -- Gone once delivered, cancelled or reverted: from its completed_date,
    -- else from the version that first said so. Before then it was running
    -- (or ready, or paused). A job that left ESI's listing before a terminal
    -- state was seen counts until its row was closed.
    select l.*,
           coalesce(least(1, greatest(0,
             extract(epoch from (least(p_at, coalesce(l.pause_date, p_at)) - l.start_date))
             / nullif(extract(epoch from (l.end_date - l.start_date)), 0)
           )), 1)::numeric as done
      from latest l
     where (l.completed_date is null or l.completed_date > p_at)
       and not (l.status in ('delivered', 'cancelled', 'reverted') and coalesce(l.completed_date, l.valid_from) <= p_at)
       and (l.is_current or l.status in ('delivered', 'cancelled', 'reverted') or l.valid_until > p_at)
  ),
  placed as (
    select r.*,
           coalesce(cs.type_id, us.type_id) as hull_type_id,
           coalesce(cs.system_id, us.system_id, st.system_id) as system_id,
           coalesce(cs.corporation_id, us.owner_corporation_id) as facility_owner,
           st.station_id is not null as npc_station
      from running r
      left join public.corp_structure cs on cs.structure_id = r.facility_id
      left join public.universe_structure us on us.structure_id = r.facility_id
      left join public.sde_station st on st.station_id = r.facility_id
  ),
  billed as (
    select p.*, b.product_type_id, b.product_quantity, b.materials,
           case when p.activity_id = 1 then coalesce((
             select me.material_efficiency
               from (
                 select material_efficiency, valid_from from public.character_blueprint_over_time
                  where item_id = p.blueprint_id
                 union all
                 select material_efficiency, valid_from from public.corp_blueprint_over_time
                  where item_id = p.blueprint_id
               ) me
              order by (me.valid_from <= p.start_date) desc, me.valid_from desc
              limit 1
           ), 0) else 0 end::numeric as me,
           case when (h.group_id = 1404 and p.activity_id = 1) or (h.group_id = 1406 and p.activity_id = 9)
                then 0.01 else 0 end::numeric as role,
           coalesce((
             select max(case when rt.name ~ ' II$' then 0.024 else 0.02 end)
               from public.corp_structure_rig sr
               join public.sde_published_type rt on rt.type_id = sr.type_id
              where sr.structure_id = p.facility_id
                and exists (select 1 from public.industry_material_rig m
                             where m.rig_type_id = sr.type_id
                               and (m.group_id = pt.group_id or m.category_id = pt.category_id))
           ), 0)::numeric as rig,
           case when sys.security is null then 2.1
                when round(sys.security::numeric, 1) >= 0.5 then 1
                when round(sys.security::numeric, 1) > 0 then 1.9
                else 2.1 end::numeric as sec
      from placed p
      join lateral (
        select bp.product_type_id, bp.product_quantity, bp.materials
          from public.sde_blueprint_product bp
         where bp.blueprint_type_id = p.blueprint_type_id
           and bp.activity_id = case when p.activity_id = 9 then 11 else 1 end
         limit 1
      ) b on true
      left join public.sde_published_type pt on pt.type_id = b.product_type_id
      left join public.sde_published_type h on h.type_id = p.hull_type_id
      left join public.sde_kspace_system sys on sys.system_id = p.system_id
  ),
  valued as (
    select b.*,
           b.runs * b.product_quantity * public.asset_value_price(b.product_type_id, p_at) as output_value,
           (select sum(greatest(b.runs, ceil(round(b.runs * (m ->> 'quantity')::numeric
                         * (1 - b.me / 100) * (1 - b.role) * (1 - b.rig * b.sec), 2)))
                       * public.asset_value_price((m ->> 'typeID')::bigint, p_at))
              from jsonb_array_elements(b.materials) m) as input_value,
           (select count(*) from jsonb_array_elements(b.materials) m
             where public.asset_value_price((m ->> 'typeID')::bigint, p_at) is null) as unpriced_inputs,
           b.runs * (
             select sum((m ->> 'quantity')::numeric * coalesce(
                      (select a.adjusted_price from public.market_adjusted_price_over_time a
                        where a.type_id = (m ->> 'typeID')::bigint and a.valid_from <= b.start_date
                        order by a.valid_from desc limit 1),
                      (select a.adjusted_price from public.market_adjusted_price_over_time a
                        where a.type_id = (m ->> 'typeID')::bigint
                        order by a.valid_from limit 1))::numeric)
               from jsonb_array_elements(b.materials) m) as eiv,
           coalesce(
             (select i.cost_index from public.industry_system_index i
               where i.system_id = b.system_id
                 and i.activity = case when b.activity_id = 9 then 'reaction' else 'manufacturing' end
                 and i.recorded_at <= b.start_date
               order by i.recorded_at desc limit 1),
             (select i.cost_index from public.industry_system_index i
               where i.system_id = b.system_id
                 and i.activity = case when b.activity_id = 9 then 'reaction' else 'manufacturing' end
               order by i.recorded_at limit 1),
             0)::numeric as cost_index
      from billed b
  ),
  feed as (
    select v.*,
           case
             when v.cost is not null then v.cost
             when v.eiv is not null then v.eiv * (
               v.cost_index * case v.hull_type_id when 35825 then 0.97 when 35826 then 0.96 when 35827 then 0.95 else 1 end
               + case when v.npc_station then 0.0025
                      when v.facility_owner in (select corporation_id from own_corps) then (select own_rate from rates)
                      else (select public_rate from rates) end
               + 0.04)
             else 0
           end::numeric as fee,
           case when v.cost is not null then 'esi' when v.eiv is not null then 'estimated' else 'unknown' end as fee_source
      from valued v
  )
  select f.job_id,
         f.activity_id,
         case when f.pause_date is not null and f.pause_date <= p_at then 'paused'
              when f.done >= 1 then 'ready'
              else 'active' end,
         round(f.done, 6),
         round(coalesce(f.input_value, 0), 2),
         round(f.output_value, 2),
         round(f.fee, 2),
         f.fee_source,
         case when f.output_value is null or f.unpriced_inputs > 0 then null
              else round((1 - f.done) * (coalesce(f.input_value, 0) + f.fee) + f.done * f.output_value, 2)
         end
    from feed f
$$;

revoke execute on function public.asset_value_jobs(uuid, bigint, timestamptz) from public, anon, authenticated;
grant execute on function public.asset_value_jobs(uuid, bigint, timestamptz) to service_role;

-- Compute and store one owner's value for each UTC day in [p_from, p_to].
-- Returns how many days it wrote.
--
-- A day is skipped when no Jita price is on record at its moment at all
-- (probed through Tritanium, which every capture carries, on the per-type
-- btree — finding the first capture over the whole table is a full scan).
-- Without that, a day before the price record began would store a zero and
-- the chart would show a crash that never happened.
--
-- What the owner held at a moment: for each item, its latest version that had
-- begun by then, kept when it is still current, or was not yet closed, or has
-- a later version of the same owner (the item was still held, in some other
-- state; another owner's later version means the item left). The last
-- test covers the versions closed before 2026-10, whose valid_until was the
-- last sighting rather than the close. Today is the plain current snapshot.
--
-- The jobs at a moment: asset_value_jobs() (above).
--
-- Service role only. force_custom_plan, so the owner branch that does not
-- apply is pruned as a constant rather than kept in a generic plan.
create or replace function public.asset_value_day_compute(
  p_registration_id uuid,
  p_corporation_id  bigint,
  p_from            date,
  p_to              date
)
returns integer
language plpgsql
set search_path to 'public'
set plan_cache_mode to 'force_custom_plan'
as $$
declare
  v_today   date := (now() at time zone 'utc')::date;
  v_day     date;
  v_at      timestamptz;
  v_live    boolean;
  v_written integer := 0;
  v_value          numeric;
  v_priced_types   integer;
  v_unpriced_types integer;
  v_unpriced_units bigint;
  v_job_value      numeric;
  v_jobs           integer;
  v_unpriced_jobs  integer;
  v_sell_value     numeric;
  v_unpriced_sell  integer;
  v_escrow         numeric;
  v_contract_value numeric;
  v_wallet         numeric;
  v_character_id   bigint;
  v_user_id        uuid;
begin
  if (p_registration_id is null) = (p_corporation_id is null) then
    raise exception 'asset_value_day_compute: name exactly one owner' using errcode = '22023';
  end if;

  select r.character_id, r.user_id into v_character_id, v_user_id
    from public.registration r where r.id = p_registration_id;

  for v_day in
    select d::date from generate_series(p_from, least(p_to, v_today), interval '1 day') d
  loop
    v_live := v_day = v_today;
    v_at := case when v_live then now() else (v_day + 1)::timestamp at time zone 'utc' end;

    continue when not exists (
      select 1 from public.market_price_over_time
       where market = 'jita' and type_id = 34 and valid_from <= v_at
    );

    -- ── The hangar ──────────────────────────────────────────────────────
    with versions as (
      select distinct on (v.item_id) v.item_id, v.type_id, v.quantity, v.is_current, v.valid_until
        from (
          select item_id, type_id, quantity, is_current, valid_from, valid_until
            from public.character_asset_version
           where p_registration_id is not null
             and registration_id = p_registration_id
             and valid_from <= v_at
             and (is_current or not v_live)
          union all
          select item_id, type_id, quantity, is_current, valid_from, valid_until
            from public.corp_asset_version
           where p_corporation_id is not null
             and corporation_id = p_corporation_id
             and valid_from <= v_at
             and (is_current or not v_live)
        ) v
       order by v.item_id, v.valid_from desc
    ),
    held as (
      select h.type_id, sum(coalesce(h.quantity, 1))::bigint as units
        from versions h
       where h.is_current
          or h.valid_until > v_at
          or exists (select 1 from public.character_asset_version n
                      where p_registration_id is not null
                        and n.item_id = h.item_id and n.registration_id = p_registration_id and n.valid_from > v_at)
          or exists (select 1 from public.corp_asset_version n
                      where p_corporation_id is not null
                        and n.item_id = h.item_id and n.corporation_id = p_corporation_id and n.valid_from > v_at)
       group by h.type_id
    ),
    priced as (
      select h.units, public.asset_value_price(h.type_id, v_at) as price
        from held h
       where not exists (
         select 1 from public.sde_published_type t where t.type_id = h.type_id and t.category_id = 9
       )
    )
    select round(coalesce(sum(units * price), 0), 2),
           count(*) filter (where price is not null),
           count(*) filter (where price is null),
           coalesce(sum(units) filter (where price is null), 0)
      into v_value, v_priced_types, v_unpriced_types, v_unpriced_units
      from priced;

    -- ── Jobs in progress ────────────────────────────────────────────────
    select round(coalesce(sum(j.value), 0), 2),
           count(*) filter (where j.value is not null),
           count(*) filter (where j.value is null)
      into v_job_value, v_jobs, v_unpriced_jobs
      from public.asset_value_jobs(p_registration_id, p_corporation_id, v_at) j;

    -- ── Market orders ───────────────────────────────────────────────────
    -- Each order at its latest version begun by then, open while current,
    -- not yet closed, or superseded later (the assets rule).
    with ov as (
      select distinct on (o.order_id) o.order_id, o.type_id, o.is_buy, o.volume_remain, o.escrow,
             o.is_current, o.valid_until
        from public.character_order_over_time o
       where p_registration_id is not null
         and o.registration_id = p_registration_id
         and o.valid_from <= v_at
         and (o.is_current or not v_live)
       order by o.order_id, o.valid_from desc
    ),
    open_orders as (
      select ov.*, case when ov.is_buy then null else public.asset_value_price(ov.type_id, v_at) end as price
        from ov
       where ov.is_current
          or ov.valid_until > v_at
          or exists (select 1 from public.character_order_over_time n
                      where n.order_id = ov.order_id and n.registration_id = p_registration_id and n.valid_from > v_at)
    )
    select round(coalesce(sum(volume_remain * price) filter (where not is_buy), 0), 2),
           count(*) filter (where not is_buy and price is null),
           round(coalesce(sum(escrow) filter (where is_buy), 0), 2)
      into v_sell_value, v_unpriced_sell, v_escrow
      from open_orders;

    -- ── Contracts in flight ─────────────────────────────────────────────
    with k as (
      select c.contract_id, c.type, c.collateral, c.issuer_id, c.issuer_corporation_id, c.acceptor_id,
             c.for_corporation,
             (not c.for_corporation and c.issuer_id = v_character_id) as ours_issued,
             (c.acceptor_id = v_character_id) as ours_accepted,
             (select s.status from public.character_contract_status_over_time s
               where s.registration_id = c.registration_id and s.contract_id = c.contract_id and s.valid_from <= v_at
               order by s.valid_from desc limit 1) as status,
             (select sum(i.quantity * public.asset_value_price(i.type_id, v_at))
                from public.character_contract_item i
               where i.registration_id = c.registration_id and i.contract_id = c.contract_id and i.is_included
                 and not exists (select 1 from public.sde_published_type t where t.type_id = i.type_id and t.category_id = 9)
             ) as items_value
        from public.character_contract c
       where p_registration_id is not null
         and c.registration_id = p_registration_id
         and c.date_issued <= v_at
      union all
      select c.contract_id, c.type, c.collateral, c.issuer_id, c.issuer_corporation_id, c.acceptor_id,
             c.for_corporation,
             (c.for_corporation and c.issuer_corporation_id = p_corporation_id) as ours_issued,
             (c.acceptor_id = p_corporation_id) as ours_accepted,
             (select s.status from public.corp_contract_status_over_time s
               where s.corporation_id = c.corporation_id and s.contract_id = c.contract_id and s.valid_from <= v_at
               order by s.valid_from desc limit 1) as status,
             (select sum(i.quantity * public.asset_value_price(i.type_id, v_at))
                from public.corp_contract_item i
               where i.corporation_id = c.corporation_id and i.contract_id = c.contract_id and i.is_included
                 and not exists (select 1 from public.sde_published_type t where t.type_id = i.type_id and t.category_id = 9)
             ) as items_value
        from public.corp_contract c
       where p_corporation_id is not null
         and c.corporation_id = p_corporation_id
         and c.date_issued <= v_at
    ),
    internal as (
      -- An issuer inside the owner's own account (or, for a corporation, one
      -- of its registered members or the corporation itself): that side
      -- already counts the courier's stake.
      select k.contract_id,
             (p_registration_id is not null and (
                (not k.for_corporation and k.issuer_id in (select r.character_id from public.registration r where r.user_id = v_user_id))
                or (k.for_corporation and k.issuer_corporation_id in (
                      select r.corporation_id from public.registration r where r.user_id = v_user_id and r.corporation_id is not null))))
             or (p_corporation_id is not null and (
                (k.for_corporation and k.issuer_corporation_id = p_corporation_id)
                or (not k.for_corporation and k.issuer_id in (
                      select r.character_id from public.registration r where r.corporation_id = p_corporation_id))))
               as is_internal
        from k
       where k.ours_accepted
    )
    select round(coalesce(sum(
             case
               when k.ours_issued and k.type in ('item_exchange', 'auction') and k.status = 'outstanding'
                 then coalesce(k.items_value, 0)
               when k.ours_issued and k.type = 'courier' and k.status in ('outstanding', 'in_progress')
                 then coalesce(k.collateral, 0)
               when k.ours_accepted and not k.ours_issued and k.type = 'courier' and k.status = 'in_progress'
                    and not coalesce((select i.is_internal from internal i where i.contract_id = k.contract_id), false)
                 then coalesce(k.collateral, 0)
               else 0
             end), 0), 2)
      into v_contract_value
      from k;

    -- ── Wallet ──────────────────────────────────────────────────────────
    if p_registration_id is not null then
      select w.balance into v_wallet
        from public.character_wallet w
       where w.registration_id = p_registration_id and w.recorded_at <= v_at
       order by w.recorded_at desc
       limit 1;
    else
      select sum(w.balance) into v_wallet
        from (
          select distinct on (division) balance
            from public.corp_wallet
           where corporation_id = p_corporation_id and recorded_at <= v_at
           order by division, recorded_at desc
        ) w;
    end if;

    insert into public.asset_value_day (
      registration_id, corporation_id, utc_day, as_of,
      value, priced_types, unpriced_types, unpriced_units,
      job_value, jobs, unpriced_jobs,
      sell_order_value, buy_escrow, contract_value, wallet, computed_at
    ) values (
      p_registration_id, p_corporation_id, v_day, v_at,
      v_value, v_priced_types, v_unpriced_types + v_unpriced_sell, v_unpriced_units,
      v_job_value, v_jobs, v_unpriced_jobs,
      v_sell_value, v_escrow, v_contract_value, coalesce(v_wallet, 0), now()
    )
    on conflict (owner_key, utc_day) do update
       set as_of          = excluded.as_of,
           value          = excluded.value,
           priced_types   = excluded.priced_types,
           unpriced_types = excluded.unpriced_types,
           unpriced_units = excluded.unpriced_units,
           job_value      = excluded.job_value,
           jobs           = excluded.jobs,
           unpriced_jobs  = excluded.unpriced_jobs,
           sell_order_value = excluded.sell_order_value,
           buy_escrow     = excluded.buy_escrow,
           contract_value = excluded.contract_value,
           wallet         = excluded.wallet,
           computed_at    = excluded.computed_at;

    v_written := v_written + 1;
  end loop;

  return v_written;
end;
$$;

revoke execute on function public.asset_value_day_compute(uuid, bigint, date, date) from public, anon, authenticated;
grant execute on function public.asset_value_day_compute(uuid, bigint, date, date) to service_role;
