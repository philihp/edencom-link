-- Canonical schema for edencom-link, in the default `public` schema (PostgREST
-- exposes it out of the box, so there is no "Exposed schemas" dashboard step).
--
-- Nothing here adds a schema to that list, but the list still needs to stay in
-- sync when one is *dropped*: PostgREST reads it only when building a cold
-- schema cache, so a stale entry sits harmless for weeks and then takes the
-- whole Data API down at the next restart. On 2026-08-09 a Postgres upgrade
-- restarted it, the rebuild hit the long-dropped `evesde` schema, and every
-- REST request returned PGRST002 for 26 minutes while auth kept working (GoTrue
-- does not use the schema cache) — so the site looked slow and logged-in users
-- appeared to have no characters. If you drop a schema, clear it from
-- Settings -> Data API -> Exposed schemas in the same change.
--
-- This file is the single source of truth and a full reset: it DROPs the app's
-- objects and recreates them from scratch. Re-running it WIPES existing data in
-- these tables. Apply with `psql ... -f schema.sql` or paste into the Supabase
-- SQL editor. There is no separate migrations system — to change the schema,
-- edit this file and re-run it.
--
-- Naming: each extract table is named after the ESI endpoint that feeds it,
-- prefixed by owner scope — character_* (/characters/...), corp_*
-- (/corporations/...), universe_* (/universe/...) — and each is written by the
-- scheduled job of the same name (src/jobs/).

-- Role timeouts. PostgREST connects as `authenticator` (statement_timeout 8s,
-- lock_timeout 8s) and applies the JWT role's own settings on switching:
-- anon 3s and authenticated 8s are Supabase's defaults; service_role, which
-- every extract job and server-side service client runs as, gets a batch
-- budget (migration 20260930061216) so a reconcile under contention is not
-- cancelled at a browser request's limit.
alter role service_role set statement_timeout = '5min';
alter role service_role set lock_timeout = '30s';

-- ── Reset ──────────────────────────────────────────────────────────────────
-- Nuke any leftover from the previous `hangar` schema, then drop the app's
-- objects in `public`. CASCADE clears dependent foreign keys and the asset
-- views. The pre-endpoint-naming object names are dropped too, so this reset
-- also works against a database that never took the rename migration.
drop schema if exists hangar cascade;

drop function if exists public.asset_location_summary()        cascade;
drop function if exists public.asset_location_contents(bigint) cascade;
drop function if exists public.asset_inventory_at(uuid[], timestamptz) cascade;
drop function if exists public.is_tenant_of(bigint) cascade;
drop function if exists public.structure_share_matches(bigint, bigint[], bigint[], text, boolean, boolean) cascade;
drop function if exists public.my_tenant_structure_ids() cascade;
drop function if exists public.structure_measure_structure_ids() cascade;
drop function if exists public.industry_index_at(jsonb) cascade;
drop function if exists public.hidden_industry_job_ids() cascade;
drop function if exists public.asset_snapshot_at(uuid[], timestamptz)  cascade;
drop function if exists public.industry_jobs(uuid[])                   cascade;
drop function if exists public.industry_jobs(uuid[], boolean)          cascade;
drop function if exists public.market_orders(uuid[])                   cascade;
drop function if exists public.character_asset_location_summary()        cascade;
drop function if exists public.character_asset_location_contents(bigint) cascade;
drop function if exists public.corp_asset_location_summary()             cascade;
drop function if exists public.corp_asset_location_contents(bigint)      cascade;
drop function if exists public.asset_ancestors(bigint)                   cascade;
drop function if exists public.character_asset_search(bigint[])          cascade;
drop function if exists public.corp_asset_search(bigint[])               cascade;
drop function if exists public.character_asset_filter(bigint[], bigint[], uuid[])   cascade;
drop function if exists public.corp_asset_filter(bigint[], bigint[], bigint[])       cascade;
drop function if exists public.character_asset_search(bigint[], boolean)                 cascade;
drop function if exists public.corp_asset_search(bigint[], boolean)                      cascade;
drop function if exists public.character_asset_filter(bigint[], bigint[], uuid[], boolean)   cascade;
drop function if exists public.corp_asset_filter(bigint[], bigint[], bigint[], boolean)       cascade;
drop function if exists public.character_asset_filter_at(uuid[], timestamptz, bigint[], bigint[]) cascade;
drop function if exists public.corp_asset_filter_at(bigint[], timestamptz, bigint[], bigint[])     cascade;
drop function if exists public.character_asset_location_summary_at(uuid[], timestamptz)           cascade;
drop function if exists public.corp_asset_location_summary_at(bigint[], timestamptz)              cascade;
drop function if exists public.character_asset_subtree_items(bigint)     cascade;
drop function if exists public.corp_asset_subtree_items(bigint)          cascade;
drop function if exists public.character_asset_subtree_items(bigint[])   cascade;
drop function if exists public.corp_asset_subtree_items(bigint[])        cascade;
drop function if exists public.corp_asset_reconcile(uuid, bigint, integer, timestamptz) cascade;
drop function if exists public.blueprint_search(bigint[], bigint[], bigint[], uuid[], bigint[], text, int, int, boolean, text, int) cascade;
drop function if exists public.character_asset_snapshot_at(uuid[], timestamptz) cascade;
drop function if exists public.character_industry_jobs(uuid[], boolean)             cascade;
drop function if exists public.character_industry_jobs(uuid[], boolean, timestamptz) cascade;
drop function if exists public.corp_industry_jobs(uuid[], boolean)                  cascade;
drop function if exists public.corp_industry_jobs(uuid[], boolean, timestamptz)     cascade;
drop function if exists public.character_orders(uuid[])                  cascade;
drop function if exists public.character_orders(uuid[], timestamptz)     cascade;
drop function if exists public.market_price_snapshot(text, timestamptz)  cascade;
drop function if exists public.market_price_at(text, jsonb)  cascade;
drop function if exists public.market_price_history(text, integer[], timestamptz)  cascade;
drop function if exists public.market_price_versions_at(smallint, integer[], timestamptz)  cascade;
drop function if exists public.market_price_apply(text, jsonb, integer[], timestamptz)  cascade;
drop function if exists public.market_price_sync(text, jsonb, timestamptz)  cascade;
drop function if exists public.market_price_strategy_code(text)  cascade;
drop function if exists public.market_price_strategy_name(smallint)  cascade;
drop function if exists public.latest_heartbeats()                       cascade;
drop view  if exists public.asset                cascade;
drop table if exists public.asset_over_time      cascade;
drop table if exists public.wallet               cascade;
drop table if exists public.market_transaction   cascade;
drop table if exists public.market_order         cascade;
drop table if exists public.industry_job         cascade;
drop table if exists public.corp_market_transaction cascade;
drop table if exists public.eve_name             cascade;
drop table if exists public.character_corp       cascade;
drop table if exists public.structure            cascade;
drop view  if exists public.character_asset               cascade;
drop view  if exists public.character_asset_over_time     cascade;
drop table if exists public.character_asset_location      cascade;
drop table if exists public.character_asset_version       cascade;
drop view  if exists public.character_blueprint            cascade;
drop table if exists public.character_blueprint_over_time  cascade;
drop table if exists public.character_wallet              cascade;
drop table if exists public.character_wallet_transaction  cascade;
drop table if exists public.character_wallet_journal      cascade;
drop table if exists public.character_mining              cascade;
drop table if exists public.character_contract_item       cascade;
drop table if exists public.character_contract            cascade;
drop view  if exists public.character_order                cascade;
drop table if exists public.character_order_over_time      cascade;
drop view  if exists public.character_industry_job              cascade;
drop table if exists public.character_industry_job_over_time    cascade;
drop table if exists public.character_affiliation         cascade;
drop table if exists public.character_directory   cascade;
drop table if exists public.industry_system_index_bucket cascade;
drop table if exists public.industry_system_index cascade;
drop view  if exists public.market_adjusted_price cascade;
drop table if exists public.market_adjusted_price_over_time cascade;
drop table if exists public.hull_price            cascade;
drop table if exists public.ship_appraisal        cascade;
drop view  if exists public.market_price               cascade;
drop table if exists public.market_price_current       cascade;
drop table if exists public.market_price_version       cascade;
drop table if exists public.market_price_market        cascade;
drop table if exists public.market_price_over_time     cascade;
drop table if exists public.market_order_book         cascade;
drop table if exists public.corporation          cascade;
drop table if exists public.alliance             cascade;
drop table if exists public.corp_structure_status cascade;
drop table if exists public.corp_structure_share cascade;
drop table if exists public.corp_structure_rig   cascade;
drop table if exists public.corp_structure       cascade;
drop table if exists public.corp_job_access      cascade;
drop table if exists public.structure_tenant     cascade;
drop view  if exists public.structure_installer_day cascade;
drop table if exists public.structure_installer_day_all cascade;
drop table if exists public.asset_value_day cascade;
drop table if exists public.structure_measure_day cascade;
drop table if exists public.industry_job_hidden  cascade;
drop view  if exists public.ledger_books         cascade;
drop function if exists public.ledger_run_activate(bigint) cascade;
drop function if exists public.ledger_run_check(bigint) cascade;
drop function if exists public.ledger_run_checksum(bigint) cascade;
drop table if exists public.ledger_line          cascade;
drop table if exists public.ledger_entry         cascade;
drop table if exists public.ledger_run           cascade;
drop function if exists public.ledger_run_guard() cascade;
drop function if exists public.ledger_run_is_building() cascade;
drop function if exists public.ledger_line_balance() cascade;
drop function if exists public.ledger_sales(date, date, text, text) cascade;
drop view  if exists public.ledger_trade_link    cascade;
drop function if exists public.ledger_cash_statement(date, date, text, text) cascade;
drop function if exists public.ledger_group() cascade;
drop view  if exists public.ledger_cash_line     cascade;
drop table if exists public.ledger_ref_type      cascade;
drop table if exists public.ledger_account       cascade;
drop table if exists public.ledger_check         cascade;
drop function if exists public.goonwiki_search(text, int) cascade;
drop table if exists public.goonwiki_page        cascade;
drop table if exists public.wrapped_share        cascade;
drop table if exists public.wrapped_poster       cascade;
drop table if exists public.wrapped_index        cascade;
drop table if exists public.private_doc          cascade;
drop table if exists public.ledger_wallet_segment cascade;
drop table if exists public.corp_wallet          cascade;
drop table if exists public.corp_wallet_journal  cascade;
drop table if exists public.corp_wallet_transaction cascade;
drop view  if exists public.character_contract_with_status cascade;
drop view  if exists public.corp_contract_with_status      cascade;
drop view  if exists public.character_contract_status      cascade;
drop view  if exists public.corp_contract_status           cascade;
drop table if exists public.character_contract_status_over_time cascade;
drop table if exists public.corp_contract_status_over_time      cascade;
drop function if exists public.character_contract_status_sync(uuid, jsonb) cascade;
drop function if exists public.corp_contract_status_sync(bigint, jsonb)    cascade;
drop function if exists public.trade_contract_party_ids(timestamptz)       cascade;
drop table if exists public.corp_contract_item      cascade;
drop table if exists public.corp_contract           cascade;
drop view  if exists public.public_contract_status  cascade;
drop table if exists public.public_contract_dynamic_item_attribute cascade;
drop table if exists public.public_contract_dynamic_item_effect    cascade;
drop table if exists public.public_contract_dynamic_item cascade;
drop table if exists public.public_contract_bid     cascade;
drop table if exists public.public_contract_item    cascade;
drop table if exists public.public_contract_status_over_time cascade;
drop table if exists public.public_contract         cascade;
drop table if exists public.public_contract_region  cascade;
drop function if exists public.public_contract_sweep(bigint, bigint[], timestamptz, timestamptz) cascade;
drop function if exists public.public_contract_open(bigint, bigint[], timestamptz) cascade;
drop function if exists public.public_contract_items_owed(integer) cascade;
drop function if exists public.public_contract_search(bigint[], bigint[], bigint[], bigint[], text[], text, numeric, numeric, timestamptz, text, int, int) cascade;
-- Pre-existing gap: corp_asset_over_time/corp_asset and corp_industry_job
-- never had drop statements, so re-running this file against an
-- already-reset database failed on them.
drop view  if exists public.corp_asset                cascade;
drop view  if exists public.corp_asset_over_time      cascade;
drop table if exists public.corp_asset_stage          cascade;
drop table if exists public.corp_asset_location       cascade;
drop table if exists public.corp_asset_version        cascade;
drop view  if exists public.corp_industry_job              cascade;
drop table if exists public.corp_industry_job_over_time    cascade;
drop view  if exists public.corp_blueprint            cascade;
drop table if exists public.corp_blueprint_over_time  cascade;
drop table if exists public.character_location        cascade;
drop view  if exists public.character_clone            cascade;
drop table if exists public.character_clone_over_time  cascade;
drop table if exists public.character_clone_state      cascade;
drop table if exists public.character_implant          cascade;
drop view  if exists public.character_skill            cascade;
drop table if exists public.character_skill_over_time  cascade;
drop view  if exists public.character_ship              cascade;
drop table if exists public.character_ship_over_time    cascade;
drop view  if exists public.character_fitting            cascade;
drop table if exists public.character_fitting_over_time  cascade;
drop table if exists public.character_fitting_share      cascade;
drop table if exists public.marshalled_fitting          cascade;
drop table if exists public.fitting_write_log            cascade;
drop table if exists public.character_mail               cascade;
drop table if exists public.character_mail_label         cascade;
drop table if exists public.character_mailing_list       cascade;
drop table if exists public.character_mail_sync          cascade;
drop table if exists public.mail_send_log                cascade;
drop view  if exists public.character_language_tally     cascade;
drop table if exists public.character_language_observation cascade;
drop view  if exists public.item_memory                  cascade;
drop table if exists public.item_memory_over_time        cascade;
drop table if exists public.item_memory_pack             cascade;
drop function if exists public.item_memory_write(bigint, text, bigint, text) cascade;
drop function if exists public.item_memory_write_for_character(bigint, bigint, text, bigint, text) cascade;
drop function if exists public.item_memory_carry(bigint, bigint, bigint) cascade;
drop function if exists public.item_memory_inherit_lineage() cascade;
drop function if exists public.holds_item(bigint)        cascade;
-- Pre-existing gap: character_mercenary_den never had a drop statement (added
-- via migration), so re-running this file failed on it. Now an SCD table +
-- current-snapshot view, with status/share siblings.
drop view  if exists public.character_mercenary_den            cascade;
drop table if exists public.character_mercenary_den_share               cascade;
drop table if exists public.character_mercenary_den_status              cascade;
drop table if exists public.character_mercenary_den_over_time  cascade;
drop table if exists public.mercenary_den_enemy_intel           cascade;
drop table if exists public.universe_name        cascade;
drop table if exists public.universe_structure   cascade;
drop table if exists public.invite_code          cascade;
drop table if exists public.structure_favorite   cascade;
drop table if exists public.watched_system       cascade;
drop table if exists public.industry_project_thanks        cascade;
drop table if exists public.industry_project_call          cascade;
drop table if exists public.industry_project_share         cascade;
drop table if exists public.industry_project_stock         cascade;
drop table if exists public.industry_project_binding_hold  cascade;
drop table if exists public.industry_project_binding       cascade;
drop table if exists public.corp_freelance_job_progress    cascade;
drop table if exists public.corp_freelance_job_participant cascade;
drop table if exists public.corp_freelance_job             cascade;
drop table if exists public.industry_project_need cascade;
drop table if exists public.industry_project      cascade;
drop table if exists public.planner_stock_target cascade;
drop table if exists public.planner_settings     cascade;
drop table if exists public.planner_build_buy    cascade;
drop table if exists public.planner_manual_stock cascade;
drop table if exists public.user_settings        cascade;
drop table if exists public.refresh_task         cascade;
drop table if exists public.shared_asset_token   cascade;
drop table if exists public.link                 cascade;
drop table if exists public.bpo_share            cascade;
drop table if exists public.corp_bpo_share       cascade;
drop table if exists public.discord_link_code    cascade;
drop table if exists public.notification         cascade;
drop table if exists public.notification_rule    cascade;
drop function if exists public.notification_trade_matches(text, bigint[], timestamptz);
drop table if exists public.discord_channel      cascade;
drop table if exists public.gice_account         cascade;
drop table if exists public.heartbeat            cascade;
drop table if exists public.esi_etag             cascade;
drop table if exists public.innominate_throttle  cascade;
drop table if exists public.innominate_appraisal cascade;
drop table if exists public.esf_data             cascade;
drop table if exists public.sheet_csv            cascade;
drop table if exists public.blueprint_bom        cascade;
drop table if exists public.impersonation_log    cascade;
drop table if exists public.token                cascade;
drop table if exists public.registration         cascade;

-- SDE mirror objects (see the SDE mirror section at the end of this file).
-- The mirror tables are minted dynamically at ingest time (sde_<stem>, one
-- per JSONL file in CCP's export), so sweep them by prefix instead of by name.
drop function if exists public.ensure_sde_mirror_table(text, text) cascade;
drop function if exists public.refresh_industry_index_buckets()    cascade;
drop function if exists public.industry_index_tracked_systems()    cascade;
drop function if exists public.structure_location_candidate_ids(bigint)  cascade;
drop function if exists public.industry_job_structure_system_ids(bigint) cascade;
drop function if exists public.corp_journal_party_ids(timestamptz)       cascade;
drop function if exists public.corp_industry_job_installer_ids()         cascade;
drop function if exists public.asset_root_place_ids(text, boolean)       cascade;
drop function if exists public.sde_refresh_views()                 cascade;
drop function if exists public.sde_search_type(text, int)          cascade;
drop function if exists public.sde_search_system(text, int)        cascade;
drop function if exists public.sde_type_variants(bigint)            cascade;
drop materialized view if exists public.sde_blueprint_product cascade;
drop view if exists public.sde_published_type cascade;
drop view if exists public.sde_named_type     cascade;
drop view if exists public.sde_kspace_system  cascade;
drop view if exists public.sde_system_jump    cascade;
drop view if exists public.sde_station        cascade;
drop view if exists public.sde_planet         cascade;
drop view if exists public.sde_group          cascade;
drop view if exists public.sde_category       cascade;
drop view if exists public.sde_region         cascade;
do $$
declare t record;
begin
  for t in
    select tablename from pg_tables
    where schemaname = 'public' and tablename like 'sde\_%'
  loop
    execute format('drop table if exists public.%I cascade', t.tablename);
  end loop;
end $$;

-- ── Schema grants ──────────────────────────────────────────────────────────
grant usage on schema public to anon, authenticated, service_role;
-- Deliberately service_role only. Handing `all on tables` to anon/authenticated
-- here silently overrode every careful per-table `grant select ... to
-- authenticated` below it: each table ended up writable by the anon key, with
-- RLS as the only gate, and every table showed up in the pg_graphql schema. One
-- of those tables (registration) had a FOR ALL policy that made the write
-- surface a real corp-data escalation. See
-- supabase/migrations/20260809090000_data_api_grant_lockdown.sql. Each table
-- now states its own grants.
alter default privileges in schema public
  grant all on tables to service_role;
alter default privileges in schema public
  grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public
  grant all on functions to anon, authenticated, service_role;

-- ── SDE mirror ───────────────────────────────────────────────────────────────────
-- Nightly-refreshed mirror of CCP's official Static Data Export, populated by
-- the `sde-mirror` Vercel Workflow (src/workflows/sdeMirror.ts /
-- src/jobs/sdeMirror.js, scheduled 12:21 UTC). One sde_<stem> table per JSONL
-- file in the export, minted at ingest via ensure_sde_mirror_table(); the
-- app-critical ones are pre-created so the views exist before the first run.
-- Readable by anyone (RLS with a bare SELECT policy, SELECT-only grants — no
-- write policies or grants for anon/authenticated); only the service-role
-- ingest writes.

create extension if not exists pg_trgm with schema extensions;

-- Supabase enables pg_graphql by default and `graphql_public` is an exposed
-- schema, so /graphql/v1 needs it present; without it the endpoint answers
-- every query with "pg_graphql extension is not enabled." Declared here so a
-- rebuilt database matches the exposed-schema list (see the header note).
create extension if not exists pg_graphql;

-- Create (or align) one SDE mirror table. SECURITY DEFINER so the ingest can
-- call it over PostgREST RPC; execute is service-role only, the stem is
-- regex-validated, and all DDL goes through format('%I'), so the service role
-- can only ever mint read-only sde_* mirror tables of this exact shape.
--
-- Every step is guarded by a catalog lookup so a table that is already correct
-- costs zero DDL. sde-mirror calls this once per JSONL file, so an unguarded
-- body re-applies the whole shape ~560 times a night across 80 tables — and
-- ALTER TABLE ... ENABLE ROW LEVEL SECURITY and CREATE POLICY each take an
-- ACCESS EXCLUSIVE lock on a table the app reads on every page hit. It also
-- bumps pg_graphql's schema version (its ddl_command_end trigger increments
-- unconditionally, without checking whether anything reflected changed),
-- invalidating the cached GraphQL schema each time.
--
-- The policy check compares the full shape rather than just the name, so a
-- policy that has drifted by hand is still dropped and recreated — preserving
-- the self-healing the old unconditional drop-and-recreate gave for free.
--
-- That guarding also removed a reload notification the ingest was relying on by
-- accident (see the `notify pgrst` below): the old unconditional DDL fired
-- Supabase's ddl_command_end watcher on every call, keeping PostgREST's schema
-- cache hot enough that a freshly minted table was visible by the time the
-- first upsert reached it.
create or replace function public.ensure_sde_mirror_table(p_stem text, p_key_type text default 'bigint')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_table text;
  v_oid oid;
begin
  if p_stem !~ '^[a-z][a-z0-9_]{0,58}$' then
    raise exception 'invalid SDE mirror table stem: %', p_stem;
  end if;
  if p_key_type not in ('bigint', 'text') then
    raise exception 'invalid SDE mirror key type: %', p_key_type;
  end if;
  v_table := 'sde_' || p_stem;
  v_oid := to_regclass('public.' || quote_ident(v_table));

  if v_oid is null then
    execute format(
      'create table public.%I (_key %s primary key, data jsonb not null, sde_build bigint not null)',
      v_table,
      p_key_type
    );
    v_oid := to_regclass('public.' || quote_ident(v_table));
    -- New table: PostgREST answers from a cached schema, and the ingest's very
    -- next act is to write these rows through it. Without this the first upsert
    -- into a freshly minted table fails with PGRST205 ("Could not find the
    -- table ... in the schema cache"). NOTIFY is delivered at commit and the
    -- reload is asynchronous, so upsertChunk (src/jobs/sdeMirror.js) still
    -- retries on PGRST205; this shortens that wait rather than removing it.
    notify pgrst, 'reload schema';
  end if;

  if not exists (
    select 1 from pg_catalog.pg_class c where c.oid = v_oid and c.relrowsecurity
  ) then
    execute format('alter table public.%I enable row level security', v_table);
  end if;

  if not exists (
    select 1
    from pg_catalog.pg_policy p
    where p.polrelid = v_oid
      and p.polname = 'Anyone reads SDE data'
      and p.polcmd = 'r'
      and p.polpermissive
      and p.polroles = '{0}'::oid[]
      and pg_catalog.pg_get_expr(p.polqual, p.polrelid) = 'true'
  ) then
    execute format('drop policy if exists "Anyone reads SDE data" on public.%I', v_table);
    execute format('create policy "Anyone reads SDE data" on public.%I for select using (true)', v_table);
  end if;

  if not (
    pg_catalog.has_table_privilege('anon', v_oid, 'select')
    and pg_catalog.has_table_privilege('authenticated', v_oid, 'select')
  ) then
    execute format('grant select on public.%I to anon, authenticated', v_table);
  end if;

  -- The schema's default privileges hand new tables ALL to anon/authenticated;
  -- claw the write privileges back so the mirror is read-only at the grant
  -- layer too, not just via the missing write policies.
  if pg_catalog.has_table_privilege('anon', v_oid, 'insert')
     or pg_catalog.has_table_privilege('anon', v_oid, 'update')
     or pg_catalog.has_table_privilege('anon', v_oid, 'delete')
     or pg_catalog.has_table_privilege('authenticated', v_oid, 'insert')
     or pg_catalog.has_table_privilege('authenticated', v_oid, 'update')
     or pg_catalog.has_table_privilege('authenticated', v_oid, 'delete') then
    execute format('revoke insert, update, delete on public.%I from anon, authenticated', v_table);
  end if;

  if not (
    pg_catalog.has_table_privilege('service_role', v_oid, 'select')
    and pg_catalog.has_table_privilege('service_role', v_oid, 'insert')
    and pg_catalog.has_table_privilege('service_role', v_oid, 'update')
    and pg_catalog.has_table_privilege('service_role', v_oid, 'delete')
  ) then
    execute format('grant select, insert, update, delete on public.%I to service_role', v_table);
  end if;
end
$$;

revoke execute on function public.ensure_sde_mirror_table(text, text) from public, anon, authenticated;
grant execute on function public.ensure_sde_mirror_table(text, text) to service_role;

-- Pre-create the tables the app-facing views project from.
select public.ensure_sde_mirror_table(stem)
from unnest(
  array['types', 'groups', 'categories', 'map_solar_systems', 'map_constellations', 'map_regions',
        'npc_stations', 'blueprints', 'map_planets', 'map_stargates', 'type_dogma', 'meta_groups']
) as stem;

-- One row per SDE build the ingest has seen; completed_at set only when every
-- file landed, commit_sha records which code deployment produced that mirror.
-- The nightly run short-circuits (a ~5 s no-op) only when CCP's current build
-- already has a completed row, produced by the currently-deployed commit, and
-- less than 7 days old — so a new SDE build, a new deployment (transform
-- change), or 7-day staleness each force a full re-ingest.
create table public.sde_mirror_state (
  build_number bigint primary key,
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  commit_sha text
);
alter table public.sde_mirror_state enable row level security;
create policy "Anyone reads SDE data" on public.sde_mirror_state for select using (true);
grant select on public.sde_mirror_state to anon, authenticated;
revoke insert, update, delete on public.sde_mirror_state from anon, authenticated;
grant select, insert, update, delete on public.sde_mirror_state to service_role;

-- NPC station display names. The SDE carries a station's structure (system,
-- type, owning corp, operation) but not its name — that's generated in-game
-- from those pieces — so the ingest resolves names via ESI /universe/names/
-- into this side table. Never swept by build: a failed ESI resolve degrades
-- to the previous run's names rather than an empty table.
create table public.sde_npc_station_name (
  station_id bigint primary key,
  name text not null,
  updated_at timestamptz not null default now()
);
alter table public.sde_npc_station_name enable row level security;
create policy "Anyone reads SDE data" on public.sde_npc_station_name for select using (true);
grant select on public.sde_npc_station_name to anon, authenticated;
revoke insert, update, delete on public.sde_npc_station_name from anon, authenticated;
grant select, insert, update, delete on public.sde_npc_station_name to service_role;

-- Storage for the eveship.fit protobuf data (the 6 files @eveshipfit/react's
-- EveDataProvider reads). The sde-mirror workflow encodes the .pb2 from the
-- sde_* mirror after each SDE build and upserts them here (src/jobs/esfData.js),
-- so the ship-fitting data refreshes when the SDE changes without a redeploy.
-- `data` is the base64-encoded protobuf bytes (text moves through PostgREST far
-- more simply than bytea; the serving route base64-decodes it). Public read
-- (non-sensitive static game data, same as the sde_* mirror); writes are
-- service-role only (the workflow).
create table public.esf_data (
  name text primary key,
  data text not null,
  sde_build bigint not null,
  updated_at timestamptz not null default now()
);
alter table public.esf_data enable row level security;
create policy "Everyone reads esf data" on public.esf_data for select to anon, authenticated using (true);
grant select on public.esf_data to anon, authenticated;
grant all    on public.esf_data to service_role;

-- The industry-planning spreadsheet's static CSVs (StaticInputs / StaticOutputs /
-- invention / types, in both twines and miros label modes), derived from the
-- sde_* mirror by the sde-mirror workflow's encodeSheets step (src/jobs/sheetCsv.js
-- -> encodeSheetCsv() in src/buildSheetCsv.js) after each SDE build, and served at
-- /sheets/[file] for Google Sheets =IMPORTDATA(). `data` is the CSV text itself
-- (no base64: CSV is already text, unlike esf_data's binary protobufs). Public
-- read (SDE-derived, no player data, identical for every caller); writes are
-- service-role only (the workflow).
create table public.sheet_csv (
  name text primary key,
  data text not null,
  sde_build bigint not null,
  updated_at timestamptz not null default now()
);
alter table public.sheet_csv enable row level security;
create policy "Everyone reads sheet csv" on public.sheet_csv for select to anon, authenticated using (true);
grant select on public.sheet_csv to anon, authenticated;
grant all    on public.sheet_csv to service_role;

-- The raw-material BOMs of every Tech II ship blueprint, one JSON blob per
-- blueprint holding every rig and ME choice (src/blueprintBom.ts has the shape
-- and the reader, bomFor). Written by the sde-mirror workflow's encodeBoms step
-- (src/jobs/blueprintBoms.js) after each SDE build; rows of a blueprint gone
-- from the build are swept. Public read (SDE-derived, no player data); writes
-- are service-role only (the workflow).
create table public.blueprint_bom (
  blueprint_type_id bigint primary key,
  product_type_id bigint not null,
  data jsonb not null,
  sde_build bigint not null,
  updated_at timestamptz not null default now()
);
create index blueprint_bom_product_idx on public.blueprint_bom (product_type_id);
alter table public.blueprint_bom enable row level security;
create policy "Everyone reads blueprint boms" on public.blueprint_bom for select to anon, authenticated using (true);
grant select on public.blueprint_bom to anon, authenticated;
grant all    on public.blueprint_bom to service_role;

-- Trigram indexes backing the ILIKE '%…%' in sde_search_type/sde_search_system.
create index sde_types_name_trgm on public.sde_types
  using gin ((data -> 'name' ->> 'en') extensions.gin_trgm_ops);
create index sde_map_solar_systems_name_trgm on public.sde_map_solar_systems
  using gin ((data -> 'name' ->> 'en') extensions.gin_trgm_ops);
-- A type's variation family in one probe, for sde_type_variants() (migration
-- 20261019070830_sde_type_variants).
create index sde_types_variation_parent_idx
  on public.sde_types (((data ->> 'variationParentTypeID')::bigint));
-- The types of one group, for sde_published_type / sde_named_type filtered by
-- group_id — the market-depth job's gas types every hour, and
-- getSdeTypesInGroups (src/sdeTypes.ts) on the anon client. Without it every
-- such read detoasted the jsonb of all 54K types (most of sde_types' 235 MB is
-- TOAST) to keep the few dozen in the group: 6.1 s and 189K buffers a call, past
-- anon's 3 s statement_timeout (migration 20261116231119_disk_io_id_lookups,
-- which also analyzes the table so the expression has statistics to plan with).
create index sde_types_group_idx
  on public.sde_types (((data ->> 'groupID')::bigint));

-- ── App-shaped projections ──────────────────────────────────────────────────
-- The tuple shapes the app's SDE loaders (src/sde*.ts) use today, as views
-- over the raw jsonb mirror — the JOIN targets for the loader cutover and for
-- pushing name resolution into the asset/search functions later.

-- Published, named types with their group/category — mirrors buildSde.js's
-- buildTypes() cut. group_name/category_name added for the MCP exploration
-- tools (migration 20260723000000_sde_taxonomy_views); race_id/meta_group_id
-- for the /fitting ship matrix (migration 20260728120000_sde_type_race_meta);
-- faction_id for ship memory's accent, faction before race (migration
-- 20261101090428_sde_type_faction).
create view public.sde_published_type
with (security_invoker = true) as
select
  t._key as type_id,
  t.data -> 'name' ->> 'en' as name,
  (t.data ->> 'groupID')::bigint as group_id,
  (g.data ->> 'categoryID')::bigint as category_id,
  g.data -> 'name' ->> 'en' as group_name,
  c.data -> 'name' ->> 'en' as category_name,
  (t.data ->> 'raceID')::bigint as race_id,
  (t.data ->> 'metaGroupID')::bigint as meta_group_id,
  -- m³ per unit (migration 20260804000000). Assembled singletons carry their
  -- assembled volume — the SDE has no packaged figure for them.
  (t.data ->> 'volume')::double precision as volume,
  (t.data ->> 'factionID')::bigint as faction_id
from public.sde_types t
left join public.sde_groups g on g._key = (t.data ->> 'groupID')::bigint
left join public.sde_categories c on c._key = (g.data ->> 'categoryID')::bigint
where (t.data ->> 'published')::boolean
  and coalesce(trim(t.data -> 'name' ->> 'en'), '') <> '';

-- Every named type, published or not — by-id name lookups (migration *_sde_named_type).
create view public.sde_named_type
with (security_invoker = true) as
select
  t._key as type_id,
  t.data -> 'name' ->> 'en' as name,
  (t.data ->> 'groupID')::bigint as group_id,
  (g.data ->> 'categoryID')::bigint as category_id,
  g.data -> 'name' ->> 'en' as group_name,
  c.data -> 'name' ->> 'en' as category_name,
  (t.data ->> 'raceID')::bigint as race_id,
  (t.data ->> 'metaGroupID')::bigint as meta_group_id,
  (t.data ->> 'volume')::double precision as volume
from public.sde_types t
left join public.sde_groups g on g._key = (t.data ->> 'groupID')::bigint
left join public.sde_categories c on c._key = (g.data ->> 'categoryID')::bigint
where coalesce(trim(t.data -> 'name' ->> 'en'), '') <> '';


-- Known-space systems (30M id band): wormhole/abyssal systems never appear in
-- the industry cost-index feed — mirrors buildSde.js's buildSystems() cut. The
-- constellation/region columns come from migration 20260719120000, the
-- position (metres — x/z are the top-down galaxy-map plane, y is galactic
-- "up") from 20260902092205.
create view public.sde_kspace_system
with (security_invoker = true) as
select
  s._key as system_id,
  s.data -> 'name' ->> 'en' as name,
  (s.data ->> 'securityStatus')::real as security,
  c._key as constellation_id,
  c.data -> 'name' ->> 'en' as constellation_name,
  r._key as region_id,
  r.data -> 'name' ->> 'en' as region_name,
  (s.data -> 'position' ->> 'x')::double precision as position_x,
  (s.data -> 'position' ->> 'y')::double precision as position_y,
  (s.data -> 'position' ->> 'z')::double precision as position_z
from public.sde_map_solar_systems s
left join public.sde_map_constellations c on c._key = (s.data ->> 'constellationID')::bigint
left join public.sde_map_regions r on r._key = (c.data ->> 'regionID')::bigint
where s._key >= 30000000
  and s._key < 31000000
  and coalesce(trim(s.data -> 'name' ->> 'en'), '') <> '';

-- NPC stations joined to their ESI-resolved display names.
create view public.sde_station
with (security_invoker = true) as
select
  s._key as station_id,
  n.name,
  (s.data ->> 'solarSystemID')::bigint as system_id
from public.sde_npc_stations s
join public.sde_npc_station_name n on n.station_id = s._key;

-- Planets with their system name (planets carry no display name in the SDE;
-- consumers derive "<system> <roman(celestial_index)>"). security + region_*
-- added for the MCP exploration tools (migration 20260723000000).
create view public.sde_planet
with (security_invoker = true) as
select
  p._key as planet_id,
  (p.data ->> 'solarSystemID')::bigint as system_id,
  (p.data ->> 'celestialIndex')::int as celestial_index,
  (p.data ->> 'typeID')::bigint as type_id,
  sys.data -> 'name' ->> 'en' as system_name,
  (sys.data ->> 'securityStatus')::real as security,
  r._key as region_id,
  r.data -> 'name' ->> 'en' as region_name
from public.sde_map_planets p
left join public.sde_map_solar_systems sys on sys._key = (p.data ->> 'solarSystemID')::bigint
left join public.sde_map_constellations con on con._key = (sys.data ->> 'constellationID')::bigint
left join public.sde_map_regions r on r._key = (con.data ->> 'regionID')::bigint;

-- Groups with their category, and categories/regions — the taxonomy + universe
-- browsers for the MCP exploration tools (migration 20260723000000).
create view public.sde_group
with (security_invoker = true) as
select
  g._key as group_id,
  g.data -> 'name' ->> 'en' as name,
  (g.data ->> 'categoryID')::bigint as category_id,
  c.data -> 'name' ->> 'en' as category_name,
  (g.data ->> 'published')::boolean as published
from public.sde_groups g
left join public.sde_categories c on c._key = (g.data ->> 'categoryID')::bigint;

create view public.sde_category
with (security_invoker = true) as
select
  _key as category_id,
  data -> 'name' ->> 'en' as name,
  (data ->> 'published')::boolean as published
from public.sde_categories;

-- K-space regions (10M id band), mirroring sde_kspace_system's exclusion of
-- wormhole (11M) and abyssal (12M+) space; Pochven is in-band.
create view public.sde_region
with (security_invoker = true) as
select
  _key as region_id,
  data -> 'name' ->> 'en' as name,
  -- The empire the region belongs to (migration 20261103000614): set on every
  -- highsec region and the pirate homelands, null in sovereign null. Ship
  -- memory's highsec lingo keys on it.
  (data ->> 'factionID')::bigint as faction_id
from public.sde_map_regions
where _key >= 10000000
  and _key < 11000000
  and coalesce(trim(data -> 'name' ->> 'en'), '') <> '';

-- Directed system→system stargate edges (migration 20260902092205). CCP ships
-- every gate with its paired return gate, so the row set is a complete
-- directed adjacency list.
create view public.sde_system_jump
with (security_invoker = true) as
select
  (data ->> 'solarSystemID')::bigint as from_system_id,
  (data -> 'destination' ->> 'solarSystemID')::bigint as to_system_id
from public.sde_map_stargates;

grant select on public.sde_named_type, public.sde_published_type, public.sde_kspace_system, public.sde_station, public.sde_planet,
  public.sde_group, public.sde_category, public.sde_region, public.sde_system_jump
  to anon, authenticated, service_role;
revoke insert, update, delete on public.sde_named_type, public.sde_published_type, public.sde_kspace_system, public.sde_station,
  public.sde_planet, public.sde_group, public.sde_category, public.sde_region, public.sde_system_jump
  from anon, authenticated;

-- Blueprint "consume materials → produce output" bill, unnested from the
-- activities jsonb once per ingest rather than per query: manufacturing (1)
-- and reactions (11) only, one row per (blueprint, activity, product) —
-- mirrors buildSde.js's buildBlueprints() cut. Materialized because the
-- lateral unnest over every blueprint is too slow to run per lookup; the
-- ingest's finalize step refreshes it via sde_refresh_views(). Created
-- populated-but-empty (sde_blueprints has no rows yet), which is what lets
-- the concurrent refresh below work on first run.
create materialized view public.sde_blueprint_product as
select
  b._key as blueprint_type_id,
  a.activity_id,
  (prod ->> 'typeID')::bigint as product_type_id,
  (prod ->> 'quantity')::bigint as product_quantity,
  coalesce(a.activity -> 'materials', '[]'::jsonb) as materials
from public.sde_blueprints b
cross join lateral (
  values (1, b.data -> 'activities' -> 'manufacturing'), (11, b.data -> 'activities' -> 'reaction')
) as a (activity_id, activity)
cross join lateral jsonb_array_elements(a.activity -> 'products') as prod
where jsonb_typeof(a.activity -> 'products') = 'array';

-- Unique index required by REFRESH MATERIALIZED VIEW CONCURRENTLY.
create unique index sde_blueprint_product_uq
  on public.sde_blueprint_product (product_type_id, blueprint_type_id, activity_id);
create index sde_blueprint_product_bp_idx on public.sde_blueprint_product (blueprint_type_id);
-- jsonb_path_ops GIN so "what consumes type X" is a @> containment probe.
create index sde_blueprint_product_materials_idx
  on public.sde_blueprint_product using gin (materials jsonb_path_ops);

-- Materialized views can't carry RLS; SELECT-only grants give the same
-- anyone-can-read, nobody-can-write access as the tables above.
grant select on public.sde_blueprint_product to anon, authenticated, service_role;

create or replace function public.sde_refresh_views()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  refresh materialized view concurrently public.sde_blueprint_product;
end
$$;

revoke execute on function public.sde_refresh_views() from public, anon, authenticated;
grant execute on function public.sde_refresh_views() to service_role;

-- ── Search ──────────────────────────────────────────────────────────────────
-- Case-insensitive substring search ranked exactly like src/sdeTypes.ts's
-- searchSdeTypesAll: coverage = query length / name length (a tighter match
-- ranks above a longer name containing the same term), tie-broken by shorter
-- name then id. ILIKE metacharacters in the query are escaped so they match
-- literally, mirroring the loaders' plain indexOf semantics.

create or replace function public.sde_search_type(q text, lim int default 25)
returns table (type_id bigint, name text, group_id bigint, category_id bigint, coverage real)
language sql
stable
set search_path = ''
as $$
  select
    t.type_id,
    t.name,
    t.group_id,
    t.category_id,
    char_length(btrim(q))::real / char_length(t.name) as coverage
  from public.sde_published_type t
  where btrim(q) <> ''
    and t.name ilike '%' || replace(replace(replace(btrim(q), '\', '\\'), '%', '\%'), '_', '\_') || '%'
  order by coverage desc, char_length(t.name), t.type_id
  limit least(greatest(lim, 1), 1000)
$$;

create or replace function public.sde_search_system(q text, lim int default 25)
returns table (system_id bigint, name text, security real, coverage real)
language sql
stable
set search_path = ''
as $$
  select
    s.system_id,
    s.name,
    s.security,
    char_length(btrim(q))::real / char_length(s.name) as coverage
  from public.sde_kspace_system s
  where btrim(q) <> ''
    and s.name ilike '%' || replace(replace(replace(btrim(q), '\', '\\'), '%', '\%'), '_', '\_') || '%'
  order by coverage desc, char_length(s.name), s.system_id
  limit least(greatest(lim, 1), 1000)
$$;

grant execute on function public.sde_search_type(text, int) to anon, authenticated, service_role;
grant execute on function public.sde_search_system(text, int) to anon, authenticated, service_role;

-- A type's variation family with each member's meta level (dogma attribute
-- 633) and tier name — the MCP module_variants tool. The root plus every type
-- naming it as variationParentTypeID, whichever member is asked about;
-- unpublished members flagged, not dropped (migration
-- 20261019070830_sde_type_variants).
create or replace function public.sde_type_variants(p_type_id bigint)
returns table (
  type_id bigint,
  name text,
  group_id bigint,
  meta_group_id bigint,
  meta_group_name text,
  meta_level int,
  published boolean,
  is_parent boolean
)
language sql
stable
set search_path = ''
as $$
  with parent as (
    select coalesce((t.data ->> 'variationParentTypeID')::bigint, t._key) as id
    from public.sde_types t
    where t._key = p_type_id
  ),
  member as (
    select p.id as type_id from parent p
    union
    select t._key
    from public.sde_types t
    join parent p on (t.data ->> 'variationParentTypeID')::bigint = p.id
  )
  select
    t._key,
    t.data -> 'name' ->> 'en',
    (t.data ->> 'groupID')::bigint,
    (t.data ->> 'metaGroupID')::bigint,
    mg.data -> 'name' ->> 'en',
    -- metaLevel's default is 0, and a plain Tech I type often omits it.
    coalesce(ml.meta_level, 0),
    coalesce((t.data ->> 'published')::boolean, false),
    t._key = p.id
  from member m
  join public.sde_types t on t._key = m.type_id
  cross join parent p
  left join public.sde_meta_groups mg on mg._key = (t.data ->> 'metaGroupID')::bigint
  left join lateral (
    select round((a ->> 'value')::numeric)::int as meta_level
    from public.sde_type_dogma d
    cross join lateral jsonb_array_elements(d.data -> 'dogmaAttributes') a
    where d._key = t._key
      and (a ->> 'attributeID')::int = 633
    limit 1
  ) ml on true
  where coalesce(trim(t.data -> 'name' ->> 'en'), '') <> ''
  order by coalesce(ml.meta_level, 0), (t.data ->> 'metaGroupID')::bigint nulls first, t.data -> 'name' ->> 'en', t._key
$$;

grant execute on function public.sde_type_variants(bigint) to anon, authenticated, service_role;

-- ── registration ──────────────────────────────────────────────────────────
-- One row per linked EVE character (a user may link several).
create table public.registration (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  owner text not null,
  name text not null,
  character_id bigint,
  corporation_id bigint,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- The user's chosen "main" character. At most one registration per user is the
  -- main (the /character "Set as Main" control clears the others); used to label
  -- an account by a single name (e.g. who invited you on /account/invite). Kept
  -- last to match the add-column migration's column order.
  is_main boolean not null default false,
  unique (user_id, owner)
);
create index character_user_id_idx on public.registration (user_id);
create index character_corporation_id_idx on public.registration (corporation_id);

alter table public.registration enable row level security;
create policy "Users manage own characters"
  on public.registration
  for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Written only by the service role, in /character/callback, after the EVE SSO
-- code exchange has proved the character. character_id is an authorization
-- input — every corp_* policy and my_corporation_ids()/my_alliance_ids() trust
-- it — and a user-session write is indistinguishable from a hand-crafted POST
-- claiming someone else's character. is_main is the one field the browser
-- legitimately edits, and it feeds no policy.
grant select           on public.registration to authenticated;
grant update (is_main) on public.registration to authenticated;
grant all              on public.registration to service_role;

-- ── token ─────────────────────────────────────────────────────────────────
-- EVE SSO OAuth tokens, one row per character (refreshed before each fetch).
--
-- The owner column is `registration_id`, holding registration(id) — it was
-- called character_id until the rename in docs/registration-id-rename.md, the
-- first step of that cleanup. It matters more here than elsewhere because
-- forEachCharacter (src/jobs/lib.js) reads this table to build the argument
-- object every extract job destructures, so the name propagates from here.
create table public.token (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  registration_id uuid not null references public.registration(id) on delete cascade,
  access_token text not null,
  refresh_token text not null,
  issued_at timestamptz not null,
  expires_at timestamptz not null,
  scope text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (registration_id)
);
create index token_registration_id_idx on public.token (registration_id);
create index token_user_id_idx on public.token (user_id);

alter table public.token enable row level security;
create policy "Users manage own tokens"
  on public.token
  for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Service role only. These are live EVE SSO refresh tokens: no user session
-- needs them (the callback writes with the service role, and every reader is
-- cron-side), and a browser that can read its own refresh_token is an
-- XSS-to-EVE-account bridge for no benefit.
grant all on public.token to service_role;

-- ── character_asset_version ───────────────────────────────────────────────
-- ESI /characters/{id}/assets/, written by the character-assets job. Assets as
-- a slowly changing dimension (SCD type 2): each row is a versioned snapshot of
-- one item's state. When the extract sees an item whose tracked attributes
-- (location, quantity, ...) differ from its current row, that row is closed
-- (is_current = false, valid_until = the run's clock) and a new row inserted,
-- so full history is retained. An item seen unchanged is not written at all:
-- an open row's valid_until is its debut, and "when was this last seen" is the
-- character's latest character-assets heartbeat. (Until 2026-10 every unchanged
-- row's valid_until was moved forward each run — ~200 updates per real change,
-- none of them HOT since valid_until is indexed — and that touch was the
-- table's write load.) The table was character_asset_over_time until the location split
-- (docs/sharing-layer/11-location-split.md): its location columns now hold
-- only a parent that is another asset of the same owner, and a root item's
-- place lives in character_asset_location below. The character_asset_over_time
-- and character_asset views put the two back together.
create table public.character_asset_version (
  id bigint generated always as identity primary key,
  item_id bigint not null,
  registration_id uuid not null references public.registration(id) on delete cascade,
  type_id bigint not null,
  location_id bigint,
  location_flag text,
  location_type text,
  quantity bigint,
  is_singleton boolean,
  is_blueprint_copy boolean,
  is_current boolean not null default true,
  valid_from timestamptz not null default now(),
  valid_until timestamptz not null default now(),
  -- Player-assigned name (ship/container custom name) for singleton items; null
  -- otherwise. Kept last to match the add-column migration's column order.
  name text
);
create index character_asset_version_registration_id_idx on public.character_asset_version (registration_id);
-- At most one live row per item; also the conflict target the extract relies on.
create unique index character_asset_version_current_item_idx on public.character_asset_version (item_id) where is_current;
-- Time-travel lookups walking an item's version history.
create index character_asset_version_item_id_idx on public.character_asset_version (item_id, valid_until desc);
-- "What is at this location": the root-item query behind /asset/[locationId]
-- and the recursive descend in character_asset_location_contents(). Partial to
-- match the character_asset view those go through.
create index character_asset_version_current_location_idx on public.character_asset_version (location_id) where is_current;
-- The one location-filtered query over history: what a vanished ship held
-- when it was last seen (the share page's last-known state, lastSeen.ts).
-- Partial on the closed rows, so an insert (always current) and a touch never
-- write it; only closing a row does.
create index character_asset_version_history_location_idx on public.character_asset_version (location_id, valid_until desc) where not is_current;

alter table public.character_asset_version enable row level security;
create policy "Users read own assets"
  on public.character_asset_version
  for select
  to authenticated
  using (
    registration_id in (
      select id from public.registration where user_id = (select auth.uid())
    )
  );

grant select on public.character_asset_version to authenticated;
grant all    on public.character_asset_version to service_role;

-- ── the place ─────────────────────────────────────────────────────────────
create table public.character_asset_location (
  asset_id bigint primary key references public.character_asset_version (id) on delete cascade,
  -- Denormalized from the version row, so the owner policy is one indexed
  -- probe rather than a join back to the asset table.
  registration_id uuid not null references public.registration (id) on delete cascade,
  location_id bigint not null,
  location_flag text,
  location_type text
);
create index character_asset_location_location_id_idx on public.character_asset_location (location_id);
create index character_asset_location_registration_id_idx on public.character_asset_location (registration_id);

alter table public.character_asset_location enable row level security;
create policy "Users read own asset locations"
  on public.character_asset_location
  for select
  to authenticated
  using (
    registration_id in (
      select id from public.registration where user_id = (select auth.uid())
    )
  );

-- anon holds the grant but no policy, so it reads no rows: the views join
-- this table, and a view that anon may read must not fail on it.
revoke all on public.character_asset_location from anon, authenticated;
grant select on public.character_asset_location to anon, authenticated;
grant all on public.character_asset_location to service_role;

-- ── the views ─────────────────────────────────────────────────────────────
-- UNION ALL rather than one left join with coalesce(): a filter on
-- location_id (children of a ship, the items at a station) then reaches an
-- index in each branch — the version table's partial location index in the
-- first, the location table's in the second. coalesce() would hide the column
-- from both and scan.
create view public.character_asset_over_time with (security_invoker = on) as
  -- Three branches, UNION ALL, so a filter on location_id reaches an index
  -- in each: the version table's partial location index in the first, a
  -- constant null the planner drops the branch on in the second, and the
  -- place table's index in the third. (A CASE over the link instead of the
  -- split hid the column from the index, and every "children of this ship"
  -- query scanned every linked row.)
  --
  -- 1. A parent link the caller can see. The probe runs under the caller's
  --    RLS (security invoker), so it is the same visibility the caller has
  --    on the parent row itself. The owner sees every link. A share
  --    recipient sees the links inside the shared tree.
  select v.id, v.item_id, v.registration_id, v.type_id,
         v.location_id, v.location_flag, v.location_type,
         v.quantity, v.is_singleton, v.is_blueprint_copy, v.is_current, v.valid_from, v.valid_until, v.name
  from public.character_asset_version v
  where v.location_id is not null
    and exists (select 1 from public.character_asset_version p where p.item_id = v.location_id and p.is_current)
  union all
  -- 2. A parent link the caller cannot see — the shared item's own link
  --    upward, to a ship or container the share does not cover. It reads
  --    null, flag and type included, so the row says nothing about what
  --    holds it.
  select v.id, v.item_id, v.registration_id, v.type_id,
         null::bigint, null::text, null::text,
         v.quantity, v.is_singleton, v.is_blueprint_copy, v.is_current, v.valid_from, v.valid_until, v.name
  from public.character_asset_version v
  where v.location_id is not null
    and not exists (select 1 from public.character_asset_version p where p.item_id = v.location_id and p.is_current)
  union all
  -- 3. A root item and its place, from the owner-only table: null under a
  --    recipient's RLS.
  select v.id, v.item_id, v.registration_id, v.type_id,
         l.location_id, l.location_flag, l.location_type,
         v.quantity, v.is_singleton, v.is_blueprint_copy, v.is_current, v.valid_from, v.valid_until, v.name
  from public.character_asset_version v
  left join public.character_asset_location l on l.asset_id = v.id
  where v.location_id is null;

create view public.character_asset with (security_invoker = on) as
  select * from public.character_asset_over_time where is_current;

grant select on public.character_asset_over_time to anon, authenticated, service_role;
grant select on public.character_asset           to anon, authenticated, service_role;

-- ── character asset claim ──────────────────────────────────────────────
-- One open row per item_id across the whole table (the partial unique index
-- above) is the right invariant — an EVE item names one object with one holder
-- — but each reconcile only looks up its *own* owner's rows, so an item that
-- changed hands looked new to whoever received it and its insert collided with
-- the previous holder's still-open row. This closes the open row for each
-- incoming item_id whoever holds it, then inserts the new versions, in one
-- transaction. See supabase/migrations/20260831043706_asset_handoff_claim.sql.
-- The holder is one across both hangars, not just within this table: the claim
-- also closes corp_asset_version's open row for an incoming item, and
-- corp_asset_claim() closes this table's (docs/ship-memory.md, "One holder per
-- item id").
--
-- SECURITY INVOKER on purpose: it carries no privilege of its own, so the fact
-- that a reconcile may expire another account's row rests on the caller holding
-- INSERT/UPDATE — which only service_role does. The advisory locks serialize
-- just the claim window, because the per-character workflow runs owners
-- concurrently and atomicity alone does not stop two of them racing for one
-- item under READ COMMITTED.
create or replace function public.character_asset_claim(p_rows jsonb)
returns integer
language plpgsql
security invoker
set search_path to 'public'
as $$
declare
  v_items    bigint[];
  v_ids      bigint[];
  v_now      timestamptz;
  v_inserted integer;
begin
  if p_rows is null or jsonb_array_length(p_rows) = 0 then
    return 0;
  end if;

  select array_agg(distinct (r->>'item_id')::bigint),
         coalesce(min((r->>'valid_until')::timestamptz), now())
    into v_items, v_now
    from jsonb_array_elements(p_rows) r;

  -- Both claims take both locks, character first, then corp. Each closes rows
  -- in the other's table, and no unique index spans two tables, so the locks
  -- are the only thing stopping a character claim and a corp claim for one
  -- item from each missing the other's uncommitted insert and leaving it open
  -- in both hangars. The fixed order is what keeps the two from deadlocking.
  perform pg_advisory_xact_lock(hashtext('public.character_asset_over_time')::bigint);
  perform pg_advisory_xact_lock(hashtext('public.corp_asset_over_time')::bigint);

  -- The run's clock, carried on every row as valid_until: the close below
  -- stamps the previous owner's row with it, so a ship and what was aboard
  -- it, claimed in different chunks, still close on one instant — which is
  -- what the share page's last-known-contents query compares. Only when a
  -- caller sends no stamp does the database clock stand in.
  update public.character_asset_version
     set is_current = false, valid_until = v_now
   where is_current
     and item_id = any (v_items);

  -- An item that left a corp hangar for a character's (a director took it
  -- out, say) is closed there on the same instant, rather than staying open
  -- in both hangars until the corporation's next corp-assets run.
  update public.corp_asset_version
     set is_current = false, valid_until = v_now
   where is_current
     and item_id = any (v_items);

  with inserted as (
    insert into public.character_asset_version
      (item_id, registration_id, type_id, location_id, location_flag, location_type,
       quantity, is_singleton, is_blueprint_copy, valid_until, name)
    select (r->>'item_id')::bigint,
           (r->>'registration_id')::uuid,
           (r->>'type_id')::bigint,
           (r->>'location_id')::bigint,
           r->>'location_flag',
           r->>'location_type',
           (r->>'quantity')::bigint,
           (r->>'is_singleton')::boolean,
           coalesce((r->>'is_blueprint_copy')::boolean, false),
           coalesce((r->>'valid_until')::timestamptz, now()),
           r->>'name'
      from jsonb_array_elements(p_rows) r
    returning id
  )
  select array_agg(id) into v_ids from inserted;
  v_inserted := coalesce(array_length(v_ids, 1), 0);

  -- Move each new root item's place into the owner-only table.
  insert into public.character_asset_location (asset_id, registration_id, location_id, location_flag, location_type)
  select v.id, v.registration_id, v.location_id, v.location_flag, v.location_type
    from public.character_asset_version v
   where v.id = any (v_ids)
     and v.location_id is not null
     and not exists (
       select 1
         from public.character_asset_version p
        where p.is_current
          and p.item_id = v.location_id
          and p.registration_id = v.registration_id
     );

  update public.character_asset_version v
     set location_id = null, location_flag = null, location_type = null
    from public.character_asset_location l
   where l.asset_id = v.id
     and v.id = any (v_ids);

  -- A child that arrived before its parent — in an earlier chunk of this run
  -- (the extract claims 1000 rows at a time, in ESI's order) or in an earlier
  -- run — found no open parent row and filed the parent's item id as its
  -- place. Now that the parent is an open item of the same owner, it is a
  -- parent link again: back onto the version row, out of the place table.
  -- Without this the share walk could not climb through it, and a recipient
  -- would not see that child. Keyed on the items this call inserted, so it is
  -- one indexed probe per new item rather than a sweep.
  with relinked as (
    delete from public.character_asset_location l
     using public.character_asset_version c, public.character_asset_version p
     where c.id = l.asset_id
       and c.is_current
       and p.is_current
       and p.item_id = l.location_id
       and p.registration_id = l.registration_id
       and p.item_id = any (v_items)
    returning l.asset_id, l.location_id, l.location_flag, l.location_type
  )
  update public.character_asset_version v
     set location_id = r.location_id, location_flag = r.location_flag, location_type = r.location_type
    from relinked r
   where v.id = r.asset_id;

  return v_inserted;
end
$$;

revoke execute on function public.character_asset_claim(jsonb) from public, anon, authenticated;
grant execute on function public.character_asset_claim(jsonb) to service_role;


-- ── character asset aggregation functions ─────────────────────────────────
-- Items nest (a module in a ship in a station), so the UI used to page every
-- live asset into Node and walk the location_id chains there — tens of
-- thousands of rows per request, which timed the pages out. These do the walk
-- in Postgres instead and return only the aggregate each page needs. Both are
-- SECURITY INVOKER (the default), so the character_asset view's RLS still
-- scopes every read to the caller's own characters. The depth caps guard
-- against cycles.

-- assets index (/asset): for every root location (a station, structure or
-- solar system that isn't itself one of our items), the number of item stacks
-- there, split by the character that owns each stack. Each asset is climbed up
-- its location_id chain through items we also own until the parent isn't ours;
-- that parent is the root.
create or replace function public.character_asset_location_summary()
returns table (location_id bigint, location_type text, registration_id uuid, stacks bigint, station_name text, system_id bigint)
language sql
stable
as $$
  with recursive parent_of as (
    -- One best-known parent per item the caller can see: the live row if there is
    -- one, otherwise the most recent historical sighting. The walk climbs through
    -- this rather than the live-only character_asset view so it can bridge a
    -- container or ship that has momentarily dropped out of the current snapshot
    -- — e.g. one handed between the player's own characters, whose per-character
    -- extracts run at different times — and still roll its contents up to the
    -- enclosing structure instead of stranding them on the bare item id. RLS
    -- keeps character_asset_over_time scoped to the caller's own characters, so
    -- a container owned by someone else (a corpmate's) still can't be bridged.
    --
    -- Narrowed to ids that appear as some row's location: those are exactly
    -- the ids the walk and the root test below can probe, and there are ~28x
    -- fewer of them than there are distinct item ids. Equivalence-preserving
    -- — any id either side probes is by construction a location_id.
    select distinct on (item_id) item_id, location_id, location_type
    from public.character_asset_over_time
    where item_id in (
      select location_id from public.character_asset_over_time where location_id is not null
    )
    order by item_id, is_current desc, valid_until desc
  ),
  walk as (
    select
      a.item_id       as start_item,
      a.registration_id  as registration_id,
      a.location_id   as location_id,
      a.location_type as location_type,
      1               as depth
    from public.character_asset a
    union all
    select
      w.start_item,
      w.registration_id,
      p.location_id,
      p.location_type,
      w.depth + 1
    from walk w
    join parent_of p on p.item_id = w.location_id
    where w.depth < 64
  )
  select
    w.location_id,
    w.location_type,
    w.registration_id,
    count(*) as stacks,
    st.name as station_name,
    st.system_id
  from walk w
  left join public.sde_station st on st.station_id = w.location_id
  where w.location_id is not null
    and not exists (select 1 from parent_of o where o.item_id = w.location_id)
  group by w.location_id, w.location_type, w.registration_id, st.name, st.system_id;
$$;

-- per-location page (/asset/[locationId]): for each item sitting directly in
-- `parent`, the number of items nested inside it (the whole subtree, excluding
-- the item itself).
create or replace function public.character_asset_location_contents(parent bigint)
returns table (item_id bigint, contents bigint)
language sql
stable
as $$
  with recursive descend as (
    select a.item_id as root_child, a.item_id as node, 1 as depth
    from public.character_asset a
    where a.location_id = parent
    union all
    select d.root_child, c.item_id, d.depth + 1
    from descend d
    join public.character_asset_version c on c.location_id = d.node and c.is_current
    where d.depth < 64
  )
  select root_child as item_id, count(*) - 1 as contents
  from descend
  group by root_child;
$$;

-- appraisal (/asset/[locationId]): everything inside `parent` — a container or
-- ship item id, or a bare location id (station, structure, solar system) —
-- summed into one row per item type, ready to be priced. The parent itself is
-- excluded, so a caller appraising an item adds its own (type_id, 1) line;
-- appraising a bare location has nothing to add. Singletons (assembled ships,
-- containers, fitted modules) count as 1 apiece, the same reading of a stack
-- the asset pages and MCP tools use. Reports the raw contents: blueprint
-- copies price like originals here, and callers that care drop them by type.
-- Seeded from `parent` alone, so cost scales with the subtree rather than the
-- hangar (cf. character_asset_search below).
create or replace function public.character_asset_subtree_items(parent bigint)
returns table (type_id bigint, quantity bigint)
language sql
stable
as $$
  with recursive descend as (
    select a.item_id, a.type_id, a.quantity, a.is_singleton, 1 as depth
    from public.character_asset a
    where a.location_id = parent
    union all
    select c.item_id, c.type_id, c.quantity, c.is_singleton, d.depth + 1
    from descend d
    join public.character_asset_version c on c.location_id = d.item_id and c.is_current
    where d.depth < 64
  )
  select
    d.type_id,
    sum(case when d.is_singleton then 1 else coalesce(d.quantity, 1) end)::bigint as quantity
  from descend d
  group by d.type_id;
$$;

-- appraisal (selection in the asset table): the same walk over many parents at
-- once, so appraising a checkbox selection is one query rather than one per
-- row. A selection can name both a container and something inside it, which
-- the scalar version never had to consider: an item reached by two descents is
-- folded once, and an item that is itself a parent is dropped (the caller adds
-- one line per target it resolved, so it would otherwise be priced twice).
create or replace function public.character_asset_subtree_items(parents bigint[])
returns table (type_id bigint, quantity bigint)
language sql
stable
as $$
  with recursive descend as (
    select a.item_id, a.type_id, a.quantity, a.is_singleton, 1 as depth
    from public.character_asset a
    where a.location_id = any(parents)
    union all
    select c.item_id, c.type_id, c.quantity, c.is_singleton, d.depth + 1
    from descend d
    join public.character_asset_version c on c.location_id = d.item_id and c.is_current
    where d.depth < 64
  ),
  once as (
    select distinct on (item_id) item_id, type_id, quantity, is_singleton
    from descend
    order by item_id
  )
  select
    o.type_id,
    sum(case when o.is_singleton then 1 else coalesce(o.quantity, 1) end)::bigint as quantity
  from once o
  where o.item_id <> all(parents)
  group by o.type_id;
$$;

-- item search (/asset/search): every current item whose type_id is in
-- `type_ids`, with its root location and nested-item count. Seeded from just
-- the matched items (rather than every asset, like the two functions above),
-- so this stays cheap even though the caller can pass up to 100 type ids.
--
-- Only the caller's own items by default, even though RLS also lets shared
-- ones through. include_shared keeps those too (`shared` = true), with a null
-- root place: the location table never shows a recipient where they are. The
-- *_filter functions below take the same flag; an owner filter there narrows
-- only the caller's own rows.
create or replace function public.character_asset_search(type_ids bigint[], include_shared boolean default false)
returns table (
  item_id bigint,
  registration_id uuid,
  type_id bigint,
  quantity bigint,
  is_singleton boolean,
  name text,
  location_flag text,
  root_location_id bigint,
  root_location_type text,
  contents bigint,
  type_name text,
  root_location_name text,
  system_id bigint,
  parent_id bigint,
  parent_type_id bigint,
  parent_name text,
  shared boolean
)
language sql
stable
as $$
  with recursive mine as (
    select r.id from public.registration r where r.user_id = (select auth.uid())
  ),
  matched as (
    select a.item_id, a.registration_id, a.type_id, a.quantity, a.is_singleton, a.name,
           a.location_flag, a.location_id, a.location_type,
           a.registration_id not in (select id from mine) as shared
    from public.character_asset a
    where a.type_id = any(type_ids)
      and (include_shared or a.registration_id in (select id from mine))
  ),
  -- Walk up from each matched item to the top of its tree, one indexed
  -- lookup per step on the version table: a parent link names another
  -- asset, so the step reads that asset's newest version row (its open one,
  -- else the last closed one). The walk stops at a row with no parent link,
  -- a root item, and roots reads that row's place from the location table.
  -- A shared item's place is never readable here, so it has no roots row.
  climb as (
    select m.item_id as start_item, v.id as version_id, v.location_id, 1 as depth
    from matched m
    join public.character_asset_version v on v.item_id = m.item_id and v.is_current
    union all
    select c.start_item, p.id, p.location_id, c.depth + 1
    from climb c
    cross join lateral (
      select pv.id, pv.location_id
      from public.character_asset_version pv
      where pv.item_id = c.location_id
      order by pv.is_current desc, pv.valid_until desc
      limit 1
    ) p
    where c.location_id is not null
      and c.depth < 64
  ),
  roots as (
    select c.start_item, l.location_id as root_location_id, l.location_type as root_location_type
    from climb c
    join public.character_asset_location l on l.asset_id = c.version_id
    where c.location_id is null
  ),
  descend as (
    select m.item_id as ancestor, m.item_id as node, 1 as depth
    from matched m
    union all
    select d.ancestor, c.item_id, d.depth + 1
    from descend d
    join public.character_asset_version c on c.location_id = d.node and c.is_current
    where d.depth < 64
  ),
  contents as (
    select ancestor, count(*) - 1 as contents
    from descend
    group by ancestor
  )
  select
    m.item_id,
    m.registration_id,
    m.type_id,
    m.quantity,
    m.is_singleton,
    m.name,
    m.location_flag,
    r.root_location_id,
    r.root_location_type,
    coalesce(ct.contents, 0) as contents,
    t.name as type_name,
    st.name as root_location_name,
    st.system_id,
    m.location_id as parent_id,
    p.type_id as parent_type_id,
    p.name as parent_name,
    m.shared
  from matched m
  left join roots r on r.start_item = m.item_id
  left join contents ct on ct.ancestor = m.item_id
  left join public.sde_published_type t on t.type_id = m.type_id
  left join public.sde_station st on st.station_id = r.root_location_id
  left join public.character_asset_version p on p.item_id = m.location_id and p.is_current
  where r.start_item is not null or m.shared;
$$;

grant execute on function public.character_asset_location_summary()        to authenticated;
grant execute on function public.character_asset_location_contents(bigint) to authenticated;
grant execute on function public.character_asset_search(bigint[], boolean) to authenticated;
grant execute on function public.character_asset_subtree_items(bigint)     to authenticated;
grant execute on function public.character_asset_subtree_items(bigint[])   to authenticated;

-- id-driven asset lookup (MCP list_assets): every current item matching a list
-- of type ids AND a list of location ids AND a list of owner ids, with its root
-- location and nested-item count — the same row shape *_asset_search returns.
--
-- Where *_asset_search takes one filter (types) and is fed a fuzzy name match,
-- these take three independent id lists and AND them together; an omitted or
-- empty list means "don't filter on this". Passing nothing would select the
-- whole hangar, so the caller is expected to supply at least one list (the tool
-- refuses an empty filter set before it gets here).
--
-- The location filter is a *containment* filter: an item matches when it sits
-- directly in one of the given locations, or anywhere inside a container or
-- ship that does — so a station id also finds what's stowed in the cans parked
-- there. That descent is seeded from the location list (the same "seed from
-- only the rows the filter names" shape as *_asset_search), so it walks a
-- subtree rather than the whole hangar.
--
-- Security invoker, like every asset walk here: the character_asset /
-- corp_asset views carry the RLS, so a caller only ever sees their own rows.
create or replace function public.character_asset_filter(
  type_ids bigint[] default null,
  location_ids bigint[] default null,
  registration_ids uuid[] default null,
  include_shared boolean default false
)
returns table (
  item_id bigint,
  registration_id uuid,
  type_id bigint,
  quantity bigint,
  is_singleton boolean,
  name text,
  location_flag text,
  root_location_id bigint,
  root_location_type text,
  contents bigint,
  type_name text,
  root_location_name text,
  system_id bigint,
  parent_id bigint,
  parent_type_id bigint,
  parent_name text,
  shared boolean
)
language sql
stable
as $$
  with recursive mine as (
    select r.id from public.registration r where r.user_id = (select auth.uid())
  ),
  inside as (
    select a.item_id, 1 as depth
    from public.character_asset a
    where coalesce(cardinality(location_ids), 0) > 0
      and a.location_id = any(location_ids)
    union all
    select c.item_id, i.depth + 1
    from inside i
    join public.character_asset_version c on c.location_id = i.item_id and c.is_current
    where i.depth < 64
  ),
  matched as (
    select a.item_id, a.registration_id, a.type_id, a.quantity, a.is_singleton, a.name,
           a.location_flag, a.location_id, a.location_type,
           a.registration_id not in (select id from mine) as shared
    from public.character_asset a
    where (coalesce(cardinality(type_ids), 0) = 0 or a.type_id = any(type_ids))
      and (coalesce(cardinality(location_ids), 0) = 0 or a.item_id in (select i.item_id from inside i))
      and (
        (a.registration_id in (select id from mine)
          and (coalesce(cardinality(registration_ids), 0) = 0 or a.registration_id = any(registration_ids)))
        or (include_shared and a.registration_id not in (select id from mine))
      )
  ),
  -- Walk up from each matched item to the top of its tree, one indexed
  -- lookup per step on the version table: a parent link names another
  -- asset, so the step reads that asset's newest version row (its open one,
  -- else the last closed one). The walk stops at a row with no parent link,
  -- a root item, and roots reads that row's place from the location table.
  -- A shared item's place is never readable here, so it has no roots row.
  climb as (
    select m.item_id as start_item, v.id as version_id, v.location_id, 1 as depth
    from matched m
    join public.character_asset_version v on v.item_id = m.item_id and v.is_current
    union all
    select c.start_item, p.id, p.location_id, c.depth + 1
    from climb c
    cross join lateral (
      select pv.id, pv.location_id
      from public.character_asset_version pv
      where pv.item_id = c.location_id
      order by pv.is_current desc, pv.valid_until desc
      limit 1
    ) p
    where c.location_id is not null
      and c.depth < 64
  ),
  roots as (
    select c.start_item, l.location_id as root_location_id, l.location_type as root_location_type
    from climb c
    join public.character_asset_location l on l.asset_id = c.version_id
    where c.location_id is null
  ),
  descend as (
    select m.item_id as ancestor, m.item_id as node, 1 as depth
    from matched m
    union all
    select d.ancestor, c.item_id, d.depth + 1
    from descend d
    join public.character_asset_version c on c.location_id = d.node and c.is_current
    where d.depth < 64
  ),
  contents as (
    select ancestor, count(*) - 1 as contents
    from descend
    group by ancestor
  )
  select
    m.item_id,
    m.registration_id,
    m.type_id,
    m.quantity,
    m.is_singleton,
    m.name,
    m.location_flag,
    r.root_location_id,
    r.root_location_type,
    coalesce(ct.contents, 0) as contents,
    t.name as type_name,
    st.name as root_location_name,
    st.system_id,
    m.location_id as parent_id,
    p.type_id as parent_type_id,
    p.name as parent_name,
    m.shared
  from matched m
  left join roots r on r.start_item = m.item_id
  left join contents ct on ct.ancestor = m.item_id
  left join public.sde_published_type t on t.type_id = m.type_id
  left join public.sde_station st on st.station_id = r.root_location_id
  left join public.character_asset_version p on p.item_id = m.location_id and p.is_current
  where r.start_item is not null or m.shared;
$$;

grant execute on function public.character_asset_filter(bigint[], bigint[], uuid[], boolean) to authenticated;

-- MCP time travel (search_assets, list_assets, browse_assets with as_of): the
-- character_asset_filter() answer as the hangars stood at `as_of`, from the
-- SCD-2 history. Separate from the live function so the live path keeps its
-- current-only partial indexes. The owner list is required: leaving owners to
-- RLS keeps the registration_id index out of the plan (the share policy ORs
-- in), so the leakproof `registration_id = any(...)` does the scoping and RLS
-- checks what it finds. See migration 20261006003247_asset_filter_at.sql.
create or replace function public.character_asset_filter_at(
  registration_ids uuid[],
  as_of timestamptz,
  type_ids bigint[] default null,
  location_ids bigint[] default null
)
returns table (
  item_id bigint,
  registration_id uuid,
  type_id bigint,
  quantity bigint,
  is_singleton boolean,
  name text,
  location_flag text,
  root_location_id bigint,
  root_location_type text,
  contents bigint,
  type_name text,
  root_location_name text,
  system_id bigint,
  parent_id bigint,
  parent_type_id bigint,
  parent_name text
)
language sql
stable
as $$
  with recursive inside as (
    -- Items directly at a named location: a parent link to it (a container
    -- or ship of ours) or a place there (a station, structure, system).
    select v.item_id, 1 as depth
    from public.character_asset_version v
    where coalesce(cardinality(location_ids), 0) > 0
      and v.location_id = any(location_ids)
      and v.valid_from <= as_of
      and (v.is_current or (not v.is_current and v.valid_until >= as_of))
    union all
    select v.item_id, 1 as depth
    from public.character_asset_location l
    join public.character_asset_version v on v.id = l.asset_id
    where coalesce(cardinality(location_ids), 0) > 0
      and l.location_id = any(location_ids)
      and v.valid_from <= as_of
      and (v.is_current or (not v.is_current and v.valid_until >= as_of))
    union all
    select c.item_id, i.depth + 1
    from inside i
    join public.character_asset_version c
      on c.location_id = i.item_id
     and c.valid_from <= as_of
     and (c.is_current or (not c.is_current and c.valid_until >= as_of))
    where i.depth < 64
  ),
  -- One version per item: at a boundary instant a closed row and its
  -- successor can both qualify, and the later one wins.
  matched as (
    select distinct on (v.item_id)
           v.id, v.item_id, v.registration_id, v.type_id, v.quantity, v.is_singleton, v.name,
           v.location_id as link_id,
           coalesce(v.location_id, l.location_id) as location_id,
           coalesce(v.location_flag, l.location_flag) as location_flag
    from public.character_asset_version v
    left join public.character_asset_location l on l.asset_id = v.id
    where v.registration_id = any(registration_ids)
      and v.valid_from <= as_of
      and (v.is_current or (not v.is_current and v.valid_until >= as_of))
      and (coalesce(cardinality(type_ids), 0) = 0 or v.type_id = any(type_ids))
      and (coalesce(cardinality(location_ids), 0) = 0 or v.item_id in (select i.item_id from inside i))
    order by v.item_id, v.valid_from desc
  ),
  -- Climb to the top of each tree. A row whose link is null is the end of
  -- its climb: either a root item (version_id set; its place is in the
  -- location table) or a parent no version of which is visible (version_id
  -- null; stuck_at holds the parent's id).
  climb as (
    select m.item_id as start_item, m.id as version_id, m.link_id, null::bigint as stuck_at, 1 as depth
    from matched m
    union all
    select c.start_item, p.id, p.location_id, case when p.id is null then c.link_id end, c.depth + 1
    from climb c
    left join lateral (
      select pv.id, pv.location_id
      from public.character_asset_version pv
      where pv.item_id = c.link_id
      order by (pv.valid_from <= as_of and (pv.is_current or pv.valid_until >= as_of)) desc,
               (pv.valid_from <= as_of) desc,
               pv.valid_from desc
      limit 1
    ) p on true
    where c.link_id is not null
      and c.depth < 64
  ),
  roots as (
    select c.start_item,
           coalesce(l.location_id, c.stuck_at) as root_location_id,
           case when c.version_id is null then 'item' else l.location_type end as root_location_type
    from climb c
    left join public.character_asset_location l on l.asset_id = c.version_id
    where c.link_id is null
  ),
  descend as (
    select m.item_id as ancestor, m.item_id as node, 1 as depth
    from matched m
    union all
    select d.ancestor, c.item_id, d.depth + 1
    from descend d
    join public.character_asset_version c
      on c.location_id = d.node
     and c.valid_from <= as_of
     and (c.is_current or (not c.is_current and c.valid_until >= as_of))
    where d.depth < 64
  ),
  contents as (
    select ancestor, count(distinct node) - 1 as contents
    from descend
    group by ancestor
  )
  select
    m.item_id,
    m.registration_id,
    m.type_id,
    m.quantity,
    m.is_singleton,
    m.name,
    m.location_flag,
    r.root_location_id,
    r.root_location_type,
    coalesce(ct.contents, 0) as contents,
    t.name as type_name,
    st.name as root_location_name,
    st.system_id,
    m.location_id as parent_id,
    p.type_id as parent_type_id,
    p.name as parent_name
  from matched m
  left join roots r on r.start_item = m.item_id
  left join contents ct on ct.ancestor = m.item_id
  left join public.sde_published_type t on t.type_id = m.type_id
  left join public.sde_station st on st.station_id = r.root_location_id
  left join lateral (
    select pv.type_id, pv.name
    from public.character_asset_version pv
    where pv.item_id = m.link_id
    order by (pv.valid_from <= as_of and (pv.is_current or pv.valid_until >= as_of)) desc,
             (pv.valid_from <= as_of) desc,
             pv.valid_from desc
    limit 1
  ) p on true;
$$;

create or replace function public.character_asset_location_summary_at(registration_ids uuid[], as_of timestamptz)
returns table (location_id bigint, location_type text, registration_id uuid, stacks bigint, station_name text, system_id bigint)
language sql
stable
as $$
  select f.root_location_id, f.root_location_type, f.registration_id, count(*) as stacks,
         min(f.root_location_name) as station_name, min(f.system_id) as system_id
  from public.character_asset_filter_at(registration_ids, as_of) f
  where f.root_location_id is not null
  group by f.root_location_id, f.root_location_type, f.registration_id;
$$;

grant execute on function public.character_asset_filter_at(uuid[], timestamptz, bigint[], bigint[])  to authenticated;
grant execute on function public.character_asset_location_summary_at(uuid[], timestamptz)             to authenticated;

-- /api/character/assets IMPORTDATA endpoint: the player's raw asset rows (one
-- per item stack), with the owning character's name, as of `as_of`,
-- reconstructed from the SCD-2 history. A row counts when it had started by
-- `as_of` and was either still open then or is the current version (its state
-- extends forward past valid_until to now); a later version of an item always
-- starts after the prior one's valid_until, so at most one version per item
-- matches. Returns the whole result as a single json array so PostgREST's
-- max-rows cap never truncates it and the function (not the serverless route)
-- pages the table — what kept the endpoint under Vercel's timeout. Uses json
-- (not jsonb), which preserves the object key order below so the sheet's
-- columns come out in that exact order. Called with the service role over the
-- caller's own registration ids, so it takes them as a parameter rather than
-- leaning on RLS.
create or replace function public.character_asset_snapshot_at(registration_ids uuid[], as_of timestamptz)
returns json
language sql
stable
as $$
  select coalesce(
    json_agg(
      json_build_object(
        'is_blueprint_copy', a.is_blueprint_copy,
        'is_singleton',      a.is_singleton,
        'item_id',           a.item_id,
        'location_flag',     a.location_flag,
        'location_id',       a.location_id,
        'location_type',     a.location_type,
        'quantity',          a.quantity,
        'type_id',           a.type_id,
        'character_name',    r.name,
        'type_name',         t.name
      )
      order by a.item_id
    ),
    '[]'::json
  )
  from public.character_asset_over_time a
  join public.registration r on r.id = a.registration_id
  left join public.sde_published_type t on t.type_id = a.type_id
  where a.registration_id = any(registration_ids)
    and a.valid_from <= as_of
    and (a.is_current or a.valid_until >= as_of)
    and (not a.is_singleton or a.is_blueprint_copy);
$$;

grant execute on function public.character_asset_snapshot_at(uuid[], timestamptz) to service_role;

-- ── character_blueprint_over_time ─────────────────────────────────────────
-- ESI /characters/{id}/blueprints/, written by the character-blueprints job.
-- SCD Type 2 history of a character's blueprints, mirroring
-- character_asset_over_time: is_current=true rows form the current snapshot,
-- valid_until is bumped each run for unchanged blueprints, and a new row is
-- inserted when anything tracked changes (old row's is_current set false).
-- quantity is -1 for an original (BPO), -2 for a copy (BPC), or the stack size
-- for multiple BPOs stacked together; runs is -1 for a BPO (unlimited) or the
-- runs remaining on a BPC. ESI's blueprint payload has no location_type
-- (unlike assets), so that column isn't tracked here.
create table public.character_blueprint_over_time (
  id bigint generated always as identity primary key,
  item_id bigint not null,
  registration_id uuid not null references public.registration(id) on delete cascade,
  type_id bigint not null,
  location_id bigint,
  location_flag text,
  quantity bigint,
  material_efficiency smallint,
  time_efficiency smallint,
  runs integer,
  is_current boolean not null default true,
  valid_from timestamptz not null default now(),
  valid_until timestamptz not null default now()
);
create index character_blueprint_over_time_registration_id_idx on public.character_blueprint_over_time (registration_id);
-- At most one live row per item; also the conflict target the extract relies on.
create unique index character_blueprint_over_time_current_item_idx on public.character_blueprint_over_time (item_id) where is_current;
-- Time-travel lookups walking an item's version history.
create index character_blueprint_over_time_item_id_idx on public.character_blueprint_over_time (item_id, valid_until desc);

alter table public.character_blueprint_over_time enable row level security;
create policy "Users read own blueprints"
  on public.character_blueprint_over_time
  for select
  to authenticated
  using (
    registration_id in (
      select id from public.registration where user_id = (select auth.uid())
    )
  );

-- Live snapshot of blueprints. security_invoker keeps the underlying RLS in
-- force for the querying (authenticated) role rather than running as the view owner.
create view public.character_blueprint with (security_invoker = on) as
  select * from public.character_blueprint_over_time where is_current;

grant select on public.character_blueprint_over_time to authenticated;
grant select on public.character_blueprint           to authenticated;
grant all    on public.character_blueprint_over_time to service_role;

-- ── character blueprint claim ──────────────────────────────────────────
-- One open row per item_id across the whole table (the partial unique index
-- above) is the right invariant — an EVE item names one object with one holder
-- — but each reconcile only looks up its *own* owner's rows, so an item that
-- changed hands looked new to whoever received it and its insert collided with
-- the previous holder's still-open row. This closes the open row for each
-- incoming item_id whoever holds it, then inserts the new versions, in one
-- transaction. See supabase/migrations/20260831043706_asset_handoff_claim.sql.
--
-- SECURITY INVOKER on purpose: it carries no privilege of its own, so the fact
-- that a reconcile may expire another account's row rests on the caller holding
-- INSERT/UPDATE — which only service_role does. The advisory lock serializes
-- just the claim window, because the per-character workflow runs owners
-- concurrently and atomicity alone does not stop two of them racing for one
-- item under READ COMMITTED.
create or replace function public.character_blueprint_claim(p_rows jsonb)
returns integer
language plpgsql
security invoker
set search_path to 'public'
as $$
declare
  v_items    bigint[];
  v_inserted integer;
begin
  if p_rows is null or jsonb_array_length(p_rows) = 0 then
    return 0;
  end if;

  select array_agg(distinct (r->>'item_id')::bigint)
    into v_items
    from jsonb_array_elements(p_rows) r;

  perform pg_advisory_xact_lock(hashtext('public.character_blueprint_over_time')::bigint);

  update public.character_blueprint_over_time
     set is_current = false
   where is_current
     and item_id = any (v_items);

  insert into public.character_blueprint_over_time
    (item_id, registration_id, type_id, location_id, location_flag, quantity,
     material_efficiency, time_efficiency, runs, valid_until)
  select (r->>'item_id')::bigint,
         (r->>'registration_id')::uuid,
         (r->>'type_id')::bigint,
         (r->>'location_id')::bigint,
         r->>'location_flag',
         (r->>'quantity')::bigint,
         (r->>'material_efficiency')::smallint,
         (r->>'time_efficiency')::smallint,
         (r->>'runs')::integer,
         coalesce((r->>'valid_until')::timestamptz, now())
    from jsonb_array_elements(p_rows) r;

  get diagnostics v_inserted = row_count;
  return v_inserted;
end
$$;

revoke execute on function public.character_blueprint_claim(jsonb) from public, anon, authenticated;
grant execute on function public.character_blueprint_claim(jsonb) to service_role;


-- /api/character/blueprints IMPORTDATA endpoint: the player's current
-- blueprint rows across all of their characters, with the owning character's
-- name. Returns json (not jsonb) so json_build_object's key order is
-- preserved for the sheet's columns, and a single scalar sidesteps
-- PostgREST's max-rows cap. Live snapshot only (no time-travel `as_of`, unlike
-- character_asset_snapshot_at) — a blueprint's current research level and
-- location is what the sheet needs.
create or replace function public.character_blueprints(registration_ids uuid[])
returns json
language sql
stable
as $$
  select coalesce(
    json_agg(
      json_build_object(
        'item_id',             b.item_id,
        'location_flag',       b.location_flag,
        'location_id',         b.location_id,
        'material_efficiency', b.material_efficiency,
        'quantity',            b.quantity,
        'runs',                b.runs,
        'time_efficiency',     b.time_efficiency,
        'type_id',             b.type_id,
        'character_name',      r.name,
        'type_name',           t.name
      )
      order by b.item_id
    ),
    '[]'::json
  )
  from public.character_blueprint b
  join public.registration r on r.id = b.registration_id
  left join public.sde_published_type t on t.type_id = b.type_id
  where b.registration_id = any(registration_ids);
$$;

grant execute on function public.character_blueprints(uuid[]) to service_role;

-- ── heartbeat ─────────────────────────────────────────────────────────────
-- One row per scheduled-job run. Workflows write a 'start' step (stamps
-- started_at) and an 'end' step (stamps ended_at), both keyed on the GitHub
-- Actions run so they land on the same row. run_url links back to that run.
-- registration_id/corporation_id/user_id attribute a run to the entity a
-- per-character or per-corp job processed it for (null for whole-job/
-- account-wide runs, e.g. universe-names); owner_key folds those two
-- nullable columns into a single non-null discriminator so the start/end
-- upsert still pairs correctly per entity (see recordHeartbeat).
create table public.heartbeat (
  id uuid primary key default gen_random_uuid(),
  job text not null,
  run_id bigint,
  run_attempt integer,
  run_url text,
  registration_id uuid references public.registration(id) on delete cascade,
  corporation_id bigint,
  user_id uuid references auth.users(id) on delete cascade,
  owner_key text generated always as (coalesce(registration_id::text, '') || '|' || coalesce(corporation_id::text, '')) stored,
  -- Which execution path recorded the run: 'vercel' (queue consumer),
  -- 'vercel-cron' (direct cron routes), 'vercel-workflow' (workflow steps),
  -- 'github' (Actions). Null for local CLI runs and the per-character/per-corp
  -- loop rows, which don't know how they were invoked.
  source text,
  -- Whether the run succeeded: true/false once the end heartbeat lands (the
  -- wrappers in src/jobs/lib.js and src/workflows/lib.ts write it from their
  -- catch), null for still-open rows and for rows written before this column
  -- existed. Without it a failed scheduled run is indistinguishable from a
  -- successful one — both close their pair from a finally — which is the gap
  -- docs/jobs-page.md documents.
  ok boolean,
  -- The failure's message (truncated), null when ok.
  error text,
  -- Why the run was a permitted no-op rather than a pull: a corp endpoint needs
  -- an in-game role (director, accountant) on top of the OAuth scope, and a
  -- character without it gets a 403 that means "you were never allowed to ask",
  -- not "the extract broke". Those rows close with ok=true, error null and this
  -- sentence set, so /jobs can say "not a director" instead of "✗ failed".
  -- Null on real runs, open rows, and rows predating the column.
  skipped_reason text,
  started_at timestamptz,
  ended_at timestamptz,
  -- How long the run took for that job/entity; null until ended_at lands.
  duration interval generated always as (ended_at - started_at) stored,
  ran_at timestamptz not null default now()
);
-- Pairs the start/end steps of a single run onto one row. Local runs (no run
-- id) fall back to plain inserts, and Postgres keeps null keys distinct.
create unique index heartbeat_run_idx on public.heartbeat (job, run_id, run_attempt, owner_key);
create index heartbeat_ran_at_idx on public.heartbeat (ran_at desc);
-- Lets the UI find a job's most recent completion with an index scan.
create index heartbeat_job_ended_at_idx on public.heartbeat (job, ended_at desc);
create index heartbeat_registration_id_idx on public.heartbeat (registration_id);
create index heartbeat_corporation_id_idx on public.heartbeat (corporation_id);
-- Lets the header's "Refreshed N minutes ago" indicator find a user's most
-- recent completed extract with an index scan on every page render.
create index heartbeat_user_id_ended_at_idx on public.heartbeat (user_id, ended_at desc);

alter table public.heartbeat enable row level security;
-- Whole-job/account-wide rows (user_id null) are visible to everyone signed
-- in, same as before this table carried any owner info. A per-character row
-- is visible to the owning user; a per-corp row to anyone with a character
-- in that corp — mirroring the corp_structure/corp_asset RLS convention.
create policy "Authenticated read heartbeat"
  on public.heartbeat
  for select
  to authenticated
  using (
    user_id is null
    or user_id = (select auth.uid())
    or corporation_id in (
      select corporation_id from public.registration
      where user_id = (select auth.uid()) and corporation_id is not null
    )
  );

grant select on public.heartbeat to authenticated;
grant all    on public.heartbeat to service_role;

-- ── esi_etag ────────────────────────────────────────────────────────────────
-- Last ETag seen per ESI conditional-request cache key, so the extract jobs can
-- send If-None-Match and skip re-processing an unchanged snapshot on a 304 (see
-- esiConditionalJson in src/esi.js and getEsiEtag/putEsiEtag in src/supabase.js).
-- cache_key is "<job>:<registration uuid>" for the per-character snapshot jobs
-- (character-orders / -wallet-transactions / -industry-jobs). Internal cron
-- bookkeeping only: RLS is on with no policy, so only the service role reaches it.
create table public.esi_etag (
  cache_key  text primary key,
  etag       text not null,
  updated_at timestamptz not null default now()
);

alter table public.esi_etag enable row level security;
grant all on public.esi_etag to service_role;

-- ── innominate_throttle / innominate_appraisal ──────────────────────────────
-- Global throttle for the innomin.at appraisal API (see src/innominate.ts). The
-- provider has authorized up to 150 requests/minute for the whole deployment,
-- so appraisals are funnelled through a Vercel queue (topic "innominate",
-- consumer at /api/queue/innominate) draining at most one request every 0.5
-- seconds (120/minute — the difference is the buffer) across ALL lambda
-- instances. Separate instances don't share memory, so the throttle
-- timestamp and the pending/finished results live here. Internal service-role
-- bookkeeping only: RLS on with no policy, so only the service role (the queue
-- consumer and the MCP tool) reaches them.
create table public.innominate_throttle (
  id               boolean primary key default true check (id),
  last_request_at  timestamptz not null default 'epoch'
);
insert into public.innominate_throttle (id) values (true) on conflict (id) do nothing;

alter table public.innominate_throttle enable row level security;
grant all on public.innominate_throttle to service_role;

-- One row per distinct (market + save + sorted item list) request, keyed by
-- request_key (the hash the in-process cache uses — see src/innominateKey.ts).
-- The producer upserts a 'pending' row and blocks polling it; the consumer
-- flips it to 'done' (mapped Appraisal in `result`) or 'error' ({ kind,
-- message, retryAfterSeconds } in `error`). A fresh 'done' row (< 5 min)
-- doubles as the global price cache.
--
-- `save` is what the consumer passes to the provider. It is false for every
-- automatic appraisal and true only for an explicit user-initiated save, which
-- mints a shareable appraisal id on the provider's side. It's part of the
-- request key too, so a cached unsaved result (which carries no id) can never
-- satisfy a save request.
create table public.innominate_appraisal (
  request_key  text primary key,
  market       text not null,
  items        jsonb not null,
  save         boolean not null default false,
  status       text not null default 'pending' check (status in ('pending', 'done', 'error')),
  result       jsonb,
  error        jsonb,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index innominate_appraisal_updated_at_idx on public.innominate_appraisal (updated_at);

alter table public.innominate_appraisal enable row level security;
grant all on public.innominate_appraisal to service_role;

-- Atomic leaky bucket: advance last_request_at to now() only if at least
-- min_interval_seconds have elapsed, returning acquired=true; otherwise return
-- acquired=false with wait_seconds until the next slot. The guarded UPDATE is a
-- single atomic statement, so concurrent consumers can't both take the same slot.
create or replace function public.innominate_try_acquire(min_interval_seconds double precision default 0.5)
returns table (acquired boolean, wait_seconds double precision)
language plpgsql
as $$
declare
  v_now timestamptz := now();
begin
  insert into public.innominate_throttle (id) values (true) on conflict (id) do nothing;

  update public.innominate_throttle
     set last_request_at = v_now
   where id = true
     and v_now - last_request_at >= make_interval(secs => min_interval_seconds);

  if found then
    return query select true, 0::double precision;
  else
    return query
      select false,
             greatest(
               extract(epoch from (make_interval(secs => min_interval_seconds) - (v_now - last_request_at))),
               0
             )::double precision
        from public.innominate_throttle
       where id = true;
  end if;
end;
$$;

grant execute on function public.innominate_try_acquire(double precision) to service_role;

-- ── impersonation_log ──────────────────────────────────────────────────────
-- Chancellor-impersonation audit trail: one row per magic-link impersonation
-- session minted via /account/settings/chancellor
-- (see src/app/account/settings/chancellor/impersonate.ts).
-- Internal-only, service-role bookkeeping — RLS is on with no policy, mirroring
-- esi_etag, so neither the impersonating Chancellor nor the impersonated user
-- can read it through the API.
create table public.impersonation_log (
  id uuid primary key default gen_random_uuid(),
  chancellor_user_id uuid not null references auth.users(id) on delete cascade,
  target_user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index impersonation_log_target_user_id_idx on public.impersonation_log (target_user_id);

alter table public.impersonation_log enable row level security;
grant all on public.impersonation_log to service_role;

-- The most recent completed heartbeat per job per owner (character, corp, or
-- whole-job), driving the freshness dots and failure states on /jobs. DISTINCT
-- ON over owner_key rather than the two nullable id columns so the account-wide
-- rows (both ids null) collapse to one row per job instead of being merged by
-- null-grouping quirks. Floored to the last 30 days to keep the sort bounded
-- as heartbeat grows — anything older is stale enough to read as "never".
-- ok/error carry the run's outcome, so a job that last ran is distinguishable
-- from one that last worked. SECURITY INVOKER (the default), so heartbeat's RLS
-- scopes the rows to the caller: their own characters, their corps, and the
-- shared account-wide jobs.
create or replace function public.latest_heartbeats()
returns table (
  job text,
  registration_id uuid,
  corporation_id bigint,
  ended_at timestamptz,
  ok boolean,
  error text,
  skipped_reason text
)
language sql
stable
as $$
  select distinct on (h.job, h.owner_key)
    h.job, h.registration_id, h.corporation_id, h.ended_at, h.ok, h.error, h.skipped_reason
  from public.heartbeat h
  where h.ended_at is not null
    and h.ended_at > now() - interval '30 days'
  order by h.job, h.owner_key, h.ended_at desc;
$$;

grant execute on function public.latest_heartbeats() to authenticated;

-- ── character_wallet ──────────────────────────────────────────────────────
-- ESI /characters/{id}/wallet/, written by the character-wallet job. One
-- balance row appended per character per run.
create table public.character_wallet (
  id uuid primary key default gen_random_uuid(),
  registration_id uuid not null references public.registration(id) on delete cascade,
  balance numeric(20, 2) not null,
  recorded_at timestamptz not null default now()
);
create index character_wallet_registration_id_recorded_at_idx on public.character_wallet (registration_id, recorded_at desc);

alter table public.character_wallet enable row level security;
create policy "Users read own wallets"
  on public.character_wallet
  for select
  to authenticated
  using (
    registration_id in (
      select id from public.registration where user_id = (select auth.uid())
    )
  );

grant select on public.character_wallet to authenticated;
grant all    on public.character_wallet to service_role;

-- ── character_wallet_transaction ──────────────────────────────────────────
-- ESI /characters/{id}/wallet/transactions/, written by the
-- character-wallet-transactions job.
create table public.character_wallet_transaction (
  transaction_id bigint primary key,
  registration_id uuid not null references public.registration(id) on delete cascade,
  date timestamptz not null,
  type_id bigint not null,
  quantity bigint not null,
  unit_price numeric(20, 2) not null,
  is_buy boolean not null,
  is_personal boolean not null,
  client_id bigint not null,
  location_id bigint not null,
  journal_ref_id bigint not null,
  seen_at timestamptz not null default now()
);
create index character_wallet_transaction_registration_id_date_idx on public.character_wallet_transaction (registration_id, date desc);

alter table public.character_wallet_transaction enable row level security;
create policy "Users read own transactions"
  on public.character_wallet_transaction
  for select
  to authenticated
  using (
    registration_id in (
      select id from public.registration where user_id = (select auth.uid())
    )
  );

grant select on public.character_wallet_transaction to authenticated;
grant all    on public.character_wallet_transaction to service_role;

-- ── character_wallet_journal ──────────────────────────────────────────────
-- ESI /characters/{id}/wallet/journal/, written by the character-wallet-journal
-- job; the character-side twin of corp_wallet_journal (no division — a
-- character has one wallet). Also backfilled from a jEveAssets profile export
-- (src/jobs/importJeveJournal.js), which is how it reaches back to 2022.
--
-- Its industry_job_tax rows are the facility tax a character PAID the structure
-- owner per job (context_id = job id, second_party_id = owning corp) — the side
-- the corp journal never sees, so /structure stops estimating where a row
-- exists. Keyed (registration_id, entry_id): an entry id is one in-game event,
-- and a transfer between two of our own characters lands in both journals
-- under the same id with opposite signs.
create table public.character_wallet_journal (
  registration_id uuid not null references public.registration(id) on delete cascade,
  entry_id bigint not null,
  date timestamptz not null,
  ref_type text not null,
  amount numeric(20, 2),
  balance numeric(20, 2),
  reason text,
  description text,
  first_party_id bigint,
  second_party_id bigint,
  context_id bigint,
  context_id_type text,
  tax numeric(20, 2),
  tax_receiver_id bigint,
  seen_at timestamptz not null default now(),
  primary key (registration_id, entry_id)
);
create index character_wallet_journal_registration_id_date_idx on public.character_wallet_journal (registration_id, date desc);
-- The job-id join /structure and /industry make: one entry per (job, ref_type).
create index character_wallet_journal_job_idx
  on public.character_wallet_journal (context_id, ref_type)
  where context_id_type = 'industry_job_id';

alter table public.character_wallet_journal enable row level security;
create policy "Users read own journal"
  on public.character_wallet_journal
  for select
  to authenticated
  using (
    registration_id in (
      select id from public.registration where user_id = (select auth.uid())
    )
  );

grant select on public.character_wallet_journal to authenticated;
grant all    on public.character_wallet_journal to service_role;

-- ── character_mining ─────────────────────────────────────────────────────
-- ESI /characters/{id}/mining/, the personal mining ledger
-- (docs/industry-flow/design.md section 3.1). One row per character, day,
-- solar system and ore type. ESI keeps 30 days; the character-mining job
-- overwrites the rows it sees and never deletes, so the table keeps every day.
create table public.character_mining (
  registration_id uuid not null references public.registration(id) on delete cascade,
  date date not null,
  solar_system_id bigint not null,
  type_id bigint not null,
  quantity bigint not null,
  seen_at timestamptz not null default now(),
  primary key (registration_id, date, solar_system_id, type_id)
);
create index character_mining_date_idx on public.character_mining (date);

alter table public.character_mining enable row level security;
create policy "Users read own mining"
  on public.character_mining
  for select
  to authenticated
  using (
    registration_id in (
      select id from public.registration where user_id = (select auth.uid())
    )
  );

grant select on public.character_mining to authenticated;
grant all    on public.character_mining to service_role;

-- ── character_contract ────────────────────────────────────────────────────
-- ESI /characters/{id}/contracts/, written by the character-contracts job:
-- every contract the character issued or was assigned, covering ESI's window of
-- the last 30 days plus anything still outstanding or in progress.
--
-- A contract's facts are frozen once it is issued. What moves is its status,
-- kept as history in character_contract_status_over_time, and a few fields
-- that fill in as it moves: who accepted it, and when it was accepted and
-- completed. Those stay here and are updated in place, because before
-- acceptance they were simply empty; there is no earlier value worth keeping.
-- character_contract_with_status puts the current status back beside the
-- facts.
--
-- contract_id is globally unique in EVE but a contract is visible to *both*
-- parties, so the key is (registration_id, contract_id) rather than contract_id
-- alone: issuer and acceptor may be characters on different accounts here, and
-- each has to get their own RLS-visible copy rather than the first scanner
-- claiming the row and hiding it from the counterparty.
create table public.character_contract (
  registration_id uuid not null references public.registration(id) on delete cascade,
  contract_id bigint not null,
  -- ESI's enum, kept as text: unknown/item_exchange/auction/courier/loan.
  -- Stored raw so a new member CCP adds lands in the table instead of failing
  -- the extract.
  type text not null,
  availability text not null,
  for_corporation boolean not null default false,
  issuer_id bigint not null,
  issuer_corporation_id bigint not null,
  assignee_id bigint,
  acceptor_id bigint,
  start_location_id bigint,
  end_location_id bigint,
  title text,
  price numeric(20, 2),
  reward numeric(20, 2),
  collateral numeric(20, 2),
  buyout numeric(20, 2),
  volume double precision,
  days_to_complete integer,
  date_issued timestamptz not null,
  date_expired timestamptz not null,
  date_accepted timestamptz,
  date_completed timestamptz,
  -- When this contract's item list was pulled (or definitively found
  -- unreadable). Null means "still owed an items fetch"; the extract only ever
  -- asks ESI for items once per contract, since a contract's contents never
  -- change after it is created.
  items_fetched_at timestamptz,
  seen_at timestamptz not null default now(),
  primary key (registration_id, contract_id)
);
create index character_contract_registration_id_date_issued_idx
  on public.character_contract (registration_id, date_issued desc);
-- The extract's "what still needs items?" probe, run once per character per run.
create index character_contract_items_pending_idx
  on public.character_contract (registration_id) where items_fetched_at is null;

alter table public.character_contract enable row level security;
create policy "Users read own contracts"
  on public.character_contract
  for select
  to authenticated
  using (
    registration_id in (
      select id from public.registration where user_id = (select auth.uid())
    )
  );

grant select on public.character_contract to authenticated;
grant all    on public.character_contract to service_role;

-- ── character_contract_item ───────────────────────────────────────────────
-- ESI /characters/{id}/contracts/{contract_id}/items/. One row per line item of
-- a contract; immutable once the contract exists, so it is fetched once per
-- contract and never re-polled. raw_quantity is ESI's blueprint marker
-- (-1 original, -2 copy) and is absent for ordinary items.
create table public.character_contract_item (
  registration_id uuid not null,
  contract_id bigint not null,
  record_id bigint not null,
  type_id bigint not null,
  quantity bigint not null,
  is_included boolean not null,
  is_singleton boolean not null,
  raw_quantity bigint,
  seen_at timestamptz not null default now(),
  primary key (registration_id, contract_id, record_id),
  foreign key (registration_id, contract_id)
    references public.character_contract (registration_id, contract_id) on delete cascade
);
create index character_contract_item_type_id_idx on public.character_contract_item (type_id);

alter table public.character_contract_item enable row level security;
create policy "Users read own contract items"
  on public.character_contract_item
  for select
  to authenticated
  using (
    registration_id in (
      select id from public.registration where user_id = (select auth.uid())
    )
  );

grant select on public.character_contract_item to authenticated;
grant all    on public.character_contract_item to service_role;

-- ── character_order_over_time ─────────────────────────────────────────────
-- ESI /characters/{id}/orders/, written by the character-orders job. The
-- character's open market orders as a slowly changing dimension (SCD type 2),
-- mirroring character_asset_over_time: each row is a versioned snapshot of one
-- order's mutable state (price, remaining volume, escrow, ...). When the
-- extract sees an order whose tracked attributes differ from its current row,
-- that row is closed (is_current = false) and a new one inserted, so the order's
-- fill/price trajectory is retained. valid_until on the open row is extended
-- every run the order is seen unchanged. An order that drops out of the
-- snapshot (filled, expired or cancelled) has its open row closed, so the
-- character_order view of is_current rows holds exactly the still-open orders
-- — the same live set the old plain table exposed. is_buy is false for sell
-- orders (ESI omits is_buy_order on those); escrow/min_volume are
-- buy-order-only, hence nullable.
create table public.character_order_over_time (
  id bigint generated always as identity primary key,
  order_id bigint not null,
  registration_id uuid not null references public.registration(id) on delete cascade,
  type_id bigint not null,
  region_id bigint not null,
  location_id bigint not null,
  range text not null,
  is_buy boolean not null,
  is_corporation boolean not null,
  price numeric(20, 2) not null,
  volume_total bigint not null,
  volume_remain bigint not null,
  min_volume bigint,
  escrow numeric(20, 2),
  duration integer not null,
  issued timestamptz not null,
  is_current boolean not null default true,
  valid_from timestamptz not null default now(),
  valid_until timestamptz not null default now()
);
create index character_order_over_time_registration_id_idx on public.character_order_over_time (registration_id);
-- At most one live row per order; also the conflict target the reconcile relies on.
create unique index character_order_over_time_current_order_idx on public.character_order_over_time (order_id) where is_current;
-- Time-travel lookups walking an order's version history.
create index character_order_over_time_order_id_idx on public.character_order_over_time (order_id, valid_until desc);

alter table public.character_order_over_time enable row level security;
create policy "Users read own orders"
  on public.character_order_over_time
  for select
  to authenticated
  using (
    registration_id in (
      select id from public.registration where user_id = (select auth.uid())
    )
  );

-- Live snapshot of open orders. security_invoker keeps the underlying RLS in
-- force for the querying (authenticated) role rather than running as the view owner.
create view public.character_order with (security_invoker = on) as
  select * from public.character_order_over_time where is_current;

grant select on public.character_order_over_time to authenticated;
grant select on public.character_order           to authenticated;
grant all    on public.character_order_over_time to service_role;

-- /api/character/orders IMPORTDATA endpoint: the player's open market orders
-- across all of their characters, with the owning character's name, as of an
-- optional `as_of` timestamp (default now). Reconstructed from the SCD-2 history
-- exactly like character_asset_snapshot_at: the version of each order valid at
-- `as_of` is the one that had started by then and was either still open then
-- (valid_until >= as_of) or is the current version (its state extends forward to
-- now) — and versions of one order never overlap, so at most one matches. At the
-- default now() this returns precisely the still-open orders (the is_current
-- set), matching the character_order view. Returns the whole result as a single
-- json array (json, not jsonb, so json_build_object's key order is preserved for
-- the sheet's columns) and sidesteps PostgREST's max-rows cap. The stored
-- `is_buy` flag is exposed as `is_buy_order` to match ESI's field name.
create or replace function public.character_orders(registration_ids uuid[], as_of timestamptz default now())
returns json
language sql
stable
as $$
  select coalesce(
    json_agg(
      json_build_object(
        'duration',       o.duration,
        'escrow',         o.escrow,
        'is_buy_order',   o.is_buy,
        'is_corporation', o.is_corporation,
        'issued',         o.issued,
        'location_id',    o.location_id,
        'min_volume',     o.min_volume,
        'order_id',       o.order_id,
        'price',          o.price,
        'range',          o.range,
        'region_id',      o.region_id,
        'type_id',        o.type_id,
        'volume_remain',  o.volume_remain,
        'volume_total',   o.volume_total,
        'character_name', r.name,
        'type_name',      t.name
      )
      order by o.issued desc
    ),
    '[]'::json
  )
  from public.character_order_over_time o
  join public.registration r on r.id = o.registration_id
  left join public.sde_published_type t on t.type_id = o.type_id
  where o.registration_id = any(registration_ids)
    and o.valid_from <= as_of
    and (o.is_current or o.valid_until >= as_of);
$$;

grant execute on function public.character_orders(uuid[], timestamptz) to service_role;

-- ── character_industry_job_over_time ──────────────────────────────────────
-- ESI /characters/{id}/industry/jobs/ (include_completed), written by the
-- character-industry-jobs job. SCD Type 2 history of a character's industry
-- jobs, mirroring character_asset_over_time: each row is a versioned snapshot
-- of one job keyed on job_id. As a job advances (active → paused → delivered)
-- its tracked state (status, pause/completed dates, completed_character_id,
-- successful_runs) changes, closing the old row and opening a new one, so the
-- transition history is retained; valid_until is bumped each run a job is
-- seen unchanged. Unlike the orders/assets reconcile, a job that drops out of
-- the ESI listing (a delivered job aged past include_completed's window) is
-- NOT closed — its terminal row stays is_current so the character_industry_job
-- view keeps every job the endpoint ever reported, matching the old plain
-- table (which never swept completed jobs).
create table public.character_industry_job_over_time (
  id bigint generated always as identity primary key,
  job_id bigint not null,
  registration_id uuid not null references public.registration(id) on delete cascade,
  installer_id bigint not null,
  facility_id bigint not null,
  station_id bigint,
  activity_id smallint not null,
  blueprint_id bigint not null,
  blueprint_type_id bigint not null,
  blueprint_location_id bigint not null,
  output_location_id bigint not null,
  product_type_id bigint,
  runs integer not null,
  cost numeric(20, 2),
  licensed_runs integer,
  probability real,
  status text not null,
  duration integer not null,
  start_date timestamptz not null,
  end_date timestamptz not null,
  pause_date timestamptz,
  completed_date timestamptz,
  completed_character_id bigint,
  successful_runs integer,
  is_current boolean not null default true,
  valid_from timestamptz not null default now(),
  valid_until timestamptz not null default now()
);
create index character_industry_job_over_time_registration_id_idx on public.character_industry_job_over_time (registration_id);
-- At most one live row per job; also the conflict target the reconcile relies on.
create unique index character_industry_job_over_time_current_job_idx on public.character_industry_job_over_time (job_id) where is_current;
-- Time-travel lookups walking a job's version history.
create index character_industry_job_over_time_job_id_idx on public.character_industry_job_over_time (job_id, valid_until desc);
-- A blueprint's run history (/blueprint/[itemId], docs/item-pages.md).
create index character_industry_job_over_time_blueprint_idx on public.character_industry_job_over_time (blueprint_id) where is_current;

alter table public.character_industry_job_over_time enable row level security;
create policy "Users read own industry jobs"
  on public.character_industry_job_over_time
  for select
  to authenticated
  using (
    registration_id in (
      select id from public.registration where user_id = (select auth.uid())
    )
  );

-- Live snapshot of industry jobs. security_invoker keeps the underlying RLS in
-- force for the querying (authenticated) role rather than running as the view owner.
-- `cost` is blanked on rows that are not the caller's own: the tenant policy
-- (after structure_tenant, below) shows a co-tenant's rows, and `cost` inverts
-- to the job's EIV and the owner's tax rate (src/app/structure/eiv.ts does
-- exactly that for one's OWN jobs). The column list is explicit so the typmod
-- survives the case expression.
create view public.character_industry_job with (security_invoker = on) as
  select
    id, job_id, registration_id, installer_id, facility_id, station_id, activity_id,
    blueprint_id, blueprint_type_id, blueprint_location_id, output_location_id,
    product_type_id, runs,
    (case
      when registration_id in (select r.id from public.registration r where r.user_id = (select auth.uid()))
      then cost
    end)::numeric(20, 2) as cost,
    licensed_runs, probability, status, duration, start_date, end_date, pause_date,
    completed_date, completed_character_id, successful_runs, is_current, valid_from, valid_until
  from public.character_industry_job_over_time
  where is_current;

grant select on public.character_industry_job_over_time to authenticated;
grant select on public.character_industry_job           to authenticated;
grant all    on public.character_industry_job_over_time to service_role;

-- /api/character/jobs IMPORTDATA endpoint: the player's industry jobs across
-- all of their characters, with the owning character's name. Returns the whole
-- result as a single json array (json, not jsonb, so json_build_object's key
-- order is preserved for the sheet's columns; one scalar also sidesteps
-- PostgREST's max-rows cap). Called with the service role over the caller's own
-- registration ids, so it takes them as a parameter rather than leaning on RLS.
-- `as_of` (default now) time-travels through the SCD-2 history like
-- character_asset_snapshot_at: the version of each job valid then is the one
-- that had started by `as_of` and was either still open then or is the current
-- version. The include_delivered filter is applied to that version's status, so
-- a job that is delivered now but was active at `as_of` shows as active. At the
-- default now() this returns the is_current set, matching the
-- character_industry_job view.
create or replace function public.character_industry_jobs(registration_ids uuid[], include_delivered boolean default false, as_of timestamptz default now())
returns json
language sql
stable
as $$
  select coalesce(
    json_agg(
      json_build_object(
        'activity_id',            j.activity_id,
        'blueprint_id',           j.blueprint_id,
        'blueprint_location_id',  j.blueprint_location_id,
        'blueprint_type_id',      j.blueprint_type_id,
        'completed_character_id', j.completed_character_id,
        'completed_date',         j.completed_date,
        'cost',                   j.cost,
        'duration',               j.duration,
        'end_date',               j.end_date,
        'facility_id',            j.facility_id,
        'installer_id',           j.installer_id,
        'job_id',                 j.job_id,
        'licensed_runs',          j.licensed_runs,
        'output_location_id',     j.output_location_id,
        'pause_date',             j.pause_date,
        'probability',            j.probability,
        'product_type_id',        j.product_type_id,
        'runs',                   j.runs,
        'start_date',             j.start_date,
        'station_id',             j.station_id,
        'status',                 j.status,
        'successful_runs',        j.successful_runs,
        'character_name',         r.name,
        'blueprint_type_name',    bt.name,
        'product_type_name',      pt.name,
        'output_count',           j.runs * bp.product_quantity
      )
      order by j.start_date desc
    ),
    '[]'::json
  )
  from public.character_industry_job_over_time j
  join public.registration r on r.id = j.registration_id
  left join public.sde_published_type bt on bt.type_id = j.blueprint_type_id
  left join public.sde_published_type pt on pt.type_id = j.product_type_id
  left join public.sde_blueprint_product bp
    on bp.blueprint_type_id = j.blueprint_type_id
    -- ESI's job activity_id (9 = Reactions) doesn't match the SDE-internal
    -- dogma activity id sde_blueprint_product carries for the same activity
    -- (11); everything else (manufacturing = 1 in both) lines up already.
    and bp.activity_id = case j.activity_id when 9 then 11 else j.activity_id end
    and bp.product_type_id = j.product_type_id
  where j.registration_id = any(registration_ids)
    and j.valid_from <= as_of
    and (j.is_current or j.valid_until >= as_of)
    and (include_delivered or j.status not in ('delivered', 'cancelled', 'archived'));
$$;

grant execute on function public.character_industry_jobs(uuid[], boolean, timestamptz) to service_role;

-- ── character_location ────────────────────────────────────────────────────
-- ESI /characters/{id}/location/, written by the character-location job. Live
-- current-state data — ESI only ever reports "where is the character right
-- now" — so this is a single upserted row per character, not a history table.
create table public.character_location (
  registration_id uuid primary key references public.registration(id) on delete cascade,
  solar_system_id bigint not null,
  station_id bigint,
  structure_id bigint,
  recorded_at timestamptz not null default now()
);

alter table public.character_location enable row level security;
create policy "Users read own location"
  on public.character_location
  for select
  to authenticated
  using (
    registration_id in (
      select id from public.registration where user_id = (select auth.uid())
    )
  );

grant select on public.character_location to authenticated;
grant all    on public.character_location to service_role;

-- ── character_clone_over_time ─────────────────────────────────────────────
-- ESI /characters/{id}/clones/, written by the character-clones job: the
-- character's home clone plus every jump clone, each with the implants
-- installed in it. Jump clones rarely change, so this mirrors the
-- character_asset_over_time / character_blueprint_over_time SCD Type 2
-- pattern, keyed per clone (jump_clone_id, or is_home for the home clone)
-- rather than per item.
create table public.character_clone_over_time (
  id bigint generated always as identity primary key,
  registration_id uuid not null references public.registration(id) on delete cascade,
  jump_clone_id bigint,
  is_home boolean not null default false,
  location_id bigint not null,
  location_type text,
  name text,
  implants jsonb not null default '[]'::jsonb,
  is_current boolean not null default true,
  valid_from timestamptz not null default now(),
  valid_until timestamptz not null default now(),
  -- Solar system the clone's station/structure sits in, resolved at extract
  -- time (null until resolvable). Kept last so a fresh reset matches the
  -- column order of migrated databases (the character_clone view is select *).
  system_id bigint
);
create index character_clone_over_time_registration_id_idx on public.character_clone_over_time (registration_id);
create unique index character_clone_over_time_current_jump_idx
  on public.character_clone_over_time (registration_id, jump_clone_id) where is_current and not is_home;
create unique index character_clone_over_time_current_home_idx
  on public.character_clone_over_time (registration_id) where is_current and is_home;
-- Time travel: valid_from climbs with physical order (the reconcile appends),
-- so BRIN serves `valid_from <= as_of` at ~kB size (docs/brin-indexes/README.md).
create index character_clone_over_time_asof_idx
  on public.character_clone_over_time using brin (valid_from) with (pages_per_range = 32);

alter table public.character_clone_over_time enable row level security;
create policy "Users read own clones"
  on public.character_clone_over_time
  for select
  to authenticated
  using (
    registration_id in (
      select id from public.registration where user_id = (select auth.uid())
    )
  );

create view public.character_clone with (security_invoker = on) as
  select * from public.character_clone_over_time where is_current;

grant select on public.character_clone_over_time to authenticated;
grant select on public.character_clone           to authenticated;
grant all    on public.character_clone_over_time to service_role;

-- ── character_implant ─────────────────────────────────────────────────────
-- ESI /characters/{id}/implants/, written by the character-implants job: the
-- implants currently plugged into whichever clone body the character
-- presently occupies. Live current-state data, like character_location — a
-- single upserted row per character rather than a history table.
create table public.character_implant (
  registration_id uuid primary key references public.registration(id) on delete cascade,
  type_ids bigint[] not null default '{}',
  recorded_at timestamptz not null default now()
);

alter table public.character_implant enable row level security;
create policy "Users read own implants"
  on public.character_implant
  for select
  to authenticated
  using (
    registration_id in (
      select id from public.registration where user_id = (select auth.uid())
    )
  );

grant select on public.character_implant to authenticated;
grant all    on public.character_implant to service_role;

-- ── character_skill_over_time (SCD type 2) ────────────────────────────────
-- ESI /characters/{id}/skills/, written by the character-skills job (also
-- folded into character-status): one row per trained skill, carrying its active
-- and trained level. A skill's level only ever climbs (and a skill never leaves
-- a character), but that history is worth keeping — when a training completes,
-- the open row is closed and a new one opened, mirroring the
-- character_asset_over_time / character_ship_over_time SCD Type 2 pattern: one
-- open (is_current) row per (character, skill), valid_until bumped when the
-- level is unchanged, a new version opened on a level change. Because a skill is
-- never unlearned, a row is never closed for vanishing — only superseded.
-- Drives the industry job-slot counts on the character list (the two Mass
-- Production / Laboratory Operation / Mass Reactions skills per family).
create table public.character_skill_over_time (
  id bigint generated always as identity primary key,
  registration_id uuid not null references public.registration(id) on delete cascade,
  skill_id bigint not null,
  active_skill_level smallint not null default 0,
  trained_skill_level smallint not null default 0,
  is_current boolean not null default true,
  valid_from timestamptz not null default now(),
  valid_until timestamptz not null default now()
);
create index character_skill_over_time_registration_id_idx on public.character_skill_over_time (registration_id);
create unique index character_skill_over_time_current_idx
  on public.character_skill_over_time (registration_id, skill_id) where is_current;
-- Time travel: valid_from climbs with physical order (the reconcile appends),
-- so BRIN serves `valid_from <= as_of` at ~kB size (docs/brin-indexes/README.md).
create index character_skill_over_time_asof_idx
  on public.character_skill_over_time using brin (valid_from) with (pages_per_range = 32);

alter table public.character_skill_over_time enable row level security;
create policy "Users read own skills"
  on public.character_skill_over_time
  for select
  to authenticated
  using (
    registration_id in (
      select id from public.registration where user_id = (select auth.uid())
    )
  );

create view public.character_skill with (security_invoker = on) as
  select * from public.character_skill_over_time where is_current;

grant select on public.character_skill_over_time to authenticated;
grant select on public.character_skill           to authenticated;
grant all    on public.character_skill_over_time to service_role;

-- ── character_ship_over_time ──────────────────────────────────────────────
-- ESI /characters/{id}/ship/, written by the character-ship job: the ship the
-- character is currently in, docked or not — a character's asset row for
-- that ship reports its location as the station it last docked at,
-- physically indistinguishable from any other ship parked there. Used to tag
-- the character's current ship in a station's asset listing. A character can
-- only be in one ship at a time, but which ship changes over a character's
-- life, so this mirrors the character_asset_over_time /
-- character_clone_over_time SCD Type 2 pattern rather than being a plain live
-- upsert. A row's identity is ship_item_id alone — stable for as long as the
-- ship stays assembled (repackaging destroys it) — so switching ships closes
-- the open row and opens a new one, while renaming the current ship just
-- updates the open row's ship_name in place.
create table public.character_ship_over_time (
  id bigint generated always as identity primary key,
  registration_id uuid not null references public.registration(id) on delete cascade,
  ship_item_id bigint not null,
  ship_type_id bigint not null,
  ship_name text,
  is_current boolean not null default true,
  valid_from timestamptz not null default now(),
  valid_until timestamptz not null default now()
);
create index character_ship_over_time_registration_id_idx on public.character_ship_over_time (registration_id);
create unique index character_ship_over_time_current_idx
  on public.character_ship_over_time (registration_id) where is_current;
-- Time travel: valid_from climbs with physical order (the reconcile appends),
-- so BRIN serves `valid_from <= as_of` at ~kB size (docs/brin-indexes/README.md).
create index character_ship_over_time_asof_idx
  on public.character_ship_over_time using brin (valid_from) with (pages_per_range = 32);

alter table public.character_ship_over_time enable row level security;
create policy "Users read own ship"
  on public.character_ship_over_time
  for select
  to authenticated
  using (
    registration_id in (
      select id from public.registration where user_id = (select auth.uid())
    )
  );

create view public.character_ship with (security_invoker = on) as
  select * from public.character_ship_over_time where is_current;

grant select on public.character_ship_over_time to authenticated;
grant select on public.character_ship           to authenticated;
grant all    on public.character_ship_over_time to service_role;

-- ── character_fitting_over_time (SCD type 2) ──────────────────────────────
-- ESI /characters/{id}/fittings/, written by the character-fittings job: the
-- ship fittings a character has saved in the game client. ESI returns the whole
-- library in one response, reconciled here like every other full-snapshot
-- endpoint — one open (is_current) row per (character, fitting), valid_until
-- bumped when the fit is unchanged, a new version opened when it's edited (a
-- fit is edited in place in the client: same fitting_id, different modules), and
-- the open row closed when the fit is deleted. The character_fitting view is the
-- live snapshot.
--
-- owner_scope is 'character' for every row today. ESI exposes only a character's
-- *personal* fittings — there is no corporation or alliance fittings endpoint,
-- and the response carries no folder discriminator, so a doctrine fit copied to
-- personal is indistinguishable from any other (see docs/fittings.md). The
-- column exists so that if CCP ever ships one, ingesting it writes a different
-- value into this table rather than needing a new one.
--
-- items is the fit's module list as jsonb ([{ type_id, flag, quantity }],
-- normalized and slot-sorted by the job so an unchanged fit compares equal): a
-- small blob that is always read whole and never joined against, exactly like
-- character_clone_over_time.implants. Module *names* are deliberately not stored
-- — the page resolves them through the sde_* loaders at render time rather than
-- keeping a stale copy of the SDE mirror.
--
-- The owner column is `registration_id`, not `character_id`: it holds
-- registration(id), a uuid. The sibling character_* extract tables call the
-- same thing character_id, which is a long-standing misnomer (see the id
-- naming note in CLAUDE.md) — these two fitting tables are named correctly so
-- `character_id` can keep meaning the EVE numeric id everywhere it appears,
-- including the /fitting/[characterId]/[fittingId] route.
create table public.character_fitting_over_time (
  id bigint generated always as identity primary key,
  registration_id uuid not null references public.registration(id) on delete cascade,
  owner_scope text not null default 'character',
  fitting_id bigint not null,
  name text,
  description text,
  ship_type_id bigint not null,
  items jsonb not null default '[]'::jsonb,
  is_current boolean not null default true,
  valid_from timestamptz not null default now(),
  valid_until timestamptz not null default now()
);
create index character_fitting_over_time_registration_id_idx
  on public.character_fitting_over_time (registration_id);
-- At most one live row per fit; also the collision guard the reconcile relies on.
create unique index character_fitting_over_time_current_idx
  on public.character_fitting_over_time (registration_id, fitting_id) where is_current;
-- Time travel: valid_from climbs with physical order (the reconcile appends),
-- so BRIN serves `valid_from <= as_of` at ~kB size (docs/brin-indexes/README.md).
create index character_fitting_over_time_asof_idx
  on public.character_fitting_over_time using brin (valid_from) with (pages_per_range = 32);

alter table public.character_fitting_over_time enable row level security;
create policy "Users read own fittings"
  on public.character_fitting_over_time
  for select
  to authenticated
  using (
    registration_id in (
      select id from public.registration where user_id = (select auth.uid())
    )
  );

create view public.character_fitting with (security_invoker = on) as
  select * from public.character_fitting_over_time where is_current;

grant select on public.character_fitting_over_time to authenticated;
grant select on public.character_fitting           to authenticated;
grant all    on public.character_fitting_over_time to service_role;

-- ── character_fitting_share ───────────────────────────────────────────────
-- Shares for one saved fitting, on the unified Revision 3 shape
-- (docs/sharing-layer/05-supersede-fittings.md): ONE row per
-- (registration_id, fitting_id) with the audience carried on the row —
-- corporation_ids / alliance_ids matched against the viewer's affiliations,
-- a nullable secret for signed links, and fully-public as the row that names
-- no one (null secret, both lists empty). Superseded the per-level rows
-- ('corporation'/'alliance'/'public') in the fitting_share_unified migration;
-- note the audience is now PINNED ids, not the owner's live affiliation.
-- Every share points at the fit itself, never a copy — an edit in the client
-- is visible through any outstanding share.
--
-- (registration_id, fitting_id) rather than character_fitting_over_time's own
-- surrogate `id`: that id is an SCD *version* stamp and changes every time the
-- fit is edited in the client, so a share pinned to it would silently break on
-- the next edit. (registration_id, fitting_id) is the fit's durable identity.
-- The /fitting/[characterId]/[fittingId] route addresses the same fit by the
-- owner's EVE character id instead, translated to this registration uuid at
-- the route boundary (src/app/fitting/resolveCharacter.ts).
create table public.character_fitting_share (
  id uuid primary key default gen_random_uuid(),
  registration_id uuid not null references public.registration(id) on delete cascade,
  fitting_id bigint not null,
  corporation_ids bigint[] not null default '{}',
  alliance_ids bigint[] not null default '{}',
  secret text,
  created_at timestamptz not null default now(),
  unique (registration_id, fitting_id)
);

alter table public.character_fitting_share enable row level security;

-- Per-command owner policies, the character_asset_share layout. Only SELECT
-- is ever widened beyond the owner (the audience policy after
-- character_directory below); INSERT/UPDATE/DELETE stay owner-only. UPDATE
-- exists because the dialog edits the one row's audience in place; with check
-- repeats the predicate so a row can't be re-pointed at someone else's
-- registration.
create policy "Users read own fitting shares"
  on public.character_fitting_share
  for select
  to authenticated
  using (
    registration_id in (select id from public.registration where user_id = (select auth.uid()))
  );

create policy "Users create own fitting shares"
  on public.character_fitting_share
  for insert
  to authenticated
  with check (
    registration_id in (select id from public.registration where user_id = (select auth.uid()))
  );

create policy "Users update own fitting shares"
  on public.character_fitting_share
  for update
  to authenticated
  using (
    registration_id in (select id from public.registration where user_id = (select auth.uid()))
  )
  with check (
    registration_id in (select id from public.registration where user_id = (select auth.uid()))
  );

create policy "Users remove own fitting shares"
  on public.character_fitting_share
  for delete
  to authenticated
  using (
    registration_id in (select id from public.registration where user_id = (select auth.uid()))
  );

grant select                         on public.character_fitting_share to anon;
grant select, insert, update, delete on public.character_fitting_share to authenticated;
grant all                    on public.character_fitting_share to service_role;

-- ── fitting_write_log ─────────────────────────────────────────────────────
-- Every change this deployment has made to a character's in-game fitting
-- library, and the only place a deleted fit survives if nothing else does.
--
-- This is the app's first write path to ESI: everywhere else, tokens are
-- read-only and CCP's copy of the universe is something we mirror, never
-- touch. The fittings archive (docs/fitting-fuse.md) breaks that, because the
-- feature *is* deleting: a character may keep 500 fits saved, and archiving
-- one means storing it here and then removing it from the game so the slot
-- comes free.
--
-- So the log is written BEFORE the ESI call, not after it, and it carries the
-- fit's whole body — name, ship, every module — not a reference to a row
-- elsewhere. A crash between the insert and CCP's 204 leaves a 'pending' row
-- holding a complete, restorable copy of a fit that may or may not still
-- exist; the far worse shape, a fit deleted from the game with nothing on this
-- side to replay, cannot happen. character_fitting_over_time keeps history
-- too, but it is a mirror of what the extract last saw, and a fit created and
-- deleted between two extracts would never appear in it at all.
--
-- Append-only in practice: rows are inserted 'pending' and updated once to
-- 'ok' or 'error'. Nothing deletes from here.
create table public.fitting_write_log (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  registration_id uuid not null references public.registration(id) on delete cascade,
  -- 'delete' removed a fit from the game; 'create' put one back (or saved a
  -- brand new one). Named for what happened in EVE, not for what the player
  -- called it in the filesystem.
  op text not null check (op in ('create', 'delete')),
  -- The game's id: the fit being deleted, or the id ESI minted for a created
  -- one (null until it answers, and on a failed create).
  fitting_id bigint,
  -- The caller's own key for a restore, minted client-side so the write can be
  -- a PUT. A restore creates a fitting inside EVE and CCP assigns its id, so
  -- there is no server-side id to address until after the fact; a GUID names
  -- the *attempt* instead, and makes a retry after a lost response replay onto
  -- this row rather than saving a second copy. Null on deletes, which are
  -- addressed by the game's fitting_id.
  request_id uuid,
  -- The fit itself, complete enough to POST back verbatim.
  name text,
  description text,
  ship_type_id bigint,
  items jsonb not null default '[]'::jsonb,
  -- src/fittingArchive.ts contentHash over the four fields above: what makes
  -- "this fit is already saved in game" answerable without comparing blobs.
  content_hash text not null,
  -- What asked for this. 'fuse' is the macOS filesystem client; the column
  -- exists so a future UI path is distinguishable in the audit trail.
  source text not null default 'api',
  status text not null check (status in ('pending', 'ok', 'error')),
  error text,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index fitting_write_log_registration_id_idx
  on public.fitting_write_log (registration_id, created_at desc);
create index fitting_write_log_content_hash_idx
  on public.fitting_write_log (registration_id, content_hash);
create unique index fitting_write_log_request_id_idx
  on public.fitting_write_log (request_id) where request_id is not null;

alter table public.fitting_write_log enable row level security;
-- Readable by its owner so the audit trail is theirs to inspect; written only
-- by the service role, because the route that writes it is also the only thing
-- allowed to call ESI. A browser session can never insert a row claiming a
-- delete happened.
create policy "Users read own fitting writes"
  on public.fitting_write_log
  for select
  to authenticated
  using (user_id = (select auth.uid()));

grant select on public.fitting_write_log to authenticated;
grant all    on public.fitting_write_log to service_role;

-- ── mail_send_log ─────────────────────────────────────────────────────────
-- Every EVE mail this deployment asked ESI to send, written BEFORE the call
-- (docs/eve-mail.md "The send path"). The second ESI write path after the
-- fittings archive, and built the way fitting_write_log is: the row carries
-- the whole draft — recipients, subject, body, the CSPA charge the caller
-- approved — so the audit trail says exactly what went out, or what was about
-- to when something failed, without depending on the character-mail extract
-- having seen it.
--
-- request_id is caller-minted and used once: a client that lost the response
-- retries under the same id and is refused by the unique index rather than
-- sending the mail twice. Any row spends its id, whatever its status.
--
-- Append-only in practice. A row is inserted 'queued' (MCP send_mail's draft,
-- sent by the mail-queue-send cron within 10 minutes) or
-- 'pending' (the send is in flight — written just before the ESI call), and
-- updated once to 'ok' (with ESI's mail_id) or 'error'. Sending a queued row
-- moves it queued → pending → ok/error. Nothing deletes from here except the
-- registration's own cascade.
create table public.mail_send_log (
  id              bigint generated always as identity primary key,
  user_id         uuid not null references auth.users(id) on delete cascade,
  registration_id uuid not null references public.registration(id) on delete cascade,
  request_id      uuid not null,
  -- [{ recipient_id, recipient_type }], as sent.
  recipients      jsonb not null,
  subject         text not null,
  body            text not null,
  -- ISK the caller agreed to pay in CSPA charges; a send that would cost more
  -- fails at ESI (520) and is never retried with a higher figure.
  approved_cost   bigint not null default 0,
  -- ESI's answer; null until it answers, and on error.
  mail_id         bigint,
  -- 'cli' | 'mcp' | 'web' | 'project' (the thank-you mail of an industry
  -- project) as callers arrive.
  source          text not null default 'cli',
  status          text not null check (status in ('queued', 'pending', 'ok', 'error')),
  error           text,
  created_at      timestamptz not null default now(),
  finished_at     timestamptz
);
create unique index mail_send_log_request_id_idx on public.mail_send_log (request_id);
create index mail_send_log_registration_idx on public.mail_send_log (registration_id, created_at desc);

alter table public.mail_send_log enable row level security;
-- The owner's to read; written only by the service role, from
-- src/app/mail/lib.ts, the only thing allowed to send. No anon grant.
create policy "Users read own mail sends"
  on public.mail_send_log
  for select
  to authenticated
  using (user_id = (select auth.uid()));

grant select on public.mail_send_log to authenticated;
grant all    on public.mail_send_log to service_role;

-- The sender is a character of the account and holds the send grant; the
-- sender and the draft are fixed once written. Every path that sends mail
-- writes a row here first, so this is the one check they all pass
-- (migration 20261207221642).
create or replace function public.mail_send_log_own_sender()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if not exists (
      select 1
      from public.registration r
      where r.id = new.registration_id
        and r.user_id = new.user_id
        and r.character_id is not null
    ) then
      raise exception 'mail_send_log: registration % is not a character of account %',
        new.registration_id, new.user_id
        using errcode = '42501';
    end if;
    if not exists (
      select 1
      from public.token t
      where t.registration_id = new.registration_id
        and t.scope @> array['esi-mail.send_mail.v1']
    ) then
      raise exception 'mail_send_log: registration % holds no token with the send grant',
        new.registration_id
        using errcode = '42501';
    end if;
    return new;
  end if;

  if new.user_id is distinct from old.user_id
    or new.registration_id is distinct from old.registration_id
    or new.request_id is distinct from old.request_id
    or new.recipients is distinct from old.recipients
    or new.subject is distinct from old.subject
    or new.body is distinct from old.body
    or new.approved_cost is distinct from old.approved_cost
    or new.source is distinct from old.source
  then
    raise exception 'mail_send_log: the sender and the draft of mail % cannot change', old.id
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger mail_send_log_own_sender
  before insert or update on public.mail_send_log
  for each row execute function public.mail_send_log_own_sender();

-- ── marshalled_fitting ────────────────────────────────────────────────────
-- A fit that is ours but not in the game: marshalled out of a character's
-- 500 saved-fitting slots into this table, to be unmarshalled back onto any
-- character of the account later (docs/fitting-marshal.md). The fitting
-- archive the FUSE mount shipped keeps the player's own disk as the archive;
-- this is the same archive held here, so it survives a lost laptop and
-- follows the account rather than a character.
--
-- Account-level, keyed on user_id like `link` and `bpo_share`: a marshalled
-- fit has no fitting_id (EVE deleted it, and reassigns one on every save) and
-- no character (the player picks one when it goes back). The source character
-- is kept as provenance only, `on delete set null` so unlinking the character
-- keeps the fit.
--
-- THE HANDLE IS THE CONTENT HASH — src/fittingArchive.ts contentHash, sha256
-- over the normalized (ship, name, description, items), 64 hex. It is the
-- primary key with user_id, the last path segment of /api/fittings/marshalled
-- and the filename key in the mount's Marshalled/ folder. One row per distinct
-- fit per account: marshalling the same fit from two alts frees two slots and
-- keeps one row (the upsert refreshes marshalled_at and the provenance).
-- `items` is stored already normalized, so the row IS the POST body and hashes
-- to its own key.
--
-- Owner-readable; written only by the service role after the request has
-- proved who it is (the api_token for the routes, the cookie session for the
-- server actions). A browser session can never insert a row claiming a fit
-- left the game — the same rule as fitting_write_log, which `write_log_id`
-- points at for a fit that arrived through an ESI delete (null for a file the
-- owner copied in). There is no share row and no audience policy: the set of
-- fits an account has marshalled is the owner's alone.
create table public.marshalled_fitting (
  user_id uuid not null references auth.users(id) on delete cascade,
  content_hash text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  name text not null,
  description text not null default '',
  ship_type_id bigint not null,
  items jsonb not null default '[]'::jsonb,
  source_registration_id uuid references public.registration(id) on delete set null,
  source_fitting_id bigint,
  write_log_id bigint references public.fitting_write_log(id) on delete set null,
  -- What stored it: 'web' (a button), 'fuse' (the mount), 'api' (anything else
  -- carrying the api_token) — the fitting_write_log vocabulary.
  source text not null default 'api',
  marshalled_at timestamptz not null default now(),
  primary key (user_id, content_hash)
);
create index marshalled_fitting_user_recent_idx
  on public.marshalled_fitting (user_id, marshalled_at desc);

alter table public.marshalled_fitting enable row level security;
create policy "Users read own marshalled fittings"
  on public.marshalled_fitting
  for select
  to authenticated
  using (user_id = (select auth.uid()));

grant select on public.marshalled_fitting to authenticated;
grant all    on public.marshalled_fitting to service_role;

-- ── character_mail (+ label / mailing list / sync) ────────────────────────
-- A copy of each registered character's EVE mailbox (docs/eve-mail.md),
-- written by the character-mail extract. The most personal thing this
-- database holds: owner-only reads, service-role writes, no anon grant, no
-- share table, no audience columns, and not in the Chancellor debug dump.
--
-- One row per mail the character can see. A header's facts are frozen at
-- delivery, so the row is upserted in place on (registration_id, mail_id)
-- like a contract's facts, not versioned; is_read and labels are overwritten
-- on every sighting (no history of when a mail was read). The body is fetched
-- once and stamped (body_fetched_at is set even when ESI answers 404, leaving
-- body null). Never deleted: a mail deleted in the client vanishes from the
-- listing and stays here — the copy is the feature. The one cascade is the
-- registration's. `recipients` is [{ recipient_id, recipient_type }] sorted by
-- (recipient_type, recipient_id) so two sightings compare equal; the body
-- keeps EVE's markup verbatim.
create table public.character_mail (
  registration_id  uuid   not null references public.registration(id) on delete cascade,
  mail_id          bigint not null,
  from_id          bigint not null,
  subject          text,
  sent_at          timestamptz not null,
  is_read          boolean not null default false,
  labels           bigint[] not null default '{}',
  recipients       jsonb   not null default '[]',
  body             text,
  body_fetched_at  timestamptz,
  first_seen_at    timestamptz not null default now(),
  last_seen_at     timestamptz not null default now(),
  primary key (registration_id, mail_id)
);
-- The body backlog the job drains, newest first.
create index character_mail_body_owed_idx
  on public.character_mail (registration_id, sent_at desc) where body_fetched_at is null;
create index character_mail_from_idx on public.character_mail (registration_id, from_id);
create index character_mail_sent_idx on public.character_mail (registration_id, sent_at desc);

-- The character's mail labels: 1/2/4/8 are the client's Inbox/Sent/Corp/
-- Alliance, higher ids the player's own folders. Upserted in place; a label
-- that disappears is left.
create table public.character_mail_label (
  registration_id uuid not null references public.registration(id) on delete cascade,
  label_id        bigint not null,
  name            text,
  color           text,
  unread_count    integer,
  primary key (registration_id, label_id)
);

-- The mailing lists the character is on — the only way a `mailing_list`
-- recipient id gets a name (universe/names does not know them).
create table public.character_mailing_list (
  registration_id uuid not null references public.registration(id) on delete cascade,
  mailing_list_id bigint not null,
  name            text,
  primary key (registration_id, mailing_list_id)
);

-- Where the backwards header walk stands for one character: ESI has no
-- "how many mails" call, so the first run's backfill is budgeted and resumed
-- from oldest_mail_id until a short page completes it.
create table public.character_mail_sync (
  registration_id   uuid primary key references public.registration(id) on delete cascade,
  oldest_mail_id    bigint,
  backfill_complete boolean not null default false,
  updated_at        timestamptz not null default now()
);

alter table public.character_mail         enable row level security;
alter table public.character_mail_label   enable row level security;
alter table public.character_mailing_list enable row level security;
alter table public.character_mail_sync    enable row level security;

create policy "Users read own mail"
  on public.character_mail
  for select
  to authenticated
  using (
    registration_id in (
      select id from public.registration where user_id = (select auth.uid())
    )
  );
create policy "Users read own mail labels"
  on public.character_mail_label
  for select
  to authenticated
  using (
    registration_id in (
      select id from public.registration where user_id = (select auth.uid())
    )
  );
create policy "Users read own mailing lists"
  on public.character_mailing_list
  for select
  to authenticated
  using (
    registration_id in (
      select id from public.registration where user_id = (select auth.uid())
    )
  );
create policy "Users read own mail sync state"
  on public.character_mail_sync
  for select
  to authenticated
  using (
    registration_id in (
      select id from public.registration where user_id = (select auth.uid())
    )
  );

grant select on public.character_mail         to authenticated;
grant select on public.character_mail_label   to authenticated;
grant select on public.character_mailing_list to authenticated;
grant select on public.character_mail_sync    to authenticated;
grant all    on public.character_mail         to service_role;
grant all    on public.character_mail_label   to service_role;
grant all    on public.character_mailing_list to service_role;
grant all    on public.character_mail_sync    to service_role;

-- ── character_mercenary_den (SCD type 2) ──────────────────────────────────
-- A character's deployed Mercenary Dens, from the compatibility-date ESI
-- endpoints /characters/{id}/structures/mercenary-dens (+ per-den detail). Only
-- the den's stable identity/config lives here — which character owns it, where
-- it sits, and its skyhook. The volatile observed state (development, anarchy,
-- infomorphs, running state, reinforcement timer) lives in the append-only
-- character_mercenary_den_status table below, so its constant drift doesn't churn a row
-- here. SCD-2 like character_asset_over_time: one open (is_current) row per den,
-- valid_until bumped when the config is unchanged, a new row opened (and the old
-- one closed) when the config changes, and the open row closed when the den is no
-- longer listed (unanchored/transferred). The character_mercenary_den view is the
-- live snapshot.
create table public.character_mercenary_den_over_time (
  id bigint generated always as identity primary key,
  registration_id uuid not null references public.registration(id) on delete cascade,
  den_id bigint not null,
  planet_id bigint not null,
  type_id bigint,
  skyhook_id bigint,
  skyhook_corporation_id bigint,
  is_current boolean not null default true,
  valid_from timestamptz not null default now(),
  valid_until timestamptz not null default now()
);
create index character_mercenary_den_over_time_registration_id_idx
  on public.character_mercenary_den_over_time (registration_id);
-- At most one live row per den; also the conflict target the extract relies on.
create unique index character_mercenary_den_over_time_current_idx
  on public.character_mercenary_den_over_time (registration_id, den_id) where is_current;
-- Time-travel lookups walking a den's version history.
create index character_mercenary_den_over_time_den_idx
  on public.character_mercenary_den_over_time (registration_id, den_id, valid_until desc);
-- Time travel: valid_from climbs with physical order (the reconcile appends),
-- so BRIN serves `valid_from <= as_of` at ~kB size (docs/brin-indexes/README.md).
create index character_mercenary_den_over_time_asof_idx
  on public.character_mercenary_den_over_time using brin (valid_from) with (pages_per_range = 32);

alter table public.character_mercenary_den_over_time enable row level security;
-- Base policy: a user reads their own characters' dens. The sharing policy that
-- widens this to corp/alliance mates is added after the visibility helpers below.
create policy "Users read own mercenary dens"
  on public.character_mercenary_den_over_time
  for select
  to authenticated
  using (
    registration_id in (
      select id from public.registration where user_id = (select auth.uid())
    )
  );

-- ── character_mercenary_den_status ───────────────────────────────────────────────────
-- Append-only observation history for each den's volatile state. Every extract
-- run inserts one row per den it sees, rather than mutating the den row — these
-- values (development/anarchy evolution, stored infomorphs, running state, the
-- reinforcement timer) change constantly. Identified by the logical den
-- (registration_id, den_id); registration_id cascades from registration (the den table
-- is SCD, so there's no single den row to FK against).
create table public.character_mercenary_den_status (
  id bigint generated always as identity primary key,
  registration_id uuid not null references public.registration(id) on delete cascade,
  den_id bigint not null,
  state text,
  development_level text,
  development_amount bigint,
  anarchy_level text,
  anarchy_amount bigint,
  infomorphs bigint,
  reinforcement_end timestamptz,
  observed_at timestamptz not null default now()
);
create index character_mercenary_den_status_den_idx
  on public.character_mercenary_den_status (registration_id, den_id, observed_at desc);

alter table public.character_mercenary_den_status enable row level security;
-- A status row is readable exactly when its den is: the subquery over the SCD den
-- table inherits its own + corp-sharing policies (any version of the den), so
-- visibility is defined in one place and mirrored here.
create policy "Read status for visible mercenary dens"
  on public.character_mercenary_den_status
  for select
  to authenticated
  using (
    exists (
      select 1 from public.character_mercenary_den_over_time d
      where d.registration_id = character_mercenary_den_status.registration_id
        and d.den_id = character_mercenary_den_status.den_id
    )
  );

grant select on public.character_mercenary_den_status to authenticated;
grant all    on public.character_mercenary_den_status to service_role;

-- Live snapshot of dens, each enriched with its most recent observed status
-- (development/anarchy, infomorphs, running state, reinforcement timer) from
-- character_mercenary_den_status — null if the den has never been observed.
-- security_invoker keeps the underlying RLS in force for the querying
-- (authenticated) role rather than running as the view owner.
create view public.character_mercenary_den with (security_invoker = on) as
  select
    d.*,
    s.state,
    s.development_level,
    s.development_amount,
    s.anarchy_level,
    s.anarchy_amount,
    s.infomorphs,
    s.reinforcement_end,
    s.observed_at as status_observed_at
  from public.character_mercenary_den_over_time d
  left join lateral (
    select state, development_level, development_amount, anarchy_level, anarchy_amount,
           infomorphs, reinforcement_end, observed_at
    from public.character_mercenary_den_status s
    where s.registration_id = d.registration_id and s.den_id = d.den_id
    order by s.observed_at desc
    limit 1
  ) s on true
  where d.is_current;

grant select on public.character_mercenary_den_over_time to authenticated;
grant select on public.character_mercenary_den           to authenticated;
grant all    on public.character_mercenary_den_over_time to service_role;

-- ── character_mercenary_den_share ────────────────────────────────────────────
-- Per-character sharing preference: which alliances a character's owner has
-- opted to share their Mercenary Den data with. One row = "this character's
-- owner shares with this alliance." Originally one row per den per chosen
-- *corporation*, but the UI has always treated it as all-or-nothing ("share ALL
-- my dens with X"), so it collapsed to one row per (character, audience) — a
-- plain preference, not tied to any particular den — and the audience then
-- widened from corporation to alliance, because everyone who wanted sharing
-- wanted it coalition-wide and picking corps meant either ticking every corp in
-- the alliance or leaving fleetmates unable to see dens they were expected to
-- defend. That one preference also gates mercenary_den_enemy_intel (below): a
-- user's reported sightings are visible to a viewer exactly when that user's own
-- dens are.
--
-- registration_id is the grantor character's registration uuid, not an EVE
-- character id. It was called character_id until the step-6 rename in
-- docs/registration-id-rename.md, which is the last of that cleanup's column
-- renames.
-- Unified Revision 3 shape (docs/sharing-layer/06-supersede-mercenary-dens.md):
-- ONE row per registration with the audience carried as arrays, like
-- character_asset_share/character_fitting_share. The subject stays "all my
-- dens" (no den_id — a whole-category preference). An EMPTY audience row
-- (null secret, both lists empty) means PUBLIC, so "shared with nobody" is
-- represented by NO ROW — the picker deletes rather than writing an empty row.
create table public.character_mercenary_den_share (
  id uuid primary key default gen_random_uuid(),
  registration_id uuid not null references public.registration(id) on delete cascade,
  corporation_ids bigint[] not null default '{}',
  alliance_ids bigint[] not null default '{}',
  secret text,
  created_at timestamptz not null default now(),
  unique (registration_id)
);

alter table public.character_mercenary_den_share enable row level security;

-- ── alliance / corporation ────────────────────────────────────────────────
-- Universal id→name directories, not siloed by user — the same shape as
-- industry_system_index: whoever's data we're extracting, we all share one
-- copy. Populated whenever an alliance/corp is seen anywhere (a linked
-- character's own corp/alliance, corpmates, structure owners, wallet/journal
-- counterparties, ...), not just for corps/alliances a user has registered.
create table public.alliance (
  alliance_id bigint primary key,
  -- Nullable: the character-directory job records the id from an affiliation
  -- pull and backfills the name from a bulk universe/names lookup, which may lag
  -- a run. A directory keyed by id shouldn't drop the id when the name misses.
  name text,
  updated_at timestamptz not null default now()
);

alter table public.alliance enable row level security;
create policy "Everyone reads alliances"
  on public.alliance
  for select
  to anon, authenticated
  using (true);

grant select on public.alliance to anon, authenticated;
grant all    on public.alliance to service_role;

create table public.corporation (
  corporation_id bigint primary key,
  name text,   -- nullable for the same reason as alliance.name (above)
  alliance_id bigint references public.alliance (alliance_id),
  updated_at timestamptz not null default now(),
  -- When the structure-share default (corp_structure_share, below) was seeded
  -- for this corporation. Seed ONCE: a director who deletes the seeded row has
  -- opted out, and the corp-structures extract never re-seeds a stamped corp.
  structure_share_seeded_at timestamptz
);
create index corporation_alliance_id_idx on public.corporation (alliance_id);

alter table public.corporation enable row level security;
create policy "Everyone reads corporations"
  on public.corporation
  for select
  to anon, authenticated
  using (true);

grant select on public.corporation to anon, authenticated;
grant all    on public.corporation to service_role;

-- ── character (directory) ─────────────────────────────────────────────────
-- World-readable directory of EVE characters: public identity only (name,
-- corporation, alliance) plus the registration uuid the extract tables key
-- owners by. This is the "character" table in docs/sharing-layer/design.md;
-- named character_directory because "character" is a SQL reserved word, and to
-- stay distinct from the character_* extract tables (owned data). It carries NO
-- user_id — that would let anyone correlate a user's alts — so it can be public
-- while registration (the account binding) stays owner-only, letting the sharing
-- layer resolve a shared row's owner via a plain RLS join instead of a SECURITY
-- DEFINER bridge. Populated by the character-directory extract job (which also
-- fills corporation.alliance_id and the alliance/corporation name rows from the
-- same affiliation pull).
create table public.character_directory (
  character_id bigint primary key,
  name text,
  corporation_id bigint,
  alliance_id bigint,
  -- The registration this character is linked to, if any (unique: a character
  -- links to at most one account). Extract tables key owners by registration
  -- uuid, so this is the join back to a public name/corp/alliance. on delete set
  -- null keeps the public directory row when an account unlinks the character.
  registration_id uuid unique references public.registration (id) on delete set null,
  updated_at timestamptz not null default now()
);
create index character_directory_corporation_id_idx on public.character_directory (corporation_id);

alter table public.character_directory enable row level security;
create policy "Everyone reads the character directory"
  on public.character_directory
  for select
  to anon, authenticated
  using (true);

grant select on public.character_directory to anon, authenticated;
grant all    on public.character_directory to service_role;

-- ── Sharing audience helpers ─────────────────────────────────────────────────
-- Plain stable SQL functions on INVOKER rights — deliberately NOT SECURITY
-- DEFINER. They read only what the caller may already read: their own
-- registrations (registration RLS exposes exactly those), the world-readable
-- corporation table, and share rows the policies below already expose. A share
-- row naming its own audience, plus owner identity coming from the
-- world-readable character_directory rather than public.registration, is what
-- removed the need for the definer bridges this sharing layer used to carry;
-- see docs/sharing-layer/design.md ("identity split"). They exist to keep the
-- policies readable, not to widen access. Defined before the policies that call
-- them, since a policy expression is parsed and validated at creation time.

-- The alliances the caller has a character in — the audiences they can share
-- with, and the ones the /mercenary-dens picker offers.
create or replace function public.my_alliance_ids()
returns setof bigint
language sql
stable
as $$
  select c.alliance_id
  from public.registration r
  join public.corporation c on c.corporation_id = r.corporation_id
  where r.user_id = (select auth.uid()) and c.alliance_id is not null;
$$;

-- The corporations the caller has a character in — the corp-level counterpart,
-- used by the fitting-share policies (after character_directory below).
create or replace function public.my_corporation_ids()
returns setof bigint
language sql
stable
as $$
  select r.corporation_id
  from public.registration r
  where r.user_id = (select auth.uid()) and r.corporation_id is not null;
$$;

-- The one audience matcher every Revision 3 share table goes through
-- (character_asset_share, character_fitting_share; see docs/sharing-layer/):
-- (a)/(b) membership by array overlap with the caller's affiliations, (d)
-- fully public when the row names no one, and (c) link-only rows (secret set,
-- lists empty) deliberately match NOBODY under RLS — a URL token is invisible
-- to the database; signed links resolve at the app layer. Invoker rights.
create or replace function public.share_audience_matches(
  corporation_ids bigint[], alliance_ids bigint[], secret text
)
returns boolean
language sql
stable
as $$
  select
    (secret is null and corporation_ids = '{}' and alliance_ids = '{}')
    or corporation_ids && array(select public.my_corporation_ids())
    or alliance_ids && array(select public.my_alliance_ids());
$$;

grant execute on function public.share_audience_matches(bigint[], bigint[], text) to anon, authenticated;

-- True when the given registration shares its Mercenary Den data with an
-- alliance the caller has a character in. The single definition of the
-- audience — the den policy and the enemy-intel policy both go through it, so
-- they can't drift apart.
create or replace function public.mercenary_den_shared_with_caller(reg_id uuid)
returns boolean
language sql
stable
as $$
  select exists (
    select 1
    from public.character_mercenary_den_share s
    where s.registration_id = reg_id
      and public.share_audience_matches(s.corporation_ids, s.alliance_ids, s.secret)
  );
$$;

-- "Is this a real account?" — our question, not Supabase's. An account starts as
-- a Supabase anonymous user, minted when someone begins adding a character or
-- signing up (docs/open-registration.md), so the `authenticated` role no longer
-- means "a member" — it can also be an account still mid-flow. The flag can't simply be
-- inverted either: an account whose only identity is an EVE SSO character stays
-- is_anonymous = true forever (EVE SSO is not a Supabase identity — it writes a
-- registration row), so the predicate is "Supabase considers it permanent, OR
-- it owns a character". The TS twin is isEstablishedAccount() in
-- src/app/account/lib/accountStatus.ts.
--
-- Invoker rights: the registration probe runs as the caller, whose policy is
-- keyed to auth.uid(), so it can only see their own rows. auth.jwt() is null
-- outside a request, reading as "not anonymous" — correct for the service role,
-- which bypasses RLS anyway.
create or replace function public.is_established_account()
returns boolean
language sql
stable
as $$
  select
    coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false) is not true
    or exists (select 1 from public.registration r where r.user_id = (select auth.uid()));
$$;

grant execute on function public.my_alliance_ids() to authenticated;
grant execute on function public.my_corporation_ids() to authenticated;
grant execute on function public.is_established_account() to authenticated;
grant execute on function public.mercenary_den_shared_with_caller(uuid) to authenticated;

-- Members of the audience read the share rows aimed at them — the array/anon
-- form every Revision 3 share table uses. This is also what keeps the
-- den/intel policies working: mercenary_den_shared_with_caller runs as the
-- querying user, and the only rows it needs are exactly the ones this policy
-- exposes.
create policy "Audience reads den shares aimed at them"
  on public.character_mercenary_den_share
  for select
  to anon, authenticated
  using (public.share_audience_matches(corporation_ids, alliance_ids, secret));

-- Owners always read their own share rows (drives the /mercenary-dens picker's
-- checked state), even if the sharing character has since left that alliance —
-- without this, such a stale share would turn invisible to the very user who
-- created it. Permissive: OR'd with the alliance policy above.
create policy "Users read own den shares"
  on public.character_mercenary_den_share
  for select
  to authenticated
  using (
    registration_id in (select id from public.registration where user_id = (select auth.uid()))
  );

-- Writes are the caller's own registrations only. They used to be service-role
-- only (the picker went through the service client); the audience is now
-- something the caller can be checked against directly, so plain RLS covers it.
create policy "Users create own den shares"
  on public.character_mercenary_den_share
  for insert
  to authenticated
  with check (
    registration_id in (select id from public.registration where user_id = (select auth.uid()))
  );

create policy "Users update own den shares"
  on public.character_mercenary_den_share
  for update
  to authenticated
  using (
    registration_id in (select id from public.registration where user_id = (select auth.uid()))
  )
  with check (
    registration_id in (select id from public.registration where user_id = (select auth.uid()))
  );

create policy "Users remove own den shares"
  on public.character_mercenary_den_share
  for delete
  to authenticated
  using (
    registration_id in (select id from public.registration where user_id = (select auth.uid()))
  );

grant select                         on public.character_mercenary_den_share to anon;
grant select, insert, update, delete on public.character_mercenary_den_share to authenticated;
grant all                            on public.character_mercenary_den_share to service_role;

-- Alliance-sharing policy: a den is visible to the caller when its owner shares
-- with an alliance the caller has a character in. Additive/permissive: OR'd with
-- "Users read own mercenary dens" above, which stays as the owner's own path
-- independent of any share row.
create policy "Alliance members read shared mercenary dens"
  on public.character_mercenary_den_over_time
  for select
  to authenticated
  using (public.mercenary_den_shared_with_caller(registration_id));

-- ── character_language_observation ────────────────────────────────────────
-- A best-effort ledger of the languages EVE characters write in: one row says
-- "this Edencom.Link user saw this character write in this locale on this
-- UTC day". Nothing here is authoritative. A character's best language is
-- the locale the most observers saw (character_language_tally below), so the
-- answer is a vote, and one observer cannot outvote many.
--
-- Rows come from mail: the one write path is character_language_observe(),
-- which takes a mail in the caller's own mail copy and reads the character
-- (the mail's sender, set by EVE) and the day (the day it was sent) from it.
-- The insert policy asks the same of a direct insert, so no one can record a
-- character they never received mail from, or a day they made up.
--
-- Append-only: authenticated may insert and read, never update or delete. One
-- observer records a character's locale at most once a day, so many mails on
-- one day are one vote. The ledger is public to members: every established
-- account reads every row, observer included (philihp, 2026-11-29). It keeps
-- no mail id, so it says who saw whom, never which mail.
create table public.character_language_observation (
  id           bigint generated always as identity primary key,
  user_id      uuid   not null default auth.uid() references auth.users (id) on delete cascade,
  character_id bigint not null,
  -- A BCP 47 tag as Intl.getCanonicalLocales writes it: "en", "pt-BR",
  -- "zh-Hant". The app checks the language is a real one; this only checks
  -- the shape.
  locale       text   not null check (locale ~ '^[a-z]{2,3}(-[A-Za-z0-9]{1,8})*$'),
  observed_on  date   not null,
  recorded_at  timestamptz not null default now(),
  unique (user_id, character_id, locale, observed_on)
);
create index character_language_observation_character_idx
  on public.character_language_observation (character_id, locale);

alter table public.character_language_observation enable row level security;

create policy "Members read the language ledger"
  on public.character_language_observation
  for select
  to authenticated
  using ((select public.is_established_account()));

-- The mail lookup runs under the caller's own RLS on character_mail, which is
-- owner-only: the mail has to be in one of the caller's characters' copies.
create policy "Members record languages from their own mail"
  on public.character_language_observation
  for insert
  to authenticated
  with check (
    user_id = (select auth.uid())
    and (select public.is_established_account())
    and exists (
      select 1
      from public.character_mail m
      where m.from_id = character_language_observation.character_id
        and (m.sent_at at time zone 'utc')::date = character_language_observation.observed_on
    )
  );

revoke all on public.character_language_observation from anon, authenticated;
grant select on public.character_language_observation to authenticated;
grant insert (character_id, locale, observed_on) on public.character_language_observation to authenticated;
grant all on public.character_language_observation to service_role;

-- The vote per character and locale: how many observers saw it, on how many
-- observer-days, first and last. Ordered reads take observers, then
-- observations, then the latest day, so the first row per character is its
-- best language.
create view public.character_language_tally
with (security_invoker = true)
as
select
  character_id,
  locale,
  count(distinct user_id)::integer as observers,
  count(*)::integer as observations,
  min(observed_on) as first_observed,
  max(observed_on) as last_observed
from public.character_language_observation
group by character_id, locale;

revoke all on public.character_language_tally from anon, authenticated;
grant select on public.character_language_tally to authenticated;
grant select on public.character_language_tally to service_role;

-- Record that the sender of a mail in the caller's own copy wrote it in
-- p_locale. Invoker rights: the mail lookup and the insert both run under the
-- caller's RLS. Answers what it recorded; recorded = false when this observer
-- already recorded that locale for that character on that day. A mail not in
-- the caller's copy is P0002.
create or replace function public.character_language_observe(p_mail_id bigint, p_locale text)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public, pg_temp
as $$
declare
  v_character_id bigint;
  v_observed_on date;
  v_count integer;
begin
  select m.from_id, (m.sent_at at time zone 'utc')::date
    into v_character_id, v_observed_on
  from public.character_mail m
  where m.mail_id = p_mail_id
  limit 1;
  if v_character_id is null then
    raise exception 'mail % is not in your mail copy', p_mail_id using errcode = 'P0002';
  end if;

  insert into public.character_language_observation (character_id, locale, observed_on)
  values (v_character_id, p_locale, v_observed_on)
  on conflict (user_id, character_id, locale, observed_on) do nothing;
  get diagnostics v_count = row_count;

  return jsonb_build_object(
    'character_id', v_character_id,
    'locale', p_locale,
    'observed_on', v_observed_on,
    'recorded', v_count > 0
  );
end;
$$;

revoke execute on function public.character_language_observe(bigint, text) from public, anon;
grant execute on function public.character_language_observe(bigint, text) to authenticated, service_role;

-- ── mercenary_den_enemy_intel ────────────────────────────────────────────────────
-- Hand-submitted intel on enemy-owned Mercenary Dens seen reinforced. ESI has no
-- feed for another corp's dens, so this is a shared corkboard: any authenticated
-- user can post a sighting (system/planet, the enemy owner, and when its
-- reinforcement timer ends), mirroring the hand-maintained intel in data.ts but
-- user-editable at runtime instead of requiring a code change. Rendered as its
-- own table below the Temperate planets table on /mercenary-dens, not merged
-- into it, since an enemy den can be on any planet, not just the tracked
-- temperate ones. Visibility (below) follows real dens exactly — the same
-- character_mercenary_den_share rows, so a user's sightings reach whoever their
-- dens do — rather than being a separate opt-in.
create table public.mercenary_den_enemy_intel (
  id bigint generated always as identity primary key,
  system text not null,
  planet text not null,
  owner text,
  alliance text,
  reinforcement_end timestamptz,
  notes text,
  reported_by text not null,
  -- The reporting character. Ownership hangs off this rather than off
  -- created_by, so the same character_directory join that gates real dens can
  -- gate intel: an auth.users id can't be resolved to a corporation or alliance
  -- by an invoker-rights policy (that needs public.registration, which RLS hides
  -- from everyone but its owner), which is what used to force a definer bridge.
  reporter_id uuid references public.registration(id) on delete set null,
  -- Audit metadata, and the ownership fallback for rows orphaned when a
  -- character is unlinked (reporter_id nulled): those stay visible and deletable
  -- to their submitter, and invisible to everyone else.
  created_by uuid not null references auth.users(id) on delete cascade default auth.uid(),
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index mercenary_den_enemy_intel_reinforcement_end_idx
  on public.mercenary_den_enemy_intel (reinforcement_end);
create index mercenary_den_enemy_intel_reporter_id_idx
  on public.mercenary_den_enemy_intel (reporter_id);

alter table public.mercenary_den_enemy_intel enable row level security;

-- A submitter always sees their own reports, shared or not.
create policy "Users read own enemy den intel"
  on public.mercenary_den_enemy_intel
  for select
  to authenticated
  using (
    reporter_id in (select id from public.registration where user_id = (select auth.uid()))
    or (reporter_id is null and created_by = (select auth.uid()))
  );

-- Corp/alliance mates read another user's reports exactly when that reporter's
-- own dens are visible to them — the same helper, audience and opt-out that gate
-- real dens. Additive/permissive: OR'd with "Users read own enemy den intel".
create policy "Alliance members read shared enemy den intel"
  on public.mercenary_den_enemy_intel
  for select
  to authenticated
  using (public.mercenary_den_shared_with_caller(reporter_id));

-- A user can only post (and later remove) intel attributed to one of their own
-- characters. created_by is still pinned to the caller so the orphan fallback
-- above can't be forged.
create policy "Authenticated insert own enemy den intel"
  on public.mercenary_den_enemy_intel
  for insert
  to authenticated
  with check (
    created_by = (select auth.uid())
    and reporter_id in (select id from public.registration where user_id = (select auth.uid()))
  );

create policy "Authenticated delete own enemy den intel"
  on public.mercenary_den_enemy_intel
  for delete
  to authenticated
  using (
    reporter_id in (select id from public.registration where user_id = (select auth.uid()))
    or (reporter_id is null and created_by = (select auth.uid()))
  );

-- Removal is a soft delete (stamping deleted_at), so the submitter needs update
-- on their own rows.
create policy "Authenticated soft-delete own enemy den intel"
  on public.mercenary_den_enemy_intel
  for update
  to authenticated
  using (
    reporter_id in (select id from public.registration where user_id = (select auth.uid()))
    or (reporter_id is null and created_by = (select auth.uid()))
  )
  with check (
    reporter_id in (select id from public.registration where user_id = (select auth.uid()))
    or (reporter_id is null and created_by = (select auth.uid()))
  );

grant select, insert, update, delete on public.mercenary_den_enemy_intel to authenticated;
grant all                    on public.mercenary_den_enemy_intel to service_role;

-- ── character_asset_share ─────────────────────────────────────────────────
-- Sharing layer Revision 3, phase 1 (docs/sharing-layer/01-asset-share-table.md).
-- One row per shared asset (ship/container/any item), with the audience ON the
-- row: corporation_ids / alliance_ids (membership, matched by the caller's
-- affiliations), secret (link-token mode — the URL token is an HMAC signature
-- keyed by this secret plus the env-only TOKEN_SALT, src/shareToken.ts), and
-- the fully-public state secret-null + both lists empty: a public share is
-- represented as a share that names no one. The share covers the item and,
-- recursively, everything inside it (the widening policy is phase 2).
create table public.character_asset_share (
  id uuid primary key default gen_random_uuid(),
  -- Grantor: the registration owning the shared item. Per-character, never
  -- user_id (the alt-privacy invariant; see docs/sharing-layer/design.md).
  registration_id uuid not null references public.registration(id) on delete cascade,
  -- Subject: the shared item (a ship, container, or any asset). The share
  -- covers this item and, recursively, everything inside it (phase 2).
  item_id bigint not null,
  corporation_ids bigint[] not null default '{}',
  alliance_ids bigint[] not null default '{}',
  secret text,
  created_at timestamptz not null default now(),
  -- Show the grantor account's main character as the owner, not the
  -- character holding the item (an alt that sits in the ship). The pages and
  -- the share card then send nothing that leads to the holder: not their
  -- name or portrait, not their registration uuid (character_directory maps
  -- it to the character), not an item name carrying theirs
  -- (src/app/ship/[itemId]/presentedOwner.ts). The asset rows themselves still
  -- carry the holder's registration_id, so a signed-in recipient reading the
  -- data API directly can still find the holder.
  show_as_main boolean not null default false,
  -- Cloak the location: the pages say "Location cloaked" where they would say
  -- where the item sits, and leave out the ships and containers above it,
  -- even where another share (a place share) would show them. The memory
  -- panel is hidden too, since free text can name a place
  -- (src/app/asset/shareFlags.ts). For an item share the data layer already
  -- returns no place (character_asset_location is owner-only), so this is a
  -- promise the pages keep, enforced in the app like show_as_main.
  cloak_location boolean not null default false,
  unique (registration_id, item_id)
);
create index character_asset_share_item_id_idx on public.character_asset_share (item_id);

alter table public.character_asset_share enable row level security;

-- Whether a share row's audience covers the caller. Invoker rights, like every
-- helper in this layer: my_corporation_ids()/my_alliance_ids() resolve the
-- CALLER's affiliations (empty for anon, whose registration read returns
-- nothing — so anon falls through to the public clause only).
--
-- Deliberately does NOT match a row whose only grant is a secret: RLS cannot
-- see a URL token, so to RLS a link-only share is invisible to everyone but
-- its owner. The signed-link path is resolved at the app layer (phase 3).
create or replace function public.asset_share_matches_caller(
  corporation_ids bigint[], alliance_ids bigint[], secret text
)
returns boolean
language sql
stable
as $$
  select public.share_audience_matches(corporation_ids, alliance_ids, secret);
$$;

grant execute on function public.asset_share_matches_caller(bigint[], bigint[], text) to anon, authenticated;

-- Owner policies mirror character_mercenary_den_share, PLUS update: audience
-- arrays are edited in place on the one row per item, rather than by
-- adding/removing per-audience rows. with check repeats the predicate so a row
-- can't be re-pointed at someone else's registration.
create policy "Users read own asset shares"
  on public.character_asset_share
  for select
  to authenticated
  using (
    registration_id in (select id from public.registration where user_id = (select auth.uid()))
  );

create policy "Users create own asset shares"
  on public.character_asset_share
  for insert
  to authenticated
  with check (
    registration_id in (select id from public.registration where user_id = (select auth.uid()))
  );

create policy "Users update own asset shares"
  on public.character_asset_share
  for update
  to authenticated
  using (
    registration_id in (select id from public.registration where user_id = (select auth.uid()))
  )
  with check (
    registration_id in (select id from public.registration where user_id = (select auth.uid()))
  );

create policy "Users remove own asset shares"
  on public.character_asset_share
  for delete
  to authenticated
  using (
    registration_id in (select id from public.registration where user_id = (select auth.uid()))
  );

-- The audience-read policy is LOAD-BEARING (same reasoning as the den share):
-- phase 2's visibility check runs as the querying user, so it can only match
-- share rows this policy exposes to them. `to anon` because a fully-public
-- share is visible to signed-out viewers. RLS is row-level, so a matched
-- audience member can read the whole row including `secret` — harmless by
-- design: a URL token is an HMAC over the share id keyed by secret AND the
-- env-only TOKEN_SALT, so a leaked secret (like a leaked DB dump) still can't
-- mint a valid link.
create policy "Audience reads asset shares aimed at them"
  on public.character_asset_share
  for select
  to anon, authenticated
  using (public.asset_share_matches_caller(corporation_ids, alliance_ids, secret));

grant select                         on public.character_asset_share to anon;
grant select, insert, update, delete on public.character_asset_share to authenticated;
grant all                            on public.character_asset_share to service_role;

-- THE ONE SANCTIONED SECURITY DEFINER. An invoker-rights helper selecting from
-- the table it is a policy on re-enters that policy and Postgres aborts with
-- "infinite recursion detected in policy" — the unresolved warning design.md
-- Stage E flagged. asset_share_covers() breaks the cycle as the single
-- exception to the no-definer invariant, and the exception is safe because it:
--   * returns a single boolean — it can never leak row data;
--   * reads only parentage columns (item_id, location_id) plus the share
--     table, matching audiences through asset_share_matches_caller(), whose
--     my_*_ids() calls still resolve auth.uid() to the CALLER inside a definer
--     context — so it grants exactly what the audience rules say;
--   * pins search_path and is revoked from public.
--
-- Shape: seeded from the share table, not from the candidate row. The caller-
-- matching shares BY THIS GRANTOR are collected first (the registration
-- parameter is what makes "no shares" the instant common case — a share can
-- only ever cover its grantor's own items, so rows of an unshared hangar
-- short-circuit on one indexed probe); only when any exist does the walk climb
-- from the item toward the root, one best-known-parent lateral step at a time
-- (the same bridge-snapshot-gaps ordering character_asset_location_summary()
-- uses), depth-capped at 16 to match asset_ancestors().
create or replace function public.asset_share_covers(item bigint, registration uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  with recursive
    matching_shares as (
      select s.item_id
      from character_asset_share s
      where s.registration_id in (
              select r.id
              from public.registration r
              where r.user_id = (
                select o.user_id from public.registration o where o.id = asset_share_covers.registration
              )
            )
        and asset_share_matches_caller(s.corporation_ids, s.alliance_ids, s.secret)
    ),
    walk (node, depth) as (
      select asset_share_covers.item, 0
      union all
      select parent.location_id, w.depth + 1
      from walk w
      cross join lateral (
        -- A root has no parent link, so its step is to its place: a place
        -- share (docs/sharing-layer/15-place-share.md) names that, and the
        -- walk ends on it. Pinned to the grantor so the place reached is
        -- always the grantor's own.
        select coalesce(o.location_id, l.location_id) as location_id
        from character_asset_version o
        left join character_asset_location l
          on l.asset_id = o.id
         and l.registration_id = asset_share_covers.registration
        where o.item_id = w.node
        order by o.is_current desc, o.valid_until desc
        limit 1
      ) parent
      where w.depth < 16
        and parent.location_id is not null
        and exists (select 1 from matching_shares)
    )
  select exists (
    select 1
    from walk w
    join matching_shares m on m.item_id = w.node
  );
$$;

revoke execute on function public.asset_share_covers(bigint, uuid) from public;
grant execute on function public.asset_share_covers(bigint, uuid) to anon, authenticated;
-- Costed high so the policy below never evaluates it before its gate.
alter function public.asset_share_covers(bigint, uuid) cost 10000;

-- The gate in front of it. The widening policy calls asset_share_covers() for
-- every row the owner policy rejects — every OTHER owner's row at the place
-- being listed, or at all for the hangar-wide summary — and when that no-share
-- short circuit became an account-wide lookup (migration 20261014174504) the
-- sum of those calls took every asset read past authenticated's 8 s
-- statement_timeout. So the policy rejects before calling: this answers once
-- per query (argument-free, stable, definer — the corp_shared_item_ids()
-- shape, one hashed subplan) with every registration, anchor or account
-- sibling, that has any share aimed at the caller; rows of every other
-- account never reach the function. `registration` is RLS-hidden from a
-- recipient, hence the definer.
create or replace function public.asset_sharing_registration_ids()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select distinct sibling.id
  from character_asset_share s
  join public.registration anchor on anchor.id = s.registration_id
  join public.registration sibling on sibling.user_id = anchor.user_id
  where share_audience_matches(s.corporation_ids, s.alliance_ids, s.secret);
$$;

revoke execute on function public.asset_sharing_registration_ids() from public;
grant execute on function public.asset_sharing_registration_ids() to anon, authenticated;

-- The widening policy. is_current keeps SCD-2 history closed: a share opens
-- the CURRENT view only — the same rows character_asset shows the owner.
-- Permissive, so it ORs with "Users read own assets". `to anon` so a
-- fully-public share is readable signed-out. The membership test comes
-- first on purpose: a SQL AND evaluates in written order.
create policy "Audience reads shared assets"
  on public.character_asset_version
  for select
  to anon, authenticated
  using (
    is_current
    and registration_id in (select public.asset_sharing_registration_ids())
    and public.asset_share_covers(item_id, registration_id)
  );

-- A place share (docs/sharing-layer/15-place-share.md) names a station,
-- structure or system rather than an item, and covers the grantor's roots
-- there; this lets a recipient read the place of exactly those roots, the
-- one the grantor chose to name, so "the items at this station" is a plain
-- location_id filter for them too. Uncorrelated on purpose: the planner makes
-- `(owner, place) in (…)` one hashed subplan per query, so an owner reading
-- their own hangar pays for one small scan of the share table rather than a
-- probe per row. The share table's policies never read this table, so
-- nothing recurses. It opens the place row of a covered root's closed
-- versions too; the views join it only to version rows the recipient can
-- read, which are current-only.
-- Account-wide place shares (docs/sharing-layer/15-place-share.md): a share row
-- covers every registration of its anchor's account, and `registration` is
-- hidden from a recipient, so the expansion is a definer function.
create or replace function public.shared_place_pairs()
returns table (registration_id uuid, location_id bigint)
language sql
stable
security definer
set search_path = public
as $$
  select sibling.id, s.item_id
  from character_asset_share s
  join public.registration anchor on anchor.id = s.registration_id
  join public.registration sibling on sibling.user_id = anchor.user_id
  where share_audience_matches(s.corporation_ids, s.alliance_ids, s.secret);
$$;

revoke execute on function public.shared_place_pairs() from public;
grant execute on function public.shared_place_pairs() to anon, authenticated;

create policy "Audience reads places a share names"
  on public.character_asset_location
  for select
  to anon, authenticated
  using (
    (registration_id, location_id) in (select p.registration_id, p.location_id from public.shared_place_pairs() p)
  );

-- anon had no select on the asset table/view before; RLS still scopes anon to
-- rows a public share covers (the owner policy never matches a null uid).
grant select on public.character_asset_version   to anon;

-- Whether a corp share's author still sits in the grantor corporation, from
-- the world-readable character_directory (registration is RLS-hidden from an
-- audience). A null author is never active. Invoker rights.
create or replace function public.corp_share_author_active(corporation_id bigint, created_by uuid)
returns boolean
language sql
stable
set search_path = public
as $$
  select exists (
    select 1
    from public.character_directory d
    where d.registration_id = corp_share_author_active.created_by
      and d.corporation_id = corp_share_author_active.corporation_id
  );
$$;

grant execute on function public.corp_share_author_active(bigint, uuid) to anon, authenticated;

-- ── corp_asset_share ───────────────────────────────────────────────────────
-- Sharing layer phase 14, PR 2 (docs/sharing-layer/14-corp-asset-share.md). The
-- twin of character_asset_share for a CORPORATION's hangar: one row per shared
-- item, the same Revision 3 audience columns (corporation_ids / alliance_ids /
-- secret, fully public = the row naming no one), covering the item and
-- recursively everything inside it (the widening policy is PR 3).
--
-- The one difference the subject forces is the grantor: the corporation, not a
-- registration. Any member may change or stop it. It is made ON BEHALF OF the
-- member in created_by, and stops matching once that character leaves the
-- corporation (corp_share_author_active(), migration
-- 20261014203448_corp_share_author_gate.sql); a member still in it revives the
-- share by saving it, which stamps them as the new created_by.
-- There is no show_as_main: the owner shown IS the corporation, which has
-- nothing to hide behind.
create table public.corp_asset_share (
  id uuid primary key default gen_random_uuid(),
  -- Grantor: the corporation holding the shared item.
  corporation_id bigint not null,
  -- The member the share is made on behalf of: whoever last wrote the row (the
  -- insert and update policies force one of the caller's own registrations in
  -- the corporation). Nullable and `on delete set null` — an unlinked
  -- character leaves the row in place but inactive, until a member saves it.
  -- Deliberately a registration and never a user_id, so it stays unreadable
  -- outside the owning account.
  created_by uuid references public.registration(id) on delete set null,
  -- Subject: the shared item (an office, container, ship, any corp asset).
  item_id bigint not null,
  corporation_ids bigint[] not null default '{}',
  alliance_ids bigint[] not null default '{}',
  secret text,
  created_at timestamptz not null default now(),
  unique (corporation_id, item_id)
);
create index corp_asset_share_item_id_idx on public.corp_asset_share (item_id);

alter table public.corp_asset_share enable row level security;

-- Owner-side policies. The grant predicate is the read predicate the corp
-- hangar already carries (`corporation_id in my_corporation_ids()`): whoever
-- can see the item can share it, edit the share, or stop it. If that ever
-- needs tightening to Directors, corp_job_access (job = 'corp-assets') is the
-- ready-made proof to swap in and nothing else changes. with check repeats the
-- predicate so a row can't be re-pointed at another corporation.
create policy "Members read own corp asset shares"
  on public.corp_asset_share
  for select
  to authenticated
  using (corporation_id in (select public.my_corporation_ids()));

-- Every write pins created_by to one of the caller's own characters in the
-- grantor corporation, so the share is made on the writer's behalf — editing a
-- corpmate's share takes it over.
create policy "Members create own corp asset shares"
  on public.corp_asset_share
  for insert
  to authenticated
  with check (
    corporation_id in (select public.my_corporation_ids())
    and created_by in (
      select r.id from public.registration r
      where r.user_id = (select auth.uid()) and r.corporation_id = corp_asset_share.corporation_id
    )
  );

create policy "Members update own corp asset shares"
  on public.corp_asset_share
  for update
  to authenticated
  using (corporation_id in (select public.my_corporation_ids()))
  with check (
    corporation_id in (select public.my_corporation_ids())
    and created_by in (
      select r.id from public.registration r
      where r.user_id = (select auth.uid()) and r.corporation_id = corp_asset_share.corporation_id
    )
  );

create policy "Members remove own corp asset shares"
  on public.corp_asset_share
  for delete
  to authenticated
  using (corporation_id in (select public.my_corporation_ids()));

-- The audience-read policy is LOAD-BEARING, exactly as on
-- character_asset_share: PR 3's visibility check runs as the querying user, so
-- it can only match share rows this policy exposes to them. `to anon` because a
-- fully-public share is visible signed-out. A share whose author has left the
-- corporation is visible to no audience.
create policy "Audience reads corp asset shares aimed at them"
  on public.corp_asset_share
  for select
  to anon, authenticated
  using (
    public.share_audience_matches(corporation_ids, alliance_ids, secret)
    and public.corp_share_author_active(corporation_id, created_by)
  );

grant select                         on public.corp_asset_share to anon;
grant select, insert, update, delete on public.corp_asset_share to authenticated;
grant all                            on public.corp_asset_share to service_role;

-- ── link ───────────────────────────────────────────────────────────────────
-- Sharing layer Revision 3, phase 7 (docs/sharing-layer/07-link.md). A Link is
-- a saved GraphQL query that runs under the CREATOR's security context when a
-- viewer opens it — the viewer receives results, never access. Shared with the
-- standard Revision 3 audience row (corporation_ids / alliance_ids / secret;
-- fully public = the row that names no one), and user_id-keyed rather than
-- registration-keyed because a Link spans all the creator's registrations the
-- way their GraphQL context does.
--
-- The audience-read policy exposes the row — including the query text — to the
-- audience: discovery is the point, and the query IS what they may run. The
-- secret rides along like on every share table; harmless by design, since a
-- URL token is an HMAC keyed by secret AND the env-only TOKEN_SALT.
create table public.link (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  query text not null,
  variables jsonb not null default '{}',
  -- Unlike the sibling share tables, the link row IS the share row — so the
  -- Revision 3 "empty audience = public" reading would make a freshly created
  -- link public by default. `enabled` keeps "not shared yet" (the no-row state
  -- the other tables get for free) distinct from "shared with everyone".
  enabled boolean not null default false,
  corporation_ids bigint[] not null default '{}',
  alliance_ids bigint[] not null default '{}',
  secret text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index link_user_id_idx on public.link (user_id);

alter table public.link enable row level security;

-- Owner manages their links outright (the shared_asset_token FOR ALL shape —
-- the owner is a user, not a registration, so the predicate is direct).
create policy "Users manage own links"
  on public.link
  for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Audience discovery, the load-bearing array/anon policy every Revision 3
-- share table carries. Link-only links match no one under RLS — the signed
-- ?share= link is resolved at the app layer.
create policy "Audience reads links aimed at them"
  on public.link
  for select
  to anon, authenticated
  using (enabled and public.share_audience_matches(corporation_ids, alliance_ids, secret));

grant select                         on public.link to anon;
grant select, insert, update, delete on public.link to authenticated;
grant all                            on public.link to service_role;

-- ── bpo_share ──────────────────────────────────────────────────────────────
-- The audience for one account's blueprint-original showcase, the public page
-- at /bpos/[main-character-name]. Standard Revision 3 audience row
-- (corporation_ids / alliance_ids / secret; fully public = the row that names
-- no one), and user_id-keyed rather than registration-keyed for the same reason
-- `link` is: the subject is "every original this account owns", pooled across
-- every character on it.
--
-- That pooling is a deliberate exception to the per-character grantor rule the
-- asset and fitting shares keep (docs/sharing-layer/design.md's alt-privacy
-- invariant). It is owner-initiated and opt-in — no row means not shared, the
-- page 404s, and nothing about the account's alts is correlated for anyone.
-- Showing the collection whole is the entire point of the page.
create table public.bpo_share (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  corporation_ids bigint[] not null default '{}',
  alliance_ids bigint[] not null default '{}',
  secret text,
  created_at timestamptz not null default now()
);

alter table public.bpo_share enable row level security;

-- Owner manages their own row outright (the `link` shape — the owner is a user,
-- so the predicate is direct rather than a registration subquery).
create policy "Users manage own bpo share"
  on public.bpo_share
  for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Audience discovery, the load-bearing array policy every Revision 3 share
-- table carries: the page asks this table, as the viewer, whether a share is
-- aimed at them. Link-only rows match nobody here (RLS cannot see a URL token;
-- signed links resolve at the app layer), and neither does the fully-public row
-- for a signed-out visitor -- the page clears that case through the service
-- role rather than leaning on an anon evaluation of my_corporation_ids().
create policy "Audience reads bpo shares aimed at them"
  on public.bpo_share
  for select
  to anon, authenticated
  using (public.share_audience_matches(corporation_ids, alliance_ids, secret));

grant select                         on public.bpo_share to anon;
grant select, insert, update, delete on public.bpo_share to authenticated;
grant all                            on public.bpo_share to service_role;

-- ── corp_bpo_share ────────────────────────────────────────────────────────
-- The audience for one CORPORATION's blueprint-original showcase, the page at
-- /bpos/[corporation-name]. Blueprints deposited into a corp hangar belong to
-- the corporation, so they land in corp_blueprint and never appear on the
-- account-scoped showcase; this is that collection's share row.
--
-- Standard Revision 3 audience shape, keyed one row per corporation the way
-- bpo_share is keyed one row per account.
--
-- WHO MAY MANAGE IT. Any account with a character in the corporation — exactly
-- the set that can already read corp_blueprint for it, so nobody can share data
-- they cannot themselves see. In-game roles are not tracked anywhere in this
-- deployment (a Director token proves a scope was granted, not that the holder
-- is a Director), and gating on the token holder would break the common case of
-- an alt carrying the scope while the main runs the page.
create table public.corp_bpo_share (
  id uuid primary key default gen_random_uuid(),
  corporation_id bigint not null unique,
  corporation_ids bigint[] not null default '{}',
  alliance_ids bigint[] not null default '{}',
  secret text,
  -- Audit only: who first published it. Never read for authorization — a member
  -- who leaves must not keep control, and one who joins must not be locked out.
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

alter table public.corp_bpo_share enable row level security;

-- Members of the corporation manage its row. The subquery is the same
-- membership test corp_blueprint_over_time's own read policy uses.
create policy "Members manage corp bpo share"
  on public.corp_bpo_share
  for all
  to authenticated
  using (
    corporation_id in (
      select corporation_id from public.registration
      where user_id = (select auth.uid()) and corporation_id is not null
    )
  )
  with check (
    corporation_id in (
      select corporation_id from public.registration
      where user_id = (select auth.uid()) and corporation_id is not null
    )
  );

-- Audience discovery, the load-bearing array policy every Revision 3 share
-- table carries (see bpo_share above for why the fully-public case is settled
-- app-side through the service role rather than by an anon evaluation here).
create policy "Audience reads corp bpo shares aimed at them"
  on public.corp_bpo_share
  for select
  to anon, authenticated
  using (public.share_audience_matches(corporation_ids, alliance_ids, secret));

grant select                         on public.corp_bpo_share to anon;
grant select, insert, update, delete on public.corp_bpo_share to authenticated;
grant all                            on public.corp_bpo_share to service_role;

-- ── corpse_share ───────────────────────────────────────────────────────────
-- The audience for one account's frozen-corpse collection, the page at
-- /corpses/[main-character-id]. Standard Revision 3 audience row
-- (corporation_ids / alliance_ids / secret; fully public = the row that names
-- no one), user_id-keyed exactly like `bpo_share`: the subject is every corpse
-- the account holds, pooled across its characters.
--
-- The page is addressed by the account's MAIN character id and nothing else.
-- That is load-bearing, not cosmetic: resolving an ALT's id to the account
-- would hand an anonymous visitor the main's name, and two ids rendering one
-- page would prove a shared owner — the correlation character_directory
-- carries no user_id to prevent.
--
-- Pooling the collection across an account's characters is the same deliberate
-- exception to the per-character grantor rule that bpo_share makes, and safe
-- for the same reason: owner-initiated and opt-in, no row means not shared,
-- the page 404s, and nothing is correlated until the owner asks.
create table public.corpse_share (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  corporation_ids bigint[] not null default '{}',
  alliance_ids bigint[] not null default '{}',
  secret text,
  created_at timestamptz not null default now()
);

alter table public.corpse_share enable row level security;

-- Owner manages their own row outright (the `bpo_share`/`link` shape — the
-- owner is a user, so the predicate is direct rather than a registration
-- subquery).
create policy "Users manage own corpse share"
  on public.corpse_share
  for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Audience discovery, the load-bearing array policy every Revision 3 share
-- table carries: the page asks this table, as the viewer, whether a share is
-- aimed at them. Link-only rows match nobody here (RLS cannot see a URL token;
-- signed links resolve at the app layer), and neither does the fully-public row
-- for a signed-out visitor -- the page clears that case through the service
-- role rather than leaning on an anon evaluation of my_corporation_ids().
create policy "Audience reads corpse shares aimed at them"
  on public.corpse_share
  for select
  to anon, authenticated
  using (public.share_audience_matches(corporation_ids, alliance_ids, secret));

grant select                         on public.corpse_share to anon;
grant select, insert, update, delete on public.corpse_share to authenticated;
grant all                            on public.corpse_share to service_role;

-- ── character_clone_state ──────────────────────────────────────────────────
-- Character-level fields from ESI /characters/{id}/clones/, written by the
-- character-clones job alongside the per-clone SCD rows: when the last clone
-- jump happened and when the home station was last changed. Live current-state
-- data, like character_location. "Next jump available" is derived as
-- last_clone_jump_date + 24h (conservative; Infomorph Synchronizing shortens
-- it, but reading the skill would need the esi-skills.read_skills.v1 scope).
create table public.character_clone_state (
  registration_id uuid primary key references public.registration(id) on delete cascade,
  last_clone_jump_date timestamptz,
  last_station_change_date timestamptz,
  recorded_at timestamptz not null default now()
);

alter table public.character_clone_state enable row level security;
create policy "Users read own clone state"
  on public.character_clone_state
  for select
  to authenticated
  using (
    registration_id in (
      select id from public.registration where user_id = (select auth.uid())
    )
  );

grant select on public.character_clone_state to authenticated;
grant all    on public.character_clone_state to service_role;

-- ── corp_job_access ───────────────────────────────────────────────────────
-- Observed capability, not a stated role. Every corp ESI endpoint needs an
-- in-game role on top of the OAuth scope (corp-structures wants Station
-- Manager, corp-assets wants Director, the wallet endpoints want Accountant),
-- and forEachCorporation (src/jobs/lib.js) already classifies the role-denial
-- 403 in order to write heartbeat.skipped_reason — it just discarded the fact
-- afterwards. This table keeps it, which is what lets the fuel policy below
-- gate on "is a director" without a new ESI scope.
--
-- Keyed on the job tag rather than a role name on purpose: we never learn which
-- role a character holds, only which endpoint it was able to pull. Reading
-- roles properly would need esi-characters.read_corporation_roles.v1 and a
-- re-auth of every already-linked character; if that's ever added it can fill
-- this same table and no policy has to change.
--
-- Defined before corp_structure_status because a policy expression is parsed
-- and validated at creation time (same reason my_alliance_ids() sits above the
-- sharing policies).
create table public.corp_job_access (
  registration_id uuid   not null references public.registration (id) on delete cascade,
  corporation_id  bigint not null,
  -- The extract tag that proved it, e.g. 'corp-structures'.
  job  text not null,
  observed_at timestamptz not null default now(),
  primary key (registration_id, corporation_id, job)
);
create index corp_job_access_corporation_id_idx on public.corp_job_access (corporation_id, job);

alter table public.corp_job_access enable row level security;
-- Users see their own characters' grants; that's all /jobs and the fuel policy
-- need. Written only by the extract jobs, under the service role.
create policy "Users read own corp job access"
  on public.corp_job_access
  for select
  to authenticated
  using (
    registration_id in (
      select id from public.registration where user_id = (select auth.uid())
    )
  );

grant select on public.corp_job_access to authenticated;
grant all    on public.corp_job_access to service_role;

-- ── structure_tenant ──────────────────────────────────────────────────────
-- Who holds an open industry job at which player structure
-- (docs/sharing-layer/12-structure-share.md). The fact behind the "people
-- with jobs here" share audience, recorded by the two industry-job extracts
-- (src/jobs/structureTenancy.js) the way corp_job_access above records
-- observed director capability, so that a share policy can ask "is the caller
-- a tenant of this structure" without reading the job tables — a policy on a
-- job table that reads that same table recurses, which is the trap the asset
-- share needed its one SECURITY DEFINER to escape. Read by
-- my_tenant_structure_ids() below, behind the tenant policies on both
-- industry-job tables (phase 13, shipped without an opt-in: sharing a
-- structure is the grant); the structure share (phase 12) will read it too.

create table public.structure_tenant (
  -- Exactly one owner key: a personal job's registration, or the corporation a
  -- corp-installed job was run for (the Characters tab attributes corp jobs
  -- the same way).
  registration_id uuid references public.registration (id) on delete cascade,
  corporation_id  bigint,
  structure_id    bigint not null,
  -- Jobs at this structure that are active, paused or ready (finished, not
  -- delivered). Zero once none remain: the row is kept so a returning tenant
  -- is an update, and last_job_seen_at still says when they were last here.
  open_jobs        integer not null default 0,
  last_job_seen_at timestamptz not null default now(),
  -- Folds the two owner keys into one non-null discriminator (the
  -- heartbeat.owner_key trick), so one primary key covers both owner kinds
  -- and the extract's upsert has a conflict target.
  owner_key text generated always as (coalesce(registration_id::text, 'corp:' || corporation_id::text)) stored,
  check ((registration_id is null) <> (corporation_id is null)),
  check (open_jobs >= 0),
  primary key (owner_key, structure_id)
);
-- "Who is a tenant here": by structure, newest sighting first, since
-- is_tenant_of() asks about the last 30 days.
create index structure_tenant_structure_id_idx on public.structure_tenant (structure_id, last_job_seen_at desc);
create index structure_tenant_registration_id_idx on public.structure_tenant (registration_id);
create index structure_tenant_corporation_id_idx on public.structure_tenant (corporation_id);

alter table public.structure_tenant enable row level security;
-- Own rows only: a character's through its registration, a corporation's
-- through membership. Nobody can list who else builds at a structure; the
-- predicate below answers only yes or no about the caller.
create policy "Users read own structure tenancy"
  on public.structure_tenant
  for select
  to authenticated
  using (
    registration_id in (
      select id from public.registration where user_id = (select auth.uid())
    )
    or corporation_id in (select public.my_corporation_ids())
  );

grant select on public.structure_tenant to authenticated;
grant all    on public.structure_tenant to service_role;

-- Has the caller had a job at this structure in the last 30 days, personally
-- or through a corporation of theirs? last_job_seen_at is stamped with the run
-- clock on every extract run that saw an open job there, so it is "the last
-- time this owner had something running or undelivered here"; the window,
-- rather than open_jobs, is the test so that tenancy outlives the last
-- delivery by a month and a row whose extract stopped reporting ages out.
-- Invoker rights: it reads only the caller's own rows, which is all the
-- policy above shows anyway. Safe to call from a policy on any table but
-- structure_tenant itself.
create or replace function public.is_tenant_of(structure bigint)
returns boolean
language sql
stable
set search_path = public
as $$
  select exists (
    select 1
    from public.structure_tenant t
    where t.structure_id = structure
      and t.last_job_seen_at >= now() - interval '30 days'
      and (
        t.registration_id in (
          select id from public.registration where user_id = (select auth.uid())
        )
        or t.corporation_id in (select public.my_corporation_ids())
      )
  );
$$;

grant execute on function public.is_tenant_of(bigint) to authenticated, service_role;

-- Every player structure at which the caller has had a job in the last 30
-- days, personally or through a corporation — is_tenant_of() as a set, for the two
-- policies below: the /structure page drains every current job the caller may
-- see, and an uncorrelated subquery hashes once where a per-row EXISTS would
-- probe structure_tenant for each of thousands of rows. Invoker rights, over
-- rows the caller's own structure_tenant policy already shows.
create or replace function public.my_tenant_structure_ids()
returns setof bigint
language sql
stable
set search_path = public
as $$
  select t.structure_id
  from public.structure_tenant t
  where t.last_job_seen_at >= now() - interval '30 days'
    and (
      t.registration_id in (
        select id from public.registration where user_id = (select auth.uid())
      )
      or t.corporation_id in (select public.my_corporation_ids())
    );
$$;

grant execute on function public.my_tenant_structure_ids() to authenticated, service_role;

-- ── structure_measure_day ─────────────────────────────────────────────────
-- One row per (structure, owner, UTC day). A registration's row carries its
-- personal jobs' tax charges and the EIV of every job its character installed,
-- personally or as a corporation; a corporation's row carries the corp's jobs'
-- outgoing charges, and — as the owner of a WALLET — the industry tax received
-- into it. structure_id 0 is "the entry named no job we hold": revenue that
-- could not be tied to a structure, and outgoing tax for a job this
-- corporation's extract never listed.
create table public.structure_measure_day (
  structure_id    bigint not null,
  -- Exactly one owner key (structure_tenant's shape).
  registration_id uuid references public.registration (id) on delete cascade,
  corporation_id  bigint,
  utc_day         date not null,
  -- Jobs this owner holds that were installed here that day, any activity.
  jobs            integer not null default 0,
  -- Corporation rows only: industry_job_tax received into this corporation's
  -- wallet for jobs run here, dated by the journal entry. revenue_by_payer is
  -- { "<first_party_id>": isk } so the index page can still break unaccounted
  -- revenue down by who paid without reading the journal.
  revenue              numeric(20, 2) not null default 0,
  revenue_by_payer     jsonb not null default '{}',
  -- Facility tax this owner's jobs were charged, once per job: the outgoing
  -- entry in the corporation's wallet for a corp-installed job, else the
  -- receipt in the landlord's wallet for a personal job (a character's wallet
  -- has no journal here, so the receipt is its only record).
  -- tax_paid_by_landlord is { "<corporation_id>": isk }, the "taxes paid
  -- elsewhere" breakdown for rows at structures the page does not list.
  tax_paid             numeric(20, 2) not null default 0,
  tax_paid_by_landlord jsonb not null default '{}',
  -- The cost-avoidance basis: facility tax charged on a job of this owner's,
  -- with how many jobs it covers. Counted toward avoidance only where the
  -- reader's own corporations own the structure — that is the one test the
  -- rollup cannot make, so the page applies it.
  own_job_tax          numeric(20, 2) not null default 0,
  own_job_tax_jobs     integer not null default 0,
  -- Registration rows only: Your Total EIV — the ME0 bill of each
  -- manufacturing/reaction job this registration's character installed, priced
  -- at CCP's adjusted prices as they stood when the row was computed.
  eiv             double precision not null default 0,
  eiv_jobs        integer not null default 0,
  -- The recovered facility tax (src/app/structure/eiv.ts) over the subset of
  -- those jobs the journal did not bill: cost − index fee − SCC. Stored
  -- unconditionally; the page suppresses it where a journal of the reader's
  -- covers the structure's owner, since the exact row wins there.
  recovered_tax   double precision not null default 0,
  recovered_eiv   double precision not null default 0,
  recovered_jobs  integer not null default 0,
  -- Jobs that would have counted but lacked a bill, a price or an index.
  unpriced_jobs   integer not null default 0,
  computed_at     timestamptz not null default now(),
  owner_key text generated always as (coalesce(registration_id::text, 'corp:' || corporation_id::text)) stored,
  check ((registration_id is null) <> (corporation_id is null)),
  primary key (structure_id, owner_key, utc_day)
);
-- The page reads a window of days per owner; the writer deletes stale days per
-- owner. Both are one range scan on these.
create index structure_measure_day_registration_idx on public.structure_measure_day (registration_id, utc_day desc);
create index structure_measure_day_corporation_idx  on public.structure_measure_day (corporation_id, utc_day desc);

alter table public.structure_measure_day enable row level security;
-- Own rows only, on the predicates the job tables use for ownership: a
-- registration's through the account, a corporation's through membership.
create policy "Users read own structure measures"
  on public.structure_measure_day
  for select
  to authenticated
  using (
    registration_id in (
      select id from public.registration where user_id = (select auth.uid())
    )
    or corporation_id in (select public.my_corporation_ids())
  );

grant select on public.structure_measure_day to authenticated;
grant all    on public.structure_measure_day to service_role;

-- ── structure_installer_day ───────────────────────────────────────────────
-- The Characters tab: one row per (structure, owner, UTC day) with how many
-- jobs the owner installed there and their summed EIV. A registration row is
-- one character (character_id names it; the key the tab groups on); a
-- corporation row is the corporation, with installer_ids the distinct
-- characters who installed its jobs that day. Readable by the owner and by
-- every tenant of the structure (my_tenant_structure_ids(), the same audience
-- that reads each other's current jobs), which is why the per-job opt-out
-- industry_job_hidden has to be honoured here too: a hidden job's share is
-- kept in the hidden_* columns, which the structure_installer_day view blanks
-- for anyone but the owner.
create table public.structure_installer_day_all (
  structure_id    bigint not null,
  registration_id uuid references public.registration (id) on delete cascade,
  corporation_id  bigint,
  utc_day         date not null,
  -- Registration rows: the registration's EVE character id at write time.
  character_id    bigint,
  jobs            integer not null default 0,
  eiv             double precision not null default 0,
  installer_ids   bigint[] not null default '{}',
  hidden_jobs     integer not null default 0,
  hidden_eiv      double precision not null default 0,
  hidden_installer_ids bigint[] not null default '{}',
  computed_at     timestamptz not null default now(),
  owner_key text generated always as (coalesce(registration_id::text, 'corp:' || corporation_id::text)) stored,
  check ((registration_id is null) <> (corporation_id is null)),
  primary key (structure_id, owner_key, utc_day)
);
create index structure_installer_day_all_registration_idx on public.structure_installer_day_all (registration_id, utc_day desc);
create index structure_installer_day_all_corporation_idx  on public.structure_installer_day_all (corporation_id, utc_day desc);
-- The tab asks by structure over a window.
create index structure_installer_day_all_structure_idx on public.structure_installer_day_all (structure_id, utc_day desc);

alter table public.structure_installer_day_all enable row level security;
create policy "Users read own installer rollup"
  on public.structure_installer_day_all
  for select
  to authenticated
  using (
    registration_id in (
      select id from public.registration where user_id = (select auth.uid())
    )
    or corporation_id in (select public.my_corporation_ids())
  );
create policy "Tenants read the installer rollup at shared structures"
  on public.structure_installer_day_all
  for select
  to authenticated
  using (structure_id in (select public.my_tenant_structure_ids()));

grant select on public.structure_installer_day_all to authenticated;
grant all    on public.structure_installer_day_all to service_role;

-- What the page reads. security_invoker keeps the table's RLS in force; the
-- hidden_* columns are blanked unless the row is the caller's own, the way the
-- job views blank a co-tenant's cost.
create view public.structure_installer_day with (security_invoker = on) as
  select
    structure_id, registration_id, corporation_id, owner_key, utc_day, character_id,
    jobs, eiv, installer_ids,
    case when owned then hidden_jobs else 0 end as hidden_jobs,
    case when owned then hidden_eiv else 0 end as hidden_eiv,
    case when owned then hidden_installer_ids else '{}'::bigint[] end as hidden_installer_ids,
    computed_at
  from (
    select
      d.*,
      (
        d.registration_id in (select id from public.registration where user_id = (select auth.uid()))
        or d.corporation_id in (select public.my_corporation_ids())
      ) as owned
    from public.structure_installer_day_all d
  ) d;

grant select on public.structure_installer_day to authenticated;

-- ── structure_measure_structure_ids ───────────────────────────────────────
-- Every player structure one of the caller's own jobs has ever been installed
-- in, from the rollup — the /structure roster's discovery of "everyone else's
-- structures", which used to drain both job views for their facility ids.
-- Rows with jobs name a job this owner holds; rows with eiv_jobs name one its
-- character installed as a corporation. Revenue-only rows are left out on
-- purpose: discovery is seeded from OUR jobs, never from who paid us. Invoker
-- rights over the caller's own rows.
create or replace function public.structure_measure_structure_ids()
returns setof bigint
language sql
stable
set search_path = public
as $$
  select distinct m.structure_id
  from public.structure_measure_day m
  where m.structure_id >= 100000000000
    and (m.jobs > 0 or m.eiv_jobs > 0)
    and (
      m.registration_id in (
        select id from public.registration where user_id = (select auth.uid())
      )
      or m.corporation_id in (select public.my_corporation_ids())
    );
$$;

grant execute on function public.structure_measure_structure_ids() to authenticated, service_role;

-- ── industry_job_hidden ───────────────────────────────────────────────────
-- The quiet per-job opt-out from the co-tenant default
-- (docs/sharing-layer/16-industry-job-share.md): a row names one job, and the
-- widened read paths stop showing it — the owner always still sees it, and
-- nothing tells a co-tenant it was hidden rather than gone. Keyed on the job's
-- identity, not a version row, so the extract's SCD-2 versioning never touches
-- it: a job that goes active → ready opens a new version and is still named
-- here. ESI job ids are global, and a corp job installed by one of our own
-- characters appears in BOTH job tables under the same job_id — one row here
-- hides both. Never swept. Its owner policies sit after corp_industry_job_over_time,
-- which they read.
create table public.industry_job_hidden (
  job_id bigint primary key,
  -- Exactly one owner key: the registration whose personal job it is, or the
  -- corporation the job was run for (structure_tenant's shape).
  registration_id uuid references public.registration (id) on delete cascade,
  corporation_id  bigint,
  -- For a corp job: the member who hid it, one of the caller's own characters
  -- in that corporation (the insert policy's with check). Audit only, never
  -- shown. A hide persists when they leave — hidden is a restriction, not a
  -- grant, so the safe direction is to keep it.
  hidden_by uuid references public.registration (id) on delete set null,
  hidden_at timestamptz not null default now(),
  owner_key text generated always as (coalesce(registration_id::text, 'corp:' || corporation_id::text)) stored,
  check ((registration_id is null) <> (corporation_id is null))
);
create index industry_job_hidden_owner_key_idx on public.industry_job_hidden (owner_key);

alter table public.industry_job_hidden enable row level security;

grant select, insert, delete on public.industry_job_hidden to authenticated;
grant all                    on public.industry_job_hidden to service_role;

-- Every hidden job id, for the widening policies. A co-tenant's RLS cannot
-- read the owner's rows, and a world-readable table of hidden ids would tell
-- them exactly what "quietly" forbids, so the set is read through a definer —
-- the corp_shared_item_ids() shape: argument-free and stable, so the planner
-- evaluates it once per statement into a hashed subplan; it reads only
-- industry_job_hidden, so no recursion. It returns bare job ids, nothing else.
-- What that discloses: a direct caller reads every hidden job id in the
-- system — a number with no meaning to anyone who never saw the job; someone
-- who had seen it before it was hidden could confirm its id is in the set.
-- The doc accepts that residue.
create or replace function public.hidden_industry_job_ids()
returns setof bigint
language sql
stable
security definer
set search_path = public
as $$
  select job_id from public.industry_job_hidden;
$$;
revoke execute on function public.hidden_industry_job_ids() from public;
grant execute on function public.hidden_industry_job_ids() to anon, authenticated, service_role;

-- Co-tenants read each other's industry jobs (docs/sharing-layer/13-industry-job-share.md).
-- Everyone who has had a job at a player structure in the last 30 days reads the
-- CURRENT job rows of everyone else building there — no opt-in: people sharing a structure are
-- allies by construction, the job count in a system is public in the client,
-- and whoever builds something sensitive there is seen only by others the owner
-- already let build there. History never crosses (is_current); `cost` is
-- blanked by the views. Upwell structures carry the same id in station_id and
-- facility_id; NPC stations carry only station_id and never appear in
-- structure_tenant, so a job in Jita 4-4 is widened to nobody. A job named in
-- industry_job_hidden is taken back (phase 16); the owner policies never test
-- that, so the owner still sees it. Neither policy reads a job table, so
-- neither recurses.
create policy "Tenants read industry jobs at shared structures"
  on public.character_industry_job_over_time
  for select
  to authenticated
  using (
    is_current
    and coalesce(station_id, facility_id) in (select public.my_tenant_structure_ids())
    and job_id not in (select public.hidden_industry_job_ids())
  );

-- ── corp_structure ────────────────────────────────────────────────────────
-- ESI /corporations/{id}/structures/, written by the corp-structures job.
create table public.corp_structure (
  structure_id bigint primary key,
  corporation_id bigint not null,
  type_id bigint not null,
  system_id bigint not null,
  name text,
  state text,
  unanchors_at timestamptz,
  reinforce_hour int,
  next_reinforce_hour int,
  next_reinforce_apply timestamptz,
  next_reinforce_weekday int,
  services jsonb,
  last_seen_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index corp_structure_corporation_id_idx on public.corp_structure (corporation_id);

alter table public.corp_structure enable row level security;
create policy "Users read structures for own corps"
  on public.corp_structure
  for select
  to authenticated
  using (
    corporation_id in (
      select corporation_id from public.registration
      where user_id = (select auth.uid()) and corporation_id is not null
    )
  );

grant select on public.corp_structure to authenticated;
grant all    on public.corp_structure to service_role;

-- ── corp_structure_status ──────────────────────────────────────────────────
-- The private per-structure state — fuel timer and reinforcement profile — split
-- off corp_structure so it can stay own-corp only while corp_structure opens up
-- to a share's audience (corp_structure_share, below). One row per structure,
-- pointing back to it.
create table public.corp_structure_status (
  structure_id bigint primary key references public.corp_structure (structure_id) on delete cascade,
  corporation_id bigint not null,
  fuel_expires timestamptz,
  profile_id bigint,
  updated_at timestamptz not null default now()
);
create index corp_structure_status_corporation_id_idx on public.corp_structure_status (corporation_id);

alter table public.corp_structure_status enable row level security;
-- Directors only — narrower than the corp_structure policies above. A fuel
-- expiry is a countdown to when the structure stops shooting back, so it goes
-- to accounts that actually hold the role on that corp rather than to every
-- corp member. "Holds the role" is observed capability, not a stated role: see
-- corp_job_access above. Rank-and-file members lose the fuel column on
-- /structure as a result; the low-fuel Discord alerts are unaffected, since
-- that job runs service-role and never sees RLS.
create policy "Directors read structure status for own corps"
  on public.corp_structure_status
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.corp_job_access a
      join public.registration r on r.id = a.registration_id
      where a.corporation_id = corp_structure_status.corporation_id
        and a.job = 'corp-structures'
        and r.user_id = (select auth.uid())
    )
  );

grant select on public.corp_structure_status to authenticated;
grant all    on public.corp_structure_status to service_role;

-- ── corp_structure_rig ────────────────────────────────────────────────────
-- Rigs (and other fitted modules) in Upwell structures. ESI has no dedicated
-- structure-fitting endpoint; these come from the corporation assets endpoint
-- (the corp-assets job) as items whose location_id is the structure_id and
-- location_flag is a RigSlot (RigSlot0..RigSlot7).
create table public.corp_structure_rig (
  structure_id bigint not null,
  location_flag text not null,
  type_id bigint not null,
  corporation_id bigint not null,
  updated_at timestamptz not null default now(),
  primary key (structure_id, location_flag)
);
create index corp_structure_rig_corporation_id_idx on public.corp_structure_rig (corporation_id);

alter table public.corp_structure_rig enable row level security;
create policy "Users read structure rigs for own corps"
  on public.corp_structure_rig
  for select
  to authenticated
  using (
    corporation_id in (
      select corporation_id from public.registration
      where user_id = (select auth.uid()) and corporation_id is not null
    )
  );

grant select on public.corp_structure_rig to authenticated;
grant all    on public.corp_structure_rig to service_role;

-- ── corp_structure_share ──────────────────────────────────────────────────
-- Sharing layer phase 12 (docs/sharing-layer/12-structure-share.md). A
-- structure's owning corporation shares the structure's DETAILS — its
-- corp_structure row (name, type, system, state, services, reinforcement
-- hours, unanchoring) and its fitted rigs — on the Revision 3 shape
-- (corporation_ids / alliance_ids / secret, fully public = the row naming no
-- one) plus one audience no other subject has: `tenants`, everyone
-- is_tenant_of() says has had a job at the structure in the last 30 days.
--
-- A share NEVER opens corp_structure_status (the fuel timer is a countdown to
-- when the structure stops shooting back; directors only, above), the wallet
-- journal or anything derived from it, or the owner's own jobs (the tenant
-- policies on the job tables are the job OWNER's grant).
--
-- This table replaced the two hard-coded "Alliance members read corp
-- structures / rigs" policies (migration 20261014220310). Parity came from one
-- SEEDED row per corporation with a scanned structure: structure_id null
-- (every structure it owns, now and later), alliance_ids = its current
-- alliance, seeded_default = true. The corp-structures extract keeps that
-- array equal to the current alliance while seeded_default holds
-- (src/jobs/structureShareDefault.js), so the grant stays as dynamic as the
-- policy was; a seeded row of a corp in no alliance names nobody and is
-- deliberately NOT public (structure_share_matches below). The first director
-- edit clears seeded_default and the arrays pin ids like every other row.
-- Seed ONCE: corporation.structure_share_seeded_at is stamped, and a director
-- who deletes the row has opted out.
create table public.corp_structure_share (
  id uuid primary key default gen_random_uuid(),
  -- Grantor: the corporation that owns the structure (corp_structure.corporation_id).
  corporation_id bigint not null,
  -- Subject. Null = every structure this corporation owns, now and later. Only
  -- the seeded default and the /structure alliance toggle use null; the
  -- dialog edits one structure.
  structure_id bigint,
  corporation_ids bigint[] not null default '{}',
  alliance_ids    bigint[] not null default '{}',
  secret text,
  -- Everyone with a job at the structure in the last 30 days (is_tenant_of).
  -- Per structure only: never true on a null-subject row, since "tenant of any
  -- structure of this corporation" would mean reading corp_structure from
  -- inside a policy — the very access being granted.
  tenants boolean not null default false,
  -- True on the row the migration/extract seeded; cleared by the first
  -- director edit. While true the row matches ONLY through alliance_ids.
  seeded_default boolean not null default false,
  -- Audit: which registration saved it last (a director's character).
  updated_by uuid references public.registration (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (structure_id is not null or not tenants),
  -- A seeded row carries nothing but its alliance grant.
  check (not seeded_default or (secret is null and corporation_ids = '{}' and not tenants)),
  unique nulls not distinct (corporation_id, structure_id)
);

alter table public.corp_structure_share enable row level security;

-- Does this share row reach the caller? Three paths, composed: the standard
-- audience matcher; the tenants flag against is_tenant_of(); and, for a SEEDED
-- row, its alliance list alone — a seeded row with an empty alliance_ids (the
-- corp left its alliance) must match nobody, where share_audience_matches()
-- would read that same state as "everyone". Invoker rights; the policies on
-- this table and on both subject tables all go through it so they cannot
-- drift.
create or replace function public.structure_share_matches(
  structure_id bigint,
  corporation_ids bigint[],
  alliance_ids bigint[],
  secret text,
  tenants boolean,
  seeded_default boolean
)
returns boolean
language sql
stable
set search_path = public
as $$
  select case
    when seeded_default then alliance_ids && array(select public.my_alliance_ids())
    -- A tenants row names someone, so it is never the fully-public state that
    -- share_audience_matches() reads an empty audience as.
    when tenants then
      corporation_ids && array(select public.my_corporation_ids())
      or alliance_ids && array(select public.my_alliance_ids())
      or (structure_id is not null and public.is_tenant_of(structure_id))
    else public.share_audience_matches(corporation_ids, alliance_ids, secret)
  end;
$$;

grant execute on function public.structure_share_matches(bigint, bigint[], bigint[], text, boolean, boolean)
  to authenticated, service_role;

-- Directors of the owning corporation manage it — observed capability
-- (corp_job_access, job = 'corp-structures'), the same line the fuel policy
-- draws: a structure's state, services and reinforcement window are military
-- intel, so this is narrower than the member-manage rule the corp hangar share
-- chose. with check repeats the predicate so a row can't be re-pointed at
-- another corporation, and pins updated_by to one of the caller's own
-- characters.
create policy "Directors manage structure shares"
  on public.corp_structure_share
  for all
  to authenticated
  using (
    exists (
      select 1
      from public.corp_job_access a
      join public.registration r on r.id = a.registration_id
      where a.corporation_id = corp_structure_share.corporation_id
        and a.job = 'corp-structures'
        and r.user_id = (select auth.uid())
    )
  )
  with check (
    exists (
      select 1
      from public.corp_job_access a
      join public.registration r on r.id = a.registration_id
      where a.corporation_id = corp_structure_share.corporation_id
        and a.job = 'corp-structures'
        and r.user_id = (select auth.uid())
    )
    and (
      updated_by is null
      or updated_by in (select id from public.registration where user_id = (select auth.uid()))
    )
  );

-- LOAD-BEARING, as on every Revision 3 table: the widening policies below run
-- as the viewer and can only match share rows this policy shows them.
-- Signed-out viewers of a public or linked structure go through the
-- service-role path in src/app/structure/access.ts, so no anon grant here.
create policy "Audience reads structure shares"
  on public.corp_structure_share
  for select
  to authenticated
  using (
    public.structure_share_matches(structure_id, corporation_ids, alliance_ids, secret, tenants, seeded_default)
  );

grant select, insert, update, delete on public.corp_structure_share to authenticated;
grant all                            on public.corp_structure_share to service_role;

-- The widening policies. Additive — OR'd with the own-corps policies above,
-- which stay. A share covers the named structure, or every structure of the
-- corporation when its subject is null. corp_structure_status keeps its
-- directors-only policy.
create policy "Audience reads shared corp structures"
  on public.corp_structure
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.corp_structure_share s
      where s.corporation_id = corp_structure.corporation_id
        and (s.structure_id is null or s.structure_id = corp_structure.structure_id)
        and public.structure_share_matches(
          corp_structure.structure_id, s.corporation_ids, s.alliance_ids, s.secret, s.tenants, s.seeded_default
        )
    )
  );

create policy "Audience reads shared corp structure rigs"
  on public.corp_structure_rig
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.corp_structure_share s
      where s.corporation_id = corp_structure_rig.corporation_id
        and (s.structure_id is null or s.structure_id = corp_structure_rig.structure_id)
        and public.structure_share_matches(
          corp_structure_rig.structure_id, s.corporation_ids, s.alliance_ids, s.secret, s.tenants, s.seeded_default
        )
    )
  );

-- ── industry_system_index ─────────────────────────────────────────────────
-- ESI /industry/systems/, written by the industry-systems job: history of
-- EVE's per-system industry cost indices, snapshotted each run for every solar
-- system we have a structure anchored in, anyone watches, one of our jobs ran
-- in, or that ever had an index recorded (see industry_index_tracked_systems()
-- below). Public ESI data, so it's readable by everyone. Each row is one system / activity (manufacturing, reaction,
-- copying, invention, ...) and the recorded cost index at recorded_at; the
-- table is append-only so the indices' drift over time can be charted.
create table public.industry_system_index (
  id bigint generated always as identity primary key,
  system_id bigint not null,
  activity text not null,
  cost_index real not null,
  recorded_at timestamptz not null default now()
);
create index industry_system_index_system_activity_idx
  on public.industry_system_index (system_id, activity, recorded_at desc);
-- The latest snapshot, by fetchLatestSystemIndexes(): newest recorded_at,
-- then that snapshot's rows. Without it both were whole-table passes.
create index industry_system_index_recorded_at_idx
  on public.industry_system_index (recorded_at desc);

alter table public.industry_system_index enable row level security;
create policy "Everyone reads industry indexes"
  on public.industry_system_index
  for select
  to anon, authenticated
  using (true);

grant select on public.industry_system_index to anon, authenticated;
grant all    on public.industry_system_index to service_role;

-- ── industry_index_at ─────────────────────────────────────────────────────
-- The cost index in effect at each of many moments, in one call — the
-- market_price_at() shape over industry_system_index. probes is a json array
-- of { key, system_id, activity, as_of }; each answer echoes the caller's key
-- (a timestamptz does not round-trip as the same string) and carries the
-- latest sample at or before as_of (exact), else the earliest after it
-- (exact: false, the nearest observation standing in for a moment the system
-- was not yet tracked), else null. One index lookup per probe over
-- industry_system_index_system_activity_idx. The rollup prices a job's index
-- fee at its install this way; the table is world-readable, so invoker rights.
create or replace function public.industry_index_at(probes jsonb)
returns jsonb
language sql
stable
set search_path = public
as $$
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'key', p.key,
        'system_id', p.system_id,
        'activity', p.activity,
        'as_of', p.as_of,
        'cost_index', s.cost_index,
        'exact', s.exact
      )
    ),
    '[]'::jsonb
  )
  from jsonb_to_recordset(probes) as p (key text, system_id bigint, activity text, as_of timestamptz)
  left join lateral (
    (
      select i.cost_index, true as exact
      from public.industry_system_index i
      where i.system_id = p.system_id and i.activity = p.activity and i.recorded_at <= p.as_of
      order by i.recorded_at desc
      limit 1
    )
    union all
    (
      select i.cost_index, false as exact
      from public.industry_system_index i
      where i.system_id = p.system_id and i.activity = p.activity and i.recorded_at > p.as_of
      order by i.recorded_at asc
      limit 1
    )
    limit 1
  ) s on true;
$$;

grant execute on function public.industry_index_at(jsonb) to anon, authenticated, service_role;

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

-- industry_index_tracked_systems(): every solar system that has ever had a
-- cost index recorded. The industry-systems job unions this into the set it
-- records each hour, so a system keeps accruing history once anyone has
-- tracked it — unwatching it, unanchoring the structure or the job that ran
-- there ageing out no longer leaves a hole in its chart.
--
-- industry_system_index is append-only and grows ~150 rows an hour, so a plain
-- `select distinct system_id` is a full scan that gets slower every day.
-- Postgres has no loose index scan, so this walks (system_id, activity,
-- recorded_at desc) by hand: each step asks the btree for the smallest
-- system_id above the last one, one index probe per distinct system.
create function public.industry_index_tracked_systems()
returns setof bigint
language sql
stable
security definer
set search_path = ''
as $$
  with recursive skip (system_id) as (
    (select system_id from public.industry_system_index order by system_id limit 1)
    union all
    select (
      select i.system_id
      from public.industry_system_index i
      where i.system_id > skip.system_id
      order by i.system_id
      limit 1
    )
    from skip
    where skip.system_id is not null
  )
  select system_id from skip where system_id is not null
$$;

revoke execute on function public.industry_index_tracked_systems() from public, anon, authenticated;
grant execute on function public.industry_index_tracked_systems() to service_role;

-- ── industry_system_index_bucket ──────────────────────────────────────────
-- Pre-bucketed cost-index history for the /structure and /structure/[id]
-- sparklines. The page used to read every raw industry_system_index row in
-- the window and average them in JS; at hourly collection that is 150 rows an
-- hour, so a 90-day window meant ~324k rows over ~324 sequential PostgREST
-- pages and the render blew its function budget ("destination stream closed
-- early"). The sparkline never draws more than ~180 points, so the averaging
-- belongs here, next to the data.
--
-- One row per (granularity, system, activity, bucket). Three granularities are
-- kept, each only as far back as the widest window that uses it: 1h backs the
-- 1/3/7-day windows, 6h the 14/30-day ones, 24h the 90-day one (see
-- src/app/structure/windows.ts, which picks the granularity by the same rule).
-- That caps the table at a few hundred buckets per series no matter how long
-- the source table accumulates, so a page load is a bounded handful of pages
-- forever (223K rows over ~630 series in 2026-11).
--
-- Buckets are epoch-aligned rather than date_trunc'd so they land exactly
-- where the client's Math.floor(epochMs / bucketMs) puts them, and stay
-- independent of the server's TimeZone setting. cost_index is the mean of the
-- readings in the bucket; recorded_at is the newest reading in it, which is
-- what the sparkline tooltip reports as "last updated".
--
-- A table the refresh below keeps current, not the materialized view it was
-- until migration 20261116231117. REFRESH ... CONCURRENTLY recomputed all 223K
-- buckets from 91 days of readings every hour and then diffed them against
-- the old contents — two passes that spilled to disk at this instance's
-- work_mem, 12.3 s, ~38K temp blocks written and ~13K blocks read a call, one
-- of the database's largest Disk IO consumers. Columns are ordered widest
-- first so no alignment padding opens between them.
create table public.industry_system_index_bucket (
  system_id bigint not null,
  bucket_at timestamptz not null,
  recorded_at timestamptz not null,
  cost_index real not null,
  bucket_hours smallint not null,
  activity text not null,
  -- The identity the refresh upserts on, and the access path for the page's
  -- query (granularity, then the system ids it asks for, then the window's
  -- lower bound).
  constraint industry_system_index_bucket_uq primary key (bucket_hours, system_id, activity, bucket_at)
) with (fillfactor = 90);
-- fillfactor: each hour updates the current 6h and 24h bucket of every series
-- in place, and the free tenth lets those updates stay on their page (HOT),
-- since neither updated column is indexed.

-- The refresh's two questions by age: the newest hourly bucket (its
-- watermark) and the buckets past retention.
create index industry_system_index_bucket_age_idx
  on public.industry_system_index_bucket (bucket_hours, bucket_at);

-- World-readable, nobody-writes, like industry_system_index itself, whose
-- contents this only summarizes. The refresh writes as its definer.
alter table public.industry_system_index_bucket enable row level security;
create policy "Everyone reads industry index buckets"
  on public.industry_system_index_bucket
  for select
  to anon, authenticated
  using (true);

grant select on public.industry_system_index_bucket to anon, authenticated;
grant all    on public.industry_system_index_bucket to service_role;

-- Called at the end of every industry-systems run, right after the run's rows
-- land (src/jobs/industrySystems.js). A run's readings change only the
-- buckets they land in — for each series, the current 1h bucket and the
-- current 6h and 24h ones — so the refresh recomputes from the newest hourly
-- bucket already written onwards, less a three-hour margin for a run that
-- committed after a later one refreshed. Each width starts at the bucket
-- holding that moment, so every bucket it recomputes is complete: up to 27
-- hours of readings for the 24h width, a few for the 1h one.
--
-- Only buckets whose mean or newest reading changed are written. A bucket
-- that matches is filtered out before the upsert rather than left to ON
-- CONFLICT DO UPDATE ... WHERE, which still locks — and so dirties — every
-- row it visits. Buckets older than their width's retention are deleted. An
-- empty table (the first call) recomputes every retained bucket.
--
-- force_custom_plan so the bounds reach the planner as constants: a generic
-- plan cannot see that they select an hour of readings and joins every bucket
-- instead. work_mem covers the first call's full recompute (1.35M rows into
-- 223K groups); an hourly call needs ~1 MB. The advisory lock serializes two
-- runs that finish together.
create or replace function public.refresh_industry_index_buckets()
returns void
language plpgsql
security definer
set search_path = ''
set plan_cache_mode = 'force_custom_plan'
set work_mem = '16MB'
as $$
declare
  -- The oldest bucket each width keeps: the one holding the moment 8, 31 and
  -- 91 days ago.
  v_keep_1  timestamptz := to_timestamp(floor(extract(epoch from now() - interval '8 days') / 3600) * 3600);
  v_keep_6  timestamptz := to_timestamp(floor(extract(epoch from now() - interval '31 days') / 21600) * 21600);
  v_keep_24 timestamptz := to_timestamp(floor(extract(epoch from now() - interval '91 days') / 86400) * 86400);
  v_since   timestamptz;
  v_from_1  timestamptz;
  v_from_6  timestamptz;
  v_from_24 timestamptz;
begin
  perform pg_advisory_xact_lock(hashtext('public.refresh_industry_index_buckets'));

  select max(b.bucket_at) - interval '3 hours'
    into v_since
    from public.industry_system_index_bucket b
   where b.bucket_hours = 1;

  v_from_1  := greatest(v_keep_1,  to_timestamp(floor(extract(epoch from v_since) / 3600) * 3600));
  v_from_6  := greatest(v_keep_6,  to_timestamp(floor(extract(epoch from v_since) / 21600) * 21600));
  v_from_24 := greatest(v_keep_24, to_timestamp(floor(extract(epoch from v_since) / 86400) * 86400));

  insert into public.industry_system_index_bucket
    (bucket_hours, system_id, activity, bucket_at, cost_index, recorded_at)
  select f.bucket_hours, f.system_id, f.activity, f.bucket_at, f.cost_index, f.recorded_at
  from (
    select
      g.bucket_hours,
      i.system_id,
      i.activity,
      to_timestamp(floor(extract(epoch from i.recorded_at) / (g.bucket_hours * 3600)) * (g.bucket_hours * 3600)) as bucket_at,
      avg(i.cost_index)::real as cost_index,
      max(i.recorded_at) as recorded_at
    from public.industry_system_index i
    join (values (1::smallint, v_from_1), (6::smallint, v_from_6), (24::smallint, v_from_24)) as g (bucket_hours, from_at)
      on i.recorded_at >= g.from_at
    where i.recorded_at >= least(v_from_1, v_from_6, v_from_24)
    group by 1, 2, 3, 4
  ) f
  where not exists (
    select 1
      from public.industry_system_index_bucket b
     where b.bucket_hours = f.bucket_hours
       and b.system_id = f.system_id
       and b.activity = f.activity
       and b.bucket_at = f.bucket_at
       and b.cost_index = f.cost_index
       and b.recorded_at = f.recorded_at
  )
  on conflict (bucket_hours, system_id, activity, bucket_at) do update
    set cost_index = excluded.cost_index,
        recorded_at = excluded.recorded_at;

  delete from public.industry_system_index_bucket b
   where (b.bucket_hours = 1 and b.bucket_at < v_keep_1)
      or (b.bucket_hours = 6 and b.bucket_at < v_keep_6)
      or (b.bucket_hours = 24 and b.bucket_at < v_keep_24);
end
$$;

revoke execute on function public.refresh_industry_index_buckets() from public, anon, authenticated;
grant execute on function public.refresh_industry_index_buckets() to service_role;

-- ── market_adjusted_price_over_time (SCD type 2) ──────────────────────────
-- CCP's adjusted prices, from public ESI GET /markets/prices/ — the price base
-- the game itself uses to compute an industry job's Estimated Item Value, and
-- so the missing multiplier in every job-cost breakdown (docs/cost-avoidance.md
-- derived cost avoidance from tax receipts precisely because nothing ingested
-- this feed). Versioned since migration 20261102235206 because
-- /blueprint/[itemId] prices every run a blueprint made at the adjusted price
-- in effect when the run was installed, and that figure must never move
-- afterwards (docs/item-pages.md "Adjusted-price history"). The daily
-- market-adjusted-prices job reconciles like market-prices does: an unchanged
-- price bumps valid_until, a moved one closes its row and opens the next, a
-- type CCP stopped publishing is closed with no replacement. Adjusted prices
-- are a smoothed daily average, so most types move a little every day —
-- ~15k rows a day, a fraction of market_price_over_time's hourly captures.
--
-- World-readable like industry_system_index: game-wide public data with no
-- player in it. Writes stay service-role (the cron).
create table public.market_adjusted_price_over_time (
  type_id bigint not null,
  valid_from timestamptz not null default now(),
  valid_until timestamptz not null default now(),
  adjusted_price double precision not null,
  -- ESI omits average_price for ~13% of types; null means "not published",
  -- which is different from zero.
  average_price double precision,
  is_current boolean not null default true
);

-- Row identity and the reconcile's handle: one open row per type.
create unique index market_adjusted_price_over_time_current_idx
  on public.market_adjusted_price_over_time (type_id) where is_current;

-- Per-type history in order: the one probe market_adjusted_price_at() makes
-- per (type, moment).
create index market_adjusted_price_over_time_type_history_idx
  on public.market_adjusted_price_over_time (type_id, valid_from);

-- The latest-only shape every other reader wants (/structure's EIV, the
-- rollup, /sheets/adjusted-prices, the hull-price page): one row per type,
-- recorded_at being the open version's valid_until — the last run that saw
-- the price.
create view public.market_adjusted_price as
  select type_id, adjusted_price, average_price, valid_from, valid_until as recorded_at
  from public.market_adjusted_price_over_time
  where is_current;

alter table public.market_adjusted_price_over_time enable row level security;
create policy "Everyone reads adjusted price history"
  on public.market_adjusted_price_over_time
  for select
  to anon, authenticated
  using (true);

grant select on public.market_adjusted_price_over_time to anon, authenticated;
grant all    on public.market_adjusted_price_over_time to service_role;
grant select on public.market_adjusted_price to anon, authenticated, service_role;

-- market_adjusted_price_at: the adjusted price of many (type, moment) pairs in
-- one call — market_price_at()'s shape over this table. Each probe takes the
-- version whose valid_from is the latest at or before its moment; a moment
-- before the capture began (the job started 2026-08-26, and a job on record
-- can be older) takes the EARLIEST version instead, with exact = false so the
-- caller can say so rather than present a guess as a reading. One index probe
-- per (type, moment) over market_adjusted_price_over_time_type_history_idx;
-- the LIMIT over the UNION ALL reads the fallback only when nothing came
-- before. json rather than setof so PostgREST's max_rows never truncates an
-- answer. SECURITY INVOKER; safe because the table is world-readable.
create or replace function public.market_adjusted_price_at(probes jsonb)
returns json
language sql
stable
as $$
  select coalesce(
    json_agg(
      json_build_object(
        'type_id',        q.type_id,
        'as_of',          q.as_of,
        'adjusted_price', p.adjusted_price,
        'since',          p.valid_from,
        'exact',          (p.valid_from <= q.as_of)
      )
      order by q.type_id, q.as_of
    ),
    '[]'::json
  )
  from (
    select distinct type_id, as_of
    from jsonb_to_recordset(probes) as x(type_id bigint, as_of timestamptz)
  ) q
  cross join lateral (
    (
      select v.adjusted_price, v.valid_from
      from public.market_adjusted_price_over_time v
      where v.type_id = q.type_id and v.valid_from <= q.as_of
      order by v.valid_from desc
      limit 1
    )
    union all
    (
      select v.adjusted_price, v.valid_from
      from public.market_adjusted_price_over_time v
      where v.type_id = q.type_id and v.valid_from > q.as_of
      order by v.valid_from asc
      limit 1
    )
    limit 1
  ) p;
$$;

grant execute on function public.market_adjusted_price_at(jsonb) to anon, authenticated, service_role;

-- ── hull_price ────────────────────────────────────────────────────────────
-- Prices for hulls no market prices: supercarriers and titans cannot enter
-- high-sec, so they change hands by contract, mostly inside an alliance, and
-- no order book (appraise.gnf.lt, innomin.at) holds a price for them. Without
-- this table an appraisal of one leaves the hull out and reports a small
-- fraction of its worth.
--
-- One row per hull type: the ISK a Chancellor sets on
-- /account/settings/chancellor/hull-prices. A row wins over any market price
-- for its type, in the ship card and in the Appraise button (src/hullPrices.ts).
-- No row means "no set price", and the market price (if any) stands.
--
-- Readable by everyone, like market_price: an estimate of what a hull costs is
-- not player data. updated_by is left out of that grant, so the table does not
-- say which account set a price. Writes go through the service role only,
-- after the Chancellor check in the page's server action.
create table public.hull_price (
  type_id bigint primary key,
  price numeric not null check (price >= 0),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null
);

alter table public.hull_price enable row level security;
create policy "Everyone reads hull prices"
  on public.hull_price
  for select
  to anon, authenticated
  using (true);

revoke all on public.hull_price from anon, authenticated;
grant select (type_id, price, updated_at) on public.hull_price to anon, authenticated;
grant all on public.hull_price to service_role;

-- ── ship_appraisal ────────────────────────────────────────────────────────
-- The last innomin.at appraisal of one ship: per line, the unit prices the
-- provider answered with. The Appraise button on the ship page writes it, and
-- the ship's link-preview card reads it, so posting and re-posting a share link
-- does not send a new request to the provider each time (its budget is 200 an
-- hour, for the whole deployment). The card asks again only when the row is
-- older than its time limit (src/app/ship/[itemId]/card/loadCard.ts).
--
-- Unit prices, not totals: hull_price is applied when the row is read, so a
-- Chancellor's price change shows at once, without a new appraisal.
--
-- Keyed by item id, so it says what a player's ship holds and is worth: no
-- policy, service role only, like esi_etag. Both writers have already proved
-- the caller may see the ship (an RLS walk, or a verified share link).
create table public.ship_appraisal (
  item_id bigint primary key,
  market text not null,
  -- [{ name, quantity, sell, buy }]; sell and buy are null for a line the
  -- provider could not price.
  lines jsonb not null,
  appraised_at timestamptz not null default now()
);

alter table public.ship_appraisal enable row level security;
revoke all on public.ship_appraisal from anon, authenticated;
grant all on public.ship_appraisal to service_role;

-- ── market_price_over_time: DROPPED (migration 20261213205218) ──────────────
-- The first market price history, SCD type 2 with an hourly valid_until write
-- to each open row. Migration 20261213173030 copied it into the slim tables
-- below and the owner approved its drop on 2026-12-13. The drop statement at
-- the top of this file stays, so a reset of an old database removes it.
-- docs/market-prices/README.md "Storage" keeps the record of how its layout
-- was measured.

-- ── The slim market price tables (migration 20261213173030) ──────────────────
-- The hourly best bid / best ask of each (market, type) from appraise.gnf.lt,
-- at about 110 bytes for each version against the 183 of
-- market_price_over_time (docs/market-prices/compression.md).
--
--   market_price_market   a market's 2-byte id, its name, and when a run last
--                         confirmed its prices (in place of an hourly
--                         valid_until write to each open row)
--   market_price_version  the history, append-only: one row each time a best
--                         bid, a best ask or the strategy of a type moved
--   market_price_current  the open row of each (market, type), ~43,000 rows
--
-- valid_until and is_current are not in the row: a closed row repeats the next
-- valid_from, and the open row is in market_price_current. market is a
-- smallint and type_id an integer, so the two ids share 8 bytes in the heap
-- and in the index key; strategy is a 2-byte code.

-- ── Strategy codes ──────────────────────────────────────────────────────────
-- 0 is not a strategy of the feed: it marks the row that ends a type the feed
-- stopped pricing (both prices null), since no next version closes it. A name
-- that is not in this list has no code (null): add it here before the feed
-- uses it, or the job stores the type with no strategy.
create or replace function public.market_price_strategy_code(p_name text)
returns smallint
language sql
immutable
as $$
  select case p_name
           when 'orders' then 1
           when 'orders_universe' then 2
           when 'ccp' then 3
         end::smallint
$$;

create or replace function public.market_price_strategy_name(p_code smallint)
returns text
language sql
immutable
as $$
  select case p_code
           when 1 then 'orders'
           when 2 then 'orders_universe'
           when 3 then 'ccp'
         end
$$;

grant execute on function public.market_price_strategy_code(text) to anon, authenticated, service_role;
grant execute on function public.market_price_strategy_name(smallint) to anon, authenticated, service_role;

-- ── Tables ──────────────────────────────────────────────────────────────────
create table public.market_price_market (
  id smallint primary key,
  -- The appraisal service's own market id ('jita', 'C-J6MT', …).
  name text not null unique,
  -- When a run last saw this market's whole feed: the "Updated" stamp of each
  -- open price, in place of an hourly write to each open row.
  confirmed_at timestamptz
);

insert into public.market_price_market (id, name) values (1, 'jita'), (2, 'C-J6MT');

-- Fixed-width columns first, widest first, so no padding opens between them:
-- 8 + 4 + 2 + 2 = 16 bytes, then the two short numerics.
--
-- Append-only. The primary key carries the prices, so market_price_at()
-- answers from the index alone.
create table public.market_price_version (
  valid_from timestamptz not null default now(),
  type_id integer not null,
  market_id smallint not null,
  strategy smallint,
  buy_max numeric,
  sell_min numeric,
  constraint market_price_version_pkey
    primary key (market_id, type_id, valid_from) include (strategy, buy_max, sell_min)
) with (
  -- Append-only, so only the insert trigger ever fires. The default (20% of
  -- the table) never reached market_price_over_time, which left its
  -- visibility map stale and its index-only scans going to the heap.
  autovacuum_vacuum_insert_scale_factor = 0,
  autovacuum_vacuum_insert_threshold = 250000
);

create table public.market_price_current (
  valid_from timestamptz not null,
  type_id integer not null,
  market_id smallint not null references public.market_price_market (id),
  strategy smallint,
  buy_max numeric,
  sell_min numeric,
  primary key (market_id, type_id)
);

-- Public third-party market data, no player data in it, the same for every
-- caller: world-readable like the sde_* mirror. Writes stay service-role.
alter table public.market_price_market  enable row level security;
alter table public.market_price_version enable row level security;
alter table public.market_price_current enable row level security;

create policy "Everyone reads markets" on public.market_price_market
  for select to anon, authenticated using (true);
create policy "Everyone reads market price versions" on public.market_price_version
  for select to anon, authenticated using (true);
create policy "Everyone reads current market prices" on public.market_price_current
  for select to anon, authenticated using (true);

grant select on public.market_price_market  to anon, authenticated;
grant select on public.market_price_version to anon, authenticated;
grant select on public.market_price_current to anon, authenticated;
grant all on public.market_price_market  to service_role;
grant all on public.market_price_version to service_role;
grant all on public.market_price_current to service_role;

-- ── The current prices, in the columns the view always had ─────────────────
-- valid_until is when a run last confirmed the market (it was a stamp on each
-- row). type_id is the table's own integer column, with no cast, so a filter
-- on it goes to the primary key.
create view public.market_price as
  select c.type_id, c.valid_from, m.confirmed_at as valid_until, c.buy_max, c.sell_min,
         m.name as market, public.market_price_strategy_name(c.strategy) as strategy
    from public.market_price_current c
    join public.market_price_market m on m.id = c.market_id;

grant select on public.market_price to anon, authenticated;

-- ── The version of each type in effect at a moment ─────────────────────────
-- For each type of the list: its latest version that began at or before
-- p_as_of, with the old table's columns. valid_until is where the next
-- version begins, or the market's confirmed_at for the open one. A type that
-- the feed had stopped pricing by then (its latest version is the end mark,
-- strategy 0) gives no row. Two index probes for each type.
create or replace function public.market_price_versions_at(p_market_id smallint, p_type_ids integer[], p_as_of timestamptz)
returns table (type_id integer, valid_from timestamptz, valid_until timestamptz, buy_max numeric, sell_min numeric, strategy text)
language sql
stable
as $$
  select t.type_id, v.valid_from,
         coalesce(n.valid_from, (select m.confirmed_at from public.market_price_market m where m.id = p_market_id)),
         v.buy_max, v.sell_min, public.market_price_strategy_name(v.strategy)
    from unnest(p_type_ids) as t(type_id)
    cross join lateral (
      select x.valid_from, x.buy_max, x.sell_min, x.strategy
        from public.market_price_version x
       where x.market_id = p_market_id and x.type_id = t.type_id and x.valid_from <= p_as_of
       order by x.valid_from desc
       limit 1
    ) v
    left join lateral (
      select x.valid_from
        from public.market_price_version x
       where x.market_id = p_market_id and x.type_id = t.type_id and x.valid_from > v.valid_from
       order by x.valid_from
       limit 1
    ) n on true
   where v.strategy is distinct from 0
$$;

grant execute on function public.market_price_versions_at(smallint, integer[], timestamptz) to anon, authenticated, service_role;

-- The same for the Sheets price_data route with `at=`: some types of one
-- market at a past moment, as one json array.
create or replace function public.market_price_history(market_id text, type_ids integer[], as_of timestamptz)
returns json
language sql
stable
as $$
  select coalesce(
    json_agg(
      json_build_object(
        'type_id',     p.type_id,
        'buy_max',     p.buy_max,
        'sell_min',    p.sell_min,
        'strategy',    p.strategy,
        'valid_from',  p.valid_from,
        'valid_until', p.valid_until
      )
      order by p.type_id
    ),
    '[]'::json
  )
  from public.market_price_market m
  cross join lateral public.market_price_versions_at(m.id, type_ids, as_of) p
  where m.name = market_price_history.market_id
$$;

grant execute on function public.market_price_history(text, integer[], timestamptz) to anon, authenticated, service_role;

-- market_price_snapshot: one market's prices as of a moment, as one json array
-- (PostgREST's max_rows cap never cuts a json value).
--
-- as_of null means live, and the two cases are separate branches on purpose.
-- Live is the market's rows of market_price_current, about 20,000, read
-- through its primary key. A past moment is market_price_versions_at() for
-- each type the market ever priced; the list of types comes from a skip scan
-- of the primary key (one probe for each type), never a pass over the
-- history.
--
-- SECURITY INVOKER, like every other function here; safe because the tables
-- are world-readable by design.
create or replace function public.market_price_snapshot(market_id text, as_of timestamptz default null)
returns json
language plpgsql
stable
as $$
declare
  result json;
  v_market smallint;
  v_confirmed timestamptz;
begin
  select m.id, m.confirmed_at into v_market, v_confirmed
    from public.market_price_market m
   where m.name = market_price_snapshot.market_id;

  if as_of is null then
    select coalesce(
      json_agg(
        json_build_object(
          'type_id',  c.type_id,
          'buy_max',  c.buy_max,
          'sell_min', c.sell_min,
          'strategy', public.market_price_strategy_name(c.strategy),
          -- When this price took effect (how long it has stood unchanged) and
          -- when a run last confirmed it still stands.
          'since',    c.valid_from,
          'updated',  v_confirmed
        )
        order by c.type_id
      ),
      '[]'::json
    )
    into result
    from public.market_price_current c
    where c.market_id = v_market;
  else
    with recursive types as (
      (select v.type_id from public.market_price_version v
        where v.market_id = v_market order by v.type_id limit 1)
      union all
      select (select v.type_id from public.market_price_version v
               where v.market_id = v_market and v.type_id > t.type_id order by v.type_id limit 1)
        from types t
       where t.type_id is not null
    )
    select coalesce(
      json_agg(
        json_build_object(
          'type_id',  p.type_id,
          'buy_max',  p.buy_max,
          'sell_min', p.sell_min,
          'strategy', p.strategy,
          'since',    p.valid_from,
          'updated',  p.valid_until
        )
        order by p.type_id
      ),
      '[]'::json
    )
    into result
    from public.market_price_versions_at(
      v_market,
      array(select t.type_id from types t where t.type_id is not null),
      market_price_snapshot.as_of
    ) p;
  end if;
  return result;
end;
$$;

grant execute on function public.market_price_snapshot(text, timestamptz) to anon, authenticated, service_role;

-- market_price_at: one market's price for many (type, moment) pairs at once —
-- what /industry needs to price each job's material bill and product at the
-- moment the job was installed ("lift", docs/design-system/Industry.dc.html).
--
-- Each probe resolves to the version in effect at its moment: the row with the
-- latest valid_from at or before it. A moment before the capture began — the
-- market-prices job started 2026-08 and a job can be older — falls back to the
-- EARLIEST version instead, reported with exact = false so the caller can say
-- so rather than present a guess as a reading. An end mark (strategy 0, the
-- feed stopped pricing the type) is never an answer: the probe gets the last
-- real price before it, as it always did.
--
-- One index-only probe for each pair over the primary key of
-- market_price_version, which carries the prices; the LIMIT over the UNION
-- ALL stops after the first branch answers, so the fallback is read only when
-- nothing came before. An earlier shape, one sequential pass, ran past the
-- authenticated role's 8s statement_timeout on its first day.
--
-- Returns json rather than setof so PostgREST's max_rows cap (1000) never
-- truncates an answer. SECURITY INVOKER; safe because the tables are
-- world-readable by design.
create or replace function public.market_price_at(market_id text, probes jsonb)
returns json
language sql
stable
as $$
  select coalesce(
    json_agg(
      json_build_object(
        'type_id',  q.type_id,
        'as_of',    q.as_of,
        'buy_max',  p.buy_max,
        'sell_min', p.sell_min,
        'since',    p.valid_from,
        'exact',    (p.valid_from <= q.as_of)
      )
      order by q.type_id, q.as_of
    ),
    '[]'::json
  )
  from (
    select distinct type_id, as_of
    from jsonb_to_recordset(probes) as x(type_id bigint, as_of timestamptz)
  ) q
  cross join (
    select m.id from public.market_price_market m where m.name = market_price_at.market_id
  ) k
  cross join lateral (
    (
      select v.buy_max, v.sell_min, v.valid_from
      from public.market_price_version v
      where v.market_id = k.id and v.type_id = q.type_id and v.valid_from <= q.as_of
        and v.strategy is distinct from 0
      order by v.valid_from desc
      limit 1
    )
    union all
    (
      select v.buy_max, v.sell_min, v.valid_from
      from public.market_price_version v
      where v.market_id = k.id and v.type_id = q.type_id and v.valid_from > q.as_of
        and v.strategy is distinct from 0
      order by v.valid_from asc
      limit 1
    )
    limit 1
  ) p;
$$;

grant execute on function public.market_price_at(text, jsonb) to anon, authenticated, service_role;

-- ── The hourly write ────────────────────────────────────────────────────────
-- market_price_apply: the write before market_price_sync() below. Its caller
-- did the comparison and sent the changes: p_opened ([{ type_id, buy_max,
-- sell_min, strategy }]) and p_gone. Nothing calls it now. It stays for the
-- deployment before market_price_sync(), and a later migration drops it.
create or replace function public.market_price_apply(
  p_market text,
  p_opened jsonb,
  p_gone   integer[],
  p_now    timestamptz default now()
)
returns json
language plpgsql
set search_path to 'public'
as $$
declare
  v_market smallint;
  v_opened integer;
  v_gone   integer;
begin
  -- One writer at a time, so two runs cannot give a new market the same id or
  -- write one type twice.
  perform pg_advisory_xact_lock(hashtext('market_price_apply'));

  select m.id into v_market from public.market_price_market m where m.name = p_market;
  if v_market is null then
    insert into public.market_price_market (id, name)
    select coalesce(max(m.id), 0) + 1, p_market from public.market_price_market m
    returning id into v_market;
  end if;

  with opened as (
    select x.type_id, public.market_price_strategy_code(x.strategy) as strategy, x.buy_max, x.sell_min
      from jsonb_to_recordset(coalesce(p_opened, '[]'::jsonb))
           as x(type_id integer, buy_max numeric, sell_min numeric, strategy text)
  ), versions as (
    insert into public.market_price_version (valid_from, type_id, market_id, strategy, buy_max, sell_min)
    select p_now, o.type_id, v_market, o.strategy, o.buy_max, o.sell_min from opened o
  )
  insert into public.market_price_current (valid_from, type_id, market_id, strategy, buy_max, sell_min)
  select p_now, o.type_id, v_market, o.strategy, o.buy_max, o.sell_min from opened o
  on conflict (market_id, type_id) do update
    set valid_from = excluded.valid_from, strategy = excluded.strategy,
        buy_max = excluded.buy_max, sell_min = excluded.sell_min;
  get diagnostics v_opened = row_count;

  with gone as (
    delete from public.market_price_current c
     where c.market_id = v_market and c.type_id = any (coalesce(p_gone, '{}'::integer[]))
    returning c.type_id
  )
  insert into public.market_price_version (valid_from, type_id, market_id, strategy)
  select p_now, g.type_id, v_market, 0 from gone g;
  get diagnostics v_gone = row_count;

  update public.market_price_market set confirmed_at = p_now where id = v_market;
  return json_build_object('opened', v_opened, 'gone', v_gone);
end;
$$;

revoke execute on function public.market_price_apply(text, jsonb, integer[], timestamptz) from public, anon, authenticated;
grant execute on function public.market_price_apply(text, jsonb, integer[], timestamptz) to service_role;

-- One call for each market and run, one transaction. p_prices is the whole
-- feed of the market: [{ type_id, buy_max, sell_min, strategy }], prices at
-- two decimals (normalizePrices in src/jobs/marketPriceReconcile.js). The
-- comparison with the open rows is here, so the job never reads them:
--
--   a price or a strategy moved, or the type is new: a version, and the open row
--   a type is not in p_prices: an end mark (strategy 0), and no open row
--   nothing moved: no write
--
-- Absence means that the feed stopped pricing the type, so p_prices must be
-- complete. Do not call this with a part of a feed. The job refuses a
-- truncated feed (MIN_PLAUSIBLE_TYPES in src/gnfMarket.js), and an empty list
-- is refused here.
create or replace function public.market_price_sync(
  p_market text,
  p_prices jsonb,
  p_now    timestamptz default now()
)
returns json
language plpgsql
set search_path to 'public'
as $$
declare
  v_market    smallint;
  v_confirmed timestamptz;
  v_types     integer;
  v_opened    integer;
  v_gone      integer;
begin
  if jsonb_typeof(p_prices) is distinct from 'array' or jsonb_array_length(p_prices) = 0 then
    raise exception 'market_price_sync: no prices for %, refusing to close every type', p_market
      using errcode = '22023';
  end if;

  -- One writer at a time. The key is the one of market_price_apply(), so a run
  -- of an old deployment waits too. The open rows are read after the lock, so
  -- the comparison always sees the result of the run before it.
  perform pg_advisory_xact_lock(hashtext('market_price_apply'));

  select m.id, m.confirmed_at into v_market, v_confirmed
    from public.market_price_market m where m.name = p_market;
  if v_market is null then
    insert into public.market_price_market (id, name)
    select coalesce(max(m.id), 0) + 1, p_market from public.market_price_market m
    returning id into v_market;
  end if;

  -- Two runs side by side: the one with the older feed got the lock last. A
  -- newer feed is stored already, so the older one has nothing to add.
  if v_confirmed >= p_now then
    return json_build_object('types', jsonb_array_length(p_prices), 'opened', 0, 'gone', 0, 'stale', true);
  end if;

  with feed as (
    -- One row for each type. The last entry of a repeated type wins.
    select distinct on (x.type_id)
           x.type_id, public.market_price_strategy_code(x.strategy) as strategy, x.buy_max, x.sell_min
      from rows from (
             jsonb_to_recordset(p_prices) as (type_id integer, buy_max numeric, sell_min numeric, strategy text)
           ) with ordinality as x(type_id, buy_max, sell_min, strategy, n)
     order by x.type_id, x.n desc
  ), changes as (
    -- A full join, because Postgres has no statistics for the feed: it can
    -- only be a hash or a merge, never 20,000 passes over 20,000 rows.
    select coalesce(f.type_id, c.type_id) as type_id, f.type_id is null as gone,
           f.strategy, f.buy_max, f.sell_min
      from feed f
      full join (select o.* from public.market_price_current o where o.market_id = v_market) c
        on c.type_id = f.type_id
     where f.type_id is null
        or c.type_id is null
        or (f.strategy, round(f.buy_max, 2), round(f.sell_min, 2))
           is distinct from (c.strategy, round(c.buy_max, 2), round(c.sell_min, 2))
  ), versions as (
    insert into public.market_price_version (valid_from, type_id, market_id, strategy, buy_max, sell_min)
    select p_now, x.type_id, v_market, case when x.gone then 0 else x.strategy end, x.buy_max, x.sell_min
      from changes x
  ), opened as (
    insert into public.market_price_current (valid_from, type_id, market_id, strategy, buy_max, sell_min)
    select p_now, x.type_id, v_market, x.strategy, x.buy_max, x.sell_min from changes x where not x.gone
    on conflict (market_id, type_id) do update
      set valid_from = excluded.valid_from, strategy = excluded.strategy,
          buy_max = excluded.buy_max, sell_min = excluded.sell_min
  ), closed as (
    delete from public.market_price_current c
     where c.market_id = v_market and c.type_id = any (array(select x.type_id from changes x where x.gone))
  )
  select (select count(*) from feed), count(*) filter (where not x.gone), count(*) filter (where x.gone)
    into v_types, v_opened, v_gone
    from changes x;

  update public.market_price_market set confirmed_at = p_now where id = v_market;
  return json_build_object('types', v_types, 'opened', v_opened, 'gone', v_gone, 'stale', false);
end;
$$;

revoke execute on function public.market_price_sync(text, jsonb, timestamptz) from public, anon, authenticated;
grant execute on function public.market_price_sync(text, jsonb, timestamptz) to service_role;

-- ── market_order_book ─────────────────────────────────────────────────────
-- The sell orders for reaction gas at Jita 4-4, from public ESI
-- /markets/{region_id}/orders/, written hourly by the market-depth job. The
-- gas_purchase_plan MCP tool reads it to split one large purchase between
-- raw and compressed gas: a large buy walks up the book, so the best price
-- alone does not tell which form is cheaper for the whole quantity
-- (src/app/api/mcp/gasDepth.ts).
--
-- A snapshot, not a history: each run upserts the orders it saw and deletes
-- the rows of that type that the run did not see (captured_at older than the
-- run). Public game data with no player data in it, so world-readable like
-- market_price_over_time. Writes stay service-role.
create table public.market_order_book (
  order_id bigint not null,
  location_id bigint not null,
  volume_remain bigint not null,
  issued timestamptz,
  captured_at timestamptz not null,
  type_id integer not null,
  price numeric not null,
  -- The market preset this snapshot is for ('jita'), the same ids
  -- market_price_over_time uses.
  market text not null,
  primary key (market, order_id)
);

-- What the tool asks: one market's book for a few types, cheapest first.
create index market_order_book_type_idx on public.market_order_book (market, type_id, price);

alter table public.market_order_book enable row level security;
create policy "Everyone reads the order book" on public.market_order_book
  for select to anon, authenticated using (true);
grant select on public.market_order_book to anon, authenticated;
grant all    on public.market_order_book to service_role;

-- ── character_fitting_share: audience + widening policies ─────────────────
-- Placed after character_directory (not beside the share table) because these
-- expressions reference it, and a policy expression or function called by one
-- is parsed against the catalog at creation time.
--
-- Everything here runs as the QUERYING user — no SECURITY DEFINER — so every
-- table referenced inside a policy is filtered by its own RLS. That shapes the
-- whole design, the same way it shaped the mercenary-den layer: the owner's
-- corp/alliance must come from the world-readable character_directory (a
-- registration join would come up empty for anyone but the owner), and the
-- audience must be able to read the share rows aimed at them, or the widening
-- policy's probe of the share table would see nothing.

-- Members of the audience read the share rows aimed at them — the same
-- array/anon form as character_asset_share's audience policy, and load-bearing
-- for fitting_shared_with_caller() below, which sees exactly the rows this
-- policy (OR'd with "Users read own fitting shares") exposes. `to anon`
-- because a fully-public share row is world-readable; the widening policy on
-- character_fitting_over_time itself stays authenticated-only (a public fit is
-- visible to any signed-in user — the anonymous path is the signed link,
-- resolved through the service role).
create policy "Audience reads fitting shares aimed at them"
  on public.character_fitting_share
  for select
  to anon, authenticated
  using (public.share_audience_matches(corporation_ids, alliance_ids, secret));

-- True when the given fit carries a share whose audience covers the caller —
-- the audience is pinned on the row now, so this is one probe through
-- share_audience_matches(), no character_directory join. Same signature as the
-- level-era version, so the widening policy below is untouched. The parameters
-- are named after the (registration_id, fitting_id) pair that is a fit's
-- durable key — which is why the body qualifies them with the function name.
create or replace function public.fitting_shared_with_caller(registration_id uuid, fitting_id bigint)
returns boolean
language sql
stable
as $$
  select exists (
    select 1
    from public.character_fitting_share s
    where s.registration_id = fitting_shared_with_caller.registration_id
      and s.fitting_id = fitting_shared_with_caller.fitting_id
      and public.share_audience_matches(s.corporation_ids, s.alliance_ids, s.secret)
  );
$$;

grant execute on function public.fitting_shared_with_caller(uuid, bigint) to authenticated;

-- The widening itself: a second, additive SELECT policy (Postgres ORs
-- permissive policies for the same role) layered on top of "Users read own
-- fittings", inherited by the security_invoker character_fitting view. An
-- earlier version inlined this with the owner's affiliation joined from
-- registration and no audience policy on the share table — both RLS-filtered
-- as the querying user, so for the corp/alliance mate the subquery always came
-- up empty and the policy never matched anything.
create policy "Audience reads shared fittings"
  on public.character_fitting_over_time
  for select
  to authenticated
  using (public.fitting_shared_with_caller(registration_id, fitting_id));

-- ── corp_wallet_journal ───────────────────────────────────────────────────
-- ESI /corporations/{id}/wallets/{division}/journal/, written by the
-- corp-wallet-journal job.
create table public.corp_wallet_journal (
  corporation_id bigint not null,
  division smallint not null,
  entry_id bigint not null,
  date timestamptz not null,
  ref_type text not null,
  amount numeric(20, 2),
  balance numeric(20, 2),
  reason text,
  description text,
  first_party_id bigint,
  second_party_id bigint,
  context_id bigint,
  context_id_type text,
  tax numeric(20, 2),
  tax_receiver_id bigint,
  seen_at timestamptz not null default now(),
  primary key (corporation_id, division, entry_id)
);
create index corp_wallet_journal_corp_date_idx on public.corp_wallet_journal (corporation_id, date desc);
-- A ref_type over a window across every corporation the caller reads (the
-- /structure clone-bay footer). Not partial: PostgREST binds the list as a
-- parameter, which a generic plan cannot match to an index predicate.
create index corp_wallet_journal_ref_type_date_idx on public.corp_wallet_journal (ref_type, date desc);
-- A job's tax entries, by the job: industry_job_tax_facility() proves the
-- caller was taxed for a job with an `exists` probe by context_id (without
-- this the probe scanned the journal per batch), and the structure-measure
-- rollup looks a job's entries up the same way. Partial, since only tax
-- entries are ever looked up by context.
create index corp_wallet_journal_industry_tax_context_idx
  on public.corp_wallet_journal (context_id)
  where ref_type = 'industry_job_tax';

alter table public.corp_wallet_journal enable row level security;
create policy "Users read journal for own corps"
  on public.corp_wallet_journal
  for select
  to authenticated
  using (
    corporation_id in (
      select corporation_id from public.registration
      where user_id = (select auth.uid()) and corporation_id is not null
    )
  );

grant select on public.corp_wallet_journal to authenticated;
grant all    on public.corp_wallet_journal to service_role;

-- ── corp_wallet_transaction ───────────────────────────────────────────────
-- ESI /corporations/{id}/wallets/{division}/transactions/, written by the
-- corp-wallet-transactions job. Market transactions (buys and sells) pulled
-- from every corporation wallet division
-- (esi-wallet.read_corporation_wallets.v1), unioned into the market page beside
-- the per-character character_wallet_transaction rows. `registration_id` is the
-- registration whose token scanned the row; RLS scopes reads to that
-- character's owner, so a corp transaction is only visible to the player who
-- pulled it (like personal transactions). transaction_id is globally unique in
-- EVE, so it keys the table and dedupes across divisions and re-scans (first
-- scanner wins attribution). Corp transactions have no is_personal flag.
create table public.corp_wallet_transaction (
  transaction_id bigint primary key,
  registration_id uuid not null references public.registration(id) on delete cascade,
  corporation_id bigint not null,
  division smallint not null,
  date timestamptz not null,
  type_id bigint not null,
  quantity bigint not null,
  unit_price numeric(20, 2) not null,
  is_buy boolean not null,
  client_id bigint not null,
  location_id bigint not null,
  journal_ref_id bigint not null,
  seen_at timestamptz not null default now()
);
create index corp_wallet_transaction_registration_id_date_idx on public.corp_wallet_transaction (registration_id, date desc);

alter table public.corp_wallet_transaction enable row level security;
create policy "Users read own corp transactions"
  on public.corp_wallet_transaction
  for select
  to authenticated
  using (
    registration_id in (
      select id from public.registration where user_id = (select auth.uid())
    )
  );

grant select on public.corp_wallet_transaction to authenticated;
grant all    on public.corp_wallet_transaction to service_role;

-- ── corp_contract ─────────────────────────────────────────────────────────
-- ESI /corporations/{id}/contracts/, written by the corp-contracts job. The
-- corporation mirror of character_contract, keyed on the corporation rather
-- than the scanning character: whichever of the caller's characters holds the
-- scope this run, the corp's contract set is the same one. `registration_id`
-- records which registration's token last scanned the row (last scanner wins),
-- matching corp_wallet_transaction's attribution column; RLS scopes reads by
-- corporation like corp_wallet_journal, so every member of the corp who has
-- linked a character sees it. Like character_contract, the facts are frozen,
-- the acceptor and dates are updated in place, and the status is history in
-- corp_contract_status_over_time.
create table public.corp_contract (
  corporation_id bigint not null,
  contract_id bigint not null,
  registration_id uuid not null references public.registration(id) on delete cascade,
  type text not null,
  availability text not null,
  for_corporation boolean not null default false,
  issuer_id bigint not null,
  issuer_corporation_id bigint not null,
  assignee_id bigint,
  acceptor_id bigint,
  start_location_id bigint,
  end_location_id bigint,
  title text,
  price numeric(20, 2),
  reward numeric(20, 2),
  collateral numeric(20, 2),
  buyout numeric(20, 2),
  volume double precision,
  days_to_complete integer,
  date_issued timestamptz not null,
  date_expired timestamptz not null,
  date_accepted timestamptz,
  date_completed timestamptz,
  items_fetched_at timestamptz,
  seen_at timestamptz not null default now(),
  primary key (corporation_id, contract_id)
);
create index corp_contract_corporation_id_date_issued_idx
  on public.corp_contract (corporation_id, date_issued desc);
create index corp_contract_items_pending_idx
  on public.corp_contract (corporation_id) where items_fetched_at is null;

alter table public.corp_contract enable row level security;
create policy "Users read own corp contracts"
  on public.corp_contract
  for select
  to authenticated
  using (
    corporation_id in (
      select corporation_id from public.registration
      where user_id = (select auth.uid()) and corporation_id is not null
    )
  );

grant select on public.corp_contract to authenticated;
grant all    on public.corp_contract to service_role;

-- ── corp_contract_item ────────────────────────────────────────────────────
-- ESI /corporations/{id}/contracts/{contract_id}/items/, the corp twin of
-- character_contract_item. Fetched once per contract; never re-polled.
create table public.corp_contract_item (
  corporation_id bigint not null,
  contract_id bigint not null,
  record_id bigint not null,
  type_id bigint not null,
  quantity bigint not null,
  is_included boolean not null,
  is_singleton boolean not null,
  raw_quantity bigint,
  seen_at timestamptz not null default now(),
  primary key (corporation_id, contract_id, record_id),
  foreign key (corporation_id, contract_id)
    references public.corp_contract (corporation_id, contract_id) on delete cascade
);
create index corp_contract_item_type_id_idx on public.corp_contract_item (type_id);

alter table public.corp_contract_item enable row level security;
create policy "Users read own corp contract items"
  on public.corp_contract_item
  for select
  to authenticated
  using (
    corporation_id in (
      select corporation_id from public.registration
      where user_id = (select auth.uid()) and corporation_id is not null
    )
  );

grant select on public.corp_contract_item to authenticated;
grant all    on public.corp_contract_item to service_role;

-- ── contract status history ───────────────────────────────────────────────
-- The status of each private contract, as SCD-2 per owner, split out of
-- character_contract and corp_contract by migration
-- 20261009051339_contract_status_history.sql. docs/contract-status.md.
-- ── character_contract_status_over_time ────────────────────────────────────
-- One row per status a character's contract has held. valid_from is when the
-- status began: ESI's own date where it gives one (date_issued for
-- outstanding, date_accepted for in_progress, date_completed for the finished
-- states), else the scan that first saw it (cancelled, deleted, rejected,
-- failed and reversed carry no date in ESI). A change ends the current row at
-- the new row's valid_from, so the rows are contiguous. On the current row,
-- valid_until is its debut and means nothing; a status is never rewritten
-- while it holds.
create table public.character_contract_status_over_time (
  id bigint generated always as identity primary key,
  registration_id uuid not null,
  contract_id bigint not null,
  -- ESI's enum, kept as text so a new member lands rather than failing the
  -- extract: outstanding/in_progress/finished_issuer/finished_contractor/
  -- finished/cancelled/rejected/failed/deleted/reversed.
  status text not null,
  valid_from timestamptz not null,
  valid_until timestamptz not null,
  is_current boolean not null default true,
  foreign key (registration_id, contract_id)
    references public.character_contract (registration_id, contract_id) on delete cascade
);
create unique index character_contract_status_current_idx
  on public.character_contract_status_over_time (registration_id, contract_id) where is_current;
create index character_contract_status_history_idx
  on public.character_contract_status_over_time (registration_id, contract_id, valid_from);

-- ── corp_contract_status_over_time ─────────────────────────────────────────
-- The corporation mirror, keyed like corp_contract.
create table public.corp_contract_status_over_time (
  id bigint generated always as identity primary key,
  corporation_id bigint not null,
  contract_id bigint not null,
  status text not null,
  valid_from timestamptz not null,
  valid_until timestamptz not null,
  is_current boolean not null default true,
  foreign key (corporation_id, contract_id)
    references public.corp_contract (corporation_id, contract_id) on delete cascade
);
create unique index corp_contract_status_current_idx
  on public.corp_contract_status_over_time (corporation_id, contract_id) where is_current;
create index corp_contract_status_history_idx
  on public.corp_contract_status_over_time (corporation_id, contract_id, valid_from);

-- ── Views ──────────────────────────────────────────────────────────────────
create view public.character_contract_status with (security_invoker = on) as
  select id, registration_id, contract_id, status, valid_from, valid_until, is_current
  from public.character_contract_status_over_time
  where is_current;

create view public.corp_contract_status with (security_invoker = on) as
  select id, corporation_id, contract_id, status, valid_from, valid_until, is_current
  from public.corp_contract_status_over_time
  where is_current;

-- The facts with the current status beside them, column for column what the
-- tables carried before the status moved out. A contract stored without a
-- status yet (a run that died between the two writes) reads as null status.
create view public.character_contract_with_status with (security_invoker = on) as
  select c.*, s.status, s.valid_from as status_since
  from public.character_contract c
  left join public.character_contract_status_over_time s
    on s.registration_id = c.registration_id and s.contract_id = c.contract_id and s.is_current;

create view public.corp_contract_with_status with (security_invoker = on) as
  select c.*, s.status, s.valid_from as status_since
  from public.corp_contract c
  left join public.corp_contract_status_over_time s
    on s.corporation_id = c.corporation_id and s.contract_id = c.contract_id and s.is_current;

-- ── Access: the same owners who read the contracts ─────────────────────────
alter table public.character_contract_status_over_time enable row level security;
create policy "Users read own contract statuses"
  on public.character_contract_status_over_time
  for select
  to authenticated
  using (
    registration_id in (
      select id from public.registration where user_id = (select auth.uid())
    )
  );

alter table public.corp_contract_status_over_time enable row level security;
create policy "Users read own corp contract statuses"
  on public.corp_contract_status_over_time
  for select
  to authenticated
  using (
    corporation_id in (
      select corporation_id from public.registration
      where user_id = (select auth.uid()) and corporation_id is not null
    )
  );

grant select on public.character_contract_status_over_time, public.corp_contract_status_over_time,
  public.character_contract_status, public.corp_contract_status,
  public.character_contract_with_status, public.corp_contract_with_status to authenticated;
grant all on public.character_contract_status_over_time, public.corp_contract_status_over_time to service_role;
grant select on public.character_contract_status, public.corp_contract_status,
  public.character_contract_with_status, public.corp_contract_with_status to service_role;

-- ── The extract's writers ──────────────────────────────────────────────────
-- Reconcile one owner's statuses against the contracts ESI just listed, in one
-- round trip. p_statuses is [{ contract_id, status, since }], `since` being
-- when the status began (contractStatus in src/jobs/contractFields.js). For
-- each listed contract:
--
--   - same status as its current row: nothing is written;
--   - a different status: the current row ends and a new one starts, both at
--     `since`, never earlier than the row being ended began;
--   - no status yet: its first row starts at `since`.
--
-- A contract ESI no longer lists (it aged out of the 30-day window) keeps its
-- last status: leaving the listing is not a change of state. Only contracts
-- whose facts are stored get a row, so the caller writes the facts first.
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

-- Service role only: every public function is executable by anon and
-- authenticated by default, and these write.
revoke execute on function public.character_contract_status_sync(uuid, jsonb) from public, anon, authenticated;
revoke execute on function public.corp_contract_status_sync(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.character_contract_status_sync(uuid, jsonb) to service_role;
grant execute on function public.corp_contract_status_sync(bigint, jsonb) to service_role;

-- ── Trade counterparties, for the universe-names job ──────────────────────
-- Every party id (issuer, issuer's corporation, acceptor) of a finished item
-- exchange or auction accepted since p_since, across both contract views,
-- deduplicated here and answered as one array. resolveTradeCounterpartyNames
-- (src/resolveNames.js) names them so the market page can say who a trade was
-- with. It used to page each view 1,000 rows at a time with OFFSET: 271K
-- matching corp rows were 272 requests, each repeating the contract × status
-- join from the top — ~343s of database time and ~13 GB of disk and temp IO
-- per run, to find ~9.5K distinct ids. One pass is ~1.2s (2026-11-13,
-- 20261117013400). An array rather than a set so PostgREST's 1,000-row
-- max_rows cap never truncates it. Read-only, but service role only like the
-- job that calls it.
create or replace function public.trade_contract_party_ids(p_since timestamptz)
returns bigint[]
language sql
stable
set search_path = public
as $$
  select coalesce(array_agg(d.id), '{}')
  from (
    select distinct t.id
    from (
      select unnest(array[c.issuer_id, c.issuer_corporation_id, c.acceptor_id]) as id
      from public.character_contract_with_status c
      where c.status = 'finished'
        and c.type in ('item_exchange', 'auction')
        and c.date_accepted >= p_since
      union all
      select unnest(array[c.issuer_id, c.issuer_corporation_id, c.acceptor_id])
      from public.corp_contract_with_status c
      where c.status = 'finished'
        and c.type in ('item_exchange', 'auction')
        and c.date_accepted >= p_since
    ) t
    where t.id > 0
  ) d
$$;

revoke execute on function public.trade_contract_party_ids(timestamptz) from public, anon, authenticated;
grant execute on function public.trade_contract_party_ids(timestamptz) to service_role;


-- ── public contracts ──────────────────────────────────────────────────────
-- ESI /contracts/public/{region_id}/ and /contracts/public/items/{contract_id}/
-- (no token), written by the public-contracts job every 15 minutes: every
-- public contract listed since the extract started, open or closed, never
-- deleted. The facts are frozen at issue, so they live in public_contract,
-- written once; the status moves, so it lives in the SCD-2
-- public_contract_status_over_time (view public_contract_status). ESI lists
-- only outstanding contracts, so a closure is inferred from a contract
-- missing from a complete listing of its region. docs/public-contracts.md.
-- ── public_contract: the facts, written once ───────────────────────────────
create table public.public_contract (
  contract_id bigint primary key,
  region_id bigint not null,
  -- ESI enum, kept as text: unknown/item_exchange/auction/courier/loan.
  type text not null,
  issuer_id bigint not null,
  issuer_corporation_id bigint not null,
  for_corporation boolean not null default false,
  start_location_id bigint,
  end_location_id bigint,
  title text,
  -- Null where the contract type has no such field (a courier has no price),
  -- never 0: "not applicable" and "zero ISK" are different facts.
  price numeric(20, 2),
  reward numeric(20, 2),
  collateral numeric(20, 2),
  buyout numeric(20, 2),
  volume double precision,
  days_to_complete integer,
  date_issued timestamptz not null,
  date_expired timestamptz not null,
  -- Resolved by the EVE Ref archive (public-contracts-archive) only where
  -- start_location_id is an NPC station; null in a player structure.
  system_id bigint,
  constellation_id bigint,
  station_id bigint,
  -- The snapshot time (ESI Last-Modified, or the archive's scrape_end) of the
  -- first listing that held it.
  first_seen_at timestamptz not null,
  -- The extract's own bookkeeping, set once: when the item list was pulled,
  -- and how ESI answered (200 with items, or 204/404 once the contract had
  -- already gone). Null means still owed a pull.
  items_fetched_at timestamptz,
  items_status smallint
);

create index public_contract_region_id_idx on public.public_contract (region_id);
-- The item backlog, newest first (public_contract_items_owed()).
create index public_contract_items_pending_idx
  on public.public_contract (date_issued desc)
  where items_fetched_at is null and type in ('item_exchange', 'auction');
-- Intel lookups: what a corporation or a pilot has put up.
create index public_contract_issuer_corporation_id_idx on public.public_contract (issuer_corporation_id);
create index public_contract_issuer_id_idx on public.public_contract (issuer_id);
create index public_contract_system_id_idx on public.public_contract (system_id);

-- ── public_contract_status_over_time: the status, as SCD-2 ─────────────────
-- One row per status a contract has held: 'outstanding' while listed, then
-- 'expired' or 'gone' once missing from a complete listing, and 'outstanding'
-- again if a later listing holds it after all.
--
-- valid_from is the snapshot time of the first listing that showed the
-- status. On a superseded row, valid_until is the snapshot time of the LAST
-- listing that confirmed it, so the gap between a row's valid_until and the
-- next row's valid_from is the window in which the change happened. On the
-- current row valid_until is its debut and means nothing: a status is never
-- rewritten while it holds (the region's observed_at is the last sighting),
-- the way the asset extracts stopped touching unchanged rows (2026-10-05).
create table public.public_contract_status_over_time (
  id bigint generated always as identity primary key,
  contract_id bigint not null references public.public_contract (contract_id),
  -- A frozen copy of public_contract.region_id. The sweep asks "what is
  -- outstanding in this region" once per region per run, and answering it
  -- from this table alone keeps that a single partial-index scan.
  region_id bigint not null,
  status text not null check (status in ('outstanding', 'expired', 'gone')),
  valid_from timestamptz not null,
  valid_until timestamptz not null,
  is_current boolean not null default true
);

-- One current status per contract.
create unique index public_contract_status_current_idx
  on public.public_contract_status_over_time (contract_id) where is_current;
-- A contract's history, and the sweep's "has it ever had a status" probe.
create index public_contract_status_history_idx
  on public.public_contract_status_over_time (contract_id, valid_from);
-- The sweep's "outstanding here but not listed" scan.
create index public_contract_status_outstanding_idx
  on public.public_contract_status_over_time (region_id) where is_current and status = 'outstanding';
-- "What closed recently".
create index public_contract_status_closed_idx
  on public.public_contract_status_over_time (valid_from) where is_current and status <> 'outstanding';

create view public.public_contract_status with (security_invoker = on) as
  select id, contract_id, region_id, status, valid_from, valid_until, is_current
  from public.public_contract_status_over_time
  where is_current;

-- ── public_contract_item ───────────────────────────────────────────────────
create table public.public_contract_item (
  contract_id bigint not null references public.public_contract (contract_id),
  record_id bigint not null,
  type_id bigint not null,
  quantity bigint not null,
  -- False on an item the issuer asks FOR rather than offers.
  is_included boolean not null,
  is_blueprint_copy boolean,
  item_id bigint,
  material_efficiency integer,
  time_efficiency integer,
  -- Runs left on a copy; -1 on an original.
  runs integer,
  primary key (contract_id, record_id)
);
create index public_contract_item_type_id_idx on public.public_contract_item (type_id);

-- ── From the EVE Ref archive only (docs/public-contracts-archive.md) ───────
-- One row per bid on an auction. A bid is frozen once placed; a contract's
-- bids only grow.
create table public.public_contract_bid (
  bid_id bigint primary key,
  contract_id bigint not null references public.public_contract (contract_id),
  amount numeric(20, 2) not null,
  date_bid timestamptz not null
);
create index public_contract_bid_contract_id_idx on public.public_contract_bid (contract_id);

-- A mutated (Abyssal) module on a contract. Keyed on (contract_id, item_id),
-- not item_id alone: a mutated module keeps its item id when it is resold, so
-- the same item turns up on contract after contract.
create table public.public_contract_dynamic_item (
  contract_id bigint not null references public.public_contract (contract_id),
  item_id bigint not null,
  -- The module it was before mutation.
  source_type_id bigint not null,
  -- The mutaplasmid applied.
  mutator_type_id bigint not null,
  -- The character who rolled it.
  created_by bigint not null,
  primary key (contract_id, item_id)
);
create index public_contract_dynamic_item_item_id_idx on public.public_contract_dynamic_item (item_id);
create index public_contract_dynamic_item_source_type_id_idx on public.public_contract_dynamic_item (source_type_id);

-- The roll. A mutation is permanent, so these are keyed on the item alone and
-- written once however many contracts the item appears on. No foreign key:
-- item_id is not unique in public_contract_dynamic_item.
create table public.public_contract_dynamic_item_attribute (
  item_id bigint not null,
  attribute_id integer not null,
  value double precision not null,
  primary key (item_id, attribute_id)
);

create table public.public_contract_dynamic_item_effect (
  item_id bigint not null,
  effect_id integer not null,
  is_default boolean not null,
  primary key (item_id, effect_id)
);

-- ── public_contract_region: the extract's state per region ─────────────────
-- The snapshot last reconciled, and when ESI's cache of it expires, so a run
-- asks ESI only about regions with a newer snapshot due.
create table public.public_contract_region (
  region_id bigint primary key,
  -- ESI Last-Modified of the last snapshot reconciled.
  observed_at timestamptz,
  -- ESI Expires of that snapshot. The region is not asked again before it.
  expires_at timestamptz,
  open_contracts integer not null default 0,
  -- The last listing ended on a full page, so ESI may have cut off its newest
  -- contracts (The Forge is served as exactly 35 full pages). Closures stay
  -- right; the newest contracts there are just not stored yet.
  capped boolean not null default false,
  -- Set while a listing has shrunk implausibly (see src/jobs/publicContractFields.js,
  -- shrinkVerdict); cleared once a listing is accepted.
  suspect_since timestamptz,
  checked_at timestamptz not null default now()
);

-- ── Access ─────────────────────────────────────────────────────────────────
-- Public data that anyone can read in the game client, but gathered here as
-- intel, so it is for signed-in members only: no anon policy. The extract
-- writes with the service role, which may insert and update but never delete:
-- the default privileges hand it ALL, so DELETE and TRUNCATE are revoked below.
alter table public.public_contract enable row level security;
alter table public.public_contract_status_over_time enable row level security;
alter table public.public_contract_item enable row level security;
alter table public.public_contract_region enable row level security;

create policy "Members read public contracts" on public.public_contract
  for select to authenticated using (true);
create policy "Members read public contract statuses" on public.public_contract_status_over_time
  for select to authenticated using (true);
create policy "Members read public contract items" on public.public_contract_item
  for select to authenticated using (true);
create policy "Members read public contract regions" on public.public_contract_region
  for select to authenticated using (true);
alter table public.public_contract_bid enable row level security;
alter table public.public_contract_dynamic_item enable row level security;
alter table public.public_contract_dynamic_item_attribute enable row level security;
alter table public.public_contract_dynamic_item_effect enable row level security;
create policy "Members read public contract bids" on public.public_contract_bid
  for select to authenticated using (true);
create policy "Members read public contract dynamic items" on public.public_contract_dynamic_item
  for select to authenticated using (true);
create policy "Members read public contract dynamic item attributes" on public.public_contract_dynamic_item_attribute
  for select to authenticated using (true);
create policy "Members read public contract dynamic item effects" on public.public_contract_dynamic_item_effect
  for select to authenticated using (true);

grant select on public.public_contract, public.public_contract_status_over_time, public.public_contract_status,
  public.public_contract_item, public.public_contract_region to authenticated;
grant select, insert, update on public.public_contract, public.public_contract_status_over_time,
  public.public_contract_item, public.public_contract_region to service_role;
grant select on public.public_contract_status to service_role;
grant select on public.public_contract_bid, public.public_contract_dynamic_item,
  public.public_contract_dynamic_item_attribute, public.public_contract_dynamic_item_effect to authenticated;
grant select, insert, update on public.public_contract_bid, public.public_contract_dynamic_item,
  public.public_contract_dynamic_item_attribute, public.public_contract_dynamic_item_effect to service_role;
revoke delete, truncate on public.public_contract, public.public_contract_status_over_time,
  public.public_contract_status, public.public_contract_item, public.public_contract_region,
  public.public_contract_bid, public.public_contract_dynamic_item,
  public.public_contract_dynamic_item_attribute, public.public_contract_dynamic_item_effect
  from service_role;

-- ── public_contract_sweep() ────────────────────────────────────────────────
-- Reconcile one region's statuses against a complete listing, in one round
-- trip:
--
--   1. every outstanding contract of the region the listing lacks becomes
--      'expired' or 'gone',
--   2. every listed contract whose current status is closed becomes
--      'outstanding' again (a listing we wrongly accepted as complete must not
--      close it for good),
--   3. the listed ids with no status at all come back as new, for the caller
--      to store and then open with public_contract_open().
--
-- Each change closes the current row (valid_until: the previous snapshot,
-- the last that confirmed it) and opens a new one (valid_from: this snapshot).
-- The caller passes only listings it has checked for completeness
-- (listingCheck in src/jobs/publicContractFields.js). The id list is joined,
-- never scanned with `= any`, so The Forge's ~35k ids cost one hash anti-join
-- rather than a scan per outstanding row.
create or replace function public.public_contract_sweep(
  p_region_id bigint,
  p_contract_ids bigint[],
  p_observed_at timestamptz,
  p_previous_observed_at timestamptz
)
returns jsonb
language plpgsql
volatile
set search_path = public
as $$
declare
  closing bigint[];
  reopening bigint[];
  new_ids bigint[];
begin
  with superseded as (
    update public.public_contract_status_over_time s
       set is_current = false,
           valid_until = coalesce(p_previous_observed_at, s.valid_from)
     where s.region_id = p_region_id
       and s.is_current
       and s.status = 'outstanding'
       and not exists (select 1 from unnest(p_contract_ids) as l(id) where l.id = s.contract_id)
    returning s.contract_id
  )
  select coalesce(array_agg(contract_id), '{}') into closing from superseded;

  insert into public.public_contract_status_over_time (contract_id, region_id, status, valid_from, valid_until)
  select c.contract_id, p_region_id,
         case when c.date_expired <= p_observed_at then 'expired' else 'gone' end,
         p_observed_at, p_observed_at
    from public.public_contract c
   where c.contract_id = any (closing);

  with superseded as (
    update public.public_contract_status_over_time s
       set is_current = false,
           valid_until = coalesce(p_previous_observed_at, s.valid_from)
     where s.is_current
       and s.status <> 'outstanding'
       and s.contract_id in (select l.id from unnest(p_contract_ids) as l(id))
    returning s.contract_id
  )
  select coalesce(array_agg(contract_id), '{}') into reopening from superseded;

  insert into public.public_contract_status_over_time (contract_id, region_id, status, valid_from, valid_until)
  select r.id, p_region_id, 'outstanding', p_observed_at, p_observed_at
    from unnest(reopening) as r(id);

  select coalesce(array_agg(l.id), '{}')
    into new_ids
    from (select distinct id from unnest(p_contract_ids) as u(id)) as l
   where not exists (select 1 from public.public_contract_status_over_time s where s.contract_id = l.id);

  return jsonb_build_object(
    'closed', cardinality(closing),
    'reopened', cardinality(reopening),
    'new_ids', to_jsonb(new_ids)
  );
end;
$$;

-- ── public_contract_open() ─────────────────────────────────────────────────
-- Give each stored contract that has no status yet its first one,
-- 'outstanding' from this snapshot. The caller stores the facts of the new ids
-- public_contract_sweep() answered, then calls this. Idempotent: a contract
-- that already has a status is skipped, so a run that died between the two
-- calls is finished by the next one (the sweep answers the same ids as new).
create or replace function public.public_contract_open(
  p_region_id bigint,
  p_contract_ids bigint[],
  p_observed_at timestamptz
)
returns integer
language plpgsql
volatile
set search_path = public
as $$
declare
  opened integer;
begin
  insert into public.public_contract_status_over_time (contract_id, region_id, status, valid_from, valid_until)
  select c.contract_id, p_region_id, 'outstanding', p_observed_at, p_observed_at
    from public.public_contract c
   where c.contract_id in (select distinct l.id from unnest(p_contract_ids) as l(id))
     and not exists (select 1 from public.public_contract_status_over_time s where s.contract_id = c.contract_id);
  get diagnostics opened = row_count;
  return opened;
end;
$$;

-- ── public_contract_items_owed() ───────────────────────────────────────────
-- The newest outstanding item exchanges and auctions whose items have not
-- been pulled yet. A courier is never owed: ESI answers its items with a 400.
create or replace function public.public_contract_items_owed(p_limit integer)
returns setof bigint
language sql
stable
set search_path = public
as $$
  select c.contract_id
    from public.public_contract c
    join public.public_contract_status_over_time s
      on s.contract_id = c.contract_id and s.is_current and s.status = 'outstanding'
   where c.items_fetched_at is null
     and c.type in ('item_exchange', 'auction')
   order by c.date_issued desc
   limit p_limit;
$$;

-- Service role only: every public function is executable by anon and
-- authenticated by default, and these write or serve only the extract.
revoke execute on function public.public_contract_sweep(bigint, bigint[], timestamptz, timestamptz) from public, anon, authenticated;
revoke execute on function public.public_contract_open(bigint, bigint[], timestamptz) from public, anon, authenticated;
revoke execute on function public.public_contract_items_owed(integer) from public, anon, authenticated;
grant execute on function public.public_contract_sweep(bigint, bigint[], timestamptz, timestamptz) to service_role;
grant execute on function public.public_contract_open(bigint, bigint[], timestamptz) to service_role;
grant execute on function public.public_contract_items_owed(integer) to service_role;


-- ── corp_asset_version ───────────────────────────────────────────────────
-- ESI /corporations/{id}/assets/ (esi-assets.read_corporation_assets.v1),
-- written by the corp-assets job. SCD Type 2 history of a corporation's assets,
-- mirroring character_asset_over_time for per-character assets: is_current=true
-- rows form the current snapshot, an unchanged item is not written, and a new
-- row is inserted when anything changes (old row closed: is_current false,
-- valid_until = the run's clock). "Last seen" for an open row is the corp's
-- corp-assets heartbeat. Sourced from the same ESI pull that feeds
-- corp_structure_rig.
-- The table was corp_asset_over_time until the location split
-- (docs/sharing-layer/14-corp-asset-share.md, PR 1; the corp twin of
-- 11-location-split.md): its location columns now hold only a parent that is
-- another asset of the same corporation, and a root item's place lives in
-- corp_asset_location below. The corp_asset_over_time and corp_asset views put
-- the two back together.
create table public.corp_asset_version (
  id bigint generated always as identity primary key,
  item_id bigint not null,
  corporation_id bigint not null,
  type_id bigint not null,
  location_id bigint,
  location_flag text,
  location_type text,
  quantity bigint,
  is_singleton boolean,
  is_blueprint_copy boolean,
  is_current boolean not null default true,
  valid_from timestamptz not null default now(),
  valid_until timestamptz not null default now()
);
create index corp_asset_version_corporation_id_idx on public.corp_asset_version (corporation_id);
-- At most one live row per item; also the conflict target the reconcile relies on.
create unique index corp_asset_version_current_item_idx on public.corp_asset_version (item_id) where is_current;
-- Time-travel lookups walking an item's version history.
create index corp_asset_version_item_id_idx on public.corp_asset_version (item_id, valid_until desc);
-- Location lookups, as for character_asset_over_time above.
create index corp_asset_version_current_location_idx on public.corp_asset_version (location_id) where is_current;
-- Children of an item among closed rows: the time-travel descent in
-- corp_asset_filter_at(), twin of character_asset_version_history_location_idx.
create index corp_asset_version_history_location_idx on public.corp_asset_version (location_id, valid_until desc) where not is_current;

alter table public.corp_asset_version enable row level security;
create policy "Users read assets for own corps"
  on public.corp_asset_version
  for select
  to authenticated
  using (
    corporation_id in (
      select corporation_id from public.registration
      where user_id = (select auth.uid()) and corporation_id is not null
    )
  );

grant select on public.corp_asset_version to authenticated;
grant all    on public.corp_asset_version to service_role;

-- ── the corp place ────────────────────────────────────────────────────────
create table public.corp_asset_location (
  asset_id bigint primary key references public.corp_asset_version (id) on delete cascade,
  -- Denormalized from the version row, so the member policy is one indexed
  -- probe rather than a join back to the asset table.
  corporation_id bigint not null,
  location_id bigint not null,
  location_flag text,
  location_type text
);
create index corp_asset_location_location_id_idx on public.corp_asset_location (location_id);
create index corp_asset_location_corporation_id_idx on public.corp_asset_location (corporation_id);

alter table public.corp_asset_location enable row level security;
create policy "Users read asset locations for own corps"
  on public.corp_asset_location
  for select
  to authenticated
  using (
    corporation_id in (
      select corporation_id from public.registration
      where user_id = (select auth.uid()) and corporation_id is not null
    )
  );

-- anon holds the grant but no policy, so it reads no rows: once a corp share
-- can be public, the views join this table under anon, and a view anon may
-- read must not fail on it.
revoke all on public.corp_asset_location from anon, authenticated;
grant select on public.corp_asset_location to anon, authenticated;
grant all on public.corp_asset_location to service_role;

-- ── the corp views ────────────────────────────────────────────────────────
-- The character view's three branches, for the same reasons: a filter on
-- location_id reaches an index in each; a parent link shows only when the
-- caller can see the parent row; a root's place comes from the members-only
-- table.
create view public.corp_asset_over_time with (security_invoker = on) as
  -- 1. A parent link the caller can see.
  select v.id, v.item_id, v.corporation_id, v.type_id,
         v.location_id, v.location_flag, v.location_type,
         v.quantity, v.is_singleton, v.is_blueprint_copy, v.is_current, v.valid_from, v.valid_until
  from public.corp_asset_version v
  where v.location_id is not null
    and exists (select 1 from public.corp_asset_version p where p.item_id = v.location_id and p.is_current)
  union all
  -- 2. A parent link the caller cannot see: reads null, flag and type
  --    included, so the row says nothing about what holds it.
  select v.id, v.item_id, v.corporation_id, v.type_id,
         null::bigint, null::text, null::text,
         v.quantity, v.is_singleton, v.is_blueprint_copy, v.is_current, v.valid_from, v.valid_until
  from public.corp_asset_version v
  where v.location_id is not null
    and not exists (select 1 from public.corp_asset_version p where p.item_id = v.location_id and p.is_current)
  union all
  -- 3. A root item and its place, from the members-only table.
  select v.id, v.item_id, v.corporation_id, v.type_id,
         l.location_id, l.location_flag, l.location_type,
         v.quantity, v.is_singleton, v.is_blueprint_copy, v.is_current, v.valid_from, v.valid_until
  from public.corp_asset_version v
  left join public.corp_asset_location l on l.asset_id = v.id
  where v.location_id is null;

create view public.corp_asset with (security_invoker = on) as
  select * from public.corp_asset_over_time where is_current;

grant select on public.corp_asset_over_time to anon, authenticated, service_role;
grant select on public.corp_asset           to anon, authenticated, service_role;

-- The widening policy of phase 14, PR 3 (docs/sharing-layer/14-corp-asset-share.md),
-- and the sanctioned SECURITY DEFINER behind it: a corp share on an office,
-- container or ship opens the item and everything inside it, to any depth,
-- purely through RLS. Defined here rather than beside corp_asset_share because
-- a SQL function body is parsed at creation and this one reads
-- corp_asset_version, declared above.
--
-- NOT the per-row twin of asset_share_covers(item, registration): that shape
-- climbs from the candidate row, so the policy walks for every row the member
-- policy does not already grant — measured at 5.1 s for a member's unfiltered
-- corp_asset read and 12.5 s for the live corp_asset_location_summary(), past
-- the 8 s statement_timeout `authenticated` carries. Instead the walk runs ONCE
-- per query and DESCENDS: argument-free and stable, so the planner evaluates it
-- into a hashed subplan (the my_tenant_structure_ids() shape), which holds the
-- same summary at 159 ms against a 121 ms baseline.
--
-- Testing item_id alone is sound because corp_asset_version_current_item_idx is
-- unique on (item_id) where is_current across every corporation, and the policy
-- grants current rows only — so an id in the covered set identifies exactly one
-- row and a share can never reach another corporation's hangar.
--
-- The definer exception is safe because the function returns only item ids the
-- policy is about to grant (it is the grant, not a window past it), reads only
-- parentage columns plus the share table, resolves audiences through
-- share_audience_matches() — whose my_*_ids() still see the CALLER inside a
-- definer — and pins search_path while revoked from public. It reads
-- corp_asset_location only to find a shared place's roots and returns item ids,
-- never places: a shared root's place stays members-only unless a share names
-- that very place ("Audience reads places a corp share names" below).
--
-- The descent stays inside the grantor corporation, and follows CURRENT
-- children only: where the upward walk took each item's best-known parent and
-- bridged a container that momentarily left the snapshot, here an item whose
-- container has no current row is uncovered until the next extract restores it.
create or replace function public.corp_shared_item_ids()
returns setof bigint
language sql
stable
security definer
set search_path = public
as $$
  with recursive
    matching_shares as (
      select s.corporation_id, s.item_id
      from corp_asset_share s
      where share_audience_matches(s.corporation_ids, s.alliance_ids, s.secret)
        and corp_share_author_active(s.corporation_id, s.created_by)
    ),
    walk (corporation_id, node, depth) as (
      select m.corporation_id, m.item_id, 0
      from matching_shares m
      union all
      -- A place share (docs/sharing-layer/15-place-share.md): the grantor
      -- corporation's current roots at the place, entering at depth 1 so the
      -- descent reaches the same 16 levels under the subject a climb does.
      select m.corporation_id, v.item_id, 1
      from matching_shares m
      join corp_asset_location l
        on l.location_id = m.item_id
       and l.corporation_id = m.corporation_id
      join corp_asset_version v
        on v.id = l.asset_id
       and v.is_current
      union all
      select w.corporation_id, c.item_id, w.depth + 1
      from walk w
      join corp_asset_version c
        on c.location_id = w.node
       and c.corporation_id = w.corporation_id
       and c.is_current
      -- Depth 16 of descent, matching the 16 climbs asset_ancestors() and
      -- asset_share_covers() cap at.
      where w.depth < 16
    )
  select distinct node from walk;
$$;

revoke execute on function public.corp_shared_item_ids() from public;
grant execute on function public.corp_shared_item_ids() to anon, authenticated;

-- The widening policy. is_current keeps SCD-2 history closed: a share opens the
-- CURRENT view only — the same rows corp_asset shows a member. Permissive, so
-- it ORs with "Users read assets for own corps". `to anon` so a fully-public
-- share is readable signed-out.
create policy "Audience reads shared corp assets"
  on public.corp_asset_version
  for select
  to anon, authenticated
  using (is_current and item_id in (select public.corp_shared_item_ids()));

-- The corp twin of "Audience reads places a share names" (character side,
-- beside character_asset_share): a recipient of a corp place share reads the
-- place of the roots it covers, and of no other root.
create policy "Audience reads places a corp share names"
  on public.corp_asset_location
  for select
  to anon, authenticated
  using (
    (corporation_id, location_id) in (
      select s.corporation_id, s.item_id
      from public.corp_asset_share s
      where public.share_audience_matches(s.corporation_ids, s.alliance_ids, s.secret)
    )
  );

-- anon had no select on the corp asset table or its views before; RLS still
-- scopes anon to rows a public share covers (the member policy never matches a
-- null uid). corp_asset_location holds the grant with no policy, which is what
-- keeps a view anon may read from failing on it.
grant select on public.corp_asset_version to anon;


-- ── corp asset claim ───────────────────────────────────────────────────
-- One open row per item_id across the whole table (the partial unique index
-- above) is the right invariant — an EVE item names one object with one holder
-- — but each reconcile only looks up its *own* owner's rows, so an item that
-- changed hands looked new to whoever received it and its insert collided with
-- the previous holder's still-open row. This closes the open row for each
-- incoming item_id whoever holds it, then inserts the new versions, in one
-- transaction. See supabase/migrations/20260831043706_asset_handoff_claim.sql.
-- The holder is one across both hangars, not just within this table: the claim
-- also closes character_asset_version's open row for an incoming item, and
-- character_asset_claim() closes this table's (docs/ship-memory.md, "One
-- holder per item id").
--
-- SECURITY INVOKER on purpose: it carries no privilege of its own, so the fact
-- that a reconcile may expire another account's row rests on the caller holding
-- INSERT/UPDATE — which only service_role does. The advisory locks serialize
-- just the claim window, because the per-character workflow runs owners
-- concurrently and atomicity alone does not stop two of them racing for one
-- item under READ COMMITTED.
create or replace function public.corp_asset_claim(p_rows jsonb)
returns integer
language plpgsql
security invoker
set search_path to 'public'
as $$
declare
  v_items    bigint[];
  v_ids      bigint[];
  v_now      timestamptz;
  v_inserted integer;
begin
  if p_rows is null or jsonb_array_length(p_rows) = 0 then
    return 0;
  end if;

  select array_agg(distinct (r->>'item_id')::bigint),
         coalesce(min((r->>'valid_until')::timestamptz), now())
    into v_items, v_now
    from jsonb_array_elements(p_rows) r;

  -- Both locks, in character_asset_claim()'s order — character, then corp —
  -- so the two claims serialize against each other without deadlocking.
  perform pg_advisory_xact_lock(hashtext('public.character_asset_over_time')::bigint);
  perform pg_advisory_xact_lock(hashtext('public.corp_asset_over_time')::bigint);

  update public.corp_asset_version
     set is_current = false, valid_until = v_now
   where is_current
     and item_id = any (v_items);

  -- An item that left a character's hangar for the corporation's (given to
  -- the corp, or bought on a contract made out to it) is closed there on the
  -- same instant, rather than staying open in both hangars until the
  -- character's next character-assets run.
  update public.character_asset_version
     set is_current = false, valid_until = v_now
   where is_current
     and item_id = any (v_items);

  with inserted as (
    insert into public.corp_asset_version
      (item_id, corporation_id, type_id, location_id, location_flag, location_type,
       quantity, is_singleton, is_blueprint_copy, valid_until)
    select (r->>'item_id')::bigint,
           (r->>'corporation_id')::bigint,
           (r->>'type_id')::bigint,
           (r->>'location_id')::bigint,
           r->>'location_flag',
           r->>'location_type',
           (r->>'quantity')::bigint,
           (r->>'is_singleton')::boolean,
           coalesce((r->>'is_blueprint_copy')::boolean, false),
           coalesce((r->>'valid_until')::timestamptz, now())
      from jsonb_array_elements(p_rows) r
    returning id
  )
  select array_agg(id) into v_ids from inserted;
  v_inserted := coalesce(array_length(v_ids, 1), 0);

  insert into public.corp_asset_location (asset_id, corporation_id, location_id, location_flag, location_type)
  select v.id, v.corporation_id, v.location_id, v.location_flag, v.location_type
    from public.corp_asset_version v
   where v.id = any (v_ids)
     and v.location_id is not null
     and not exists (
       select 1
         from public.corp_asset_version p
        where p.is_current
          and p.item_id = v.location_id
          and p.corporation_id = v.corporation_id
     );

  update public.corp_asset_version v
     set location_id = null, location_flag = null, location_type = null
    from public.corp_asset_location l
   where l.asset_id = v.id
     and v.id = any (v_ids);

  with relinked as (
    delete from public.corp_asset_location l
     using public.corp_asset_version c, public.corp_asset_version p
     where c.id = l.asset_id
       and c.is_current
       and p.is_current
       and p.item_id = l.location_id
       and p.corporation_id = l.corporation_id
       and p.item_id = any (v_items)
    returning l.asset_id, l.location_id, l.location_flag, l.location_type
  )
  update public.corp_asset_version v
     set location_id = r.location_id, location_flag = r.location_flag, location_type = r.location_type
    from relinked r
   where v.id = r.asset_id;

  return v_inserted;
end
$$;

revoke execute on function public.corp_asset_claim(jsonb) from public, anon, authenticated;
grant execute on function public.corp_asset_claim(jsonb) to service_role;

-- ── corp_asset_stage ─────────────────────────────────────────────────────────
-- The pages of a corp-assets pull in progress (docs/corp-assets-stream.md). The
-- job sends each ESI page here as it arrives, and corp_asset_reconcile() below
-- compares the whole listing with the open rows after the last page.
--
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

-- ── corp_asset_reconcile() ───────────────────────────────────────────────────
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

-- ── item_memory_over_time ─────────────────────────────────────────────────
-- Ship memory (docs/ship-memory.md): one markdown text an item keeps about
-- itself, written by the player's AI over MCP in the ship's own voice, every
-- version kept. Keyed on item_id, so the memory belongs to the hull and passes
-- to a buyer; edit rights follow the one current asset row across both hangar
-- tables (the two claims above), tested by holds_item(). Migration
-- 20261101090426_item_memory.
create table public.item_memory_over_time (
  id bigint generated always as identity primary key,
  -- No foreign key: a memory outlives the asset row. A dead hull's memory
  -- stays on its id, and the share page of a dead hull still draws it.
  item_id bigint not null,
  -- Provenance only; it grants no write access. It lets an author keep reading
  -- what they wrote after the hull is sold. A deleted account leaves the text
  -- with the hull (set null), not a hole in the ship's history.
  written_by uuid default auth.uid() references auth.users (id) on delete set null,
  -- Who superseded this version. The RLS read policy needs it: Postgres checks
  -- an UPDATE's new row against the SELECT policy, so a buyer closing the
  -- seller's version must still be able to read it afterwards. That reveals
  -- nothing new, since the closer read it as the current text a moment before.
  closed_by uuid references auth.users (id) on delete set null,
  -- The type at write time, so a dead hull's memory still knows what it was.
  type_id bigint not null,
  body text not null check (char_length(btrim(body)) > 0 and char_length(body) <= 20000),
  -- The MCP client's name where the protocol supplies one, else 'mcp'; or
  -- 'reassembly' on a version item_memory_carry() opened.
  author text not null default 'mcp' check (char_length(author) between 1 and 200),
  is_current boolean not null default true,
  valid_from timestamptz not null default now(),
  -- As on the asset tables, an open row's valid_until means nothing (it is
  -- stamped at the insert); the close sets it to the moment it was superseded.
  valid_until timestamptz not null default now(),
  -- The item id this memory was carried from at a reassembly (docs/ship-memory.md
  -- "Reassembly"; migration 20261101220500). Set by item_memory_carry() on the
  -- first version under the new id and copied onto every later version by the
  -- trigger below, so the holder reads the pointer on the current row. Chained
  -- through the earlier id's versions, it is the ship's lineage, which the
  -- dossier walks. No column grant: a direct write cannot name it.
  carried_from_item_id bigint
);

-- One current memory per item, and the guard item_memory_write() leans on
-- when two first writes race.
create unique index item_memory_over_time_current_idx
  on public.item_memory_over_time (item_id) where is_current;
-- An item's versions, newest first ("written N times, last on …").
create index item_memory_over_time_item_idx
  on public.item_memory_over_time (item_id, valid_from desc);
-- The two account branches of the read policy, and the set-null cascades.
create index item_memory_over_time_written_by_idx
  on public.item_memory_over_time (written_by);
create index item_memory_over_time_closed_by_idx
  on public.item_memory_over_time (closed_by);

create view public.item_memory with (security_invoker = on) as
  select * from public.item_memory_over_time where is_current;

-- A version that supersedes another keeps its lineage pointer. The version
-- just closed is readable to the writer under RLS (closed_by is them), so this
-- runs with the caller's rights and reads nothing they could not. A row that
-- names its own pointer (the carry) keeps it.
create or replace function public.item_memory_inherit_lineage()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if new.carried_from_item_id is null then
    select m.carried_from_item_id into new.carried_from_item_id
    from public.item_memory_over_time m
    where m.item_id = new.item_id and not m.is_current
    order by m.valid_until desc, m.id desc
    limit 1;
  end if;
  return new;
end;
$$;

create trigger item_memory_inherit_lineage
  before insert on public.item_memory_over_time
  for each row execute function public.item_memory_inherit_lineage();

-- Does the caller hold this item now? True when its one current asset row
-- (one across both hangars) belongs to one of the caller's registrations or to
-- a corporation the caller has a character in. Seeing a row is not holding
-- it: character_asset_version also shows a share recipient the rows shared
-- with them, so the owner is tested explicitly rather than left to RLS.
-- Invoker rights; safe to call from a policy on any table but the two asset
-- tables themselves.
create or replace function public.holds_item(item bigint)
returns boolean
language sql
stable
set search_path = public
as $$
  select exists (
    select 1
    from public.character_asset_version v
    where v.item_id = item
      and v.is_current
      and v.registration_id in (
        select id from public.registration where user_id = (select auth.uid())
      )
  )
  or exists (
    select 1
    from public.corp_asset_version v
    where v.item_id = item
      and v.is_current
      and v.corporation_id in (select public.my_corporation_ids())
  );
$$;

grant execute on function public.holds_item(bigint) to authenticated, service_role;

alter table public.item_memory_over_time enable row level security;

-- The holder reads the current text, including what earlier owners wrote,
-- since that is what the ship remembers. Every author keeps their own
-- versions, and every closer the versions they superseded. A former owner's
-- superseded versions are never shown to the next holder, so a part a seller
-- dropped before selling stays dropped.
create policy "Holders, authors and closers read item memories"
  on public.item_memory_over_time
  for select
  to authenticated
  using (
    written_by = (select auth.uid())
    or closed_by = (select auth.uid())
    or (is_current and public.holds_item(item_id))
  );

create policy "Holders add a current version"
  on public.item_memory_over_time
  for insert
  to authenticated
  with check (written_by = (select auth.uid()) and is_current and public.holds_item(item_id));

-- Closing is the only update: a holder may supersede the current version, and
-- nothing else. A closed row is never touched again.
create policy "Holders close the current version"
  on public.item_memory_over_time
  for update
  to authenticated
  using (is_current and public.holds_item(item_id))
  with check (not is_current and closed_by = (select auth.uid()));

-- RLS is the gate. The column grants keep a direct write to the shape
-- item_memory_write() makes: an insert cannot set its author account, its
-- version flag or its timestamps, and an update can only close. So what a
-- holder can do without the function is what they can do with it, less the
-- check that they read the version they replace. No delete, no anon.
revoke all on public.item_memory_over_time from anon, authenticated;
grant select on public.item_memory_over_time to authenticated;
grant insert (item_id, type_id, body, author) on public.item_memory_over_time to authenticated;
grant update (is_current, valid_until, closed_by) on public.item_memory_over_time to authenticated;
grant all on public.item_memory_over_time to service_role;

revoke all on public.item_memory from anon, authenticated;
grant select on public.item_memory to authenticated, service_role;

-- The one way remember_ship writes: close the current version and open the
-- next in one transaction, which two PostgREST calls cannot do. Returns the
-- new version's id, the based_on of the next write.
--
-- p_based_on is the version the caller read: the current version's id, or
-- null when there is no memory yet. Anything else is a stale write, refused
-- with SQLSTATE PT409 (PostgREST answers 409), so two conversations writing
-- one ship, or two members of the corporation holding it, never silently
-- overwrite each other. An item the caller does not hold is 42501.
--
-- Invoker rights: every write below goes through the policies above, so the
-- function grants nothing a holder lacks. A racing close is serialized by the
-- row lock (the loser re-reads is_current as false and closes nothing), and
-- two racing first writes by the unique index.
create or replace function public.item_memory_write(
  p_item_id bigint,
  p_body text,
  p_based_on bigint,
  p_author text default 'mcp'
)
returns bigint
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_type_id bigint;
  v_closed  bigint;
  v_id      bigint;
begin
  if not public.holds_item(p_item_id) then
    raise exception 'item % is not held by the caller', p_item_id
      using errcode = '42501',
            hint = 'Only the character or corporation holding an item writes its memory.';
  end if;

  -- One current asset row across both hangars, so at most one of these is set.
  v_type_id := coalesce(
    (select type_id from public.character_asset_version where item_id = p_item_id and is_current),
    (select type_id from public.corp_asset_version where item_id = p_item_id and is_current)
  );

  if p_based_on is null then
    if exists (select 1 from public.item_memory_over_time where item_id = p_item_id and is_current) then
      raise exception 'item % already has a memory', p_item_id
        using errcode = 'PT409',
              hint = 'Read the current version and pass its id as based_on.';
    end if;
  else
    update public.item_memory_over_time
       set is_current = false, valid_until = now(), closed_by = (select auth.uid())
     where id = p_based_on and item_id = p_item_id and is_current
    returning id into v_closed;
    if v_closed is null then
      raise exception 'the memory of item % changed since version % was read', p_item_id, p_based_on
        using errcode = 'PT409',
              hint = 'Read the current version again and write on top of it.';
    end if;
  end if;

  begin
    insert into public.item_memory_over_time (item_id, type_id, body, author)
    values (p_item_id, v_type_id, p_body, coalesce(nullif(btrim(p_author), ''), 'mcp'))
    returning id into v_id;
  exception when unique_violation then
    raise exception 'item % already has a memory', p_item_id
      using errcode = 'PT409',
            hint = 'Another write landed first. Read the current version and write on top of it.';
  end;

  return v_id;
end;
$$;

revoke execute on function public.item_memory_write(bigint, text, bigint, text) from public, anon;
grant execute on function public.item_memory_write(bigint, text, bigint, text) to authenticated, service_role;

-- The write the mail auto-responder makes for a mail's sender
-- (docs/ship-memory.md "Speaking for a mail's sender"): item_memory_write()
-- for one EVE character named by its id rather than for the session's user.
-- The MCP tool reads the character from the sender of a mail in the caller's
-- own mail copy, which EVE sets and nobody can fake, and calls this on the
-- service role, where auth.uid() is null and holds_item() is false.
--
-- The holder test is holds_item()'s, narrowed to the one character: the
-- item's one current asset row belongs to a registration of that character,
-- or to the corporation a registration of that character is in. Not an alt
-- of the same account, and not a share recipient. The account of that
-- registration is the writer (written_by, and closed_by on the version it
-- supersedes), so the sender reads what was written for them the way they
-- read their own writes. Not held, or no registration of the character, is
-- 42501; a stale p_based_on is PT409, as in item_memory_write().
--
-- Service role only: it trusts p_character_id, so nobody else may call it.
create or replace function public.item_memory_write_for_character(
  p_character_id bigint,
  p_item_id bigint,
  p_body text,
  p_based_on bigint,
  p_author text default 'mail'
)
returns bigint
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user_id uuid;
  v_type_id bigint;
  v_closed  bigint;
  v_id      bigint;
begin
  -- One current asset row across both hangars, so at most one branch matches.
  select r.user_id, v.type_id into v_user_id, v_type_id
  from public.character_asset_version v
  join public.registration r on r.id = v.registration_id
  where v.item_id = p_item_id and v.is_current and r.character_id = p_character_id
  limit 1;

  if v_user_id is null then
    select r.user_id, v.type_id into v_user_id, v_type_id
    from public.corp_asset_version v
    join public.registration r on r.corporation_id = v.corporation_id
    where v.item_id = p_item_id and v.is_current and r.character_id = p_character_id
    order by r.updated_at desc, r.id
    limit 1;
  end if;

  if v_user_id is null then
    raise exception 'item % is not held by character %', p_item_id, p_character_id
      using errcode = '42501',
            hint = 'Only the character, or the corporation of the character, holding an item writes its memory.';
  end if;

  if p_based_on is null then
    if exists (select 1 from public.item_memory_over_time where item_id = p_item_id and is_current) then
      raise exception 'item % already has a memory', p_item_id
        using errcode = 'PT409',
              hint = 'Read the current version and pass its id as based_on.';
    end if;
  else
    update public.item_memory_over_time
       set is_current = false, valid_until = now(), closed_by = v_user_id
     where id = p_based_on and item_id = p_item_id and is_current
    returning id into v_closed;
    if v_closed is null then
      raise exception 'the memory of item % changed since version % was read', p_item_id, p_based_on
        using errcode = 'PT409',
              hint = 'Read the current version again and write on top of it.';
    end if;
  end if;

  begin
    insert into public.item_memory_over_time (item_id, type_id, body, author, written_by)
    values (p_item_id, v_type_id, p_body, coalesce(nullif(btrim(p_author), ''), 'mail'), v_user_id)
    returning id into v_id;
  exception when unique_violation then
    raise exception 'item % already has a memory', p_item_id
      using errcode = 'PT409',
            hint = 'Another write landed first. Read the current version and write on top of it.';
  end;

  return v_id;
end;
$$;

revoke execute on function public.item_memory_write_for_character(bigint, bigint, text, bigint, text)
  from public, anon, authenticated;
grant execute on function public.item_memory_write_for_character(bigint, bigint, text, bigint, text)
  to service_role;

-- ── item_memory_pack ──────────────────────────────────────────────────────
-- Reassembly (docs/ship-memory.md "Reassembly"; migration 20261101220500): a
-- hull with a memory vanished, and a packaged stack of its type at the same
-- place appeared or grew in the same run. The row holds the memory's claim
-- until a hull of that type is assembled again. Written by the service role
-- from the two asset extracts (src/jobs/reassembly.js, the pure fold;
-- recordReassembly in src/jobs/lib.js); the owner reads their own pending
-- rows, which is how recall_ship lists the candidates of an ambiguous
-- reassembly.

create table public.item_memory_pack (
  id bigint generated always as identity primary key,
  -- The hull that vanished, whose memory waits here. No foreign key: its
  -- asset row is closed and its memory outlives it.
  item_id bigint not null,
  type_id bigint not null,
  -- Exactly one owner: the registration or the corporation whose hangar the
  -- hull left, folded into owner_key the way structure_tenant does.
  registration_id uuid references public.registration (id) on delete cascade,
  corporation_id  bigint,
  owner_key text generated always as (coalesce(registration_id::text, 'corp:' || corporation_id::text)) stored,
  -- The packaged stack that took the hull, when one stack did. Null when
  -- several stacks of the type grew at that place in the run, in which case
  -- only the place can find the hull again.
  stack_item_id bigint,
  -- The place as the extract saw it: a station, a structure or the parent
  -- item, the same id the hull's and the stacks' rows carry.
  location_id bigint,
  packed_at timestamptz not null,
  -- Set once by item_memory_carry(): when the memory moved on, and to which hull.
  resolved_at timestamptz,
  resolved_item_id bigint,
  check ((registration_id is null) <> (corporation_id is null)),
  check ((resolved_at is null) = (resolved_item_id is null))
);

-- The pending rows an owner's run and recall_ship ask for.
create index item_memory_pack_pending_owner_idx
  on public.item_memory_pack (owner_key) where resolved_at is null;
-- Rule 2: a pending pack by the stack it went into, under any owner.
create index item_memory_pack_pending_stack_idx
  on public.item_memory_pack (stack_item_id) where resolved_at is null and stack_item_id is not null;
create index item_memory_pack_item_idx
  on public.item_memory_pack (item_id);

alter table public.item_memory_pack enable row level security;

-- An owner reads their own packs: a character's through its registration, a
-- corporation's through membership. Nobody else learns that a hull was ever
-- repackaged.
create policy "Owners read own memory packs"
  on public.item_memory_pack
  for select
  to authenticated
  using (
    registration_id in (select id from public.registration where user_id = (select auth.uid()))
    or corporation_id in (select public.my_corporation_ids())
  );

revoke all on public.item_memory_pack from anon, authenticated;
grant select on public.item_memory_pack to authenticated;
grant all    on public.item_memory_pack to service_role;

-- ── the carry ─────────────────────────────────────────────────────────────

-- Carry the memory of p_from_item_id onto p_to_item_id, and resolve the pack
-- that waited for it (none for a hull repackaged and reassembled between two
-- extracts). Service role only: the asset extracts call it after a
-- reconcile, and remember_ship's inherit_from calls it after checking the
-- caller holds the new hull and owns the pack. The new version keeps the old
-- one's written_by (the author's own reading rights follow their text) and
-- is signed author = 'reassembly'; the old id's current version is closed by
-- nobody, since no account did it. Returns the new version's id.
--
-- Refused when the old id has no current memory, when the new hull already
-- has one (the memory of a hull that exists is never overwritten by a
-- carry), when the new hull has no current asset row, when its type differs
-- from the memory's, or when the pack is not pending.
create or replace function public.item_memory_carry(
  p_from_item_id bigint,
  p_to_item_id bigint,
  p_pack_id bigint default null
)
returns bigint
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_old     public.item_memory_over_time;
  v_type_id bigint;
  v_id      bigint;
  v_now     timestamptz := now();
begin
  if p_from_item_id = p_to_item_id then
    raise exception 'a memory cannot be carried onto its own item (%)', p_to_item_id
      using errcode = '22023';
  end if;

  select * into v_old
  from public.item_memory_over_time
  where item_id = p_from_item_id and is_current
  for update;
  if v_old.id is null then
    raise exception 'item % has no current memory to carry', p_from_item_id
      using errcode = 'P0002';
  end if;

  if exists (select 1 from public.item_memory_over_time where item_id = p_to_item_id and is_current) then
    raise exception 'item % already has a memory', p_to_item_id
      using errcode = 'PT409',
            hint = 'A carry never overwrites the memory of a hull that has one.';
  end if;

  -- One current asset row across both hangars.
  v_type_id := coalesce(
    (select type_id from public.character_asset_version where item_id = p_to_item_id and is_current),
    (select type_id from public.corp_asset_version where item_id = p_to_item_id and is_current)
  );
  if v_type_id is null then
    raise exception 'item % is not held by anyone', p_to_item_id
      using errcode = 'P0002';
  end if;
  if v_type_id <> v_old.type_id then
    raise exception 'item % is type %, and the memory of item % belongs to type %',
      p_to_item_id, v_type_id, p_from_item_id, v_old.type_id
      using errcode = '22023';
  end if;

  if p_pack_id is not null then
    update public.item_memory_pack
       set resolved_at = v_now, resolved_item_id = p_to_item_id
     where id = p_pack_id and item_id = p_from_item_id and resolved_at is null;
    if not found then
      raise exception 'pack % is not a pending pack of item %', p_pack_id, p_from_item_id
        using errcode = 'P0002';
    end if;
  end if;

  update public.item_memory_over_time
     set is_current = false, valid_until = v_now
   where id = v_old.id;

  insert into public.item_memory_over_time
    (item_id, type_id, body, author, written_by, carried_from_item_id, valid_from, valid_until)
  values
    (p_to_item_id, v_old.type_id, v_old.body, 'reassembly', v_old.written_by, p_from_item_id, v_now, v_now)
  returning id into v_id;

  return v_id;
end;
$$;

revoke execute on function public.item_memory_carry(bigint, bigint, bigint) from public, anon, authenticated;
grant execute on function public.item_memory_carry(bigint, bigint, bigint) to service_role;


-- ── /asset location rollup ────────────────────────────────────────────────
-- The container walk the two *_asset_location_summary() functions do, kept as a
-- table instead of recomputed per render. /asset cost ~6.3s of database time
-- without it (5,290ms character walk + 320ms corp walk + a 669ms heartbeat read
-- that existed only to key the Next.js data cache); reading this is 0.2ms.
-- Maintained by the character-assets and corp-assets extracts. See
-- supabase/migrations/20260901031842_asset_location_summary_cache.sql, which
-- also records why shared assets are deliberately not in it.
create table public.asset_location_summary_cache (
  user_id       uuid   not null references auth.users(id) on delete cascade,
  -- Which side of the union a row came from. The page keys its counts by
  -- owner_id alone (a registration uuid, or a corporation id as text, exactly
  -- as fetchOwners() labels them), but the two id spaces are different types
  -- flattened to text, so the scope is what keeps the primary key honest.
  owner_scope   text   not null check (owner_scope in ('character', 'corporation')),
  owner_id      text   not null,
  location_id   bigint not null,
  location_type text,
  stacks        bigint not null,
  refreshed_at  timestamptz not null default now(),
  primary key (user_id, owner_scope, owner_id, location_id)
);

alter table public.asset_location_summary_cache enable row level security;

create policy "Users read own asset summary cache"
  on public.asset_location_summary_cache
  for select
  using (user_id = (select auth.uid()));

grant select on public.asset_location_summary_cache to authenticated;
grant select, insert, update, delete on public.asset_location_summary_cache to service_role;

-- Scoped to one account by argument rather than by auth.uid(), and SECURITY
-- DEFINER so the "Audience reads shared assets" policy on
-- character_asset_over_time never enters the plan — that policy ORs a recursive
-- asset_share_covers() call alongside the ownership test, which makes the
-- registration_id index unusable and costs ~2.3s per scan.
--
-- The account's owners are read into two arrays first and the views filtered
-- with `= any(array)`, never `in (select … from registration)`. The views are
-- UNION ALLs over the version table; a constant array is pushed into every
-- branch as an index condition, while a semi-join against a subquery is not,
-- so the IN form read all 599K character and 345K corp asset versions for
-- every account and spilled the joins to disk — the largest single consumer
-- of the database's Disk IO budget, 3.2s and ~9K temp blocks a call
-- (2026-11-13; 20261117013400). force_custom_plan keeps it that way after
-- plpgsql's fifth call: a generic plan cannot see the array's length and
-- goes back to joining every current item rather than probing the few it
-- needs (46ms custom vs 2.2s generic, measured on the 31-character account).
create or replace function public.refresh_asset_location_summary_cache(p_user_id uuid)
returns integer
language plpgsql
security definer
set search_path to 'public'
set plan_cache_mode to 'force_custom_plan'
as $$
declare
  v_rows integer;
  v_registration_ids uuid[];
  v_corporation_ids bigint[];
begin
  if p_user_id is null then
    return 0;
  end if;

  -- Serialize this account against itself. The per-character workflow runs an
  -- account's characters across concurrent lanes, so several of them call this
  -- for one user_id at once; two delete-then-insert transactions under READ
  -- COMMITTED collide on the primary key, because neither delete can see the
  -- rows the other has just inserted (20260902040610). Keyed on the account, so
  -- different accounts still rebuild concurrently; the two-argument form
  -- namespaces the key against the table-name locks the *_claim() functions take.
  perform pg_advisory_xact_lock(hashtext('asset_location_summary_cache'), hashtext(p_user_id::text));

  -- The account's characters, and the corporations they are in — exactly what
  -- corp_asset_version's RLS keys off, so the corp rows match what the caller
  -- could read live.
  select coalesce(array_agg(r.id), '{}'),
         coalesce(array_agg(distinct r.corporation_id) filter (where r.corporation_id is not null), '{}')
    into v_registration_ids, v_corporation_ids
    from public.registration r
   where r.user_id = p_user_id;

  -- One transaction: the page must never observe a half-rebuilt account.
  delete from public.asset_location_summary_cache where user_id = p_user_id;

  with recursive
  char_visible as (
    select a.item_id, a.location_id, a.location_type, a.registration_id, a.is_current, a.valid_until
    from public.character_asset_over_time a
    where a.registration_id = any(v_registration_ids)
  ),
  -- One best-known parent per item, so the walk can bridge a container that has
  -- momentarily dropped out of the current snapshot — one handed between the
  -- account's own characters, whose extracts run at different times. Narrowed to
  -- ids that appear as somebody's location, which is all the walk can probe.
  char_parent as (
    select distinct on (item_id) item_id, location_id, location_type
    from char_visible
    where item_id in (select location_id from char_visible where location_id is not null)
    order by item_id, is_current desc, valid_until desc
  ),
  char_walk as (
    select v.item_id as start_item, v.registration_id, v.location_id, v.location_type, 1 as depth
    from char_visible v
    where v.is_current
    union all
    select w.start_item, w.registration_id, p.location_id, p.location_type, w.depth + 1
    from char_walk w
    join char_parent p on p.item_id = w.location_id
    where w.depth < 64
  ),
  char_rows as (
    select 'character'::text as owner_scope,
           w.registration_id::text as owner_id,
           w.location_id,
           -- Aggregated, not grouped: the primary key carries no location_type,
           -- so grouping by it could emit two rows that collide on insert. A
           -- location's type is a property of the location rather than of who
           -- is looking, so a disagreement means one sighting is stale — and
           -- picking deterministically beats failing the extract.
           min(w.location_type) as location_type,
           count(*) as stacks
    from char_walk w
    where w.location_id is not null
      and not exists (select 1 from char_parent o where o.item_id = w.location_id)
    group by w.registration_id, w.location_id
  ),
  -- Same shape over corp assets, scoped to the corporations this account has a
  -- character in.
  corp_visible as (
    select a.item_id, a.location_id, a.location_type, a.corporation_id, a.is_current, a.valid_until
    from public.corp_asset_over_time a
    where a.corporation_id = any(v_corporation_ids)
  ),
  corp_parent as (
    select distinct on (item_id) item_id, location_id, location_type
    from corp_visible
    where item_id in (select location_id from corp_visible where location_id is not null)
    order by item_id, is_current desc, valid_until desc
  ),
  corp_walk as (
    select v.item_id as start_item, v.corporation_id, v.location_id, v.location_type, 1 as depth
    from corp_visible v
    where v.is_current
    union all
    select w.start_item, w.corporation_id, p.location_id, p.location_type, w.depth + 1
    from corp_walk w
    join corp_parent p on p.item_id = w.location_id
    where w.depth < 64
  ),
  corp_rows as (
    select 'corporation'::text as owner_scope,
           w.corporation_id::text as owner_id,
           w.location_id,
           min(w.location_type) as location_type,
           count(*) as stacks
    from corp_walk w
    where w.location_id is not null
      and not exists (select 1 from corp_parent o where o.item_id = w.location_id)
    group by w.corporation_id, w.location_id
  )
  insert into public.asset_location_summary_cache
    (user_id, owner_scope, owner_id, location_id, location_type, stacks)
  select p_user_id, owner_scope, owner_id, location_id, location_type, stacks
  from (select * from char_rows union all select * from corp_rows) r;

  get diagnostics v_rows = row_count;
  return v_rows;
end
$$;

-- A corp extract moves the corporation half for every account with a character
-- in that corp, not just the one whose token ran the job.
create or replace function public.refresh_asset_location_summary_cache_for_corporation(p_corporation_id bigint)
returns integer
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_user  uuid;
  v_users integer := 0;
begin
  if p_corporation_id is null then
    return 0;
  end if;

  for v_user in
    -- Ordered: this takes several per-account locks in one transaction, and two
    -- corp refreshes with overlapping members would deadlock taking them in
    -- different sequences.
    select distinct user_id from public.registration
    where corporation_id = p_corporation_id and user_id is not null
    order by user_id
  loop
    perform public.refresh_asset_location_summary_cache(v_user);
    v_users := v_users + 1;
  end loop;

  return v_users;
end
$$;

revoke execute on function public.refresh_asset_location_summary_cache(uuid) from public, anon, authenticated;
revoke execute on function public.refresh_asset_location_summary_cache_for_corporation(bigint)
  from public, anon, authenticated;
grant execute on function public.refresh_asset_location_summary_cache(uuid) to service_role;
grant execute on function public.refresh_asset_location_summary_cache_for_corporation(bigint) to service_role;

-- ── corp asset aggregation functions ──────────────────────────────────────
-- Mirrors the character asset aggregation functions above over the corp asset
-- history, so the assets pages can show corp hangars beside character hangars
-- without paging every corp asset into Node. Corp assets nest through office
-- folders and containers the same way character assets nest through ships.
-- Both are SECURITY INVOKER, so corp_asset(_over_time) RLS keeps reads scoped
-- to corporations the caller has a registered character in.

-- assets index (/asset): stacks per root location, split by owning corp.
create or replace function public.corp_asset_location_summary()
returns table (location_id bigint, location_type text, corporation_id bigint, stacks bigint, station_name text, system_id bigint)
language sql
stable
as $$
  with recursive parent_of as (
    -- One best-known parent per item the caller can see: the live row if there
    -- is one, otherwise the most recent historical sighting, so the walk can
    -- bridge a container that momentarily dropped out of the current snapshot.
    -- Narrowed as in character_asset_location_summary() above.
    select distinct on (item_id) item_id, location_id, location_type
    from public.corp_asset_over_time
    where item_id in (
      select location_id from public.corp_asset_over_time where location_id is not null
    )
    order by item_id, is_current desc, valid_until desc
  ),
  walk as (
    select
      a.item_id        as start_item,
      a.corporation_id as corporation_id,
      a.location_id    as location_id,
      a.location_type  as location_type,
      1                as depth
    from public.corp_asset a
    union all
    select
      w.start_item,
      w.corporation_id,
      p.location_id,
      p.location_type,
      w.depth + 1
    from walk w
    join parent_of p on p.item_id = w.location_id
    where w.depth < 64
  )
  select
    w.location_id,
    w.location_type,
    w.corporation_id,
    count(*) as stacks,
    st.name as station_name,
    st.system_id
  from walk w
  left join public.sde_station st on st.station_id = w.location_id
  where w.location_id is not null
    and not exists (select 1 from parent_of o where o.item_id = w.location_id)
  group by w.location_id, w.location_type, w.corporation_id, st.name, st.system_id;
$$;

-- per-location page (/asset/[locationId]): for each corp item sitting directly
-- in `parent`, the number of items nested inside it (the whole subtree,
-- excluding the item itself).
create or replace function public.corp_asset_location_contents(parent bigint)
returns table (item_id bigint, contents bigint)
language sql
stable
as $$
  with recursive descend as (
    select a.item_id as root_child, a.item_id as node, 1 as depth
    from public.corp_asset a
    where a.location_id = parent
    union all
    select d.root_child, c.item_id, d.depth + 1
    from descend d
    join public.corp_asset_version c on c.location_id = d.node and c.is_current
    where d.depth < 64
  )
  select root_child as item_id, count(*) - 1 as contents
  from descend
  group by root_child;
$$;

-- appraisal (/asset/[locationId]): mirrors character_asset_subtree_items()
-- over corp assets — everything inside `parent`, summed to one row per item
-- type, with the parent itself excluded.
create or replace function public.corp_asset_subtree_items(parent bigint)
returns table (type_id bigint, quantity bigint)
language sql
stable
as $$
  with recursive descend as (
    select a.item_id, a.type_id, a.quantity, a.is_singleton, 1 as depth
    from public.corp_asset a
    where a.location_id = parent
    union all
    select c.item_id, c.type_id, c.quantity, c.is_singleton, d.depth + 1
    from descend d
    join public.corp_asset_version c on c.location_id = d.item_id and c.is_current
    where d.depth < 64
  )
  select
    d.type_id,
    sum(case when d.is_singleton then 1 else coalesce(d.quantity, 1) end)::bigint as quantity
  from descend d
  group by d.type_id;
$$;

-- appraisal (selection in the asset table): mirrors the array-taking
-- character_asset_subtree_items() over corp assets — many parents in one walk,
-- each item folded once, parents themselves left to the caller's own lines.
create or replace function public.corp_asset_subtree_items(parents bigint[])
returns table (type_id bigint, quantity bigint)
language sql
stable
as $$
  with recursive descend as (
    select a.item_id, a.type_id, a.quantity, a.is_singleton, 1 as depth
    from public.corp_asset a
    where a.location_id = any(parents)
    union all
    select c.item_id, c.type_id, c.quantity, c.is_singleton, d.depth + 1
    from descend d
    join public.corp_asset_version c on c.location_id = d.item_id and c.is_current
    where d.depth < 64
  ),
  once as (
    select distinct on (item_id) item_id, type_id, quantity, is_singleton
    from descend
    order by item_id
  )
  select
    o.type_id,
    sum(case when o.is_singleton then 1 else coalesce(o.quantity, 1) end)::bigint as quantity
  from once o
  where o.item_id <> all(parents)
  group by o.type_id;
$$;

-- item search (/asset/search): mirrors character_asset_search() over corp
-- assets, seeded from just the matched items.
create or replace function public.corp_asset_search(type_ids bigint[], include_shared boolean default false)
returns table (
  item_id bigint,
  corporation_id bigint,
  type_id bigint,
  quantity bigint,
  is_singleton boolean,
  location_flag text,
  root_location_id bigint,
  root_location_type text,
  contents bigint,
  type_name text,
  root_location_name text,
  system_id bigint,
  parent_id bigint,
  parent_type_id bigint,
  shared boolean
)
language sql
stable
as $$
  with recursive mine as (
    select public.my_corporation_ids() as corporation_id
  ),
  matched as (
    select a.item_id, a.corporation_id, a.type_id, a.quantity, a.is_singleton,
           a.location_flag, a.location_id, a.location_type,
           a.corporation_id not in (select corporation_id from mine) as shared
    from public.corp_asset a
    where a.type_id = any(type_ids)
      and (include_shared or a.corporation_id in (select corporation_id from mine))
  ),
  -- One indexed lookup per step on the version table, stopping at a row with
  -- no parent link; roots reads that row's place from the location table.
  climb as (
    select m.item_id as start_item, v.id as version_id, v.location_id, 1 as depth
    from matched m
    join public.corp_asset_version v on v.item_id = m.item_id and v.is_current
    union all
    select c.start_item, p.id, p.location_id, c.depth + 1
    from climb c
    cross join lateral (
      select pv.id, pv.location_id
      from public.corp_asset_version pv
      where pv.item_id = c.location_id
      order by pv.is_current desc, pv.valid_until desc
      limit 1
    ) p
    where c.location_id is not null
      and c.depth < 64
  ),
  roots as (
    select c.start_item, l.location_id as root_location_id, l.location_type as root_location_type
    from climb c
    join public.corp_asset_location l on l.asset_id = c.version_id
    where c.location_id is null
  ),
  descend as (
    select m.item_id as ancestor, m.item_id as node, 1 as depth
    from matched m
    union all
    select d.ancestor, c.item_id, d.depth + 1
    from descend d
    join public.corp_asset_version c on c.location_id = d.node and c.is_current
    where d.depth < 64
  ),
  contents as (
    select ancestor, count(*) - 1 as contents
    from descend
    group by ancestor
  )
  select
    m.item_id,
    m.corporation_id,
    m.type_id,
    m.quantity,
    m.is_singleton,
    m.location_flag,
    r.root_location_id,
    r.root_location_type,
    coalesce(ct.contents, 0) as contents,
    t.name as type_name,
    st.name as root_location_name,
    st.system_id,
    m.location_id as parent_id,
    p.type_id as parent_type_id,
    m.shared
  from matched m
  left join roots r on r.start_item = m.item_id
  left join contents ct on ct.ancestor = m.item_id
  left join public.sde_published_type t on t.type_id = m.type_id
  left join public.sde_station st on st.station_id = r.root_location_id
  left join public.corp_asset_version p on p.item_id = m.location_id and p.is_current
  where r.start_item is not null or m.shared;
$$;

grant execute on function public.corp_asset_location_summary()        to authenticated;
grant execute on function public.corp_asset_location_contents(bigint) to authenticated;
grant execute on function public.corp_asset_search(bigint[], boolean) to authenticated;
grant execute on function public.corp_asset_subtree_items(bigint)     to authenticated;
grant execute on function public.corp_asset_subtree_items(bigint[])   to authenticated;

-- The corp mirror. Corp assets have no per-item custom name column, so the two
-- name columns the character version returns are absent, and the owner list is
-- corporation ids rather than registration uuids.
create or replace function public.corp_asset_filter(
  type_ids bigint[] default null,
  location_ids bigint[] default null,
  corporation_ids bigint[] default null,
  include_shared boolean default false
)
returns table (
  item_id bigint,
  corporation_id bigint,
  type_id bigint,
  quantity bigint,
  is_singleton boolean,
  location_flag text,
  root_location_id bigint,
  root_location_type text,
  contents bigint,
  type_name text,
  root_location_name text,
  system_id bigint,
  parent_id bigint,
  parent_type_id bigint,
  shared boolean
)
language sql
stable
as $$
  with recursive mine as (
    select public.my_corporation_ids() as corporation_id
  ),
  inside as (
    select a.item_id, 1 as depth
    from public.corp_asset a
    where coalesce(cardinality(location_ids), 0) > 0
      and a.location_id = any(location_ids)
    union all
    select c.item_id, i.depth + 1
    from inside i
    join public.corp_asset_version c on c.location_id = i.item_id and c.is_current
    where i.depth < 64
  ),
  matched as (
    select a.item_id, a.corporation_id, a.type_id, a.quantity, a.is_singleton,
           a.location_flag, a.location_id, a.location_type,
           a.corporation_id not in (select corporation_id from mine) as shared
    from public.corp_asset a
    where (coalesce(cardinality(type_ids), 0) = 0 or a.type_id = any(type_ids))
      and (coalesce(cardinality(location_ids), 0) = 0 or a.item_id in (select i.item_id from inside i))
      and (
        (a.corporation_id in (select corporation_id from mine)
          and (coalesce(cardinality(corporation_ids), 0) = 0 or a.corporation_id = any(corporation_ids)))
        or (include_shared and a.corporation_id not in (select corporation_id from mine))
      )
  ),
  climb as (
    select m.item_id as start_item, v.id as version_id, v.location_id, 1 as depth
    from matched m
    join public.corp_asset_version v on v.item_id = m.item_id and v.is_current
    union all
    select c.start_item, p.id, p.location_id, c.depth + 1
    from climb c
    cross join lateral (
      select pv.id, pv.location_id
      from public.corp_asset_version pv
      where pv.item_id = c.location_id
      order by pv.is_current desc, pv.valid_until desc
      limit 1
    ) p
    where c.location_id is not null
      and c.depth < 64
  ),
  roots as (
    select c.start_item, l.location_id as root_location_id, l.location_type as root_location_type
    from climb c
    join public.corp_asset_location l on l.asset_id = c.version_id
    where c.location_id is null
  ),
  descend as (
    select m.item_id as ancestor, m.item_id as node, 1 as depth
    from matched m
    union all
    select d.ancestor, c.item_id, d.depth + 1
    from descend d
    join public.corp_asset_version c on c.location_id = d.node and c.is_current
    where d.depth < 64
  ),
  contents as (
    select ancestor, count(*) - 1 as contents
    from descend
    group by ancestor
  )
  select
    m.item_id,
    m.corporation_id,
    m.type_id,
    m.quantity,
    m.is_singleton,
    m.location_flag,
    r.root_location_id,
    r.root_location_type,
    coalesce(ct.contents, 0) as contents,
    t.name as type_name,
    st.name as root_location_name,
    st.system_id,
    m.location_id as parent_id,
    p.type_id as parent_type_id,
    m.shared
  from matched m
  left join roots r on r.start_item = m.item_id
  left join contents ct on ct.ancestor = m.item_id
  left join public.sde_published_type t on t.type_id = m.type_id
  left join public.sde_station st on st.station_id = r.root_location_id
  left join public.corp_asset_version p on p.item_id = m.location_id and p.is_current
  where r.start_item is not null or m.shared;
$$;

grant execute on function public.corp_asset_filter(bigint[], bigint[], bigint[], boolean) to authenticated;

-- The corp mirror of character_asset_filter_at(), over corporation ids.
create or replace function public.corp_asset_filter_at(
  corporation_ids bigint[],
  as_of timestamptz,
  type_ids bigint[] default null,
  location_ids bigint[] default null
)
returns table (
  item_id bigint,
  corporation_id bigint,
  type_id bigint,
  quantity bigint,
  is_singleton boolean,
  location_flag text,
  root_location_id bigint,
  root_location_type text,
  contents bigint,
  type_name text,
  root_location_name text,
  system_id bigint,
  parent_id bigint,
  parent_type_id bigint
)
language sql
stable
as $$
  with recursive inside as (
    -- Items directly at a named location: a parent link to it (an office,
    -- container or ship of the corp) or a place there.
    select v.item_id, 1 as depth
    from public.corp_asset_version v
    where coalesce(cardinality(location_ids), 0) > 0
      and v.location_id = any(location_ids)
      and v.valid_from <= as_of
      and (v.is_current or (not v.is_current and v.valid_until >= as_of))
    union all
    select v.item_id, 1 as depth
    from public.corp_asset_location l
    join public.corp_asset_version v on v.id = l.asset_id
    where coalesce(cardinality(location_ids), 0) > 0
      and l.location_id = any(location_ids)
      and v.valid_from <= as_of
      and (v.is_current or (not v.is_current and v.valid_until >= as_of))
    union all
    select c.item_id, i.depth + 1
    from inside i
    join public.corp_asset_version c
      on c.location_id = i.item_id
     and c.valid_from <= as_of
     and (c.is_current or (not c.is_current and c.valid_until >= as_of))
    where i.depth < 64
  ),
  matched as (
    select distinct on (v.item_id)
           v.id, v.item_id, v.corporation_id, v.type_id, v.quantity, v.is_singleton,
           v.location_id as link_id,
           coalesce(v.location_id, l.location_id) as location_id,
           coalesce(v.location_flag, l.location_flag) as location_flag
    from public.corp_asset_version v
    left join public.corp_asset_location l on l.asset_id = v.id
    where v.corporation_id = any(corporation_ids)
      and v.valid_from <= as_of
      and (v.is_current or (not v.is_current and v.valid_until >= as_of))
      and (coalesce(cardinality(type_ids), 0) = 0 or v.type_id = any(type_ids))
      and (coalesce(cardinality(location_ids), 0) = 0 or v.item_id in (select i.item_id from inside i))
    order by v.item_id, v.valid_from desc
  ),
  -- A row whose link is null ends its climb: a root item (version_id set;
  -- its place is in the location table) or a parent no version of which is
  -- visible (version_id null; stuck_at holds the parent's id).
  climb as (
    select m.item_id as start_item, m.id as version_id, m.link_id, null::bigint as stuck_at, 1 as depth
    from matched m
    union all
    select c.start_item, p.id, p.location_id, case when p.id is null then c.link_id end, c.depth + 1
    from climb c
    left join lateral (
      select pv.id, pv.location_id
      from public.corp_asset_version pv
      where pv.item_id = c.link_id
      order by (pv.valid_from <= as_of and (pv.is_current or pv.valid_until >= as_of)) desc,
               (pv.valid_from <= as_of) desc,
               pv.valid_from desc
      limit 1
    ) p on true
    where c.link_id is not null
      and c.depth < 64
  ),
  roots as (
    select c.start_item,
           coalesce(l.location_id, c.stuck_at) as root_location_id,
           case when c.version_id is null then 'item' else l.location_type end as root_location_type
    from climb c
    left join public.corp_asset_location l on l.asset_id = c.version_id
    where c.link_id is null
  ),
  descend as (
    select m.item_id as ancestor, m.item_id as node, 1 as depth
    from matched m
    union all
    select d.ancestor, c.item_id, d.depth + 1
    from descend d
    join public.corp_asset_version c
      on c.location_id = d.node
     and c.valid_from <= as_of
     and (c.is_current or (not c.is_current and c.valid_until >= as_of))
    where d.depth < 64
  ),
  contents as (
    select ancestor, count(distinct node) - 1 as contents
    from descend
    group by ancestor
  )
  select
    m.item_id,
    m.corporation_id,
    m.type_id,
    m.quantity,
    m.is_singleton,
    m.location_flag,
    r.root_location_id,
    r.root_location_type,
    coalesce(ct.contents, 0) as contents,
    t.name as type_name,
    st.name as root_location_name,
    st.system_id,
    m.location_id as parent_id,
    p.type_id as parent_type_id
  from matched m
  left join roots r on r.start_item = m.item_id
  left join contents ct on ct.ancestor = m.item_id
  left join public.sde_published_type t on t.type_id = m.type_id
  left join public.sde_station st on st.station_id = r.root_location_id
  left join lateral (
    select pv.type_id
    from public.corp_asset_version pv
    where pv.item_id = m.link_id
    order by (pv.valid_from <= as_of and (pv.is_current or pv.valid_until >= as_of)) desc,
             (pv.valid_from <= as_of) desc,
             pv.valid_from desc
    limit 1
  ) p on true;
$$;

create or replace function public.corp_asset_location_summary_at(corporation_ids bigint[], as_of timestamptz)
returns table (location_id bigint, location_type text, corporation_id bigint, stacks bigint, station_name text, system_id bigint)
language sql
stable
as $$
  select f.root_location_id, f.root_location_type, f.corporation_id, count(*) as stacks,
         min(f.root_location_name) as station_name, min(f.system_id) as system_id
  from public.corp_asset_filter_at(corporation_ids, as_of) f
  where f.root_location_id is not null
  group by f.root_location_id, f.root_location_type, f.corporation_id;
$$;

grant execute on function public.corp_asset_filter_at(bigint[], timestamptz, bigint[], bigint[])      to authenticated;
grant execute on function public.corp_asset_location_summary_at(bigint[], timestamptz)                to authenticated;

-- breadcrumb (/asset/[locationId], /ship/[itemId]): the materialized path of
-- one item — the item itself, then each enclosing container outward, ordered
-- by depth. The last row's location_id/location_type is the root place (a
-- station, structure or solar system that isn't one of the caller's items).
-- Climbs the live character_asset ∪ corp_asset views, so RLS scopes every
-- hop to the caller; a parent the caller can't see just ends the walk early.
-- Seeded from a single item (like the *_asset_search functions), so it stays
-- cheap regardless of hangar size.
create or replace function public.asset_ancestors(start_id bigint)
returns table (item_id bigint, type_id bigint, name text, location_id bigint, location_type text, depth int, type_name text)
language sql
stable
as $$
  with recursive walk as (
    select h.version_id, h.item_id, h.type_id, h.name, h.parent_id, h.parent_type, h.place_id, h.place_type,
           coalesce(h.parent_id, h.place_id) as next_id, 1 as depth
    from (
      select v.id as version_id, v.item_id, v.type_id, v.name,
             v.location_id as parent_id, v.location_type as parent_type,
             (select l.location_id   from public.character_asset_location l where l.asset_id = v.id) as place_id,
             (select l.location_type from public.character_asset_location l where l.asset_id = v.id) as place_type
      from public.character_asset_version v
      where v.is_current and v.item_id = start_id
      union all
      select null::bigint, c.item_id, c.type_id, null::text,
             c.location_id, c.location_type,
             (select l.location_id   from public.corp_asset_location l where l.asset_id = c.id),
             (select l.location_type from public.corp_asset_location l where l.asset_id = c.id)
      from public.corp_asset_version c
      where c.is_current and c.item_id = start_id
    ) h
    union all
    select cv.version_id,
           coalesce(cv.item_id, cc.item_id), coalesce(cv.type_id, cc.type_id), cv.name,
           coalesce(cv.parent_id, cc.parent_id), coalesce(cv.parent_type, cc.parent_type),
           coalesce(cv.place_id, cc.place_id), coalesce(cv.place_type, cc.place_type),
           coalesce(cv.parent_id, cv.place_id, cc.parent_id, cc.place_id), w.depth + 1
    from walk w
    left join lateral (
      select v.id as version_id, v.item_id, v.type_id, v.name,
             v.location_id as parent_id, v.location_type as parent_type,
             (select l.location_id   from public.character_asset_location l where l.asset_id = v.id) as place_id,
             (select l.location_type from public.character_asset_location l where l.asset_id = v.id) as place_type
      from public.character_asset_version v
      where v.is_current and v.item_id = w.next_id
      limit 1
    ) cv on true
    left join lateral (
      select c.item_id, c.type_id,
             c.location_id as parent_id, c.location_type as parent_type,
             (select l.location_id   from public.corp_asset_location l where l.asset_id = c.id) as place_id,
             (select l.location_type from public.corp_asset_location l where l.asset_id = c.id) as place_type
      from public.corp_asset_version c
      where c.is_current and c.item_id = w.next_id and cv.item_id is null
      limit 1
    ) cc on true
    where w.depth < 16
      and w.next_id is not null
      and (cv.item_id is not null or cc.item_id is not null)
  )
  select
    w.item_id,
    w.type_id,
    w.name,
    case when w.parent_id is not null and not exists (select 1 from walk x where x.depth = w.depth + 1)
         then null else coalesce(w.parent_id, w.place_id) end as location_id,
    case when w.parent_id is not null and not exists (select 1 from walk x where x.depth = w.depth + 1)
         then null else coalesce(w.parent_type, w.place_type) end as location_type,
    w.depth,
    (select t.name from public.sde_published_type t where t.type_id = w.type_id) as type_name
  from walk w
  order by w.depth;
$$;

grant execute on function public.asset_ancestors(bigint) to authenticated;

-- /api/corp/assets IMPORTDATA endpoint: the caller's corporation(s) current
-- asset rows (one per item stack), mirroring character_asset_snapshot_at()'s
-- shape for the per-character assets endpoint. Returns json (not jsonb) so
-- json_build_object's key order is preserved for the sheet's columns, and a
-- single scalar sidesteps PostgREST's max-rows cap.
create or replace function public.corp_assets(registration_ids uuid[])
returns json
language sql
stable
as $$
  select coalesce(
    json_agg(
      json_build_object(
        'item_id',           a.item_id,
        'corporation_id',    a.corporation_id,
        'type_id',           a.type_id,
        'location_id',       a.location_id,
        'location_flag',     a.location_flag,
        'location_type',     a.location_type,
        'quantity',          a.quantity,
        'is_singleton',      a.is_singleton,
        'is_blueprint_copy', a.is_blueprint_copy,
        'type_name',         t.name
      )
      order by a.item_id
    ),
    '[]'::json
  )
  from public.corp_asset a
  left join public.sde_published_type t on t.type_id = a.type_id
  where a.corporation_id in (
    select corporation_id from public.registration
    where id = any(registration_ids) and corporation_id is not null
  );
$$;

grant execute on function public.corp_assets(uuid[]) to service_role;

-- ── asset_value_day ───────────────────────────────────────────────────────
-- What each owner was worth, one row per UTC day,
-- for the valuation chart on the /asset landing page (docs/asset-valuation.md).
--
-- Every item is priced at the Jita split (the midpoint of best bid and best
-- ask, the same price /industry's lift uses) in effect at the row's moment,
-- never today's price, so a day's value is what the hangar was worth that day.
-- Blueprints are left out: a copy has no market, and an original's market
-- price says nothing about its research.
--
-- Industry jobs in progress count too. Installing a job takes its inputs out
-- of the hangar and delivering it puts the output back, so between the two
-- the value sits in the job: the inputs' worth times the part not yet done,
-- plus the output's worth times the part done. The install fee is not
-- counted; it is a sunk cost.
--
-- So do the owner's other holdings outside the hangar: what its open sell
-- orders still offer (at the same Jita split, not the order's price), the ISK
-- held in escrow by its open buy orders, its contracts in flight (the items an
-- unaccepted item exchange or auction offers; a courier's collateral), and its
-- wallet. The row's total is the sum of every part.
--
-- Written by asset_value_day_compute(), which the two asset extracts call for
-- today after each reconcile (src/jobs/assetValues.js), and which the
-- `pnpm run asset-values` backfill calls for every earlier day that has
-- prices on record. Recompute, never increment: a re-run of a day replaces it.

create table public.asset_value_day (
  -- Exactly one owner key (structure_measure_day's shape).
  registration_id uuid references public.registration (id) on delete cascade,
  corporation_id  bigint,
  utc_day         date not null,
  -- The moment the holdings and prices were read at: the end of the day for a
  -- past day, the extract's run for today.
  as_of           timestamptz not null,
  -- Units × Jita split, summed over every priced type.
  value           numeric(20, 2) not null default 0,
  priced_types    integer not null default 0,
  -- Types held that had no price at that moment (none captured yet, or an
  -- empty book). Left out of `value`, so the page can say the value is a floor.
  unpriced_types  integer not null default 0,
  unpriced_units  bigint not null default 0,
  -- Manufacturing and reaction jobs installed and not yet delivered at that
  -- moment: (1 − done) × inputs + done × output, both at the same Jita split.
  job_value       numeric(20, 2) not null default 0,
  jobs            integer not null default 0,
  -- Jobs left out of job_value because a line of their bill or their product
  -- had no price (a partly priced job would read as a loss that never was).
  unpriced_jobs   integer not null default 0,
  -- Open sell orders: units left × Jita split. Open buy orders: their escrow.
  -- Registrations only (corp orders reach us through the character that
  -- placed them, is_corporation; there is no corp orders extract).
  sell_order_value numeric(20, 2) not null default 0,
  buy_escrow       numeric(20, 2) not null default 0,
  -- Contracts in flight: the items an outstanding item exchange or auction of
  -- ours offers, plus the collateral of a courier we issued (outstanding or
  -- in progress) or accepted (in progress, issued by someone outside the
  -- account, so an alt-to-alt haul counts once).
  contract_value   numeric(20, 2) not null default 0,
  -- The wallet balance last recorded by then: the character's, or the sum of
  -- the corporation's divisions.
  wallet           numeric(20, 2) not null default 0,
  computed_at     timestamptz not null default now(),
  owner_key text generated always as (coalesce(registration_id::text, 'corp:' || corporation_id::text)) stored,
  check ((registration_id is null) <> (corporation_id is null)),
  primary key (owner_key, utc_day)
);
-- The page reads a window of days for each owner it can see.
create index asset_value_day_registration_idx on public.asset_value_day (registration_id, utc_day desc);
create index asset_value_day_corporation_idx  on public.asset_value_day (corporation_id, utc_day desc);

alter table public.asset_value_day enable row level security;
-- Own rows only, on the predicates the asset tables use for ownership: a
-- registration's through the account, a corporation's through membership.
create policy "Users read own asset values"
  on public.asset_value_day
  for select
  to authenticated
  using (
    registration_id in (
      select id from public.registration where user_id = (select auth.uid())
    )
    or corporation_id in (select public.my_corporation_ids())
  );

grant select on public.asset_value_day to authenticated;
grant all    on public.asset_value_day to service_role;

-- The Jita price of one type at a moment, guarded against one listing
-- (migration 20261130071545, docs/asset-valuation.md): CCP's adjusted price in
-- effect then (else its earliest version) clamped into that moment's Jita
-- book — the median of best bid, adjusted price and best ask; the lower of ask
-- and adjusted with no bid, the higher of bid and adjusted with no ask; the
-- plain split when the type has no adjusted price. Null when nothing was
-- captured by then. Never a later book.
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
        from public.market_price_version
       where market_id = (select id from public.market_price_market where name = 'jita')
         and type_id = p_type_id and valid_from <= p_at
         and strategy is distinct from 0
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
      select 1 from public.market_price_version
       where market_id = (select id from public.market_price_market where name = 'jita')
         and type_id = 34 and valid_from <= v_at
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

-- ── universe_structure ────────────────────────────────────────────────────
-- ESI /universe/structures/{id}, written by the universe-structures job: cache
-- of player Upwell structure details (name, system) resolved from the
-- authenticated endpoint. Lets the assets UI show a name/system for structures
-- that aren't our own corp's (those live in corp_structure).
create table public.universe_structure (
  structure_id bigint primary key,
  name text,
  system_id bigint,
  type_id bigint,
  -- Free on every /universe/structures/{id} resolve and present in EVE Ref's
  -- dump, so structure ownership doesn't need a corp token to learn.
  owner_corporation_id bigint,
  -- In ESI's public list, i.e. a completely open access control list.
  is_public boolean not null default false,
  -- Which of the three feeds last wrote this row: 'esi-token' (resolved by a
  -- character with docking access), 'everef', or 'public-list'. Makes
  -- precedence explicit instead of last-write-wins — a name we resolved
  -- ourselves outranks EVE Ref's copy, and EVE Ref never overwrites it.
  source text,
  resolved_at timestamptz not null default now(),
  -- When a pass last got a definitive "no" from ESI about this structure — 403
  -- (no docking access for any of our characters) or 404 (gone). The
  -- universe-structures job skips these for UNRESOLVED_TTL_DAYS instead of
  -- re-asking every scoped token nightly, which is what used to push it past
  -- the function's 800s budget. A pause, not a blacklist: access does get
  -- granted, and a successful resolve clears this back to null. Never set from
  -- a 420 or a 5xx — those say nothing about the structure.
  unresolved_at timestamptz
);
create index universe_structure_unresolved_at_idx
  on public.universe_structure (unresolved_at)
  where unresolved_at is not null;

-- "Every structure in this system": the GraphQL location filter's name match
-- (src/app/api/graphql/structureMatch.ts) reads a whole system at a time.
create index universe_structure_system_id_idx
  on public.universe_structure (system_id);

alter table public.universe_structure enable row level security;
-- Readable by any *established* account — a member, not an account still
-- mid-flow on an anonymous session (see is_established_account() above).
create policy "Established accounts read universe_structure"
  on public.universe_structure
  for select
  to authenticated
  using ((select public.is_established_account()));

grant select on public.universe_structure to authenticated;
grant all    on public.universe_structure to service_role;

-- ── character_asset_within() / corp_asset_within() ─────────────────────────
-- Defined here rather than beside the asset tables because their bodies read
-- universe_structure, created just above. Migration
-- 20261104180611_asset_within.sql carries the full rationale.
--
-- character_asset_within / corp_asset_within — the GraphQL `assets` and
-- `restock` lists (and so every Data Link over them) with a location or hangar
-- filter that follows each item's parent chain.
--
-- Until now those filters compared each row's OWN location_id and
-- location_flag. An item in a container has the container as its location and
-- a container-content flag, so a corporation's "everything in HFC-AQ, hangars
-- 3 and 4" lost every item inside a container there. Corp hangars lost even
-- more: an item in a hangar division sits in the corporation's Office, so a
-- structure's id matched the Office and nothing in it.
--
-- Here both filters are containment filters, the same reading the MCP
-- list_assets location filter already has (character_asset_filter()):
--
--   - location_ids: an item matches when it sits in one of the places, or
--     anywhere inside a container, ship or Office that does. A SOLAR SYSTEM id
--     also names every NPC station and player structure in that system, so
--     "HFC-AQ" is everything there, not only what floats in space. An item id
--     names that container's contents (never the container itself).
--   - include_flags: an item matches when its own hangar, or the hangar of any
--     container above it, is one of these. A container in CorpSAG3 brings
--     everything inside it.
--   - exclude_flags: an item is dropped when its own hangar, or the hangar of
--     any container above it, is one of these. A stack in no hangar survives.
--
-- Nothing is stored: each call walks down from the rows a filter names to their
-- current children, so a new container is in the result the next time the
-- assets extract sees it, and a container moved out takes its contents out
-- with it.
--
-- The walk follows the rules of the security-invoker character_asset /
-- corp_asset views it stands beside: a root takes its place and hangar from
-- the location table, any other item counts only through a parent row the
-- caller can see, and the descent runs through current version rows. A share
-- recipient reads no place and no hidden parent link, so a filter reaches a
-- shared item only through the links inside the shared tree. The walk reads
-- the tables through their indexes rather than reading the view: a filter that
-- names a structure or a hangar visits that subtree, not the whole hangar.
-- Only an exclusion with nothing included reads every row, as it must.
--
-- THE OWNER LIST IS REQUIRED and every seed and every returned row is filtered
-- by it. In session mode that repeats RLS; on a Data Link, which runs on the
-- service-role client under its creator's ids, it is the leak guard. A child
-- row always has the owner of its parent, so the descent stays inside it.
--
-- Returns one json object — {"total": n, "rows": [...]} — with `total` over the
-- whole filtered set and at most `row_limit` rows ordered by item_id, so the
-- walk runs once per call rather than once per PostgREST page.
create or replace function public.character_asset_within(
  registration_ids uuid[],
  type_ids bigint[] default null,
  location_ids bigint[] default null,
  include_flags text[] default null,
  exclude_flags text[] default null,
  row_limit int default 5000
)
returns json
language sql
stable
-- The planner cannot size a recursive walk, so it guesses millions of rows,
-- prices the query past jit_above_cost, and spends about a second compiling a
-- plan that runs in a tenth of that.
set jit = off
as $$
  with recursive
  -- The places the location filter names: the ids themselves, and for a solar
  -- system every NPC station and player structure in it.
  places as (
    select unnest(location_ids) as place_id
    union
    select st.station_id
    from public.sde_station st
    where coalesce(cardinality(location_ids), 0) > 0
      and st.system_id = any(location_ids)
    union
    select cs.structure_id
    from public.corp_structure cs
    where coalesce(cardinality(location_ids), 0) > 0
      and cs.system_id = any(location_ids)
    union
    select us.structure_id
    from public.universe_structure us
    where coalesce(cardinality(location_ids), 0) > 0
      and us.system_id = any(location_ids)
  ),
  -- Where each walk starts: a root whose place (or hangar) the filter names,
  -- read from the location table, and any other item whose parent (or own
  -- hangar) it names, counted only when that parent has a current row the
  -- caller can see.
  inside_seeds as (
    select v.item_id
    from public.character_asset_location l
    join public.character_asset_version v on v.id = l.asset_id and v.is_current and v.location_id is null
    where coalesce(cardinality(location_ids), 0) > 0
      and v.registration_id = any(registration_ids)
      and l.location_id in (select p.place_id from places p)
    union all
    select v.item_id
    from public.character_asset_version v
    where coalesce(cardinality(location_ids), 0) > 0
      and v.is_current
      and v.registration_id = any(registration_ids)
      and v.location_id in (select p.place_id from places p)
      and exists (select 1 from public.character_asset_version pv where pv.item_id = v.location_id and pv.is_current)
  ),
  included_seeds as (
    select v.item_id
    from public.character_asset_location l
    join public.character_asset_version v on v.id = l.asset_id and v.is_current and v.location_id is null
    where coalesce(cardinality(include_flags), 0) > 0
      and v.registration_id = any(registration_ids)
      and l.location_flag = any(include_flags)
    union all
    select v.item_id
    from public.character_asset_version v
    where coalesce(cardinality(include_flags), 0) > 0
      and v.is_current
      and v.registration_id = any(registration_ids)
      and v.location_flag = any(include_flags)
      and exists (select 1 from public.character_asset_version pv where pv.item_id = v.location_id and pv.is_current)
  ),
  excluded_seeds as (
    select v.item_id
    from public.character_asset_location l
    join public.character_asset_version v on v.id = l.asset_id and v.is_current and v.location_id is null
    where coalesce(cardinality(exclude_flags), 0) > 0
      and v.registration_id = any(registration_ids)
      and l.location_flag = any(exclude_flags)
    union all
    select v.item_id
    from public.character_asset_version v
    where coalesce(cardinality(exclude_flags), 0) > 0
      and v.is_current
      and v.registration_id = any(registration_ids)
      and v.location_flag = any(exclude_flags)
      and exists (select 1 from public.character_asset_version pv where pv.item_id = v.location_id and pv.is_current)
  ),
  -- Down from each seed through current children, to any depth.
  inside as (
    select s.item_id, 1 as depth from inside_seeds s
    union all
    select c.item_id, i.depth + 1
    from inside i
    join public.character_asset_version c on c.location_id = i.item_id and c.is_current
    where i.depth < 64
  ),
  included as (
    select s.item_id, 1 as depth from included_seeds s
    union all
    select c.item_id, i.depth + 1
    from included i
    join public.character_asset_version c on c.location_id = i.item_id and c.is_current
    where i.depth < 64
  ),
  excluded as (
    select s.item_id, 1 as depth from excluded_seeds s
    union all
    select c.item_id, e.depth + 1
    from excluded e
    join public.character_asset_version c on c.location_id = e.item_id and c.is_current
    where e.depth < 64
  ),
  -- Each walk once per item. The sets are joined, never tested with IN: an IN
  -- under the OR that switches a filter off runs as a subplan rescanning the
  -- walk for every row.
  inside_ids as (select distinct i.item_id from inside i),
  included_ids as (select distinct n.item_id from included n),
  excluded_ids as (select distinct x.item_id from excluded x),
  -- What the location and include filters keep: one walk, or both where both
  -- are set. Each branch is switched on by the filters alone.
  kept_ids as (
    select i.item_id from inside_ids i
    where coalesce(cardinality(include_flags), 0) = 0
    union all
    select i.item_id from inside_ids i join included_ids n on n.item_id = i.item_id
    where coalesce(cardinality(include_flags), 0) > 0
    union all
    select n.item_id from included_ids n
    where coalesce(cardinality(location_ids), 0) = 0
  ),
  candidates as (
    -- The rows a location or include walk reached. Each is a root or was
    -- reached through a parent row the caller can see, so these are the
    -- columns the view shows for it.
    select v.item_id, v.registration_id, v.type_id,
           case when v.location_id is null then l.location_id else v.location_id end as location_id,
           case when v.location_id is null then l.location_flag else v.location_flag end as location_flag,
           case when v.location_id is null then l.location_type else v.location_type end as location_type,
           v.quantity, v.is_singleton, v.is_blueprint_copy, v.name
    from kept_ids k
    join public.character_asset_version v on v.item_id = k.item_id and v.is_current
    left join public.character_asset_location l on l.asset_id = v.id
    where v.registration_id = any(registration_ids)
      and (coalesce(cardinality(type_ids), 0) = 0 or v.type_id = any(type_ids))
    union all
    -- An exclusion alone: every row of the owners, through the view.
    select a.item_id, a.registration_id, a.type_id, a.location_id, a.location_flag, a.location_type,
           a.quantity, a.is_singleton, a.is_blueprint_copy, a.name
    from public.character_asset a
    where coalesce(cardinality(location_ids), 0) = 0
      and coalesce(cardinality(include_flags), 0) = 0
      and a.registration_id = any(registration_ids)
      and (coalesce(cardinality(type_ids), 0) = 0 or a.type_id = any(type_ids))
  ),
  matched as (
    select c.*
    from candidates c
    left join excluded_ids x on x.item_id = c.item_id
    where x.item_id is null
  )
  select json_build_object(
    'total', (select count(*) from matched),
    'rows', coalesce(
      (select json_agg(r order by r.item_id)
       from (
         select * from matched m
         order by m.item_id
         limit least(greatest(coalesce(row_limit, 0), 0), 50000)
       ) r),
      '[]'::json
    )
  );
$$;

-- The corp mirror. Corp assets have no custom name column, and the owner list
-- is corporation ids.
create or replace function public.corp_asset_within(
  corporation_ids bigint[],
  type_ids bigint[] default null,
  location_ids bigint[] default null,
  include_flags text[] default null,
  exclude_flags text[] default null,
  row_limit int default 5000
)
returns json
language sql
stable
-- The planner cannot size a recursive walk, so it guesses millions of rows,
-- prices the query past jit_above_cost, and spends about a second compiling a
-- plan that runs in a tenth of that.
set jit = off
as $$
  with recursive
  -- The places the location filter names: the ids themselves, and for a solar
  -- system every NPC station and player structure in it.
  places as (
    select unnest(location_ids) as place_id
    union
    select st.station_id
    from public.sde_station st
    where coalesce(cardinality(location_ids), 0) > 0
      and st.system_id = any(location_ids)
    union
    select cs.structure_id
    from public.corp_structure cs
    where coalesce(cardinality(location_ids), 0) > 0
      and cs.system_id = any(location_ids)
    union
    select us.structure_id
    from public.universe_structure us
    where coalesce(cardinality(location_ids), 0) > 0
      and us.system_id = any(location_ids)
  ),
  -- Where each walk starts: a root whose place (or hangar) the filter names,
  -- read from the location table, and any other item whose parent (or own
  -- hangar) it names, counted only when that parent has a current row the
  -- caller can see.
  inside_seeds as (
    select v.item_id
    from public.corp_asset_location l
    join public.corp_asset_version v on v.id = l.asset_id and v.is_current and v.location_id is null
    where coalesce(cardinality(location_ids), 0) > 0
      and v.corporation_id = any(corporation_ids)
      and l.location_id in (select p.place_id from places p)
    union all
    select v.item_id
    from public.corp_asset_version v
    where coalesce(cardinality(location_ids), 0) > 0
      and v.is_current
      and v.corporation_id = any(corporation_ids)
      and v.location_id in (select p.place_id from places p)
      and exists (select 1 from public.corp_asset_version pv where pv.item_id = v.location_id and pv.is_current)
  ),
  included_seeds as (
    select v.item_id
    from public.corp_asset_location l
    join public.corp_asset_version v on v.id = l.asset_id and v.is_current and v.location_id is null
    where coalesce(cardinality(include_flags), 0) > 0
      and v.corporation_id = any(corporation_ids)
      and l.location_flag = any(include_flags)
    union all
    select v.item_id
    from public.corp_asset_version v
    where coalesce(cardinality(include_flags), 0) > 0
      and v.is_current
      and v.corporation_id = any(corporation_ids)
      and v.location_flag = any(include_flags)
      and exists (select 1 from public.corp_asset_version pv where pv.item_id = v.location_id and pv.is_current)
  ),
  excluded_seeds as (
    select v.item_id
    from public.corp_asset_location l
    join public.corp_asset_version v on v.id = l.asset_id and v.is_current and v.location_id is null
    where coalesce(cardinality(exclude_flags), 0) > 0
      and v.corporation_id = any(corporation_ids)
      and l.location_flag = any(exclude_flags)
    union all
    select v.item_id
    from public.corp_asset_version v
    where coalesce(cardinality(exclude_flags), 0) > 0
      and v.is_current
      and v.corporation_id = any(corporation_ids)
      and v.location_flag = any(exclude_flags)
      and exists (select 1 from public.corp_asset_version pv where pv.item_id = v.location_id and pv.is_current)
  ),
  -- Down from each seed through current children, to any depth.
  inside as (
    select s.item_id, 1 as depth from inside_seeds s
    union all
    select c.item_id, i.depth + 1
    from inside i
    join public.corp_asset_version c on c.location_id = i.item_id and c.is_current
    where i.depth < 64
  ),
  included as (
    select s.item_id, 1 as depth from included_seeds s
    union all
    select c.item_id, i.depth + 1
    from included i
    join public.corp_asset_version c on c.location_id = i.item_id and c.is_current
    where i.depth < 64
  ),
  excluded as (
    select s.item_id, 1 as depth from excluded_seeds s
    union all
    select c.item_id, e.depth + 1
    from excluded e
    join public.corp_asset_version c on c.location_id = e.item_id and c.is_current
    where e.depth < 64
  ),
  -- Each walk once per item. The sets are joined, never tested with IN: an IN
  -- under the OR that switches a filter off runs as a subplan rescanning the
  -- walk for every row.
  inside_ids as (select distinct i.item_id from inside i),
  included_ids as (select distinct n.item_id from included n),
  excluded_ids as (select distinct x.item_id from excluded x),
  -- What the location and include filters keep: one walk, or both where both
  -- are set. Each branch is switched on by the filters alone.
  kept_ids as (
    select i.item_id from inside_ids i
    where coalesce(cardinality(include_flags), 0) = 0
    union all
    select i.item_id from inside_ids i join included_ids n on n.item_id = i.item_id
    where coalesce(cardinality(include_flags), 0) > 0
    union all
    select n.item_id from included_ids n
    where coalesce(cardinality(location_ids), 0) = 0
  ),
  candidates as (
    -- The rows a location or include walk reached. Each is a root or was
    -- reached through a parent row the caller can see, so these are the
    -- columns the view shows for it.
    select v.item_id, v.corporation_id, v.type_id,
           case when v.location_id is null then l.location_id else v.location_id end as location_id,
           case when v.location_id is null then l.location_flag else v.location_flag end as location_flag,
           case when v.location_id is null then l.location_type else v.location_type end as location_type,
           v.quantity, v.is_singleton, v.is_blueprint_copy
    from kept_ids k
    join public.corp_asset_version v on v.item_id = k.item_id and v.is_current
    left join public.corp_asset_location l on l.asset_id = v.id
    where v.corporation_id = any(corporation_ids)
      and (coalesce(cardinality(type_ids), 0) = 0 or v.type_id = any(type_ids))
    union all
    -- An exclusion alone: every row of the owners, through the view.
    select a.item_id, a.corporation_id, a.type_id, a.location_id, a.location_flag, a.location_type,
           a.quantity, a.is_singleton, a.is_blueprint_copy
    from public.corp_asset a
    where coalesce(cardinality(location_ids), 0) = 0
      and coalesce(cardinality(include_flags), 0) = 0
      and a.corporation_id = any(corporation_ids)
      and (coalesce(cardinality(type_ids), 0) = 0 or a.type_id = any(type_ids))
  ),
  matched as (
    select c.*
    from candidates c
    left join excluded_ids x on x.item_id = c.item_id
    where x.item_id is null
  )
  select json_build_object(
    'total', (select count(*) from matched),
    'rows', coalesce(
      (select json_agg(r order by r.item_id)
       from (
         select * from matched m
         order by m.item_id
         limit least(greatest(coalesce(row_limit, 0), 0), 50000)
       ) r),
      '[]'::json
    )
  );
$$;

grant execute on function public.character_asset_within(uuid[], bigint[], bigint[], text[], text[], int) to authenticated, service_role;
grant execute on function public.corp_asset_within(bigint[], bigint[], bigint[], text[], text[], int)     to authenticated, service_role;

-- ── public_contract_search() ───────────────────────────────────────────────
-- Defined here rather than beside the public_contract tables because its body
-- reads universe_structure, created just above.
--
-- public_contract_search(): the MCP search_public_contracts query, done in SQL
-- (docs/public-contracts.md). Every filter, the count and the limit happen in
-- one query, so the total covers the whole filtered set while only
-- `row_limit` contracts travel over the wire, each carrying its first
-- `item_limit` item lines.
--
-- Access model: `language sql stable`, no security definer. The
-- public_contract* tables are members-read, so the function reads exactly
-- what a direct select by the caller would.
--
--   type_ids        null = any contents, else contracts OFFERING one of these
--                   types (is_included; an item asked for does not match)
--   region_ids      null = everywhere, else the contract's region
--   system_ids      null = everywhere, else the contract's start location is
--                   in one of these systems: an NPC station (sde_station), a
--                   player structure we know of (universe_structure), or the
--                   archive's resolved system_id
--   issuer_ids      null = anyone, else the issuing character OR corporation
--   contract_types  null = every type, else ESI's type names
--   status_filter   'outstanding' (default) | 'closed' | 'any'
--   min_price/max_price  bounds on `price` (an auction's starting bid); a
--                   contract with no price (a courier) never passes a bound
--   issued_since    only contracts issued at or after this moment
--   sort_order      'newest' (default) | 'price_asc' | 'price_desc'
--   row_limit       display cap, 1..200; the total covers everything
--   item_limit      item lines itemised per contract, 0..100

create or replace function public.public_contract_search(
  type_ids bigint[] default null,
  region_ids bigint[] default null,
  system_ids bigint[] default null,
  issuer_ids bigint[] default null,
  contract_types text[] default null,
  status_filter text default 'outstanding',
  min_price numeric default null,
  max_price numeric default null,
  issued_since timestamptz default null,
  sort_order text default 'newest',
  row_limit int default 50,
  item_limit int default 25
)
returns json
language sql
stable
as $$
  with matched as (
    select c.*, s.status, s.valid_from as status_since
    from public.public_contract c
    join public.public_contract_status s on s.contract_id = c.contract_id
    where (type_ids is null or c.contract_id in (
            select i.contract_id from public.public_contract_item i
            where i.type_id = any(type_ids) and i.is_included
          ))
      and (region_ids is null or c.region_id = any(region_ids))
      and (system_ids is null
           or c.system_id = any(system_ids)
           or c.start_location_id in (select st.station_id from public.sde_station st where st.system_id = any(system_ids))
           or c.start_location_id in (select us.structure_id from public.universe_structure us where us.system_id = any(system_ids)))
      and (issuer_ids is null or c.issuer_id = any(issuer_ids) or c.issuer_corporation_id = any(issuer_ids))
      and (contract_types is null or c.type = any(contract_types))
      and (case coalesce(status_filter, 'outstanding')
             when 'any' then true
             when 'closed' then s.status <> 'outstanding'
             else s.status = 'outstanding'
           end)
      and (min_price is null or c.price >= min_price)
      and (max_price is null or c.price <= max_price)
      and (issued_since is null or c.date_issued >= issued_since)
  ),
  capped as (
    select
      least(greatest(coalesce(row_limit, 50), 1), 200) as n,
      least(greatest(coalesce(item_limit, 25), 0), 100) as items
  ),
  page as (
    select m.*
    from matched m
    order by
      case when sort_order = 'price_asc' then m.price end asc nulls last,
      case when sort_order = 'price_desc' then m.price end desc nulls last,
      m.date_issued desc,
      m.contract_id desc
    limit (select n from capped)
  )
  select json_build_object(
    'total', (select count(*) from matched),
    'contracts', coalesce(
      (
        select json_agg(
          json_build_object(
            'contract_id',           p.contract_id,
            'type',                  p.type,
            'status',                p.status,
            'status_since',          p.status_since,
            'title',                 p.title,
            'region_id',             p.region_id,
            'start_location_id',     p.start_location_id,
            'start_location_name',   coalesce(sst.name, sus.name),
            'start_system_id',       coalesce(p.system_id, sst.system_id, sus.system_id),
            'end_location_id',       p.end_location_id,
            'end_location_name',     coalesce(est.name, eus.name),
            'end_system_id',         coalesce(est.system_id, eus.system_id),
            'issuer_id',             p.issuer_id,
            'issuer_corporation_id', p.issuer_corporation_id,
            'for_corporation',       p.for_corporation,
            'price',                 p.price,
            'buyout',                p.buyout,
            'reward',                p.reward,
            'collateral',            p.collateral,
            'volume',                p.volume,
            'days_to_complete',      p.days_to_complete,
            'date_issued',           p.date_issued,
            'date_expired',          p.date_expired,
            'items_fetched',         p.items_fetched_at is not null,
            'item_lines',            (select count(*) from public.public_contract_item i where i.contract_id = p.contract_id),
            'items', coalesce(
              (
                select json_agg(
                  json_build_object(
                    'type_id',             i.type_id,
                    'quantity',            i.quantity,
                    'is_included',         i.is_included,
                    'is_blueprint_copy',   i.is_blueprint_copy,
                    'material_efficiency', i.material_efficiency,
                    'time_efficiency',     i.time_efficiency,
                    'runs',                i.runs
                  )
                  order by i.is_included desc, i.record_id
                )
                from (
                  select * from public.public_contract_item i
                  where i.contract_id = p.contract_id
                  order by i.is_included desc, i.record_id
                  limit (select items from capped)
                ) i
              ),
              '[]'::json
            )
          )
          order by
            case when sort_order = 'price_asc' then p.price end asc nulls last,
            case when sort_order = 'price_desc' then p.price end desc nulls last,
            p.date_issued desc,
            p.contract_id desc
        )
        from page p
        left join public.sde_station sst        on sst.station_id = p.start_location_id
        left join public.universe_structure sus on sus.structure_id = p.start_location_id
        left join public.sde_station est        on est.station_id = p.end_location_id
        left join public.universe_structure eus on eus.structure_id = p.end_location_id
      ),
      '[]'::json
    )
  );
$$;

grant execute on function public.public_contract_search(
  bigint[], bigint[], bigint[], bigint[], text[], text, numeric, numeric, timestamptz, text, int, int
) to authenticated;

-- ── corp_blueprint_over_time ──────────────────────────────────────────────
-- ESI /corporations/{id}/blueprints/, written by the corp-blueprints job. SCD
-- Type 2 history of a corporation's blueprints, mirroring
-- character_blueprint_over_time for per-character blueprints: is_current=true
-- rows form the current snapshot, valid_until is bumped each run for
-- unchanged blueprints, and a new row is inserted when anything tracked
-- changes (old row's is_current set false).
create table public.corp_blueprint_over_time (
  id bigint generated always as identity primary key,
  item_id bigint not null,
  corporation_id bigint not null,
  type_id bigint not null,
  location_id bigint,
  location_flag text,
  quantity bigint,
  material_efficiency smallint,
  time_efficiency smallint,
  runs integer,
  is_current boolean not null default true,
  valid_from timestamptz not null default now(),
  valid_until timestamptz not null default now()
);
create index corp_blueprint_over_time_corporation_id_idx on public.corp_blueprint_over_time (corporation_id);
-- At most one live row per item; also the conflict target the extract relies on.
create unique index corp_blueprint_over_time_current_item_idx on public.corp_blueprint_over_time (item_id) where is_current;
-- Time-travel lookups walking an item's version history.
create index corp_blueprint_over_time_item_id_idx on public.corp_blueprint_over_time (item_id, valid_until desc);

alter table public.corp_blueprint_over_time enable row level security;
create policy "Users read blueprints for own corps"
  on public.corp_blueprint_over_time
  for select
  to authenticated
  using (
    corporation_id in (
      select corporation_id from public.registration
      where user_id = (select auth.uid()) and corporation_id is not null
    )
  );

-- Live snapshot of corp blueprints. security_invoker keeps the underlying RLS
-- in force for the querying (authenticated) role rather than running as the view owner.
create view public.corp_blueprint with (security_invoker = on) as
  select * from public.corp_blueprint_over_time where is_current;

grant select on public.corp_blueprint_over_time to authenticated;
grant select on public.corp_blueprint           to authenticated;
grant all    on public.corp_blueprint_over_time to service_role;

-- ── corp blueprint claim ───────────────────────────────────────────────
-- One open row per item_id across the whole table (the partial unique index
-- above) is the right invariant — an EVE item names one object with one holder
-- — but each reconcile only looks up its *own* owner's rows, so an item that
-- changed hands looked new to whoever received it and its insert collided with
-- the previous holder's still-open row. This closes the open row for each
-- incoming item_id whoever holds it, then inserts the new versions, in one
-- transaction. See supabase/migrations/20260831043706_asset_handoff_claim.sql.
--
-- SECURITY INVOKER on purpose: it carries no privilege of its own, so the fact
-- that a reconcile may expire another account's row rests on the caller holding
-- INSERT/UPDATE — which only service_role does. The advisory lock serializes
-- just the claim window, because the per-character workflow runs owners
-- concurrently and atomicity alone does not stop two of them racing for one
-- item under READ COMMITTED.
create or replace function public.corp_blueprint_claim(p_rows jsonb)
returns integer
language plpgsql
security invoker
set search_path to 'public'
as $$
declare
  v_items    bigint[];
  v_inserted integer;
begin
  if p_rows is null or jsonb_array_length(p_rows) = 0 then
    return 0;
  end if;

  select array_agg(distinct (r->>'item_id')::bigint)
    into v_items
    from jsonb_array_elements(p_rows) r;

  perform pg_advisory_xact_lock(hashtext('public.corp_blueprint_over_time')::bigint);

  update public.corp_blueprint_over_time
     set is_current = false
   where is_current
     and item_id = any (v_items);

  insert into public.corp_blueprint_over_time
    (item_id, corporation_id, type_id, location_id, location_flag, quantity,
     material_efficiency, time_efficiency, runs, valid_until)
  select (r->>'item_id')::bigint,
         (r->>'corporation_id')::bigint,
         (r->>'type_id')::bigint,
         (r->>'location_id')::bigint,
         r->>'location_flag',
         (r->>'quantity')::bigint,
         (r->>'material_efficiency')::smallint,
         (r->>'time_efficiency')::smallint,
         (r->>'runs')::integer,
         coalesce((r->>'valid_until')::timestamptz, now())
    from jsonb_array_elements(p_rows) r;

  get diagnostics v_inserted = row_count;
  return v_inserted;
end
$$;

revoke execute on function public.corp_blueprint_claim(jsonb) from public, anon, authenticated;
grant execute on function public.corp_blueprint_claim(jsonb) to service_role;


-- /api/corp/blueprints IMPORTDATA endpoint: the caller's corporation(s)
-- current blueprint rows, mirroring corp_assets()'s shape for the
-- per-corporation assets endpoint.
create or replace function public.corp_blueprints(registration_ids uuid[])
returns json
language sql
stable
as $$
  select coalesce(
    json_agg(
      json_build_object(
        'item_id',             b.item_id,
        'corporation_id',      b.corporation_id,
        'location_flag',       b.location_flag,
        'location_id',         b.location_id,
        'material_efficiency', b.material_efficiency,
        'quantity',            b.quantity,
        'runs',                b.runs,
        'time_efficiency',     b.time_efficiency,
        'type_id',             b.type_id,
        'type_name',           t.name
      )
      order by b.item_id
    ),
    '[]'::json
  )
  from public.corp_blueprint b
  left join public.sde_published_type t on t.type_id = b.type_id
  where b.corporation_id in (
    select corporation_id from public.registration
    where id = any(registration_ids) and corporation_id is not null
  );
$$;

grant execute on function public.corp_blueprints(uuid[]) to service_role;

-- blueprint_search(): the MCP list_blueprints query, done entirely in SQL.
-- Implements section 1 of docs/mcp-tools-spec.md.
--
-- The tool used to drain every character_blueprint and corp_blueprint row
-- through PostgREST and then filter, sort and slice them in JS — which is why
-- it answered "Showing the first 200 of 10968 blueprints" and could not scope
-- to a location at all. That post-fetch slicing is the defect being fixed here:
-- the character/corp union, the location→system resolution, every filter, the
-- collapse, and the limit all happen in one query, and the returned json's
-- totals cover the *whole* filtered set while only `row_limit` rows travel over
-- the wire.
--
-- Access model: `language sql stable` with no security definer, so it runs as
-- the caller and the character_blueprint / corp_blueprint views (security
-- invoker over RLS-enabled tables, already scoped to is_current) constrain the
-- result exactly like a direct select would — same shape as
-- character_asset_search().
--
-- Parameter names are plural/suffixed so none collides with a column name in
-- the body (an unqualified name matching both is an ambiguity error in a
-- SQL-language function).
--
--   type_ids          null = every type, else the resolved item-name matches
--   system_ids        null = everywhere, else solar systems to scope to
--   structure_ids     null = anywhere, else structures to scope to
--   registration_ids  null = every character; '{}' excludes all character rows
--   corporation_ids   null = every corporation; '{}' excludes all corp rows
--   kind_filter       'all' (default) | 'original' | 'copy'
--   below_me/below_te research floors, OR'd when both are given (see below)
--   researchable_only exclude types that cannot be researched at all
--   group_mode        'none' | 'type' | 'type_location'
--   row_limit         display cap; totals always cover everything

create or replace function public.blueprint_search(
  type_ids bigint[] default null,
  system_ids bigint[] default null,
  structure_ids bigint[] default null,
  registration_ids uuid[] default null,
  corporation_ids bigint[] default null,
  kind_filter text default 'all',
  below_me int default null,
  below_te int default null,
  researchable_only boolean default false,
  group_mode text default 'none',
  row_limit int default 100
)
returns json
language sql
stable
as $$
  with owned as (
    -- ESI encoding: `runs = -1` marks an original; any other value is a copy
    -- with that many runs left. `quantity` carries its own sentinels (-1
    -- singleton, -2 BPC stack) and must never be summed raw, so it is
    -- normalised to a real item count here and nowhere else.
    select
      b.type_id::bigint                                    as type_id,
      b.registration_id::text                                 as owner_id,
      'character'::text                                    as owner_kind,
      b.location_id::bigint                                as location_id,
      b.location_flag                                      as location_flag,
      case when b.runs = -1 or b.runs is null then 'original' else 'copy' end as kind,
      b.material_efficiency                                as material_efficiency,
      b.time_efficiency                                    as time_efficiency,
      b.runs                                               as runs,
      case when b.quantity > 0 then b.quantity else 1 end  as quantity
    from public.character_blueprint b
    where (type_ids is null or b.type_id = any(type_ids))
      and (registration_ids is null or b.registration_id = any(registration_ids))
    union all
    select
      b.type_id::bigint,
      b.corporation_id::text,
      'corporation'::text,
      b.location_id::bigint,
      b.location_flag,
      case when b.runs = -1 or b.runs is null then 'original' else 'copy' end,
      b.material_efficiency,
      b.time_efficiency,
      b.runs,
      case when b.quantity > 0 then b.quantity else 1 end
    from public.corp_blueprint b
    where (type_ids is null or b.type_id = any(type_ids))
      and (corporation_ids is null or b.corporation_id = any(corporation_ids))
  ),
  -- Blueprints carry a bare location_id. NPC stations resolve through the SDE
  -- mirror, player structures through the universe_structure cache — the same
  -- two sources resolveLocations() uses in the app. KNOWN LIMITATION (called
  -- out in the spec): a blueprint inside a container or ship has an item id
  -- here, not a structure id, so it resolves to no system and drops out of a
  -- location-scoped query. Container traversal is out of scope for this change.
  located as (
    select
      o.*,
      coalesce(st.system_id, us.system_id) as system_id,
      coalesce(st.name, us.name)           as location_name,
      -- Researchable = the blueprint has a manufacturing activity. Reaction
      -- formulas only ever have the reaction activity (11); they cannot be
      -- researched, always report ME/TE 0/0, and would otherwise flood any
      -- "still needs research" result. Deriving this from the activity the SDE
      -- actually records beats both name matching (fragile, per the spec) and a
      -- hardcoded list of reaction-formula group ids.
      exists (
        select 1 from public.sde_blueprint_product bp
        where bp.blueprint_type_id = o.type_id and bp.activity_id = 1
      ) as researchable
    from owned o
    left join public.sde_station st        on st.station_id = o.location_id
    left join public.universe_structure us on us.structure_id = o.location_id
  ),
  filtered as (
    select *
    from located
    where (system_ids is null or system_id = any(system_ids))
      and (structure_ids is null or location_id = any(structure_ids))
      and (kind_filter is null or kind_filter = 'all' or kind = kind_filter)
      and (not researchable_only or researchable)
      -- below_me and below_te are OR'd when both are given: "short of either
      -- target", which is how the question is actually asked ("which blueprints
      -- are not at 10/20 yet"). Deliberately not the obvious AND reading.
      and (
        (below_me is null and below_te is null)
        or (below_me is not null and coalesce(material_efficiency, 0) < below_me)
        or (below_te is not null and coalesce(time_efficiency, 0) < below_te)
      )
  ),
  named as (
    select f.*, coalesce(t.name, 'Type #' || f.type_id) as type_name
    from filtered f
    left join public.sde_published_type t on t.type_id = f.type_id
  ),
  totals as (
    select
      count(*)                                    as total_stacks,
      coalesce(sum(quantity), 0)                  as total_quantity,
      (count(*) filter (where kind = 'original')) as originals,
      (count(*) filter (where kind = 'copy'))     as copies,
      count(distinct type_id)                     as distinct_types
    from named
  ),
  -- 'type' collapses identical (type, ME, TE) rows into one carrying a count —
  -- the fix for a hangar holding 37 indistinguishable copies of one BPC.
  -- 'type_location' keeps them split per location. `stacks` sums back to
  -- total_stacks across the whole grouped set.
  grouped as (
    select
      type_id,
      type_name,
      material_efficiency,
      time_efficiency,
      case when group_mode = 'type_location' then location_id end   as location_id,
      case when group_mode = 'type_location' then location_name end as location_name,
      case when group_mode = 'type_location' then system_id end     as system_id,
      count(*)                                                as stacks,
      coalesce(sum(quantity), 0)                              as quantity,
      (count(*) filter (where kind = 'original'))             as originals,
      (count(*) filter (where kind = 'copy'))                 as copies,
      coalesce(sum(runs) filter (where kind = 'copy'), 0)     as copy_runs,
      bool_or(researchable)                                   as researchable
    from named
    group by
      type_id,
      type_name,
      material_efficiency,
      time_efficiency,
      case when group_mode = 'type_location' then location_id end,
      case when group_mode = 'type_location' then location_name end,
      case when group_mode = 'type_location' then system_id end
  ),
  capped as (
    select least(greatest(coalesce(row_limit, 100), 1), 500) as n
  )
  select json_build_object(
    'group',          case when group_mode in ('type', 'type_location') then group_mode else 'none' end,
    'total_stacks',   (select total_stacks   from totals),
    'total_quantity', (select total_quantity from totals),
    'originals',      (select originals      from totals),
    'copies',         (select copies         from totals),
    'distinct_types', (select distinct_types from totals),
    'total_groups',   case when group_mode in ('type', 'type_location') then (select count(*) from grouped) end,
    'rows',
      case when group_mode in ('type', 'type_location') then
        coalesce(
          (
            select json_agg(
              json_build_object(
                'type_id',             g.type_id,
                'type_name',           g.type_name,
                'material_efficiency', g.material_efficiency,
                'time_efficiency',     g.time_efficiency,
                'stacks',              g.stacks,
                'quantity',            g.quantity,
                'originals',           g.originals,
                'copies',              g.copies,
                'copy_runs',           g.copy_runs,
                'researchable',        g.researchable,
                'location_id',         g.location_id,
                'location_name',       g.location_name,
                'system_id',           g.system_id
              )
              order by g.stacks desc, g.type_name, g.material_efficiency, g.time_efficiency
            )
            from (
              select * from grouped
              order by stacks desc, type_name, material_efficiency, time_efficiency
              limit (select n from capped)
            ) g
          ),
          '[]'::json
        )
      else
        coalesce(
          (
            select json_agg(
              json_build_object(
                'type_id',             d.type_id,
                'type_name',           d.type_name,
                'owner_id',            d.owner_id,
                'owner_kind',          d.owner_kind,
                'kind',                d.kind,
                'material_efficiency', d.material_efficiency,
                'time_efficiency',     d.time_efficiency,
                'runs',                d.runs,
                'quantity',            d.quantity,
                'researchable',        d.researchable,
                'location_id',         d.location_id,
                'location_name',       d.location_name,
                'location_flag',       d.location_flag,
                'system_id',           d.system_id
              )
              order by d.type_name, d.material_efficiency, d.time_efficiency, d.owner_id, d.location_id
            )
            from (
              select * from named
              order by type_name, material_efficiency, time_efficiency, owner_id, location_id
              limit (select n from capped)
            ) d
          ),
          '[]'::json
        )
      end
  );
$$;

grant execute on function public.blueprint_search(
  bigint[], bigint[], bigint[], uuid[], bigint[], text, int, int, boolean, text, int
) to authenticated;

-- ── corp_industry_job_over_time ───────────────────────────────────────────
-- ESI /corporations/{id}/industry/jobs/ (esi-industry.read_corporation_jobs.v1),
-- written by the corp-industry-jobs job, once per corp per run. SCD Type 2
-- history mirroring character_industry_job_over_time (plus corporation_id);
-- installer_id is the character who started the job. Same reconcile: a job's
-- status transitions open new versions, and a job that drops out of the ESI
-- listing keeps its terminal row is_current rather than being closed, so the
-- corp_industry_job view retains every job the endpoint ever reported.
create table public.corp_industry_job_over_time (
  id bigint generated always as identity primary key,
  job_id bigint not null,
  corporation_id bigint not null,
  installer_id bigint not null,
  facility_id bigint not null,
  station_id bigint,
  activity_id smallint not null,
  blueprint_id bigint not null,
  blueprint_type_id bigint not null,
  blueprint_location_id bigint not null,
  output_location_id bigint not null,
  product_type_id bigint,
  runs integer not null,
  cost numeric(20, 2),
  licensed_runs integer,
  probability real,
  status text not null,
  duration integer not null,
  start_date timestamptz not null,
  end_date timestamptz not null,
  pause_date timestamptz,
  completed_date timestamptz,
  completed_character_id bigint,
  successful_runs integer,
  is_current boolean not null default true,
  valid_from timestamptz not null default now(),
  valid_until timestamptz not null default now()
);
create index corp_industry_job_over_time_corporation_id_idx on public.corp_industry_job_over_time (corporation_id);
-- At most one live row per job; also the conflict target the reconcile relies on.
create unique index corp_industry_job_over_time_current_job_idx on public.corp_industry_job_over_time (job_id) where is_current;
-- Time-travel lookups walking a job's version history.
create index corp_industry_job_over_time_job_id_idx on public.corp_industry_job_over_time (job_id, valid_until desc);
-- A blueprint's run history (/blueprint/[itemId], docs/item-pages.md).
create index corp_industry_job_over_time_blueprint_idx on public.corp_industry_job_over_time (blueprint_id) where is_current;
-- A registration's EIV covers the corp jobs its character installed, so the
-- structure-measure rollup asks the table by installer.
create index corp_industry_job_over_time_installer_idx
  on public.corp_industry_job_over_time (installer_id, start_date) where is_current;

alter table public.corp_industry_job_over_time enable row level security;
create policy "Users read industry jobs for own corps"
  on public.corp_industry_job_over_time
  for select
  to authenticated
  using (
    corporation_id in (
      select corporation_id from public.registration
      where user_id = (select auth.uid()) and corporation_id is not null
    )
  );
-- Co-tenants read each other's corp-installed jobs too — same rule and the same
-- helper as the character table's tenant policy (see structure_tenant), and
-- the same hidden-job conjunct.
create policy "Tenants read corp industry jobs at shared structures"
  on public.corp_industry_job_over_time
  for select
  to authenticated
  using (
    is_current
    and coalesce(station_id, facility_id) in (select public.my_tenant_structure_ids())
    and job_id not in (select public.hidden_industry_job_ids())
  );

-- Live snapshot of corp industry jobs. security_invoker keeps the underlying RLS
-- in force for the querying (authenticated) role rather than running as the view owner.
-- `cost` is blanked unless the corporation is one of the caller's — see the
-- character view for why.
create view public.corp_industry_job with (security_invoker = on) as
  select
    id, job_id, corporation_id, installer_id, facility_id, station_id, activity_id,
    blueprint_id, blueprint_type_id, blueprint_location_id, output_location_id,
    product_type_id, runs,
    (case
      when corporation_id in (select public.my_corporation_ids())
      then cost
    end)::numeric(20, 2) as cost,
    licensed_runs, probability, status, duration, start_date, end_date, pause_date,
    completed_date, completed_character_id, successful_runs, is_current, valid_from, valid_until
  from public.corp_industry_job_over_time
  where is_current;

grant select on public.corp_industry_job_over_time to authenticated;
grant select on public.corp_industry_job           to authenticated;
grant all    on public.corp_industry_job_over_time to service_role;

-- industry_job_hidden's owner policies (the table is with structure_tenant).
-- Owner-managed: own rows only, a character's through its registration, a
-- corporation's through membership (any member — phase 14's rule). The insert
-- proves the caller owns the job it names: a co-tenant's row matches neither
-- owner test even when the tenant policy lets the caller read it. That read
-- goes through the job tables' SELECT policies, one of which calls
-- hidden_industry_job_ids() — which reads industry_job_hidden directly as its
-- definer, never through these policies, so there is no cycle. Hide is an
-- insert and unhide a delete; there is no update.
create policy "Users read own hidden jobs"
  on public.industry_job_hidden
  for select
  to authenticated
  using (
    registration_id in (select id from public.registration where user_id = (select auth.uid()))
    or corporation_id in (select public.my_corporation_ids())
  );

create policy "Users hide own industry jobs"
  on public.industry_job_hidden
  for insert
  to authenticated
  with check (
    (
      registration_id in (select id from public.registration where user_id = (select auth.uid()))
      and hidden_by is null
      and exists (
        select 1 from public.character_industry_job_over_time j
        where j.job_id = industry_job_hidden.job_id
          and j.registration_id = industry_job_hidden.registration_id
      )
    )
    or (
      corporation_id in (select public.my_corporation_ids())
      and hidden_by in (
        select r.id from public.registration r
        where r.user_id = (select auth.uid()) and r.corporation_id = industry_job_hidden.corporation_id
      )
      and exists (
        select 1 from public.corp_industry_job_over_time j
        where j.job_id = industry_job_hidden.job_id
          and j.corporation_id = industry_job_hidden.corporation_id
      )
    )
  );

create policy "Users unhide own industry jobs"
  on public.industry_job_hidden
  for delete
  to authenticated
  using (
    registration_id in (select id from public.registration where user_id = (select auth.uid()))
    or corporation_id in (select public.my_corporation_ids())
  );

-- /api/corp/jobs IMPORTDATA endpoint: the caller's corporation(s) industry
-- jobs, mirroring character_industry_jobs()'s shape for the per-character
-- endpoint. Returns json (not jsonb) so json_build_object's key order is
-- preserved for the sheet's columns, and a single scalar sidesteps PostgREST's
-- max-rows cap.
-- `as_of` (default now) time-travels through the SCD-2 history exactly like the
-- per-character character_industry_jobs above.
create or replace function public.corp_industry_jobs(registration_ids uuid[], include_delivered boolean default false, as_of timestamptz default now())
returns json
language sql
stable
as $$
  select coalesce(
    json_agg(
      json_build_object(
        'activity_id',            j.activity_id,
        'blueprint_id',           j.blueprint_id,
        'blueprint_location_id',  j.blueprint_location_id,
        'blueprint_type_id',      j.blueprint_type_id,
        'completed_character_id', j.completed_character_id,
        'completed_date',         j.completed_date,
        'corporation_id',         j.corporation_id,
        'cost',                   j.cost,
        'duration',               j.duration,
        'end_date',               j.end_date,
        'facility_id',            j.facility_id,
        'installer_id',           j.installer_id,
        'job_id',                 j.job_id,
        'licensed_runs',          j.licensed_runs,
        'output_location_id',     j.output_location_id,
        'pause_date',             j.pause_date,
        'probability',            j.probability,
        'product_type_id',        j.product_type_id,
        'runs',                   j.runs,
        'start_date',             j.start_date,
        'station_id',             j.station_id,
        'status',                 j.status,
        'successful_runs',        j.successful_runs,
        'blueprint_type_name',    bt.name,
        'product_type_name',      pt.name,
        'output_count',           j.runs * bp.product_quantity
      )
      order by j.start_date desc
    ),
    '[]'::json
  )
  from public.corp_industry_job_over_time j
  left join public.sde_published_type bt on bt.type_id = j.blueprint_type_id
  left join public.sde_published_type pt on pt.type_id = j.product_type_id
  left join public.sde_blueprint_product bp
    on bp.blueprint_type_id = j.blueprint_type_id
    -- ESI's job activity_id (9 = Reactions) doesn't match the SDE-internal
    -- dogma activity id sde_blueprint_product carries for the same activity
    -- (11); everything else (manufacturing = 1 in both) lines up already.
    and bp.activity_id = case j.activity_id when 9 then 11 else j.activity_id end
    and bp.product_type_id = j.product_type_id
  where j.corporation_id in (
    select corporation_id from public.registration
    where id = any(registration_ids) and corporation_id is not null
  )
  and j.valid_from <= as_of
  and (j.is_current or j.valid_until >= as_of)
  and (include_delivered or j.status not in ('delivered', 'cancelled', 'archived'));
$$;

grant execute on function public.corp_industry_jobs(uuid[], boolean, timestamptz) to service_role;

-- ── industry_job_tax_facility ─────────────────────────────────────────────
-- Attribute industry tax revenue to the structure that earned it.
--
-- /structure/revenue lists corp_wallet_journal entries with ref_type
-- 'industry_job_tax' and resolves each one's structure by looking the job up in
-- character_industry_job / corp_industry_job. Both are RLS-scoped to the
-- caller, so a job installed by another player who uses this site — their rows
-- live under their own registration — resolves to nothing and the entry lands
-- in the "unknown structure" bucket, even though the tax landed in the
-- caller's wallet.
--
-- This function discloses exactly one fact about such a job, and nothing else:
-- the structure owner who was paid tax for a job learns which of their
-- structures it ran in. No installer, product, runs, cost, blueprint, or
-- status crosses the boundary — only job_id -> station_id/facility_id, and
-- only for a job the caller can already prove they were taxed for.
--
-- security definer bypasses RLS on every table read here, so the caller's
-- scope is restated explicitly in the exists() clause below rather than
-- inherited from corp_wallet_journal's policy. That clause is the whole
-- disclosure rule; there is no other path to a row.
--
-- Matching is on context_id only (context_id_type = 'industry_job_id'). The
-- page also scrapes numeric tokens out of older entries' description text as a
-- fallback, but those tokens must not reach this function: a token that
-- happened to collide with a real job id would turn it into an oracle for
-- jobs the caller was never taxed for.
create or replace function public.industry_job_tax_facility(job_ids bigint[])
returns table (job_id bigint, station_id bigint, facility_id bigint)
language sql
stable
security definer
set search_path = public
as $$
  -- distinct on keeps one row per job; the two sources are disjoint in
  -- practice (personal vs corp-installed jobs), but the page keys by job_id
  -- and a duplicate would be silently ambiguous.
  select distinct on (j.job_id) j.job_id, j.station_id, j.facility_id
  from (
    select job_id, station_id, facility_id
      from public.character_industry_job_over_time
      where is_current
    union all
    select job_id, station_id, facility_id
      from public.corp_industry_job_over_time
      where is_current
  ) j
  where j.job_id = any(job_ids)
    and exists (
      select 1
      from public.corp_wallet_journal w
      where w.context_id = j.job_id
        and w.ref_type = 'industry_job_tax'
        and w.corporation_id in (
          select corporation_id from public.registration
          where user_id = (select auth.uid()) and corporation_id is not null
        )
    )
  order by j.job_id;
$$;

-- anon would get nothing anyway (auth.uid() is null collapses the corp
-- subselect to empty), but the grant says so rather than relying on it.
revoke execute on function public.industry_job_tax_facility(bigint[]) from public, anon;
grant  execute on function public.industry_job_tax_facility(bigint[]) to authenticated, service_role;

-- ── structure_tax_revenue ─────────────────────────────────────────────────
-- Per-structure industry tax revenue, broken down by payer and UTC day, for the
-- Tax Revenue table on /structure/[structureId].
--
-- This can't be a plain PostgREST query: corp_wallet_journal knows only the job
-- (context_id), never the structure, so "tax earned by THIS structure" needs the
-- job -> facility hop before it can filter. Doing that in the page would mean
-- pulling every tax entry in the window past PostgREST's 1000-row cap and
-- discarding most of them client-side; here the join, the filter and the
-- aggregation all happen in one round trip.
--
-- security INVOKER, deliberately: corp_wallet_journal's own policy scopes the
-- caller to their corps' entries, which is exactly the right scope. The one step
-- that needs to see past RLS — resolving another player's job to its structure —
-- is delegated to industry_job_tax_facility(), which is security definer and
-- carries the whole disclosure rule (the structure owner who was paid tax for a
-- job learns which of their structures it ran in). auth.uid() survives the call,
-- so that function scopes to the same caller. Keeping the rule in one place
-- means this function cannot widen it.
--
-- Payer identity crosses no new boundary: first_party_id is already on the
-- journal row the caller can read, and /structure/revenue already displays it.
--
-- Measures that overlap and are never netted. industry_job_tax cuts both ways in
-- a corp wallet: a positive entry is money that arrived, a negative one is tax
-- the corporation paid — and for a job installed AS THE CORPORATION into its own
-- structure that is money that never left the entity (CCP writes only the
-- outgoing side), so a corp running everything under corp ownership generates
-- nothing but negative entries. Summing the two reported such structures as
-- earning large negative revenue.
--
-- The rules below mirror src/app/structure/taxLedger.ts, which is the canonical
-- statement of them; see also docs/cost-avoidance.md:
--
--   isk         incoming. Somebody paid to run a job here.
--   isk_paid    every charge our side paid: all outgoing entries, plus incoming
--               ones whose job one of OUR CHARACTERS installed (no character
--               wallet journal exists, so the receipt is the only record of
--               that payment). A corp job's payment is already the outgoing
--               entry in that corp's own wallet, so counting the landlord's
--               receipt too would bill it twice.
--   isk_self_paid  the subset billed at our own rate — the job was ours and one
--               of OUR corporations owns this structure. Not a match between the
--               installing corporation and the owning one: characters commonly
--               sit in one corp while the structures belong to another, and the
--               ISK stays with us either way.
--   isk_total   every entry once, whichever direction. What the payer
--               leaderboard ranks; revenue and taxes paid deliberately overlap
--               (a member billing their own corp is both), so they cannot be
--               added for that purpose.
--
-- SECURITY INVOKER throughout: corp_structure, character_industry_job and
-- registration are all RLS-scoped to the caller. Seeing a job is no longer the
-- same as owning it (co-tenants see each other's rows), so "ours" is tested
-- against the caller's registrations and corporations explicitly.
create or replace function public.structure_tax_revenue(structure_id bigint, since timestamptz)
returns table (
  payer_id bigint,
  day date,
  jobs bigint,
  isk numeric,
  self_paid_jobs bigint,
  isk_self_paid numeric,
  paid_jobs bigint,
  isk_paid numeric,
  total_jobs bigint,
  isk_total numeric
)
language sql
stable
as $$
  with tax as (
    select w.first_party_id, w.corporation_id, w.date, w.amount, w.context_id
    from public.corp_wallet_journal w
    where w.ref_type = 'industry_job_tax'
      and w.context_id is not null
      and w.date >= since
  ),
  taxed_jobs as (
    select distinct t.context_id as job_id from tax t
  ),
  -- Do WE own this structure? Any of our corporations owning it is enough; an
  -- alliance-mate's tile is on the page too, and paying them is rent.
  owned as (
    select exists (
      select 1
      from public.corp_structure cs
      where cs.structure_id = structure_tax_revenue.structure_id
        and cs.corporation_id in (select public.my_corporation_ids())
    ) as ours
  ),
  -- One call for the whole window rather than per row; the function dedupes to
  -- at most one location per job.
  located as (
    select f.job_id, f.station_id, f.facility_id
    from public.industry_job_tax_facility(array(select j.job_id from taxed_jobs j)) f
  ),
  -- Jobs of ours, either way they were installed. The views also show a
  -- co-tenant's job at a structure we build in (the tenant policies), so
  -- ownership is tested on the row rather than assumed from its visibility —
  -- read as ours, a tenant's job would file its receipt as an own-rate charge
  -- instead of revenue.
  ours as (
    select cij.job_id from public.character_industry_job cij
    where cij.job_id in (select job_id from taxed_jobs)
      and cij.registration_id in (select r.id from public.registration r where r.user_id = (select auth.uid()))
    union
    select coj.job_id from public.corp_industry_job coj
    where coj.job_id in (select job_id from taxed_jobs)
      and coj.corporation_id in (select public.my_corporation_ids())
  ),
  -- The character-installed subset, which decides only that a charge is billed
  -- once — never whether it was billed at our own rate.
  personal as (
    select cij.job_id from public.character_industry_job cij
    where cij.job_id in (select job_id from taxed_jobs)
      and cij.registration_id in (select r.id from public.registration r where r.user_id = (select auth.uid()))
  ),
  scoped as (
    select
      t.first_party_id,
      t.date,
      t.amount,
      p.job_id is not null as is_personal,
      case
        -- We paid it, so the job was ours; all that remains is whether the
        -- structure is.
        when t.amount < 0 then (select ours from owned)
        -- Somebody paid us. It is an own-rate charge when the job was ours and
        -- we own the structure it ran in.
        else o.job_id is not null and (select ours from owned)
      end as own_rate
    from tax t
    join located l on l.job_id = t.context_id
    left join ours o on o.job_id = t.context_id
    left join personal p on p.job_id = t.context_id
    -- Upwell structures share the id between station_id and facility_id; jobs in
    -- NPC stations carry only station_id. Same coalesce the revenue page uses.
    where coalesce(l.station_id, l.facility_id) = structure_tax_revenue.structure_id
  )
  select
    s.first_party_id                                                as payer_id,
    (s.date at time zone 'UTC')::date                               as day,
    count(*) filter (where s.amount > 0)                            as jobs,
    coalesce(sum(s.amount) filter (where s.amount > 0), 0)          as isk,
    count(*) filter (where s.own_rate)                              as self_paid_jobs,
    coalesce(sum(abs(s.amount)) filter (where s.own_rate), 0)       as isk_self_paid,
    count(*) filter (where s.amount < 0 or s.is_personal)           as paid_jobs,
    coalesce(sum(abs(s.amount)) filter (where s.amount < 0 or s.is_personal), 0) as isk_paid,
    count(*)                                                        as total_jobs,
    coalesce(sum(abs(s.amount)), 0)                                 as isk_total
  from scoped s
  -- Positional, so the output column names can't shadow anything in `scoped`.
  group by 1, 2
  order by 2 desc, 4 desc;
$$;

grant execute on function public.structure_tax_revenue(bigint, timestamptz) to authenticated, service_role;

-- ── One-statement id harvests ─────────────────────────────────────────────
-- The distinct ids the extract jobs harvest from rows already in Postgres, one
-- statement each, for the jobs to resolve or track. Each replaced a walk
-- through PostgREST 1,000 rows at a time with OFFSET: every page re-reads (and,
-- when the order is not an index's, re-sorts) everything before it, so a walk
-- costs O(rows^2), and together they were among the database's largest Disk IO
-- consumers (migration 20261116231119_disk_io_id_lookups;
-- trade_contract_party_ids() is the same shape). Each returns one bigint[]
-- rather than a set, so PostgREST's max-rows cap never truncates it. Invoker
-- rights, service-role only: they read every account's rows, which only the
-- jobs may, and the service role passes RLS.

-- The universe-structures job's candidates (src/jobs/universeStructures.js):
-- every location in the structure id range (p_floor) that one of our extracts
-- records — a character or corp item's place, a current order, all four
-- location columns of a current industry job, both ends of a contract, a
-- wallet transaction, a clone parked in a structure — less our characters'
-- current items, which are ships and containers rather than structures. The
-- asset branches are the asset views' location_id read from the tables
-- underneath, minus what the item filter drops anyway: a nested character
-- item's location is a current character item, so only the roots' places can
-- survive; a nested corp item's location is its container, which the item
-- filter (characters' items only, as before) keeps — corp_asset_over_time has
-- always handed the job those ids. Checked against the view-based union on
-- production: 3,014 ids both ways. One run had paged eleven sources, 492 pages
-- over corp_contract alone (2.05M blocks read, 1.68M temp blocks).
create or replace function public.structure_location_candidate_ids(p_floor bigint)
returns bigint[]
language sql
stable
set search_path = public
as $$
  select coalesce(array_agg(d.id order by d.id), '{}')
  from (
    select distinct s.id
    from (
      select l.location_id as id
        from public.character_asset_location l
        join public.character_asset_version v on v.id = l.asset_id
       where v.is_current and v.location_id is null
      union all
      select l.location_id
        from public.corp_asset_location l
        join public.corp_asset_version v on v.id = l.asset_id
       where v.is_current and v.location_id is null
      union all
      select v.location_id
        from public.corp_asset_version v
       where v.is_current
         and exists (
           select 1 from public.corp_asset_version p
            where p.item_id = v.location_id and p.is_current
         )
      union all
      select o.location_id from public.character_order_over_time o where o.is_current
      union all
      select unnest(array[j.facility_id, j.station_id, j.blueprint_location_id, j.output_location_id])
        from public.character_industry_job_over_time j
       where j.is_current
      union all
      select unnest(array[j.facility_id, j.station_id, j.blueprint_location_id, j.output_location_id])
        from public.corp_industry_job_over_time j
       where j.is_current
      union all
      select unnest(array[c.start_location_id, c.end_location_id]) from public.character_contract c
      union all
      select unnest(array[c.start_location_id, c.end_location_id]) from public.corp_contract c
      union all
      select t.location_id from public.character_wallet_transaction t
      union all
      select t.location_id from public.corp_wallet_transaction t
      union all
      select k.location_id
        from public.character_clone_over_time k
       where k.is_current and k.location_type = 'structure'
    ) s
    where s.id >= p_floor
  ) d
  where not exists (
    select 1 from public.character_asset_version i
     where i.item_id = d.id and i.is_current
  )
$$;

-- The industry-systems job's systems of the player structures our industry
-- jobs run in (src/jobs/industrySystems.js): each current job's station, else
-- its facility, at or above p_floor, named through universe_structure. A
-- structure the directory has not placed contributes no system. Hourly; the
-- walk it replaced paged both job tables, ~98 pages an hour.
create or replace function public.industry_job_structure_system_ids(p_floor bigint)
returns bigint[]
language sql
stable
set search_path = public
as $$
  select coalesce(array_agg(distinct s.system_id order by s.system_id), '{}')
  from public.universe_structure s
  where s.system_id is not null
    and s.structure_id >= p_floor
    and s.structure_id in (
      select coalesce(j.station_id, j.facility_id)
        from public.character_industry_job_over_time j
       where j.is_current
      union all
      select coalesce(j.station_id, j.facility_id)
        from public.corp_industry_job_over_time j
       where j.is_current
    )
$$;

-- The universe-names job's corp wallet journal parties since p_since
-- (resolveCorpJournalNames): 1,083 pages, 1.67M blocks read over 27.7 hours,
-- each page re-reading the whole 30-day window through an index whose leading
-- column is not the date.
create or replace function public.corp_journal_party_ids(p_since timestamptz)
returns bigint[]
language sql
stable
set search_path = public
as $$
  select coalesce(array_agg(d.id order by d.id), '{}')
  from (
    select distinct t.id
    from (
      select unnest(array[j.first_party_id, j.second_party_id]) as id
        from public.corp_wallet_journal j
       where j.date >= p_since
    ) t
    where t.id > 0
  ) d
$$;

-- The universe-names job's corp industry job installers
-- (resolveCorpIndustryJobInstallerNames): whichever corp member ran each
-- current job, not necessarily a character of ours.
create or replace function public.corp_industry_job_installer_ids()
returns bigint[]
language sql
stable
set search_path = public
as $$
  select coalesce(array_agg(distinct j.installer_id order by j.installer_id), '{}')
  from public.corp_industry_job_over_time j
  where j.is_current and j.installer_id > 0
$$;

-- The universe-names job's places of our root items of one location_type
-- (resolveAssetStationNames: 'station', characters only, as it always read;
-- resolveAssetSystemNames: 'solar_system', corporations too). The asset views
-- give a root item its place from the location tables; a nested item's
-- location_type is 'item', so only roots can match.
create or replace function public.asset_root_place_ids(p_location_type text, p_include_corp boolean default false)
returns bigint[]
language sql
stable
set search_path = public
as $$
  select coalesce(array_agg(distinct d.id order by d.id), '{}')
  from (
    select l.location_id as id
      from public.character_asset_location l
      join public.character_asset_version v on v.id = l.asset_id
     where v.is_current and v.location_id is null and l.location_type = p_location_type
    union all
    select l.location_id
      from public.corp_asset_location l
      join public.corp_asset_version v on v.id = l.asset_id
     where p_include_corp and v.is_current and v.location_id is null and l.location_type = p_location_type
  ) d
  where d.id > 0
$$;

revoke execute on function public.structure_location_candidate_ids(bigint) from public, anon, authenticated;
revoke execute on function public.industry_job_structure_system_ids(bigint) from public, anon, authenticated;
revoke execute on function public.corp_journal_party_ids(timestamptz) from public, anon, authenticated;
revoke execute on function public.corp_industry_job_installer_ids() from public, anon, authenticated;
revoke execute on function public.asset_root_place_ids(text, boolean) from public, anon, authenticated;
grant execute on function public.structure_location_candidate_ids(bigint) to service_role;
grant execute on function public.industry_job_structure_system_ids(bigint) to service_role;
grant execute on function public.corp_journal_party_ids(timestamptz) to service_role;
grant execute on function public.corp_industry_job_installer_ids() to service_role;
grant execute on function public.asset_root_place_ids(text, boolean) to service_role;

-- ── universe_name ─────────────────────────────────────────────────────────
-- ESI /universe/names/, written by the universe-names job: cache of resolved
-- EVE id -> name/category lookups.
create table public.universe_name (
  id bigint primary key,
  name text not null,
  category text not null,
  resolved_at timestamptz not null default now()
);

alter table public.universe_name enable row level security;
-- Readable by any *established* account — a member, not an account still
-- mid-flow on an anonymous session (see is_established_account() above).
create policy "Established accounts read universe_name"
  on public.universe_name
  for select
  to authenticated
  using ((select public.is_established_account()));

grant select on public.universe_name to authenticated;
grant all    on public.universe_name to service_role;

-- ── character_affiliation ─────────────────────────────────────────────────
-- ESI /characters/affiliation/, written by the character-affiliations job:
-- which corporation each known character currently belongs to.
create table public.character_affiliation (
  character_id bigint primary key,
  corporation_id bigint not null,
  resolved_at timestamptz not null default now()
);

alter table public.character_affiliation enable row level security;
-- Readable by any *established* account — a member, not an account still
-- mid-flow on an anonymous session (see is_established_account() above).
create policy "Established accounts read character_affiliation"
  on public.character_affiliation
  for select
  to authenticated
  using ((select public.is_established_account()));

grant select on public.character_affiliation to authenticated;
grant all    on public.character_affiliation to service_role;

-- ── user_settings ─────────────────────────────────────────────────────────
-- Per-user preferences. `enabled_scopes` is the set of ESI OAuth scopes the
-- user has opted into requesting when they add a character; an absent row means
-- "request everything" (see src/app/character/userScopes.ts).
-- `api_token` is an opaque per-user secret the Google Sheets IMPORTDATA endpoints
-- (/api/character/assets etc.) authenticate with — those requests carry no
-- Supabase session, so the routes look the user up by this token (service role)
-- and scope the results to their characters. Null until the user generates one
-- in settings.
-- `flags` is the set of Vercel Flags (src/flags.ts) a user has enabled, e.g.
-- 'mercenary-dens' gates the /mercenary-dens page and nav link per-user.
-- 'corpses' both shows the owner's nav link and opts their account into the
-- public /corpses/[characterID] share page — an account without it set renders
-- as a 404 there.
create table public.user_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  enabled_scopes text[] not null default '{}',
  api_token text unique,
  flags text[] not null default '{}',
  updated_at timestamptz not null default now(),
  -- Industry facility tax rates, as fractions (0.001 = 0.1%), behind the
  -- cost-avoidance figure on /structure. Player-declared rather than
  -- extracted: what a structure owner charges is set in the client and ESI
  -- reports it nowhere -- corp_structure.services carries a name and a state
  -- and nothing else. `own` is what this account's characters pay in the
  -- account's own structures, `public` what renting slots elsewhere would have
  -- cost. Bounded either side of what the client allows so a percent typed
  -- where a fraction belongs can't multiply the figure by a hundred.
  industry_tax_rate_own    numeric(6, 5) not null default 0.001,
  industry_tax_rate_public numeric(6, 5) not null default 0.01,
  constraint user_settings_industry_tax_rates_sane check (
    industry_tax_rate_own    between 0 and 1
    and industry_tax_rate_public between 0 and 1
  )
);

alter table public.user_settings enable row level security;
create policy "Users manage own settings"
  on public.user_settings
  for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

grant select, insert, update, delete on public.user_settings to authenticated;
grant all                            on public.user_settings to service_role;

-- ── watched_system ────────────────────────────────────────────────────────
-- Per-user list of solar systems to watch industry cost indices for. The
-- industry-systems extract pulls the union of every user's watched systems
-- (plus the systems we hold structures in) each run, and the /indexes page
-- renders one sparkline row per watched system. System ids come from the
-- locally generated SDE data (src/sdeSystems.ts), so no ESI lookup is needed
-- to add one.
create table public.watched_system (
  user_id uuid not null references auth.users(id) on delete cascade,
  system_id bigint not null,
  created_at timestamptz not null default now(),
  primary key (user_id, system_id),
  -- Drag order on the /indexes page (lower sorts first). watchSystem() assigns
  -- new rows the next position; reorderWatchedSystems() rewrites the whole
  -- list in one request when the user drags a row. Kept last to match the
  -- add-column migration's column order.
  position integer not null default 0
);
create index watched_system_user_id_idx on public.watched_system (user_id);

alter table public.watched_system enable row level security;
create policy "Users manage own watched systems"
  on public.watched_system
  for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

grant select, insert, update, delete on public.watched_system to authenticated;
grant all                            on public.watched_system to service_role;

-- ── planner_stock_target ──────────────────────────────────────────────────
-- The industry planner's make-to-stock directive
-- (/industry/planner/stock-types): one row per item type the account wants to
-- keep in stock, with how many to hold in general supply (backup), in the home
-- market and in Jita. Modelled on the StockTypes tab of the T2 sheet the
-- planner ports (industry-planner/plan.md in the project files).
--
-- Keyed on user_id, like link and watched_system: the plan is the account's,
-- pooled across its characters, since the stock it directs is built and sold
-- by whichever character is at hand. Type ids come from the SDE mirror; the
-- server action checks the id names a published type before it writes.
create table public.planner_stock_target (
  user_id    uuid    not null references auth.users(id) on delete cascade,
  type_id    bigint  not null,
  backup     integer not null default 0 check (backup >= 0),
  home       integer not null default 0 check (home >= 0),
  jita       integer not null default 0 check (jita >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, type_id)
);
create index planner_stock_target_user_id_idx on public.planner_stock_target (user_id);

alter table public.planner_stock_target enable row level security;
create policy "Users manage own stock targets"
  on public.planner_stock_target
  for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

grant select, insert, update, delete on public.planner_stock_target to authenticated;
grant all                            on public.planner_stock_target to service_role;

-- ── planner_settings ──────────────────────────────────────────────────────
-- The industry planner's settings (/industry/planner/settings): the numbers
-- the plan computes with. One row per account; a missing row means every
-- default, so the page reads it with maybeSingle and the app holds the same
-- defaults (src/app/industry/planner/settings/settings.ts). Rates are
-- fractions (0.5 = 50%); haul costs are ISK per packaged m3. home_market names
-- a market of the hourly price capture (TRACKED_MARKETS in src/gnfMarket.js).
-- Facility tax is not here: the planner reads the two rates /settings/tax
-- already stores on user_settings.
create table public.planner_settings (
  user_id        uuid          primary key references auth.users(id) on delete cascade,
  overbuild      numeric(8, 5) not null default 0.5  check (overbuild between 0 and 10),
  minimum_margin numeric(8, 5) not null default 0.05 check (minimum_margin between -1 and 10),
  market_fees    numeric(8, 5) not null default 0.05 check (market_fees between 0 and 1),
  scc_tax        numeric(8, 5) not null default 0.04 check (scc_tax between 0 and 1),
  home_market    text          not null default 'C-J6MT',
  haul_import    numeric(12, 2) not null default 900 check (haul_import >= 0),
  haul_export    numeric(12, 2) not null default 900 check (haul_export >= 0),
  updated_at     timestamptz   not null default now()
);

alter table public.planner_settings enable row level security;
create policy "Users manage own planner settings"
  on public.planner_settings
  for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

grant select, insert, update, delete on public.planner_settings to authenticated;
grant all                            on public.planner_settings to service_role;

-- ── planner_build_buy ─────────────────────────────────────────────────────
-- The sheet's ManualBuildBuy: an item type the plan always builds or always
-- buys, whatever the prices say. One row per type per account.
create table public.planner_build_buy (
  user_id    uuid   not null references auth.users(id) on delete cascade,
  type_id    bigint not null,
  choice     text   not null check (choice in ('build', 'buy')),
  created_at timestamptz not null default now(),
  primary key (user_id, type_id)
);

alter table public.planner_build_buy enable row level security;
create policy "Users manage own build or buy choices"
  on public.planner_build_buy
  for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

grant select, insert, update, delete on public.planner_build_buy to authenticated;
grant all                            on public.planner_build_buy to service_role;

-- ── planner_manual_stock ──────────────────────────────────────────────────
-- The sheet's ManualStock: items the account holds that no extract can see
-- (another account's hangar, a friend's can), counted as on hand on top of
-- what the extracts find. One row per type per account.
create table public.planner_manual_stock (
  user_id    uuid   not null references auth.users(id) on delete cascade,
  type_id    bigint not null,
  quantity   bigint not null default 0 check (quantity >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, type_id)
);

alter table public.planner_manual_stock enable row level security;
create policy "Users manage own manual stock"
  on public.planner_manual_stock
  for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

grant select, insert, update, delete on public.planner_manual_stock to authenticated;
grant all                            on public.planner_manual_stock to service_role;

-- ── industry_project ──────────────────────────────────────────────────────
-- One large build that many pilots supply (docs/industry-project/design.md):
-- a Keepstar, a Sotiyo or a titan, always one run. The row holds the choices
-- of the maker: the blueprint, its ME, and the three structure inputs that
-- cost() of the eve-industry module took when the bill was computed
-- (src/app/industry/project/bill.ts). The bill itself is stored, in
-- industry_project_need below, so a later SDE change does not move a running
-- project.
--
-- user_id-keyed like link and bpo_share: the project belongs to the account.
-- corporation_id is the altcorp whose freelance jobs feed the project (null =
-- none yet). The write check holds the altcorp rule in the database, since a
-- later stage reads that corporation's freelance jobs for the project: the
-- corporation must be one that a character of the caller directs, proved by a
-- corp-assets pull (Director role) from a character that is in it today. This
-- is the predicate of fetchDirectorships(…, 'corp-assets') in
-- src/app/structure/directors.ts.
--
-- created_at is also the order in which a new freelance job looks for a
-- project: the oldest open project that the job does not cover yet.
create table public.industry_project (
  id                  uuid        primary key default gen_random_uuid(),
  user_id             uuid        not null references auth.users(id) on delete cascade,
  corporation_id      bigint,
  name                text        not null check (char_length(btrim(name)) between 1 and 80),
  -- The owner's markdown text on the project page; null = none.
  description         text        check (description is null or char_length(description) between 1 and 10000),
  -- The readable address of the project page, /industry/project/<slug>;
  -- null = the id only. Never the shape of a uuid. Every slug the project
  -- has, old ones too, is in industry_project_slug.
  slug                text        check (
                        slug is null
                        or (
                          char_length(slug) between 1 and 64
                          and slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
                          and slug !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                        )
                      ),
  blueprint_type_id   bigint      not null,
  product_type_id     bigint      not null,
  material_efficiency smallint    not null check (material_efficiency between 0 and 10),
  role_bonus          numeric(6, 4) not null check (role_bonus between 0 and 1),
  rig_bonus           numeric(6, 4) not null check (rig_bonus between 0 and 1),
  security_multiplier numeric(6, 4) not null check (security_multiplier between 1 and 10),
  status              text        not null default 'open' check (status in ('open', 'done')),
  -- The owner's switch for the thank-you EVE mail (industry_project_thanks).
  thank_contributors  boolean     not null default true,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index industry_project_user_id_idx on public.industry_project (user_id, created_at);
create unique index industry_project_slug_idx on public.industry_project (slug);
create index industry_project_corporation_id_idx
  on public.industry_project (corporation_id, created_at)
  where status = 'open';

alter table public.industry_project enable row level security;
create policy "Users manage own industry projects"
  on public.industry_project
  for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and (
      corporation_id is null
      or exists (
        select 1
        from public.corp_job_access a
        join public.registration r on r.id = a.registration_id
        where a.corporation_id = industry_project.corporation_id
          and a.job = 'corp-assets'
          and r.user_id = (select auth.uid())
          and r.corporation_id = a.corporation_id
      )
    )
  );

grant select, insert, update, delete on public.industry_project to authenticated;
grant all                            on public.industry_project to service_role;

-- ── industry_project_slug ─────────────────────────────────────────────────
-- Every slug of an industry project, not only its newest one, so that an old
-- link to /industry/project/<slug> keeps working after the owner sets a new
-- slug. industry_project.slug stays the canonical address (the newest slug
-- the owner set); every slug in this table names its project, and the page
-- at an old slug sends the browser on to the canonical one.
--
-- last_used_at is the last time a visit came in at the slug, kept coarse (the
-- page stamps it at most once an hour, src/app/industry/project/
-- projectRef.ts); a new slug starts at its creation, so it is not the first
-- to go. The owner's page lists the slugs most recently used first, then the
-- newest first. When the owner adds a slug to a project that has 5 or more,
-- the last of that order (the least recently used) is pushed off, one for
-- one: the table holds any number (the service role can add more), the page
-- only never grows the count past 5 by itself.
--
-- One slug names one project of all accounts: slug is the primary key.
create table public.industry_project_slug (
  slug         text        primary key check (
                 char_length(slug) between 1 and 64
                 and slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
                 and slug !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
               ),
  project_id   uuid        not null references public.industry_project(id) on delete cascade,
  created_at   timestamptz not null default now(),
  last_used_at timestamptz not null default now()
);
create index industry_project_slug_project_idx
  on public.industry_project_slug (project_id, last_used_at desc, created_at desc);

alter table public.industry_project_slug enable row level security;
create policy "Users manage slugs of own industry projects"
  on public.industry_project_slug
  for all
  to authenticated
  using (
    exists (
      select 1 from public.industry_project p
      where p.id = industry_project_slug.project_id
        and p.user_id = (select auth.uid())
    )
  )
  with check (
    exists (
      select 1 from public.industry_project p
      where p.id = industry_project_slug.project_id
        and p.user_id = (select auth.uid())
    )
  );

grant select, insert, delete           on public.industry_project_slug to authenticated;
grant update (last_used_at)            on public.industry_project_slug to authenticated;
grant all                              on public.industry_project_slug to service_role;

-- The canonical slug is always one of the project's slugs: a write of
-- industry_project.slug (by the page, or by hand on the service role) records
-- it here, and a slug that another project holds, old or new, is refused as
-- the unique index would refuse it (23505).
create or replace function public.industry_project_slug_record()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.slug is null then
    return null;
  end if;
  insert into public.industry_project_slug (slug, project_id)
  values (new.slug, new.id)
  on conflict (slug) do nothing;
  if not exists (
    select 1 from public.industry_project_slug s
    where s.slug = new.slug and s.project_id = new.id
  ) then
    raise exception 'slug % names another project', new.slug using errcode = '23505';
  end if;
  return null;
end;
$$;

create trigger industry_project_slug_record
  after insert or update of slug on public.industry_project
  for each row execute function public.industry_project_slug_record();

-- A slug taken off that was the canonical one: the project's newest other
-- slug becomes canonical, or none (the page is then at its id). When the
-- project itself is being deleted, its row is gone and nothing is updated.
create or replace function public.industry_project_slug_forget()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  update public.industry_project p
  set slug = (
    select s.slug from public.industry_project_slug s
    where s.project_id = old.project_id
    order by s.created_at desc, s.slug
    limit 1
  )
  where p.id = old.project_id
    and p.slug = old.slug;
  return null;
end;
$$;

create trigger industry_project_slug_forget
  after delete on public.industry_project_slug
  for each row execute function public.industry_project_slug_forget();

-- The owner adds a slug to a project and makes it the canonical one, in one
-- transaction. A slug the project has already only becomes canonical again
-- (and counts as used now). A new one, on a project with p_slots or more,
-- first pushes off the least recently used slug (then the oldest). Returns
-- the slug pushed off, or null. Invoker rights: RLS holds every row to the
-- caller's own projects. Not the caller's project: P0002; a slug another
-- project holds: 23505.
create or replace function public.industry_project_slug_add(p_project_id uuid, p_slug text, p_slots integer default 5)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_pushed text;
begin
  perform 1 from public.industry_project p where p.id = p_project_id for update;
  if not found then
    raise exception 'no such project' using errcode = 'P0002';
  end if;

  if exists (
    select 1 from public.industry_project_slug s
    where s.slug = p_slug and s.project_id = p_project_id
  ) then
    update public.industry_project_slug s
    set last_used_at = now()
    where s.slug = p_slug;
  else
    if (select count(*) from public.industry_project_slug s where s.project_id = p_project_id) >= p_slots then
      delete from public.industry_project_slug s
      where s.slug = (
        select o.slug from public.industry_project_slug o
        where o.project_id = p_project_id
        order by o.last_used_at asc, o.created_at asc, o.slug desc
        limit 1
      )
      returning s.slug into v_pushed;
    end if;
    insert into public.industry_project_slug (slug, project_id) values (p_slug, p_project_id);
  end if;

  update public.industry_project p
  set slug = p_slug, updated_at = now()
  where p.id = p_project_id;
  return v_pushed;
end;
$$;

revoke execute on function public.industry_project_slug_add(uuid, text, integer) from public, anon;
grant execute on function public.industry_project_slug_add(uuid, text, integer) to authenticated, service_role;

-- ── industry_project_need ─────────────────────────────────────────────────
-- The stored bill of a project: one row per material of the blueprint.
-- base_quantity is the SDE quantity for one run at ME 0; quantity is what the
-- build consumes after ME and the structure inputs, with the game's rounding.
-- buildable says a blueprint makes the type (a component that pilots build);
-- a need that is not buildable (Marines and Janitor on a structure) is bought,
-- and is not counted in the overall bar. position is the row order on the
-- page. Rows are written once, with the project, and never change.
create table public.industry_project_need (
  project_id    uuid    not null references public.industry_project(id) on delete cascade,
  type_id       bigint  not null,
  base_quantity bigint  not null check (base_quantity > 0),
  quantity      bigint  not null check (quantity > 0),
  buildable     boolean not null,
  position      integer not null,
  primary key (project_id, type_id)
);

alter table public.industry_project_need enable row level security;
create policy "Users manage needs of own industry projects"
  on public.industry_project_need
  for all
  to authenticated
  using (
    exists (
      select 1 from public.industry_project p
      where p.id = industry_project_need.project_id
        and p.user_id = (select auth.uid())
    )
  )
  with check (
    exists (
      select 1 from public.industry_project p
      where p.id = industry_project_need.project_id
        and p.user_id = (select auth.uid())
    )
  );

grant select, insert, delete on public.industry_project_need to authenticated;
grant all                    on public.industry_project_need to service_role;

-- ── corp_freelance_job ────────────────────────────────────────────────────
-- One row per freelance job, written in place by the service role. The
-- listing columns (name, state, progress, reward, last_modified) come from
-- the corporation listing, or from the public listing when no character holds
-- the manager grant. The other columns come from the job's detail, which is
-- read again only when last_modified moved: detail_modified is the
-- last_modified the stored detail belongs to. participants_modified is the
-- same for the participant rows, and stays null while no manager token read
-- them. A row is never deleted: a job that ESI stops listing keeps its last
-- state.
create table public.corp_freelance_job (
  job_id                  uuid        primary key,
  corporation_id          bigint      not null,
  name                    text        not null,
  state                   text        not null,
  progress_current        bigint      not null default 0,
  progress_desired        bigint      not null default 0,
  reward_initial          numeric(20, 2),
  reward_remaining        numeric(20, 2),
  last_modified           timestamptz not null,
  -- From the detail. The three id lists are the DeliverItem parameters: the
  -- item types and item groups the job takes, and the offices it takes them at.
  method                  text,
  item_type_ids           bigint[]    not null default '{}',
  item_group_ids          bigint[]    not null default '{}',
  office_location_ids     bigint[]    not null default '{}',
  submission_multiplier   numeric,
  reward_per_contribution numeric(20, 2),
  participant_limit       bigint,
  acl_protected           boolean,
  creator_character_id    bigint,
  creator_name            text,
  created_at              timestamptz,
  expires_at              timestamptz,
  finished_at             timestamptz,
  detail_modified         timestamptz,
  participants_modified   timestamptz,
  observed_at             timestamptz not null default now()
);
create index corp_freelance_job_corporation_id_idx
  on public.corp_freelance_job (corporation_id, state);

alter table public.corp_freelance_job enable row level security;
-- An account reads the jobs of a corporation that one of its characters, in
-- the corporation today, can manage: the corp-freelance-jobs pull worked for
-- it (Project Manager or Director), or the corp-assets pull did (Director, the
-- altcorp proof that industry_project's write check uses). The second line is
-- what lets a project owner read the rows of the public listing before any
-- character of theirs holds the freelance grant. Everyone else reads through
-- the project page, on the service role, after the share check.
create policy "Managers read freelance jobs of own corps"
  on public.corp_freelance_job
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.corp_job_access a
      join public.registration r on r.id = a.registration_id
      where a.corporation_id = corp_freelance_job.corporation_id
        and a.job in ('corp-freelance-jobs', 'corp-assets')
        and r.user_id = (select auth.uid())
        and r.corporation_id = a.corporation_id
    )
  );

grant select on public.corp_freelance_job to authenticated;
grant all    on public.corp_freelance_job to service_role;

-- ── corp_freelance_job_participant ────────────────────────────────────────
-- Who signed up for a freelance job and how much each delivered, from the
-- corporation's participant list (manager token only: the public route gives
-- no names). contributed is in the job's progress units. A row is written
-- only when contributed or state changed, so observed_at is the pull that saw
-- the change and first_observed_at the pull that first saw the pilot. Never
-- deleted. corporation_id is the job's, copied so the policy needs no join.
create table public.corp_freelance_job_participant (
  job_id            uuid        not null references public.corp_freelance_job(job_id) on delete cascade,
  character_id      bigint      not null,
  corporation_id    bigint      not null,
  name              text        not null,
  state             text        not null,
  contributed       bigint      not null default 0,
  first_observed_at timestamptz not null default now(),
  observed_at       timestamptz not null default now(),
  primary key (job_id, character_id)
);
create index corp_freelance_job_participant_corporation_id_idx
  on public.corp_freelance_job_participant (corporation_id);

alter table public.corp_freelance_job_participant enable row level security;
create policy "Managers read freelance job participants of own corps"
  on public.corp_freelance_job_participant
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.corp_job_access a
      join public.registration r on r.id = a.registration_id
      where a.corporation_id = corp_freelance_job_participant.corporation_id
        and a.job in ('corp-freelance-jobs', 'corp-assets')
        and r.user_id = (select auth.uid())
        and r.corporation_id = a.corporation_id
    )
  );

grant select on public.corp_freelance_job_participant to authenticated;
grant all    on public.corp_freelance_job_participant to service_role;

-- ── corp_freelance_job_progress ───────────────────────────────────────────
-- The progress of a freelance job over time: one row each time the
-- corp-freelance-jobs extract stored a new progress_current. modified_at is the
-- job's last_modified at that pull, which ESI moves when the progress moves,
-- so it is the time of the change to within one pull. Append-only: the
-- trigger below inserts, and nothing is updated or deleted. The project page
-- reads it to draw how the delivered value of a project grew
-- (src/app/industry/project/timeline.ts). corporation_id is the job's, copied
-- so the policy needs no join.
create table public.corp_freelance_job_progress (
  job_id           uuid        not null references public.corp_freelance_job(job_id) on delete cascade,
  modified_at      timestamptz not null,
  corporation_id   bigint      not null,
  progress_current bigint      not null,
  observed_at      timestamptz not null default now(),
  primary key (job_id, modified_at)
);

alter table public.corp_freelance_job_progress enable row level security;
-- The same readers as corp_freelance_job.
create policy "Managers read freelance job progress of own corps"
  on public.corp_freelance_job_progress
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.corp_job_access a
      join public.registration r on r.id = a.registration_id
      where a.corporation_id = corp_freelance_job_progress.corporation_id
        and a.job in ('corp-freelance-jobs', 'corp-assets')
        and r.user_id = (select auth.uid())
        and r.corporation_id = a.corporation_id
    )
  );

grant select on public.corp_freelance_job_progress to authenticated;
grant all    on public.corp_freelance_job_progress to service_role;

-- The history is written by the table itself, in the transaction of the
-- write that moved the progress, so no pull can store a new progress and
-- lose its point. A new job with no progress writes no point: the history of
-- a job starts at its first delivery.
create or replace function public.corp_freelance_job_record_progress()
returns trigger
language plpgsql
set search_path to 'public'
as $$
begin
  if (tg_op = 'INSERT' and new.progress_current > 0)
     or (tg_op = 'UPDATE' and new.progress_current is distinct from old.progress_current) then
    insert into corp_freelance_job_progress (job_id, modified_at, corporation_id, progress_current, observed_at)
    values (new.job_id, new.last_modified, new.corporation_id, new.progress_current, new.observed_at)
    on conflict (job_id, modified_at) do update
      set progress_current = excluded.progress_current,
          observed_at      = excluded.observed_at;
  end if;
  return null;
end;
$$;

create trigger corp_freelance_job_record_progress
  after insert or update on public.corp_freelance_job
  for each row execute function public.corp_freelance_job_record_progress();

-- ── industry_project_binding ──────────────────────────────────────────────
-- "This freelance job fills this need of this project." The primary key on
-- job_id is the rule that one freelance job counts for one project at most,
-- across every project of every account. A need can hold several jobs; its
-- delivered count is their sum. source says who made the link: 'auto' is
-- industry_project_autobind() below, 'manual' is the owner on the project
-- page. A project that is deleted takes its links with it (through the need);
-- a project that is marked done keeps them.
create table public.industry_project_binding (
  job_id     uuid        primary key references public.corp_freelance_job(job_id) on delete cascade,
  project_id uuid        not null,
  type_id    bigint      not null,
  source     text        not null check (source in ('auto', 'manual')),
  bound_by   uuid        references auth.users(id) on delete set null,
  bound_at   timestamptz not null default now(),
  foreign key (project_id, type_id)
    references public.industry_project_need(project_id, type_id) on delete cascade
);
create index industry_project_binding_need_idx
  on public.industry_project_binding (project_id, type_id);

alter table public.industry_project_binding enable row level security;
-- The owner of the project reads and changes its links. A link that the owner
-- writes must be a real one: a job of the project's corporation that takes
-- deliveries of exactly the need's item type (no item group, one type), and
-- it is signed 'manual' by the writer. The job is read under the caller's
-- own rights, so a caller who cannot read the corporation's jobs links none.
create policy "Users manage bindings of own industry projects"
  on public.industry_project_binding
  for all
  to authenticated
  using (
    exists (
      select 1 from public.industry_project p
      where p.id = industry_project_binding.project_id
        and p.user_id = (select auth.uid())
    )
  )
  with check (
    source = 'manual'
    and bound_by = (select auth.uid())
    and exists (
      select 1
      from public.industry_project p
      join public.corp_freelance_job j on j.corporation_id = p.corporation_id
      where p.id = industry_project_binding.project_id
        and p.user_id = (select auth.uid())
        and j.job_id = industry_project_binding.job_id
        and j.method = 'DeliverItem'
        and j.item_type_ids = array[industry_project_binding.type_id]
        and cardinality(j.item_group_ids) = 0
    )
  );

grant select, insert, update, delete on public.industry_project_binding to authenticated;
grant all                            on public.industry_project_binding to service_role;

-- ── industry_project_binding_hold ─────────────────────────────────────────
-- A job that the owner took off a project by hand. industry_project_autobind()
-- does not link a held job again; a link made by hand removes the hold. Read
-- and written by whoever can read the job, which is the corporation's
-- managers and directors (the policy of corp_freelance_job decides).
create table public.industry_project_binding_hold (
  job_id  uuid        primary key references public.corp_freelance_job(job_id) on delete cascade,
  held_by uuid        references auth.users(id) on delete set null,
  held_at timestamptz not null default now()
);

alter table public.industry_project_binding_hold enable row level security;
create policy "Managers hold freelance jobs of own corps"
  on public.industry_project_binding_hold
  for all
  to authenticated
  using (
    exists (
      select 1 from public.corp_freelance_job j
      where j.job_id = industry_project_binding_hold.job_id
    )
  )
  with check (
    held_by = (select auth.uid())
    and exists (
      select 1 from public.corp_freelance_job j
      where j.job_id = industry_project_binding_hold.job_id
    )
  );

grant select, insert, delete on public.industry_project_binding_hold to authenticated;
grant all                    on public.industry_project_binding_hold to service_role;

-- ── industry_project_autobind ─────────────────────────────────────────────
-- Keep the links of the corporation's freelance jobs right.
--
-- First, a job that ended with nothing taken in is taken off its project: a
-- job that is not active any more and has no progress (the owner's rule
-- 2026-12-08: most often the director made it by mistake and closed it). It
-- counts nothing, so the link only filled the page. This is for a link made
-- by the function and for one made by hand. No hold is written: the function
-- links only active jobs, so the job is not linked again by itself.
--
-- Then, link the corporation's new freelance jobs to its open projects. For each
-- ACTIVE job that takes deliveries of exactly one item type, and that has no
-- link and no hold, oldest job first:
--
--   1. take the corporation's open projects that need the type, oldest first;
--   2. link the job to the first one whose need is not yet covered;
--   3. if every such need is covered, link nothing: the job stays in the
--      project page's "not linked" list for the owner to place.
--
-- A need is covered when the jobs linked to it promise its whole quantity: an
-- active job counts for its target, a job that is not active any more (it
-- finished or expired) counts only for what it took in. So a second job for
-- a type goes to the second project while the first job runs, and comes back
-- to the first project when the first job expired short.
--
-- Counts are in units of the item: a job counts submission_multiplier of
-- progress for each unit.
--
-- Service role only. It runs after each corp-freelance-jobs pull of the
-- corporation and when a project is made or opened again. The advisory lock
-- makes two runs for one corporation go one after the other, and the insert
-- skips a job that a person linked in between. Returns the links it made
-- (the links it took off are not in the count).
create or replace function public.industry_project_autobind(p_corporation_id bigint)
returns integer
language plpgsql
set search_path to 'public'
as $$
declare
  v_job     record;
  v_project uuid;
  v_rows    integer;
  v_bound   integer := 0;
begin
  perform pg_advisory_xact_lock(hashtextextended('industry_project_autobind:' || p_corporation_id::text, 0));

  delete from industry_project_binding b
  using corp_freelance_job j
  where j.job_id = b.job_id
    and j.corporation_id = p_corporation_id
    and j.state <> 'Active'
    and j.progress_current = 0;

  for v_job in
    select j.job_id, j.item_type_ids[1] as type_id
    from corp_freelance_job j
    where j.corporation_id = p_corporation_id
      and j.state = 'Active'
      and j.method = 'DeliverItem'
      and cardinality(j.item_type_ids) = 1
      and cardinality(j.item_group_ids) = 0
      and not exists (select 1 from industry_project_binding b where b.job_id = j.job_id)
      and not exists (select 1 from industry_project_binding_hold h where h.job_id = j.job_id)
    order by j.created_at nulls last, j.job_id
  loop
    select p.id
    into v_project
    from industry_project p
    join industry_project_need n on n.project_id = p.id and n.type_id = v_job.type_id
    where p.corporation_id = p_corporation_id
      and p.status = 'open'
      and n.quantity > coalesce((
        select sum(
          case
            when bj.submission_multiplier > 0
              then floor((case when bj.state = 'Active' then bj.progress_desired else bj.progress_current end)
                         / bj.submission_multiplier)
            else (case when bj.state = 'Active' then bj.progress_desired else bj.progress_current end)
          end
        )
        from industry_project_binding b
        join corp_freelance_job bj on bj.job_id = b.job_id
        where b.project_id = p.id
          and b.type_id = n.type_id
      ), 0)
    order by p.created_at, p.id
    limit 1;

    if v_project is not null then
      insert into industry_project_binding (job_id, project_id, type_id, source)
      values (v_job.job_id, v_project, v_job.type_id, 'auto')
      on conflict (job_id) do nothing;
      get diagnostics v_rows = row_count;
      v_bound := v_bound + v_rows;
    end if;
  end loop;

  return v_bound;
end;
$$;

revoke execute on function public.industry_project_autobind(bigint) from public, anon, authenticated;
grant execute on function public.industry_project_autobind(bigint) to service_role;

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

-- ── industry_project_share ────────────────────────────────────────────────
-- Who can open a project that is not theirs (docs/industry-project/design.md
-- section 8). One row per project, the Revision 3 audience shape of
-- bpo_share: corporation_ids / alliance_ids / secret; the row that names no
-- one is fully public; no row is the owner only.
--
-- A project is PUBLIC BY DEFAULT (the owner's rule, 2026-12-07): the trigger
-- below gives each new project the row that names no one, so the bare
-- /industry/project/<id> link opens for a visitor who is not signed in. The
-- owner changes the audience, or stops the sharing, in the share dialog.
--
-- The project tables keep their owner-only policies. The page reads a shared
-- project on the service role, for the one project, after the share ladder
-- (src/app/shareLadder.ts) says how the visitor got in.
create table public.industry_project_share (
  id              uuid primary key default gen_random_uuid(),
  project_id      uuid not null unique references public.industry_project(id) on delete cascade,
  corporation_ids bigint[] not null default '{}',
  alliance_ids    bigint[] not null default '{}',
  secret          text,
  created_at      timestamptz not null default now()
);

alter table public.industry_project_share enable row level security;

create policy "Users manage shares of own industry projects"
  on public.industry_project_share
  for all
  to authenticated
  using (
    exists (
      select 1 from public.industry_project p
      where p.id = industry_project_share.project_id
        and p.user_id = (select auth.uid())
    )
  )
  with check (
    exists (
      select 1 from public.industry_project p
      where p.id = industry_project_share.project_id
        and p.user_id = (select auth.uid())
    )
  );

-- The audience policy that every Revision 3 share table has: the page asks
-- this table, as the viewer, if a share is aimed at them. A link-only row
-- matches nobody here; the page resolves a signed link and the fully public
-- row through the service role.
create policy "Audience reads industry project shares aimed at them"
  on public.industry_project_share
  for select
  to anon, authenticated
  using (public.share_audience_matches(corporation_ids, alliance_ids, secret));

grant select                         on public.industry_project_share to anon;
grant select, insert, update, delete on public.industry_project_share to authenticated;
grant all                            on public.industry_project_share to service_role;

-- Public by default. Invoker rights: the insert is the owner's own, under the
-- policy above (the new project row is there when an AFTER trigger runs).
create or replace function public.industry_project_share_default()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  insert into public.industry_project_share (project_id) values (new.id);
  return new;
end;
$$;

create trigger industry_project_share_default
  after insert on public.industry_project
  for each row execute function public.industry_project_share_default();

-- ── industry_project_thanks ───────────────────────────────────────────────
-- The thank-you EVE mails of a project (design section 6, "Thank-you mail"):
-- one row for each MAIL. The mail is a digest: what the pilot delivered since
-- the last mail, and everything the pilot delivered to the project. So a
-- pilot can have several rows for a project, numbered by mail_number (1, 2,
-- ...), and a later run finds what no mail covers yet. The row is written
-- BEFORE the mail is queued; request_id is the use-once id of the mail in
-- mail_send_log, so a run that stopped between the two is finished by the
-- next run with the same id and never sends a mail twice. queued_at says the
-- mail is in mail_send_log; mail_log_id points at it (null again if that row
-- goes with its sender's registration).
--
-- character_id is the EVE id of the pilot. lines is what the pilot had
-- delivered to the project at that mail, by component, counted from the
-- first delivery: [{ "type_id", "units", "reward" }], reward in the ISK that
-- the freelance jobs paid. units and reward are their sums. A row of the
-- first form of the mail (before the digest) can have no lines.
--
-- The owner of the project reads its rows. Only the service role writes
-- (src/app/industry/project/sendThanks.ts).
create table public.industry_project_thanks (
  project_id   uuid    not null references public.industry_project(id) on delete cascade,
  character_id bigint  not null,
  mail_number  integer not null default 1 check (mail_number > 0),
  name         text    not null,
  units        bigint  not null check (units > 0),
  reward       numeric not null default 0 check (reward >= 0),
  lines        jsonb   not null default '[]'::jsonb,
  request_id   uuid    not null default gen_random_uuid(),
  mail_log_id  bigint references public.mail_send_log(id) on delete set null,
  queued_at    timestamptz,
  created_at   timestamptz not null default now(),
  primary key (project_id, character_id, mail_number)
);

alter table public.industry_project_thanks enable row level security;

create policy "Users read thanks of own industry projects"
  on public.industry_project_thanks
  for select
  to authenticated
  using (
    exists (
      select 1 from public.industry_project p
      where p.id = industry_project_thanks.project_id
        and p.user_id = (select auth.uid())
    )
  );

grant select on public.industry_project_thanks to authenticated;
grant all    on public.industry_project_thanks to service_role;

-- ── industry_project_call ─────────────────────────────────────────────────
-- A call: an account says "I will deliver this many units of this need"
-- (docs/industry-project/design.md section 7). One row for each account and
-- need of a project. A call is a courtesy: it reserves nothing, and the
-- delivery to the freelance job has the credit whoever called. The page
-- shows a call under the main character of its account and never names the
-- account, so the readers of a project get the calls through the service
-- role, after the share check (src/app/industry/project/loadCalls.ts).
--
-- An account reads and deletes its own rows. Only the service role inserts
-- and updates (src/app/industry/project/callActions.ts): the action checks
-- that the caller can open the project, that a character of the account
-- signed up in game for a freelance job of the need, and the quantity that
-- is still open. A direct write could put a call on the page of any project.
create table public.industry_project_call (
  id         uuid        primary key default gen_random_uuid(),
  project_id uuid        not null,
  type_id    bigint      not null,
  user_id    uuid        not null references auth.users(id) on delete cascade,
  quantity   bigint      not null check (quantity > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, type_id, user_id),
  foreign key (project_id, type_id)
    references public.industry_project_need (project_id, type_id) on delete cascade
);
create index industry_project_call_user_type_idx on public.industry_project_call (user_id, type_id);

alter table public.industry_project_call enable row level security;

create policy "Users read own industry project calls"
  on public.industry_project_call
  for select
  to authenticated
  using (user_id = (select auth.uid()));

create policy "Users withdraw own industry project calls"
  on public.industry_project_call
  for delete
  to authenticated
  using (user_id = (select auth.uid()));

grant select, delete on public.industry_project_call to authenticated;
grant all            on public.industry_project_call to service_role;

-- The manufacturing jobs in progress that can stand behind the calls of
-- these accounts for these types (design section 7, "What counts as in
-- build"): a personal job of a character of the account; a corporation job
-- that a character of the account installed, in any corporation; any job of
-- an altcorp of the account (a corporation that a character of the account,
-- in it today, directs: the corp-assets proof, as for a project). In status
-- active, paused or ready. A job that both lists hold is one row, the
-- corporation's. `units` = runs x the product quantity of the blueprint.
-- `installer_user_id` is the account that holds the installer (the newest
-- registration), `director_user_ids` the accounts, among those asked for,
-- that direct the job's corporation. Which call a job counts for is decided
-- by src/app/industry/project/calls.ts. Service role only: it reads the jobs
-- of accounts that are not the caller's.
create or replace function public.industry_project_call_builds(p_user_ids uuid[], p_type_ids bigint[])
returns table (
  job_id            bigint,
  type_id           bigint,
  units             bigint,
  installer_user_id uuid,
  director_user_ids uuid[]
)
language sql
stable
set search_path = ''
as $$
  with regs as (
    select r.id, r.user_id, r.character_id, r.corporation_id, r.created_at
    from public.registration r
    where r.user_id = any (p_user_ids)
  ),
  altcorp as (
    select distinct r.user_id, a.corporation_id
    from public.corp_job_access a
    join regs r on r.id = a.registration_id
    where a.job = 'corp-assets'
      and r.corporation_id = a.corporation_id
  ),
  corp as (
    select j.job_id, j.product_type_id, j.blueprint_type_id, j.runs, j.installer_id, j.corporation_id
    from public.corp_industry_job_over_time j
    where j.is_current
      and j.activity_id = 1
      and j.status in ('active', 'paused', 'ready')
      and j.product_type_id = any (p_type_ids)
      and (
        j.installer_id in (select r.character_id from regs r)
        or j.corporation_id in (select a.corporation_id from altcorp a)
      )
  ),
  personal as (
    select j.job_id, j.product_type_id, j.blueprint_type_id, j.runs, j.installer_id, null::bigint as corporation_id
    from public.character_industry_job_over_time j
    join regs r on r.id = j.registration_id
    where j.is_current
      and j.activity_id = 1
      and j.status in ('active', 'paused', 'ready')
      and j.product_type_id = any (p_type_ids)
      and j.job_id not in (select c.job_id from corp c)
  ),
  jobs as (
    select * from corp
    union all
    select * from personal
  )
  select
    j.job_id,
    j.product_type_id,
    j.runs::bigint * coalesce(
      (
        select bp.product_quantity
        from public.sde_blueprint_product bp
        where bp.blueprint_type_id = j.blueprint_type_id
          and bp.activity_id = 1
          and bp.product_type_id = j.product_type_id
      ),
      1
    ),
    (select r.user_id from regs r where r.character_id = j.installer_id order by r.created_at desc limit 1),
    coalesce(
      (select array_agg(a.user_id order by a.user_id) from altcorp a where a.corporation_id = j.corporation_id),
      '{}'::uuid[]
    )
  from jobs j
$$;

revoke execute on function public.industry_project_call_builds(uuid[], bigint[]) from public, anon, authenticated;
grant  execute on function public.industry_project_call_builds(uuid[], bigint[]) to service_role;

-- ── structure_favorite ────────────────────────────────────────────────────
-- Per-user pinned structures, sorted to the top of /structure. Deliberately
-- shaped like watched_system above (same key, same position column, same
-- policy): a favorite is a UI preference belonging to the account, not a fact
-- about a character, so it keys on user_id rather than registration_id.
--
-- No FK to universe_structure on purpose: a user may pin a structure id before
-- the directory has learned a name for it, and losing the pin when a sweep
-- drops the directory row would be worse than showing the raw id.
create table public.structure_favorite (
  user_id      uuid   not null references auth.users(id) on delete cascade,
  structure_id bigint not null,
  created_at timestamptz not null default now(),
  -- Drag order (lower sorts first), mirroring watched_system.position.
  position   integer not null default 0,
  primary key (user_id, structure_id)
);
create index structure_favorite_user_id_idx on public.structure_favorite (user_id);

alter table public.structure_favorite enable row level security;
create policy "Users manage own structure favorites"
  on public.structure_favorite
  for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

grant select, insert, update, delete on public.structure_favorite to authenticated;
grant all                            on public.structure_favorite to service_role;

-- ── invite_code ───────────────────────────────────────────────────────────
-- Invite-only registration (open registration is staged in
-- docs/open-registration.md; the gate is still on). A new account can only be
-- created by redeeming an unused code, and users earn the ability to mint codes
-- over time (the first a week
-- after adding their first character via SSO, then after 2, 4, 8, … weeks — the
-- gap doubling each time; see src/app/account/invite).
-- `created_by` is null for seed codes inserted by hand to bootstrap the system.
-- `redeemed_by` is the account the code referred, unique so an account carries
-- at most one referral (docs/open-registration.md). Null while the code is
-- still "to give out", and `on delete set null` returns it to the pool when a
-- never-converted anonymous account is swept.
-- `is_chancellor` marks a code that confers Chancellor
-- powers: the account that redeems such a code is a Chancellor (see
-- src/app/account/chancellor), which lets it mint invite codes without waiting on
-- the earning schedule. Set only by the service role — authenticated users have a
-- read-only policy on their own codes and no write privilege, so a user cannot
-- flag a code (or themselves) as Chancellor.
create table public.invite_code (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  created_by uuid references auth.users(id) on delete cascade,
  redeemed_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  redeemed_at timestamptz,
  -- Kept last to match the add-column migration's column order.
  is_chancellor boolean not null default false
);
create index invite_code_created_by_idx on public.invite_code (created_by);
-- One referral per account. Partial, because the unredeemed pool is all nulls.
create unique index invite_code_redeemed_by_key
  on public.invite_code (redeemed_by)
  where redeemed_by is not null;

alter table public.invite_code enable row level security;
-- Users may read the codes they own; minting and redeeming both run server-side
-- with the service role, so authenticated users get no write policy and cannot
-- fabricate codes that bypass the earning schedule.
create policy "Users read own invite codes"
  on public.invite_code
  for select
  to authenticated
  using (created_by = (select auth.uid()));

grant select on public.invite_code to authenticated;
grant all    on public.invite_code to service_role;

-- ── refresh_task ──────────────────────────────────────────────────────────
-- Tracks an on-demand "Refresh ESI" run (a per-cell refresh button on
-- /character/refresh, or the full pull dispatched when a character is added).
-- One row per dispatched unit of work: per character for the per-character extract jobs
-- (character-assets, character-orders, character-wallet,
-- character-wallet-transactions, character-industry-jobs,
-- corp-wallet-transactions) and one account-wide row each for
-- character-affiliations and universe-names. The server action inserts these
-- (status 'pending') and enqueues a matching queue message; the queue consumer
-- flips each to 'running' then 'done'/'error'. The /character/refresh page
-- reads them (scoped to the owner) to show live status.
create table public.refresh_task (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  job text not null,
  registration_id uuid references public.registration(id) on delete cascade,
  character_name text,
  status text not null default 'pending',
  started_at timestamptz,
  ended_at timestamptz,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index refresh_task_batch_id_idx on public.refresh_task (batch_id);
create index refresh_task_user_id_created_at_idx on public.refresh_task (user_id, created_at desc);

alter table public.refresh_task enable row level security;
create policy "Users read own refresh tasks"
  on public.refresh_task
  for select
  to authenticated
  using (user_id = (select auth.uid()));

grant select on public.refresh_task to authenticated;
grant all    on public.refresh_task to service_role;

-- ── shared_asset_token ─────────────────────────────────────────────────────
-- Public share links for a user's own assets: /ship/[itemId]?token=… (and
-- /asset/[locationId]?token=… for hangars — no UI creates those yet). The
-- token is 16 random bytes hex, generated server-side (see
-- src/app/ship/[itemId]/actions.ts). Anonymous viewers never query this
-- table: the server resolves the token with the service-role client and then
-- explicitly scopes every asset query to the sharing user's characters/corps
-- — there is deliberately no anon/public policy here. item_id is whatever id
-- the shared URL carries: an asset item_id for ships, a location id for
-- hangars. A share dies with the account (cascade) or when the item stops
-- being visible as the sharer's (checked at view time), and can be revoked
-- by deleting the row.
create table public.shared_asset_token (
  token text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  item_id bigint not null,
  created_at timestamptz not null default now(),
  unique (user_id, item_id)
);
create index shared_asset_token_user_id_idx on public.shared_asset_token (user_id);

alter table public.shared_asset_token enable row level security;
create policy "Users manage own share tokens"
  on public.shared_asset_token
  for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

grant select, insert, update, delete on public.shared_asset_token to authenticated;
grant all    on public.shared_asset_token to service_role;

-- ── discord_link_code ─────────────────────────────────────────────────────
-- Discord integration stage 03 (docs/discord-bot/03-account-linking.md):
-- short-lived (~10 min), single-use codes minted from /account/settings and
-- redeemed by `/edencom link <code>` in Discord — the proof joining a
-- Supabase account to the invoking Discord interaction. Minted by the owner
-- (authenticated insert), redeemed by the interactions route (service role
-- stamps redeemed_at).
create table public.discord_link_code (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  redeemed_at timestamptz
);
create index discord_link_code_user_id_idx on public.discord_link_code (user_id);

alter table public.discord_link_code enable row level security;
create policy "Users read own link codes"
  on public.discord_link_code
  for select
  to authenticated
  using (user_id = (select auth.uid()));
create policy "Users mint own link codes"
  on public.discord_link_code
  for insert
  to authenticated
  with check (user_id = (select auth.uid()));

grant select, insert on public.discord_link_code to authenticated;
grant all           on public.discord_link_code to service_role;

-- ── discord_channel ───────────────────────────────────────────────────────
-- One row = "this user's alerts go to this Discord channel." Written only by
-- the service role (the interactions route is the sole writer); owners read
-- and delete their own rows from settings. guild_name / channel_name are
-- display-only, denormalized from the interaction payload at link time
-- (nullable — Discord doesn't always include them). disabled_at is stamped by
-- the stage-05 sender when Discord reports the channel gone. Snowflake ids
-- are text: Discord delivers them as strings and they overflow JS number
-- precision.
create table public.discord_channel (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  guild_id text not null,
  channel_id text not null,
  guild_name text,
  channel_name text,
  linked_by_discord_user_id text not null,
  created_at timestamptz not null default now(),
  disabled_at timestamptz,
  unique (user_id, channel_id)
);
create index discord_channel_user_id_idx on public.discord_channel (user_id);
create index discord_channel_channel_id_idx on public.discord_channel (channel_id);

alter table public.discord_channel enable row level security;
create policy "Users read own linked channels"
  on public.discord_channel
  for select
  to authenticated
  using (user_id = (select auth.uid()));
create policy "Users remove own linked channels"
  on public.discord_channel
  for delete
  to authenticated
  using (user_id = (select auth.uid()));

grant select, delete on public.discord_channel to authenticated;
grant all            on public.discord_channel to service_role;

-- ── notification_rule ─────────────────────────────────────────────────────
-- Alert rules that each user sets (docs/discord-bot/08-configurable-alerts.md).
-- One row = one rule of one account: kind, on/off, the channel (null = every
-- live channel of the account), and the parameters of the kind. The den and
-- fuel kinds have no parameters and one row per account, made on the first
-- linked channel by the trigger on discord_channel below.
create table public.notification_rule (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null
    check (kind in ('trade', 'contract', 'mercenary-den', 'structure-fuel')),
  enabled boolean not null default true,
  -- null = every live channel of the account; removing the channel puts the
  -- rule back on every channel rather than losing it
  discord_channel_id uuid references public.discord_channel(id) on delete set null,
  side text check (side in ('buy', 'sell', 'both')),
  percentile numeric(4, 1) check (percentile >= 50 and percentile < 100),
  min_isk numeric(20, 2) check (min_isk >= 0),
  contract_events text[]
    check (contract_events <@ array['delivered', 'completed', 'failed']::text[]),
  include_corp boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint notification_rule_params check (
    case kind
      when 'trade' then
        side is not null
        and (percentile is not null or min_isk is not null)
        and contract_events is null
      when 'contract' then
        min_isk is not null
        and coalesce(cardinality(contract_events), 0) > 0
        and side is null
        and percentile is null
      else
        side is null
        and percentile is null
        and min_isk is null
        and contract_events is null
        and not include_corp
    end
  )
);

create index notification_rule_user_id_idx on public.notification_rule (user_id);
create index notification_rule_discord_channel_id_idx on public.notification_rule (discord_channel_id);
-- One den rule and one fuel rule per account: they have no parameters.
create unique index notification_rule_singleton_idx
  on public.notification_rule (user_id, kind)
  where kind in ('mercenary-den', 'structure-fuel');

create or replace function public.notification_rule_touch()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger notification_rule_touch
  before update on public.notification_rule
  for each row execute function public.notification_rule_touch();

alter table public.notification_rule enable row level security;
create policy "Users read own notification rules"
  on public.notification_rule
  for select
  to authenticated
  using (user_id = (select auth.uid()));
create policy "Users write own notification rules"
  on public.notification_rule
  for insert
  to authenticated
  with check (
    user_id = (select auth.uid())
    and (
      discord_channel_id is null
      or exists (
        select 1 from public.discord_channel c
        where c.id = discord_channel_id and c.user_id = (select auth.uid())
      )
    )
  );
create policy "Users change own notification rules"
  on public.notification_rule
  for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and (
      discord_channel_id is null
      or exists (
        select 1 from public.discord_channel c
        where c.id = discord_channel_id and c.user_id = (select auth.uid())
      )
    )
  );
create policy "Users remove own notification rules"
  on public.notification_rule
  for delete
  to authenticated
  using (user_id = (select auth.uid()));

grant select, insert, update, delete on public.notification_rule to authenticated;
grant all                            on public.notification_rule to service_role;

-- An account that links its first channel gets the den and fuel rules, on, so
-- the alerts it got before the rules still come. A row that exists (turned
-- off, say) is kept. Invoker rights: the interactions route writes channels
-- on the service role.
create or replace function public.notification_rule_defaults()
returns trigger
language plpgsql
as $$
begin
  insert into public.notification_rule (user_id, kind)
  values (new.user_id, 'mercenary-den'), (new.user_id, 'structure-fuel')
  on conflict (user_id, kind) where kind in ('mercenary-den', 'structure-fuel') do nothing;
  return new;
end;
$$;

create trigger discord_channel_rule_defaults
  after insert on public.discord_channel
  for each row execute function public.notification_rule_defaults();


-- ── notification ──────────────────────────────────────────────────────────
-- Notification outbox (Discord stage 04,
-- docs/discord-bot/04-reinforcement-detection.md). The generic shape from
-- docs/ntfy-notifications.md §1, plus a transport discriminator and the
-- Discord delivery target so fan-out is per-message: a user with N linked
-- channels gets N rows per event, each with its own delivery state. The ntfy
-- project later adds transport='ntfy' rows (discord_channel_id null) with no
-- schema change; its sweep filters on its own transport.
--
-- Rows are written by detection inside the extract jobs (service role), sit
-- pending until the stage-05 sender stamps sent_at, and dedupe on the partial
-- unique index below — detection treats a 23505 as success, so re-observing
-- the same reinforcement is a no-op while a changed timer (new source) pings
-- again. `nulls not distinct` so transports with no channel dedupe too.
create table public.notification (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  source text not null,                 -- '<kind>:<subject>:<timer unix>', e.g.
                                        -- 'mercenary-den:<den_id>:<end unix>'
                                        -- 'structure-fuel:<structure_id>:<expiry unix>'
  transport text not null,              -- 'discord' | (future) 'ntfy'
  discord_channel_id uuid references public.discord_channel(id) on delete cascade,
  subject text not null,
  body text not null,
  scheduled_at timestamptz not null,    -- when it should go out; now() for immediate pings
  sent_at timestamptz,                  -- when it actually went out; null = pending
  attempts int not null default 0,      -- failed delivery tries (sender gives up past a cap)
  rule_id uuid references public.notification_rule(id) on delete set null, -- the rule that made it; null before rules
  created_at timestamptz not null default now()
);

-- One *pending* row per (user, source, channel); sent history rows don't
-- block re-notifying the same source later.
create unique index notification_pending_source_idx
  on public.notification (user_id, source, discord_channel_id)
  nulls not distinct
  where sent_at is null;

-- The sender sweep's working set.
create index notification_due_idx
  on public.notification (scheduled_at)
  where sent_at is null;

create index notification_discord_channel_id_idx
  on public.notification (discord_channel_id);

create index notification_rule_id_idx on public.notification (rule_id);

alter table public.notification enable row level security;
create policy "Users manage own notifications"
  on public.notification
  for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

grant select, insert, update, delete on public.notification to authenticated;
grant all                            on public.notification to service_role;

-- Trade alerts (docs/discord-bot/08-configurable-alerts.md "Trades"): which of
-- some just-inserted wallet transactions an enabled trade rule of their account
-- matches. The extract composes the messages and writes the outbox rows
-- (src/jobs/tradeAlertNotification.js).
--
-- A trade's value is quantity × unit price. A rule with a percentile compares
-- it with the account's own trades of the same scope and side in the 90 days
-- before the trade, and matches only with at least 30 of them; min_isk is a
-- floor that applies also. No match for a trade before the rule existed or
-- more than a day old, so a first pull or an import never alerts.
--
-- p_scope: 'character' (character_wallet_transaction, every trade rule) or
-- 'corp' (corp_wallet_transaction, rules with include_corp; the account is the
-- one whose token scanned the row, as RLS has it).
--
-- top_share: the part of the window worth as much or more, for "top 2 %".
-- recent_alerts: trade alerts the rule made in the last hour, for the rate limit.
--
-- Service role only.
create or replace function public.notification_trade_matches(
  p_scope text,
  p_transaction_ids bigint[],
  p_now timestamptz default now()
)
returns table (
  transaction_id bigint,
  rule_id uuid,
  user_id uuid,
  registration_id uuid,
  type_id bigint,
  quantity bigint,
  value numeric,
  is_buy boolean,
  location_id bigint,
  corporation_id bigint,
  top_share numeric,
  recent_alerts int
)
language sql
stable
security invoker
set search_path = public
as $$
  with trades as (
    select t.transaction_id, t.registration_id, t.date, t.type_id, t.quantity,
           t.quantity * t.unit_price as value, t.is_buy, t.location_id,
           null::bigint as corporation_id
    from character_wallet_transaction t
    where p_scope = 'character' and t.transaction_id = any (p_transaction_ids)
    union all
    select t.transaction_id, t.registration_id, t.date, t.type_id, t.quantity,
           t.quantity * t.unit_price, t.is_buy, t.location_id, t.corporation_id
    from corp_wallet_transaction t
    where p_scope = 'corp' and t.transaction_id = any (p_transaction_ids)
  ),
  candidates as (
    select t.*, r.user_id, n.id as rule_id, n.percentile, n.min_isk
    from trades t
    join registration r on r.id = t.registration_id
    join notification_rule n
      on n.user_id = r.user_id
     and n.kind = 'trade'
     and n.enabled
     and (n.side = 'both' or (n.side = 'buy') = t.is_buy)
     and (p_scope = 'character' or n.include_corp)
    where t.date >= n.created_at
      and t.date >= p_now - interval '1 day'
      and t.value >= coalesce(n.min_isk, 0)
  ),
  ranked as (
    select c.*, w.n, w.at_or_above, w.cutoff
    from candidates c
    cross join lateral (
      select count(*) as n,
             count(*) filter (where x.value >= c.value) as at_or_above,
             percentile_cont(coalesce(c.percentile, 0) / 100) within group (order by x.value) as cutoff
      from (
        select h.quantity * h.unit_price as value
        from character_wallet_transaction h
        where p_scope = 'character'
          and h.registration_id in (select id from registration where user_id = c.user_id)
          and h.is_buy = c.is_buy
          and h.date > c.date - interval '90 days'
          and h.date <= c.date
        union all
        select h.quantity * h.unit_price
        from corp_wallet_transaction h
        where p_scope = 'corp'
          and h.registration_id in (select id from registration where user_id = c.user_id)
          and h.is_buy = c.is_buy
          and h.date > c.date - interval '90 days'
          and h.date <= c.date
      ) x
    ) w
  )
  select k.transaction_id, k.rule_id, k.user_id, k.registration_id, k.type_id, k.quantity,
         k.value, k.is_buy, k.location_id, k.corporation_id,
         case when k.n > 0 then k.at_or_above::numeric / k.n end as top_share,
         (select count(distinct s.source)::int
            from notification s
           where s.rule_id = k.rule_id
             and s.source like 'trade:%'
             and s.created_at > p_now - interval '1 hour') as recent_alerts
  from ranked k
  where k.percentile is null or (k.n >= 30 and k.value > k.cutoff)
  order by k.rule_id, k.value desc
$$;

revoke execute on function public.notification_trade_matches(text, bigint[], timestamptz) from public, anon, authenticated;
grant execute on function public.notification_trade_matches(text, bigint[], timestamptz) to service_role;

-- ── gice_account ──────────────────────────────────────────────────────────
-- GICE (Goonfleet SSO) as an auth method (docs/gice-auth.md): one row links a
-- Supabase account to a GICE (goonfleet.com) forum account. gice_id is the
-- OIDC `sub` claim. Written only by the server (service role) after a
-- verified OAuth callback — either registering a new account or linking GICE
-- to an existing one from settings; owners read their own row from settings.
-- name / primary_group are display-only, refreshed on each sign-in.
create table public.gice_account (
  gice_id bigint primary key,
  user_id uuid not null unique references auth.users(id) on delete cascade,
  name text,
  primary_group text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.gice_account enable row level security;
create policy "Users read own GICE link"
  on public.gice_account
  for select
  to authenticated
  using (user_id = (select auth.uid()));

grant select on public.gice_account to authenticated;
grant all    on public.gice_account to service_role;

-- ── anon-sweep ────────────────────────────────────────────────────────────
-- Anonymous accounts that never became anything: older than the cutoff, owning
-- no character, no GICE link, and carrying no Supabase identity beyond the
-- anonymous one. The last two conditions are why this can't be a plain
-- is_anonymous filter (see is_established_account()). Feeds the nightly
-- anon-sweep job (src/jobs/anonSweep.js), which deletes what it names.
--
-- SECURITY DEFINER because auth.users and auth.identities aren't reachable
-- from PostgREST; service-role-only, and the revoke is load-bearing — the
-- default privileges at the top of this file hand every function to
-- anon/authenticated.
create or replace function public.sweepable_anonymous_users(
  older_than interval default interval '30 days',
  max_rows integer default 500
)
returns setof uuid
language sql
security definer
set search_path = public, auth, pg_temp
as $$
  select u.id
  from auth.users u
  where u.is_anonymous
    and u.created_at < now() - older_than
    and not exists (select 1 from public.registration r where r.user_id = u.id)
    and not exists (select 1 from public.gice_account g where g.user_id = u.id)
    and not exists (select 1 from auth.identities i where i.user_id = u.id and i.provider <> 'anonymous')
  order by u.created_at
  limit max_rows;
$$;

revoke execute on function public.sweepable_anonymous_users(interval, integer) from public, anon, authenticated;
grant   execute on function public.sweepable_anonymous_users(interval, integer) to service_role;

-- ── growth metrics ───────────────────────────────────────────────────────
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

-- ── Ledger stage 1 (docs/ledger/stage-1.md) ────────────────────────────────
-- Same DDL as migration 20261119091512_ledger_check.sql: corp_wallet (the
-- corporation balance, pulled by corp-wallet-journal), ledger_wallet_segment
-- (the proven spans of each wallet journal) and ledger_check (one row per
-- wallet per ledger-check run).
-- ── corp_wallet ───────────────────────────────────────────────────────────
-- ESI /corporations/{id}/wallets/, written by the corp-wallet-journal job
-- after it pulls the journal (same scope, same in-game roles).
create table public.corp_wallet (
  id uuid primary key default gen_random_uuid(),
  corporation_id bigint not null,
  division smallint not null check (division between 1 and 7),
  balance numeric(20, 2) not null,
  recorded_at timestamptz not null default now()
);
create index corp_wallet_corp_division_recorded_at_idx
  on public.corp_wallet (corporation_id, division, recorded_at desc);

alter table public.corp_wallet enable row level security;
create policy "Users read wallets of own corps"
  on public.corp_wallet
  for select
  to authenticated
  using (corporation_id in (select public.my_corporation_ids()));

grant select on public.corp_wallet to authenticated;
grant all    on public.corp_wallet to service_role;

-- ── ledger_wallet_segment ─────────────────────────────────────────────────
-- A segment is a longest run of journal rows where
--   balance(n) = balance(n-1) + amount(n)
-- holds (a step off by exactly one cent is rounding and holds; owner decision
-- 2026-11-19). Inside a segment the journal is proven complete. The pure fold
-- is src/ledger/chain.ts. A wallet is a character (registration_id) or one
-- division of a corporation (corporation_id, division); wallet_key folds the
-- two into one text key.
create table public.ledger_wallet_segment (
  id bigint generated always as identity primary key,
  registration_id uuid references public.registration(id) on delete cascade,
  corporation_id bigint,
  division smallint,
  wallet_key text generated always as (
    coalesce(registration_id::text, corporation_id::text || ':' || division::text)
  ) stored,
  first_entry_id bigint not null,
  last_entry_id bigint not null,
  first_date timestamptz not null,
  last_date timestamptz not null,
  opening numeric(20, 2) not null,
  closing numeric(20, 2) not null,
  row_count integer not null check (row_count > 0),
  rounding_steps integer not null default 0 check (rounding_steps >= 0),
  hidden_credit_steps integer not null default 0 check (hidden_credit_steps >= 0),
  pending_credits numeric(20, 2)[] not null default '{}',
  computed_at timestamptz not null default now(),
  constraint ledger_wallet_segment_one_owner check (
    (registration_id is not null and corporation_id is null and division is null)
    or (registration_id is null and corporation_id is not null and division between 1 and 7)
  ),
  constraint ledger_wallet_segment_order check (first_entry_id <= last_entry_id and first_date <= last_date),
  constraint ledger_wallet_segment_key unique (wallet_key, first_entry_id)
);
create index ledger_wallet_segment_corporation_idx
  on public.ledger_wallet_segment (corporation_id) where corporation_id is not null;

alter table public.ledger_wallet_segment enable row level security;
create policy "Users read segments of own wallets"
  on public.ledger_wallet_segment
  for select
  to authenticated
  using (
    registration_id in (select id from public.registration where user_id = (select auth.uid()))
    or corporation_id in (select public.my_corporation_ids())
  );

grant select on public.ledger_wallet_segment to authenticated;
grant all    on public.ledger_wallet_segment to service_role;

-- ── ledger_check ──────────────────────────────────────────────────────────
-- One row per wallet per run of ledger-check: what the run read, what it
-- found, and whether the wallet passes. `reasons` says why it does not.
create table public.ledger_check (
  id bigint generated always as identity primary key,
  registration_id uuid references public.registration(id) on delete cascade,
  corporation_id bigint,
  division smallint,
  wallet_key text generated always as (
    coalesce(registration_id::text, corporation_id::text || ':' || division::text)
  ) stored,
  checked_at timestamptz not null default now(),
  ok boolean not null,
  segments integer not null check (segments >= 0),
  new_breaks integer not null check (new_breaks >= 0),
  rounding_steps integer not null default 0 check (rounding_steps >= 0),
  hidden_credit_steps integer not null default 0 check (hidden_credit_steps >= 0),
  rows_read integer not null check (rows_read >= 0),
  rebuilt boolean not null default false,
  newest_entry_id bigint,
  newest_entry_date timestamptz,
  last_pull_at timestamptz,
  snapshot_compare text check (snapshot_compare in ('equal', 'one_cent', 'differs', 'none')),
  snapshot_difference numeric(20, 2),
  reasons text[] not null default '{}',
  constraint ledger_check_one_owner check (
    (registration_id is not null and corporation_id is null and division is null)
    or (registration_id is null and corporation_id is not null and division between 1 and 7)
  )
);
create index ledger_check_wallet_checked_at_idx on public.ledger_check (wallet_key, checked_at desc);
create index ledger_check_corporation_idx
  on public.ledger_check (corporation_id) where corporation_id is not null;

alter table public.ledger_check enable row level security;
create policy "Users read checks of own wallets"
  on public.ledger_check
  for select
  to authenticated
  using (
    registration_id in (select id from public.registration where user_id = (select auth.uid()))
    or corporation_id in (select public.my_corporation_ids())
  );

grant select on public.ledger_check to authenticated;
grant all    on public.ledger_check to service_role;

-- ── goonwiki_page ─────────────────────────────────────────────────────────
-- The cleared pages of the rewritten Goon wiki (docs/goonwiki-lookup.md),
-- one row per page, for the admin-only MCP tools search_wiki and
-- read_wiki_page. Written only by `pnpm run goonwiki-import`, from the
-- folder of cleared Markdown pages on the owner's machine. The raw MediaWiki
-- export never comes here.
--
-- PRIVATE. No web page, route, sitemap or link reads this table. RLS is on
-- with no policy, and anon/authenticated hold no grant on the table or on the
-- search function, so the only reader is the service role, which the MCP
-- tools use only after isChancellor() said yes.
create table public.goonwiki_page (
  -- The page's path in the cleared folder, less `.md`: `geography/c-lp3n`,
  -- `history/alliances/fidelas-constans`. A path, not a title, because one
  -- name can be a page in two sections.
  slug         text primary key check (slug ~ '^[a-z0-9][a-z0-9._/-]*$'),
  title        text not null,
  -- Markdown, without the front matter; links to other pages are written
  -- `wiki:<slug>` by the import.
  body         text not null,
  -- When the import last wrote a different title or body.
  updated_at   timestamptz not null default now(),
  -- What the import compares, so a re-run downloads no bodies to find what
  -- changed. Generated, so it can never disagree with the row.
  content_hash text generated always as (md5(title || E'\n' || body)) stored,
  -- The title outranks the body.
  search       tsvector generated always as (
                 setweight(to_tsvector('english', title), 'A') ||
                 setweight(to_tsvector('english', body), 'B')
               ) stored
);
create index goonwiki_page_search_idx on public.goonwiki_page using gin (search);

alter table public.goonwiki_page enable row level security;
revoke all on public.goonwiki_page from public, anon, authenticated;
grant select, insert, update, delete on public.goonwiki_page to service_role;

-- Ranked full-text search: websearch syntax ("quoted phrase", -word, or),
-- best first, ties by slug so the order is deterministic. The rank is
-- ts_rank_cd scaled down for long pages (normalization 1, so a 400 KB archive
-- does not win on bulk alone), plus 1 when the title itself matches: a page
-- named for what was asked comes first. The snippet is cut
-- only for the rows returned, since ts_headline reads the whole body.
create or replace function public.goonwiki_search(query text, row_limit int default 10)
returns table (slug text, title text, snippet text, rank real)
language sql
stable
set search_path = public, pg_temp
as $$
  with q as (select websearch_to_tsquery('english', query) as tsq),
  hits as (
    select p.slug, p.title, p.body, (ts_rank_cd(p.search, q.tsq, 1) + (to_tsvector('english', p.title) @@ q.tsq)::int)::real as rank, q.tsq
    from public.goonwiki_page p, q
    where p.search @@ q.tsq
    order by rank desc, p.slug
    limit greatest(1, least(coalesce(row_limit, 10), 50))
  )
  select h.slug,
         h.title,
         ts_headline('english', h.body, h.tsq,
           'MaxFragments=2, MinWords=8, MaxWords=24, FragmentDelimiter=" … ", StartSel=**, StopSel=**'),
         h.rank
  from hits h
  order by h.rank desc, h.slug
$$;
revoke execute on function public.goonwiki_search(text, int) from public, anon, authenticated;
grant execute on function public.goonwiki_search(text, int) to service_role;

-- ── Ledger stage 2 (docs/ledger/stage-2.md) ────────────────────────────────
-- Same DDL as migration 20261126210114_ledger_cash.sql: the chart of accounts,
-- the ref_type map, the view ledger_cash_line, ledger_group() and
-- ledger_cash_statement(). Rollback: docs/ledger/rollback-stage-2.sql.
-- ── ledger_account ────────────────────────────────────────────────────────
create table public.ledger_account (
  code text primary key check (code ~ '^[0-9]{4}$'),
  name text not null,
  kind text not null check (kind in ('asset', 'liability', 'equity', 'revenue', 'expense')),
  parent_code text references public.ledger_account (code)
);

alter table public.ledger_account enable row level security;
create policy "Members read the chart of accounts"
  on public.ledger_account
  for select
  to authenticated
  using (true);

grant select on public.ledger_account to authenticated;
grant all    on public.ledger_account to service_role;

-- The seed. Keep it in step with schema.sql and src/ledger/chart.ts.
-- @ledger_account_seed
insert into public.ledger_account (code, name, kind, parent_code) values
  ('1000', 'Cash', 'asset', null),
  ('1010', 'Cash: corporation division', 'asset', '1000'),
  ('1100', 'Market escrow', 'asset', null),
  ('1200', 'Inventory', 'asset', null),
  ('1210', 'Inventory: work in progress', 'asset', '1200'),
  ('1300', 'Contract collateral held', 'asset', null),
  ('1400', 'Receivables', 'asset', null),
  ('2000', 'Payables', 'liability', null),
  ('2100', 'Contract collateral owed', 'liability', null),
  ('2200', 'Customer deposits', 'liability', null),
  ('3000', 'Opening balance equity', 'equity', null),
  ('3100', 'Intercompany', 'equity', null),
  ('4000', 'Revenue: market sales', 'revenue', null),
  ('4100', 'Revenue: contract sales', 'revenue', null),
  ('4200', 'Revenue: services', 'revenue', null),
  ('4300', 'Revenue: bounties and loot', 'revenue', null),
  ('4400', 'Revenue: insurance', 'revenue', null),
  ('4900', 'Other income', 'revenue', null),
  ('5000', 'Cost of goods sold', 'expense', null),
  ('5100', 'Broker fees', 'expense', null),
  ('5110', 'Sales tax', 'expense', null),
  ('5120', 'Contract fees', 'expense', null),
  ('5200', 'Industry: install fees', 'expense', null),
  ('5210', 'Industry: facility tax', 'expense', null),
  ('5300', 'Structure fuel and services', 'expense', null),
  ('5400', 'Clones and medical', 'expense', null),
  ('5500', 'Office and rent', 'expense', null),
  ('5600', 'Transport and courier', 'expense', null),
  ('5900', 'Other expense', 'expense', null),
  ('9000', 'Suspense: unclassified', 'equity', null);
-- @end

-- ── ledger_ref_type ───────────────────────────────────────────────────────
-- One row for each ref_type the census found (H10). A ref_type with no row,
-- or a side with no account, goes to 9000 (Suspense). A row with amount 0
-- uses account_in. `transfer`: the row moves ISK between two parties, and can
-- be internal to a group. `verified`: stage 0 measured the behaviour.
create table public.ledger_ref_type (
  ref_type text primary key,
  account_in text references public.ledger_account (code),
  account_out text references public.ledger_account (code),
  transfer boolean not null default false,
  verified boolean not null default false,
  note text not null default ''
);

alter table public.ledger_ref_type enable row level security;
create policy "Members read the ref_type map"
  on public.ledger_ref_type
  for select
  to authenticated
  using (true);

grant select on public.ledger_ref_type to authenticated;
grant all    on public.ledger_ref_type to service_role;

-- The seed. Keep it in step with schema.sql and src/ledger/chart.ts.
-- @ledger_ref_type_seed
insert into public.ledger_ref_type (ref_type, account_in, account_out, transfer, verified, note) values
  ('player_donation', '4900', '5900', true, true, 'H4: both sides share the entry id. Internal ones are left out of the group.'),
  ('market_escrow', '1100', '1100', false, true, 'H6: a buy from a sell order, and a buy order placed; in is escrow returned.'),
  ('market_transaction', '4000', '1200', false, true, 'H6: a sale. No out row seen; it would be a purchase (inventory, stage 6).'),
  ('contract_price', '4100', '1200', true, true, 'H4: both sides share the entry id. Out buys items (inventory, stage 6).'),
  ('contract_price_payment_corp', '4100', '1200', false, false, 'A contract price paid to the character for the corporation; no pair seen.'),
  ('manufacturing', '5200', '5200', false, false, 'Job install fee.'),
  ('contract_reward_deposited', '5600', '5600', false, false, 'Courier reward put up by the issuer.'),
  ('contract_reward', '4200', '4200', false, false, 'Courier reward received.'),
  ('corporation_account_withdrawal', '4900', '5900', true, false, 'Corporation to character. Internal when the corporation is in the group.'),
  ('transaction_tax', '5110', '5110', false, false, 'Sales tax; one-cent rounding (H2).'),
  ('reaction', '5200', '5200', false, false, 'Job install fee.'),
  ('brokers_fee', '5100', '5100', false, false, 'No context id (H7).'),
  ('industry_job_tax', '4200', '5210', true, true, 'H4: character to corporation pairs on the entry id; a corporation paying itself has a hidden credit (stage 1).'),
  ('contract_reward_refund', '5600', '5600', false, false, 'Courier reward returned to the issuer.'),
  ('market_provider_tax', '5100', '5100', false, false, 'The structure owner share of the broker fee.'),
  ('researching_time_productivity', '5200', '5200', false, false, 'Job install fee.'),
  ('researching_material_productivity', '5200', '5200', false, false, 'Job install fee.'),
  ('copying', '5200', '5200', false, false, 'Job install fee.'),
  ('skill_purchase', '5900', '5900', false, false, 'Skill books from the NPC.'),
  ('researching_technology', '5200', '5200', false, false, 'Invention install fee.'),
  ('insurance', '4400', '5900', false, false, 'In: a payout. Out: a premium.'),
  ('contract_collateral_payout', '4900', '4900', false, false, 'Collateral kept from a failed courier.'),
  ('contract_collateral', '1300', '1300', false, false, 'Collateral put up as the hauler.'),
  ('reprocessing_tax', '5900', '5900', false, false, 'Reprocessing tax.'),
  ('contract_collateral_refund', '1300', '1300', false, false, 'Collateral returned to the hauler.'),
  ('planetary_export_tax', '5900', '5900', false, false, 'Planetary industry.'),
  ('player_trading', '4100', '1200', true, true, 'H4: both sides share the entry id. 28,795 rows are zero.'),
  ('contract_deposit', '1400', '1400', false, false, 'Contract deposit, returned by contract_deposit_refund.'),
  ('cosmetic_market_skin_transaction', '4900', '5900', false, false, 'SKIN market.'),
  ('contract_brokers_fee', '5120', '5120', false, false, 'Contract broker fee.'),
  ('planetary_construction', '5900', '5900', false, false, 'Planetary industry.'),
  ('contract_auction_bid', '1400', '1400', false, false, 'Bid held until the auction ends.'),
  ('bounty_prizes', '4300', '4300', false, true, 'H3: amount is already net of tax.'),
  ('contract_deposit_refund', '1400', '1400', false, false, 'Contract deposit returned.'),
  ('daily_goal_payouts', '4900', '4900', false, false, 'Daily goals.'),
  ('ess_escrow_transfer', '4300', '4300', false, false, 'ESS bounty share.'),
  ('office_rental_fee', '4200', '5500', false, false, 'In: an office rented to others. Out: our office.'),
  ('contract_sales_tax', '5110', '5110', false, false, 'Contract sales tax.'),
  ('planetary_import_tax', '5900', '5900', false, false, 'Planetary industry.'),
  ('corporate_reward_payout', '4900', '4900', false, false, 'Corporation project reward.'),
  ('project_payouts', '4900', '4900', false, false, 'Corporation project payout.'),
  ('freelance_jobs_reward_escrow', '1400', '1400', false, false, 'Freelance job reward held.'),
  ('asset_safety_recovery_tax', '5900', '5900', false, false, 'Asset safety.'),
  ('jump_clone_activation_fee', '4200', '5400', false, false, 'In: our clone bay. Out: a clone jump. No pair on the entry id.'),
  ('freelance_jobs_reward', '4200', '4200', false, false, 'Freelance job reward.'),
  ('structure_gate_jump', '5600', '5600', false, false, 'Ansiblex toll.'),
  ('jump_clone_installation_fee', '4200', '5400', false, false, 'In: our clone bay. Out: a clone installed.'),
  ('flux_ticket_sale', '5900', '5900', false, false, 'Flux tickets.'),
  ('freelance_jobs_broadcasting_fee', '5900', '5900', false, false, 'Freelance job fee.'),
  ('freelance_jobs_duration_fee', '5900', '5900', false, false, 'Freelance job fee.'),
  ('allignment_based_gate_toll', '5600', '5600', false, false, 'Gate toll (the ESI spelling).'),
  ('agent_mission_reward', '4300', '4300', false, false, 'Mission reward.'),
  ('agent_mission_time_bonus_reward', '4300', '4300', false, false, 'Mission bonus.'),
  ('air_career_program_reward', '4900', '4900', false, false, 'AIR career program.'),
  ('project_discovery_reward', '4900', '4900', false, false, 'Project Discovery.'),
  ('gm_cash_transfer', '4900', '5900', false, false, 'A transfer by a GM.'),
  ('contract_auction_bid_refund', '1400', '1400', false, false, 'Auction bid returned.'),
  ('achievement_milestone_reward', '4900', '4900', false, false, 'Achievement reward.'),
  ('cosmetic_market_skin_sale_broker_fee', '5100', '5100', false, false, 'SKIN market broker fee.'),
  ('repair_bill', '5900', '5900', false, false, 'Repair.'),
  ('cosmetic_market_skin_sale_tax', '5110', '5110', false, false, 'SKIN market sales tax.');
-- @end

-- ── ledger_cash_line ──────────────────────────────────────────────────────
-- Two lines for each journal row with an amount: the cash line (1000 for a
-- character, 1010 for a corporation division) at +amount, and the other line
-- at −amount on the account the ref_type map gives for the sign. Debit is
-- positive: income of 100 ISK is +100 on cash and −100 on revenue. A row with
-- a null amount gives no line (H2 found none).
--
-- No index is added. A read gives a wallet owner and a date window, so that
-- each branch uses character_wallet_journal_registration_id_date_idx or
-- corp_wallet_journal_corp_date_idx. Filter on registration_id or
-- corporation_id, not on wallet_key: wallet_key is an expression.
create view public.ledger_cash_line
with (security_invoker = true)
as
with journal as (
  select
    c.registration_id,
    null::bigint as corporation_id,
    null::smallint as division,
    c.registration_id::text as wallet_key,
    '1000'::text as cash_account,
    c.entry_id,
    c.date,
    c.ref_type,
    c.amount,
    c.first_party_id,
    c.second_party_id,
    c.context_id,
    c.context_id_type
  from public.character_wallet_journal c
  where c.amount is not null
  union all
  select
    null::uuid,
    k.corporation_id,
    k.division,
    k.corporation_id::text || ':' || k.division::text,
    '1010'::text,
    k.entry_id,
    k.date,
    k.ref_type,
    k.amount,
    k.first_party_id,
    k.second_party_id,
    k.context_id,
    k.context_id_type
  from public.corp_wallet_journal k
  where k.amount is not null
)
select
  j.registration_id,
  j.corporation_id,
  j.division,
  j.wallet_key,
  s.side,
  case
    when s.side = 'cash' then j.cash_account
    when j.amount >= 0 then coalesce(t.account_in, '9000')
    else coalesce(t.account_out, '9000')
  end as account_code,
  case when s.side = 'cash' then j.amount else -j.amount end as amount,
  j.entry_id,
  j.date,
  j.ref_type,
  coalesce(t.transfer, false) as transfer,
  coalesce(t.verified, false) as verified,
  j.first_party_id,
  j.second_party_id,
  j.context_id,
  j.context_id_type
from journal j
left join public.ledger_ref_type t on t.ref_type = j.ref_type
cross join (values ('cash'::text), ('other'::text)) as s (side);

grant select on public.ledger_cash_line to authenticated;
grant select on public.ledger_cash_line to service_role;

-- ── ledger_group() ────────────────────────────────────────────────────────
-- The caller's group: one row for each registration of the account
-- (registration_id, character_id), and one for each corporation the account
-- directs (corporation_id). The director proof is the one of
-- src/app/structure/directors.ts: a corp_job_access row for job
-- 'corp-structures', by a registration that is in that corporation today. A
-- corporation the caller is only a member of is not in the group (I-11).
create or replace function public.ledger_group()
returns table (registration_id uuid, character_id bigint, corporation_id bigint)
language sql
stable
security invoker
set search_path = public
as $$
  select r.id, r.character_id, null::bigint
  from public.registration r
  where r.user_id = (select auth.uid())
  union all
  select distinct null::uuid, null::bigint, a.corporation_id
  from public.corp_job_access a
  join public.registration r on r.id = a.registration_id
  where a.job = 'corp-structures'
    and r.user_id = (select auth.uid())
    and r.corporation_id = a.corporation_id;
$$;

revoke execute on function public.ledger_group() from public, anon;
grant execute on function public.ledger_group() to authenticated, service_role;

-- ── ledger_cash_statement() ───────────────────────────────────────────────
-- The P&L of the caller's group, or of one wallet of it, by UTC month, as the
-- JSON document of docs/ledger/stage-2.md "The statement".
--
--   p_from  first day, included;  p_to  last day, not included;  at most 366 days.
--   p_scope 'group'   every wallet of ledger_group(), internal transfers left out
--           'wallet'  the one wallet p_wallet_key (it must be in the group), all rows kept
--
-- Internal: a `transfer` row whose other party (first_party_id or
-- second_party_id, the one that is not the wallet's owner) is a character or a
-- corporation of the group. Unpaired (I-7): an internal row with no row of
-- the opposite amount and the same entry id in another wallet of the group.
-- An industry_job_tax paid to oneself is paired by its hidden credit (stage 1,
-- rule 3), which has no journal row.
--
-- Proven: a month of a wallet is proven when no segment of the wallet starts
-- or ends inside the month (except at the wallet's first and last row), and
-- the newest ledger_check row of the wallet is ok. A month of the scope is
-- proven when each wallet is and no internal transfer is unpaired.
--
-- Reads only the window: the journals through their (owner, date) indexes,
-- the segments and the newest check of each wallet. Nothing sums all history.
create or replace function public.ledger_cash_statement(
  p_from date,
  p_to date,
  p_scope text default 'group',
  p_wallet_key text default null
)
returns json
language plpgsql
stable
security invoker
set search_path = public
-- Measured on the lab (docs/ledger/stage-2.md "Read time"): JIT compiled the
-- plan for 3.4 s of a 4.1 s read; without it the read is well under that.
set jit = off
as $$
declare
  v_regs uuid[];
  v_chars bigint[];
  v_corps bigint[];
  v_parties bigint[];
  v_result json;
begin
  if p_from is null or p_to is null or p_to <= p_from then
    raise exception 'ledger_cash_statement: p_from must be before p_to' using errcode = '22023';
  end if;
  if p_to - p_from > 366 then
    raise exception 'ledger_cash_statement: the window is at most 366 days' using errcode = '22023';
  end if;
  if p_scope is null or p_scope not in ('group', 'wallet') then
    raise exception 'ledger_cash_statement: p_scope is group or wallet' using errcode = '22023';
  end if;
  if (p_scope = 'wallet') <> (p_wallet_key is not null) then
    raise exception 'ledger_cash_statement: p_wallet_key is given with the wallet scope, and only then'
      using errcode = '22023';
  end if;

  select
    coalesce(array_agg(g.registration_id order by g.registration_id) filter (where g.registration_id is not null), '{}'),
    coalesce(array_agg(g.character_id order by g.registration_id) filter (where g.registration_id is not null), '{}'),
    coalesce(array_agg(g.corporation_id) filter (where g.corporation_id is not null), '{}'),
    coalesce(array_agg(coalesce(g.character_id, g.corporation_id)), '{}')
  into v_regs, v_chars, v_corps, v_parties
  from public.ledger_group() g;

  if p_scope = 'wallet' and not (
    p_wallet_key = any (select r::text from unnest(v_regs) r)
    or exists (
      select 1
      from unnest(v_corps) c, generate_series(1, 7) d
      where p_wallet_key = c::text || ':' || d::text
    )
  ) then
    raise exception 'ledger_cash_statement: the wallet is not in your group' using errcode = '42501';
  end if;

  with
  -- The other side of every group row in the window, with what each row
  -- needs to know about itself. Two reads, so that each one names its owner
  -- column and the planner keeps the owner-date index. The owner of a
  -- character wallet is its character (v_chars runs beside v_regs).
  loaded as materialized (
    select x.*,
           x.transfer and x.other_party_id = any (v_parties) as internal,
           to_char(x.date at time zone 'utc', 'YYYY-MM') as month
    from (
      select l.registration_id, l.corporation_id, l.division, l.wallet_key, l.account_code,
             l.amount, l.entry_id, l.date, l.ref_type, l.transfer, l.first_party_id, l.second_party_id,
             case when l.first_party_id = v_chars[array_position(v_regs, l.registration_id)]
                  then l.second_party_id else l.first_party_id end as other_party_id
      from public.ledger_cash_line l
      where l.side = 'other'
        and l.registration_id = any (v_regs)
        and l.date >= p_from and l.date < p_to
      union all
      select l.registration_id, l.corporation_id, l.division, l.wallet_key, l.account_code,
             l.amount, l.entry_id, l.date, l.ref_type, l.transfer, l.first_party_id, l.second_party_id,
             case when l.first_party_id = l.corporation_id
                  then l.second_party_id else l.first_party_id end
      from public.ledger_cash_line l
      where l.side = 'other'
        and l.corporation_id = any (v_corps)
        and l.date >= p_from and l.date < p_to
    ) x
  ),
  -- The other side of each (entry id, amount): an internal row is paired
  -- when a row of the opposite amount and the same entry id is in another
  -- wallet. One hash join, not a probe per row. Only a transfer row can be
  -- the other side of a transfer.
  sides as (
    select l.entry_id, l.amount, min(l.wallet_key) as first_wallet, max(l.wallet_key) as last_wallet
    from loaded l
    where l.transfer
    group by l.entry_id, l.amount
  ),
  -- Every group row is paired first, and the scope is taken after: with the
  -- wallet filter in the same step the planner estimated a few rows and
  -- probed the pairs once per row (86 s on the lab).
  paired as materialized (
    select l.*,
           l.internal and not (
             -- The hidden credit rule of src/ledger/check.ts: an outgoing
             -- industry_job_tax row whose two parties are the same (the other
             -- line of an outgoing row is positive).
             (l.ref_type = 'industry_job_tax' and l.amount > 0 and l.first_party_id = l.second_party_id)
             or coalesce(o.first_wallet <> l.wallet_key or o.last_wallet <> l.wallet_key, false)
           ) as unpaired
    from loaded l
    left join sides o on o.entry_id = l.entry_id and o.amount = -l.amount
  ),
  scoped as materialized (
    select p.* from paired p where p_scope = 'group' or p.wallet_key = p_wallet_key
  ),
  -- The rows that make the P&L: in the group, internal transfers are left out.
  kept as (
    select * from scoped s where p_scope = 'wallet' or not s.internal
  ),
  months as (
    select to_char(m, 'YYYY-MM') as month,
           m::date as month_start,
           (m + interval '1 month')::date as month_end
    from generate_series(date_trunc('month', p_from::timestamp), (p_to - 1)::timestamp, interval '1 month') m
  ),
  -- The wallets of the scope: one wallet, or every group wallet with a row in
  -- the window or a stage 1 check (a division that never had a row is not a
  -- wallet, as in stage 1).
  checks as (
    select distinct on (c.wallet_key) c.wallet_key, c.ok
    from public.ledger_check c
    where c.registration_id = any (v_regs) or c.corporation_id = any (v_corps)
    order by c.wallet_key, c.checked_at desc
  ),
  wallets as (
    select distinct on (w.wallet_key) w.*
    from (
      select s.wallet_key, s.registration_id, s.corporation_id, s.division
      from scoped s
      group by s.wallet_key, s.registration_id, s.corporation_id, s.division
      union all
      select c.wallet_key, k.registration_id, k.corporation_id, k.division
      from checks c
      join lateral (
        select k.registration_id, k.corporation_id, k.division
        from public.ledger_check k
        where k.wallet_key = c.wallet_key
        limit 1
      ) k on true
      where p_scope = 'group' or c.wallet_key = p_wallet_key
      union all
      select p_wallet_key,
             case when p_wallet_key ~ ':' then null else p_wallet_key::uuid end,
             case when p_wallet_key ~ ':' then split_part(p_wallet_key, ':', 1)::bigint end,
             case when p_wallet_key ~ ':' then split_part(p_wallet_key, ':', 2)::smallint end
      where p_scope = 'wallet'
    ) w
    order by w.wallet_key
  ),
  bounds as (
    select s.wallet_key, min(s.first_entry_id) as first_entry_id, max(s.last_entry_id) as last_entry_id
    from public.ledger_wallet_segment s
    where s.wallet_key in (select wallet_key from wallets)
    group by s.wallet_key
  ),
  -- The reasons a month of a wallet is not proven.
  wallet_reasons as (
    select m.month, w.wallet_key, r.reason
    from months m
    cross join wallets w
    left join checks c on c.wallet_key = w.wallet_key
    cross join lateral (
      select 'no_check'::text as reason where c.wallet_key is null
      union all
      select 'check_failed' where c.wallet_key is not null and not c.ok
      union all
      select 'break'
      where exists (
        select 1
        from public.ledger_wallet_segment s
        join bounds b on b.wallet_key = s.wallet_key
        where s.wallet_key = w.wallet_key
          and (
            (s.first_entry_id <> b.first_entry_id
             and s.first_date >= m.month_start and s.first_date < m.month_end)
            or (s.last_entry_id <> b.last_entry_id
                and s.last_date >= m.month_start and s.last_date < m.month_end)
          )
      )
    ) r
  ),
  month_lines as (
    select k.month, k.account_code, sum(k.amount) as amount, count(*) as rows
    from kept k
    group by k.month, k.account_code
  ),
  month_totals as (
    select m.month,
           coalesce(sum(abs(k.amount)), 0) as isk_moved,
           coalesce(sum(abs(k.amount)) filter (where k.account_code = '9000'), 0) as suspense_isk
    from months m
    left join kept k on k.month = m.month
    group by m.month
  ),
  month_internal as (
    select m.month,
           count(s.*) filter (where s.internal) as internal_rows,
           coalesce(sum(abs(s.amount)) filter (where s.internal), 0) as internal_isk,
           count(s.*) filter (where s.unpaired) as unpaired_transfers
    from months m
    left join scoped s on s.month = m.month
    group by m.month
  ),
  month_reasons as (
    select m.month,
           array(
             select distinct x.reason
             from (
               select wr.reason from wallet_reasons wr where wr.month = m.month
               union all
               select 'unpaired_transfer' where i.unpaired_transfers > 0
             ) x
             order by x.reason
           ) as reasons
    from months m
    join month_internal i on i.month = m.month
  )
  select json_build_object(
    'window', json_build_object('from', p_from::text, 'to', p_to::text),
    'scope', p_scope,
    'wallets', coalesce((
      select json_agg(json_build_object(
               'wallet_key', w.wallet_key,
               'kind', case when w.registration_id is not null then 'character' else 'corporation' end,
               'registration_id', w.registration_id,
               'corporation_id', w.corporation_id,
               'division', w.division
             ) order by w.registration_id is null, w.wallet_key)
      from wallets w
    ), '[]'::json),
    'months', coalesce((
      select json_agg(json_build_object(
               'month', m.month,
               'lines', coalesce((
                 select json_agg(json_build_object(
                          'account_code', l.account_code,
                          'amount', l.amount::numeric(20, 2)::text,
                          'rows', l.rows
                        ) order by l.account_code)
                 from month_lines l
                 where l.month = m.month
               ), '[]'::json),
               'isk_moved', t.isk_moved::numeric(20, 2)::text,
               'suspense_isk', t.suspense_isk::numeric(20, 2)::text,
               'internal_rows', i.internal_rows,
               'internal_isk', i.internal_isk::numeric(20, 2)::text,
               'unpaired_transfers', i.unpaired_transfers,
               'proven', cardinality(r.reasons) = 0,
               'not_proven', to_json(r.reasons)
             ) order by m.month)
      from months m
      join month_totals t on t.month = m.month
      join month_internal i on i.month = m.month
      join month_reasons r on r.month = m.month
    ), '[]'::json),
    'suspense', coalesce((
      select json_agg(json_build_object(
               'ref_type', x.ref_type,
               'rows', x.rows,
               'isk_in', x.isk_in::numeric(20, 2)::text,
               'isk_out', x.isk_out::numeric(20, 2)::text
             ) order by x.isk_in + x.isk_out desc, x.ref_type)
      from (
        -- The other line is −amount: a cash inflow is a negative other line.
        select k.ref_type,
               count(*) as rows,
               coalesce(sum(-k.amount) filter (where k.amount < 0), 0) as isk_in,
               coalesce(sum(k.amount) filter (where k.amount > 0), 0) as isk_out
        from kept k
        where k.account_code = '9000'
        group by k.ref_type
      ) x
    ), '[]'::json),
    'unpaired', coalesce((
      select json_agg(json_build_object(
               'date', u.date,
               'wallet_key', u.wallet_key,
               'ref_type', u.ref_type,
               'amount', (-u.amount)::numeric(20, 2)::text,
               'other_party_id', u.other_party_id
             ) order by u.date, u.wallet_key, u.entry_id)
      from (
        select s.* from scoped s where s.unpaired order by s.date, s.wallet_key, s.entry_id limit 100
      ) u
    ), '[]'::json)
  )
  into v_result;

  return v_result;
end;
$$;

revoke execute on function public.ledger_cash_statement(date, date, text, text) from public, anon;
grant execute on function public.ledger_cash_statement(date, date, text, text) to authenticated, service_role;

-- ── Ledger stage 3 (docs/ledger/stage-3.md) ────────────────────────────────
-- Same DDL as migration 20261129054623_ledger_trade_link.sql: the view
-- ledger_trade_link and the function ledger_sales(). No row is stored.

-- ── ledger_trade_link ─────────────────────────────────────────────────────
-- One row for each market trade that /market counts: each personal row of
-- character_wallet_transaction, and each row of corp_wallet_transaction. A
-- character row with is_personal false is a trade the character made for the
-- corporation; the corporation's own row of the same trade is in
-- corp_wallet_transaction, so the view leaves it out (as /market does).
--
-- The link rules (stage 0, H6):
--   sell_context    a sell, and the market_transaction row of the same wallet
--                   whose context_id is the transaction id. The probe reads
--                   the wallet's journal one hour each side of the trade, so
--                   that it uses the (owner, date) index.
--   buy_escrow      a buy, and the market_escrow row of the same wallet that
--                   its journal_ref_id names (a primary key probe).
--   buy_order_fill  a buy with no such row, inside the span of the wallet's
--                   journal: it filled our buy order, whose ISK left the
--                   wallet as escrow when the order was placed.
--   none            all else (a sell with no row; a buy outside the journal).
--
-- agrees (I-8): one journal row, and its amount is ±quantity × unit price
-- within one cent (the one-cent rule of stage 1). Two journal rows: the view
-- takes the lowest entry id, and agrees is false. Null with no journal row.
create view public.ledger_trade_link
with (security_invoker = true)
as
select
  t.registration_id::text as wallet_key,
  'character'::text as scope,
  t.registration_id,
  null::bigint as corporation_id,
  null::smallint as division,
  t.transaction_id,
  case when t.is_buy then 'buy' else 'sell' end as side,
  t.date,
  t.type_id,
  t.quantity,
  t.unit_price,
  t.quantity * t.unit_price as gross,
  t.client_id,
  t.location_id,
  case
    when m.entry_id is not null and t.is_buy then 'buy_escrow'
    when m.entry_id is not null then 'sell_context'
    when t.is_buy and f.covered then 'buy_order_fill'
    else 'none'
  end as link_rule,
  m.entry_id,
  m.amount as journal_amount,
  case
    when m.entry_id is null then null
    else m.matches = 1
         and abs(m.amount - case when t.is_buy then -1 else 1 end * t.quantity * t.unit_price) <= 0.01
  end as agrees
from public.character_wallet_transaction t
left join lateral (
  select x.entry_id, x.amount, count(*) over () as matches
  from (
    select j.entry_id, j.amount
    from public.character_wallet_journal j
    where not t.is_buy
      and j.registration_id = t.registration_id
      and j.date >= t.date - interval '1 hour'
      and j.date <= t.date + interval '1 hour'
      and j.ref_type = 'market_transaction'
      and j.context_id_type = 'market_transaction_id'
      and j.context_id = t.transaction_id
    union all
    select j.entry_id, j.amount
    from public.character_wallet_journal j
    where t.is_buy
      and j.registration_id = t.registration_id
      and j.entry_id = t.journal_ref_id
      and j.ref_type = 'market_escrow'
  ) x
  order by x.entry_id
  limit 1
) m on true
left join lateral (
  select exists (
           select 1 from public.character_wallet_journal j
           where j.registration_id = t.registration_id and j.date <= t.date
         )
         and exists (
           select 1 from public.character_wallet_journal j
           where j.registration_id = t.registration_id and j.date >= t.date
         ) as covered
  where t.is_buy and m.entry_id is null
) f on true
where t.is_personal
union all
select
  t.corporation_id::text || ':' || t.division::text,
  'corporation'::text,
  null::uuid,
  t.corporation_id,
  t.division,
  t.transaction_id,
  case when t.is_buy then 'buy' else 'sell' end,
  t.date,
  t.type_id,
  t.quantity,
  t.unit_price,
  t.quantity * t.unit_price,
  t.client_id,
  t.location_id,
  case
    when m.entry_id is not null and t.is_buy then 'buy_escrow'
    when m.entry_id is not null then 'sell_context'
    when t.is_buy and f.covered then 'buy_order_fill'
    else 'none'
  end,
  m.entry_id,
  m.amount,
  case
    when m.entry_id is null then null
    else m.matches = 1
         and abs(m.amount - case when t.is_buy then -1 else 1 end * t.quantity * t.unit_price) <= 0.01
  end
from public.corp_wallet_transaction t
left join lateral (
  select x.entry_id, x.amount, count(*) over () as matches
  from (
    select j.entry_id, j.amount
    from public.corp_wallet_journal j
    where not t.is_buy
      and j.corporation_id = t.corporation_id
      and j.division = t.division
      and j.date >= t.date - interval '1 hour'
      and j.date <= t.date + interval '1 hour'
      and j.ref_type = 'market_transaction'
      and j.context_id_type = 'market_transaction_id'
      and j.context_id = t.transaction_id
    union all
    select j.entry_id, j.amount
    from public.corp_wallet_journal j
    where t.is_buy
      and j.corporation_id = t.corporation_id
      and j.division = t.division
      and j.entry_id = t.journal_ref_id
      and j.ref_type = 'market_escrow'
  ) x
  order by x.entry_id
  limit 1
) m on true
left join lateral (
  select exists (
           select 1 from public.corp_wallet_journal j
           where j.corporation_id = t.corporation_id and j.division = t.division and j.date <= t.date
         )
         and exists (
           select 1 from public.corp_wallet_journal j
           where j.corporation_id = t.corporation_id and j.division = t.division and j.date >= t.date
         ) as covered
  where t.is_buy and m.entry_id is null
) f on true;

grant select on public.ledger_trade_link to authenticated;
grant select on public.ledger_trade_link to service_role;

-- ── ledger_sales() ────────────────────────────────────────────────────────
-- The market trades of the caller's group, or of one wallet of it, in a
-- window, with the fees of each trade, as the JSON document of
-- docs/ledger/stage-3.md "The trades". The arguments and their limits are
-- those of ledger_cash_statement().
--
-- Sales tax, rule T1: a transaction_tax row belongs to the sells of the same
-- wallet in the same second. One sell and one row: `exact`. As many rows as
-- sells: pair them by size (the largest tax with the largest gross); `exact`
-- when every pair has the same rate within 0.01 percentage point. Else
-- `shared`: the second's tax divided over its sells by gross. No row: 0 and
-- `none`. A buy pays no sales tax.
--
-- Broker fee, rule B1: the fee rows posted when an order was placed or
-- changed, divided over the order's trades by quantity (below, and
-- docs/ledger/stage-3.md "Broker fee"). An estimate: `order`, or 0 and `none`.
--
-- `unallocated` is the window's Sales tax (5110) and Broker fees (5100) lines
-- of the cash ledger, less the fees the window's trades take, so that the
-- totals agree with ledger_cash_statement(). A trade takes the broker fee of
-- its order also when the order was placed before the window, so in a short
-- window unallocated.broker_fee can be below zero.
create or replace function public.ledger_sales(
  p_from date,
  p_to date,
  p_scope text default 'group',
  p_wallet_key text default null
)
returns json
language plpgsql
stable
security invoker
set search_path = public
-- Measured on the lab (docs/ledger/stage-3.md "Lab result"). The CTEs over
-- the view are estimated at one row, so the planner chose nested loops for
-- the pair joins: 1.2 s for 90 days. With nested loops off (the view's
-- lateral probes still run as they must) the read is 0.2 s. JIT off as in
-- ledger_cash_statement().
set jit = off
set enable_nestloop = off
as $$
declare
  v_regs uuid[];
  v_corps bigint[];
  v_result json;
begin
  if p_from is null or p_to is null or p_to <= p_from then
    raise exception 'ledger_sales: p_from must be before p_to' using errcode = '22023';
  end if;
  if p_to - p_from > 366 then
    raise exception 'ledger_sales: the window is at most 366 days' using errcode = '22023';
  end if;
  if p_scope is null or p_scope not in ('group', 'wallet') then
    raise exception 'ledger_sales: p_scope is group or wallet' using errcode = '22023';
  end if;
  if (p_scope = 'wallet') <> (p_wallet_key is not null) then
    raise exception 'ledger_sales: p_wallet_key is given with the wallet scope, and only then'
      using errcode = '22023';
  end if;

  select
    coalesce(array_agg(g.registration_id) filter (where g.registration_id is not null), '{}'),
    coalesce(array_agg(g.corporation_id) filter (where g.corporation_id is not null), '{}')
  into v_regs, v_corps
  from public.ledger_group() g;

  if p_scope = 'wallet' and not (
    p_wallet_key = any (select r::text from unnest(v_regs) r)
    or exists (
      select 1
      from unnest(v_corps) c, generate_series(1, 7) d
      where p_wallet_key = c::text || ':' || d::text
    )
  ) then
    raise exception 'ledger_sales: the wallet is not in your group' using errcode = '42501';
  end if;

  with
  -- The trades of the window. Two reads, so that each names its owner column
  -- and keeps the transaction table's (registration_id, date) index.
  trades as materialized (
    select l.*
    from (
      select l.* from public.ledger_trade_link l
      where l.registration_id = any (v_regs) and l.date >= p_from and l.date < p_to
      union all
      select l.* from public.ledger_trade_link l
      where l.corporation_id = any (v_corps) and l.date >= p_from and l.date < p_to
    ) l
    where p_scope = 'group' or l.wallet_key = p_wallet_key
  ),
  -- The sales tax rows of the window (cash lines: the amount is the journal's).
  fees as materialized (
    select f.*
    from (
      select l.wallet_key, l.registration_id, l.corporation_id, l.entry_id, l.date, l.ref_type,
             -l.amount as fee
      from public.ledger_cash_line l
      where l.side = 'cash'
        and l.ref_type = 'transaction_tax'
        and l.registration_id = any (v_regs)
        and l.date >= p_from and l.date < p_to
      union all
      select l.wallet_key, l.registration_id, l.corporation_id, l.entry_id, l.date, l.ref_type,
             -l.amount
      from public.ledger_cash_line l
      where l.side = 'cash'
        and l.ref_type = 'transaction_tax'
        and l.corporation_id = any (v_corps)
        and l.date >= p_from and l.date < p_to
    ) f
    where p_scope = 'group' or f.wallet_key = p_wallet_key
  ),
  -- The window's two fee lines of the cash ledger (debit positive).
  fee_lines as (
    select
      coalesce(sum(x.amount) filter (where x.account_code = '5110'), 0) as sales_tax,
      coalesce(sum(x.amount) filter (where x.account_code = '5100'), 0) as broker_fee
    from (
      select l.wallet_key, l.account_code, l.amount
      from public.ledger_cash_line l
      where l.side = 'other' and l.account_code in ('5100', '5110')
        and l.registration_id = any (v_regs)
        and l.date >= p_from and l.date < p_to
      union all
      select l.wallet_key, l.account_code, l.amount
      from public.ledger_cash_line l
      where l.side = 'other' and l.account_code in ('5100', '5110')
        and l.corporation_id = any (v_corps)
        and l.date >= p_from and l.date < p_to
    ) x
    where p_scope = 'group' or x.wallet_key = p_wallet_key
  ),
  -- ── T1: sales tax ──
  sells as (
    select t.wallet_key, t.date, t.transaction_id, t.gross,
           row_number() over (partition by t.wallet_key, t.date order by t.gross desc, t.transaction_id) as rank,
           count(*) over (partition by t.wallet_key, t.date) as sells_in_second,
           sum(t.gross) over (partition by t.wallet_key, t.date) as gross_in_second
    from trades t
    where t.side = 'sell'
  ),
  taxes as (
    select f.wallet_key, f.date, f.fee as tax,
           row_number() over (partition by f.wallet_key, f.date order by f.fee desc, f.entry_id) as rank,
           count(*) over (partition by f.wallet_key, f.date) as taxes_in_second,
           sum(f.fee) over (partition by f.wallet_key, f.date) as tax_in_second
    from fees f
    where f.ref_type = 'transaction_tax'
  ),
  -- Each sell with the tax row of its rank in its second. The tax row of
  -- rank 1 carries the second's count and sum, so one window pass over the
  -- pairs knows each second.
  tax_pairs as (
    select s.*, x.tax,
           max(x.taxes_in_second) over w as taxes_in_second,
           max(x.tax_in_second) over w as tax_in_second,
           count(x.tax) over w as pairs_in_second,
           max(x.tax / nullif(s.gross, 0)) over w - min(x.tax / nullif(s.gross, 0)) over w as rate_spread
    from sells s
    left join taxes x
      on x.wallet_key = s.wallet_key and x.date = s.date and x.rank = s.rank
    window w as (partition by s.wallet_key, s.date)
  ),
  sell_tax as (
    select p.transaction_id, p.wallet_key,
           case
             when p.tax_in_second is null then 0
             when p.taxes_in_second = p.sells_in_second and p.pairs_in_second = p.sells_in_second
                  and p.rate_spread <= 0.0001 then p.tax
             else round(p.tax_in_second * p.gross / nullif(p.gross_in_second, 0), 2)
           end as sales_tax,
           case
             when p.tax_in_second is null then 'none'
             when p.taxes_in_second = p.sells_in_second and p.pairs_in_second = p.sells_in_second
                  and p.rate_spread <= 0.0001 then 'exact'
             else 'shared'
           end as tax_basis
    from tax_pairs p
  ),
  -- ── B1: broker fee ──
  -- The fee of a trade must not depend on the window: an order placed before
  -- the window still has trades in it. An order lives at most 90 days, so B1
  -- reads its fee rows and its trades 90 days each side of the window.
  --
  -- Step 1, fee to order: the order version of the same owner whose issued
  -- time is the fee row's second. A character pays the fee of its own
  -- order; a corporation division pays the fee of an order a member placed
  -- for the corporation (is_corporation). Several versions in one second
  -- share the fee equally. The fee rows are brokers_fee and
  -- market_provider_tax (the structure owner's share of the broker fee,
  -- posted with it), the two ref_types of the Broker fees line.
  order_versions as materialized (
    select distinct o.order_id, o.issued, o.is_buy, o.type_id, o.location_id, o.price,
           o.is_corporation,
           case when o.is_corporation then null else o.registration_id end as owner_registration_id,
           case when o.is_corporation then r.corporation_id end as owner_corporation_id,
           o.valid_until, o.is_current
    from public.character_order_over_time o
    join public.registration r on r.id = o.registration_id
    where o.registration_id = any (
            select r2.id from public.registration r2
            where r2.id = any (v_regs) or r2.corporation_id = any (v_corps)
          )
      and o.issued >= p_from - 90 and o.issued < p_to + 90
      and (not o.is_corporation or r.corporation_id = any (v_corps))
  ),
  issued_versions as (
    select distinct v.order_id, v.issued, v.owner_registration_id, v.owner_corporation_id
    from order_versions v
  ),
  broker_rows as materialized (
    select l.registration_id, l.corporation_id, l.wallet_key, l.entry_id, l.date, -l.amount as fee
    from public.ledger_cash_line l
    where l.side = 'cash'
      and l.ref_type in ('brokers_fee', 'market_provider_tax')
      and l.registration_id = any (v_regs)
      and l.date >= p_from - 90 and l.date < p_to + 90
    union all
    select l.registration_id, l.corporation_id, l.wallet_key, l.entry_id, l.date, -l.amount
    from public.ledger_cash_line l
    where l.side = 'cash'
      and l.ref_type in ('brokers_fee', 'market_provider_tax')
      and l.corporation_id = any (v_corps)
      and l.date >= p_from - 90 and l.date < p_to + 90
  ),
  fee_to_order as (
    select b.entry_id, b.wallet_key, b.fee, v.order_id,
           count(*) over (partition by b.wallet_key, b.entry_id) as orders_in_second
    from broker_rows b
    join issued_versions v
      on v.issued = b.date
     and (
       (b.registration_id is not null and v.owner_registration_id = b.registration_id)
       or (b.corporation_id is not null and v.owner_corporation_id = b.corporation_id)
     )
  ),
  order_fees as (
    select x.order_id, sum(x.fee / x.orders_in_second) as fee
    from fee_to_order x
    group by x.order_id
  ),
  -- Step 2, order to trades: the trades of the owner with the order's type,
  -- place and side, at one of the order's prices, from its first issued
  -- time to a day after it was last seen. The fees of the order are divided
  -- over these trades by quantity. A trade that two orders take shares in
  -- both. The trades are read from the transaction tables (the rows the view
  -- has), 90 days each side of the window.
  order_span as (
    select v.order_id, min(v.issued) as first_issued, bool_or(v.is_current) as open,
           max(v.valid_until) as last_seen,
           bool_or(v.is_buy) as is_buy, min(v.type_id) as type_id, min(v.location_id) as location_id,
           min(v.owner_registration_id::text)::uuid as owner_registration_id,
           min(v.owner_corporation_id) as owner_corporation_id,
           array_agg(distinct v.price) as prices
    from order_versions v
    where v.order_id in (select order_id from order_fees)
    group by v.order_id
  ),
  near_trades as materialized (
    select t.registration_id::text as wallet_key, t.registration_id, null::bigint as corporation_id,
           t.transaction_id, t.date, t.type_id, t.location_id, t.is_buy, t.unit_price, t.quantity
    from public.character_wallet_transaction t
    where t.registration_id = any (v_regs) and t.is_personal
      and t.date >= p_from - 90 and t.date < p_to + 90
    union all
    select t.corporation_id::text || ':' || t.division::text, null::uuid, t.corporation_id,
           t.transaction_id, t.date, t.type_id, t.location_id, t.is_buy, t.unit_price, t.quantity
    from public.corp_wallet_transaction t
    where t.corporation_id = any (v_corps)
      and t.date >= p_from - 90 and t.date < p_to + 90
  ),
  order_trades as (
    select o.order_id, t.transaction_id, t.wallet_key, t.quantity
    from order_span o
    join near_trades t
      on t.type_id = o.type_id
     and t.location_id = o.location_id
     and t.is_buy = o.is_buy
     and t.unit_price = any (o.prices)
     and t.date >= o.first_issued
     and (o.open or t.date <= o.last_seen + interval '1 day')
     and (
       (o.owner_registration_id is not null and t.registration_id = o.owner_registration_id)
       or (o.owner_corporation_id is not null and t.corporation_id = o.owner_corporation_id)
     )
  ),
  order_quantity as (
    select x.order_id, sum(x.quantity) as quantity from order_trades x group by x.order_id
  ),
  trade_fee as (
    select x.transaction_id, x.wallet_key,
           round(sum(f.fee * x.quantity / q.quantity), 2) as broker_fee
    from order_trades x
    join order_fees f on f.order_id = x.order_id
    join order_quantity q on q.order_id = x.order_id
    group by x.transaction_id, x.wallet_key
  ),
  -- ── each trade with its fees ──
  rows as materialized (
    select t.*,
           coalesce(st.sales_tax, 0) as sales_tax,
           coalesce(st.tax_basis, 'none') as tax_basis,
           coalesce(tf.broker_fee, 0) as broker_fee,
           case when tf.transaction_id is null then 'none' else 'order' end as fee_basis
    from trades t
    left join sell_tax st on st.transaction_id = t.transaction_id and st.wallet_key = t.wallet_key
    left join trade_fee tf on tf.transaction_id = t.transaction_id and tf.wallet_key = t.wallet_key
  ),
  totals as (
    select
      count(*) as trades,
      count(*) filter (where r.link_rule in ('sell_context', 'buy_escrow')) as linked,
      count(*) filter (where r.link_rule = 'buy_order_fill') as no_journal_row,
      count(*) filter (where r.link_rule = 'none') as unlinked,
      count(*) filter (where r.agrees = false) as disagree,
      coalesce(sum(r.gross) filter (where r.side = 'sell'), 0) as gross_sold,
      coalesce(sum(r.gross) filter (where r.side = 'buy'), 0) as gross_bought,
      coalesce(sum(r.sales_tax), 0) as sales_tax,
      coalesce(sum(r.broker_fee), 0) as broker_fee,
      coalesce(sum(r.gross - r.sales_tax - r.broker_fee) filter (where r.side = 'sell'), 0) as net_sold
    from rows r
  )
  select json_build_object(
    'window', json_build_object('from', p_from::text, 'to', p_to::text),
    'scope', p_scope,
    'truncated', (select trades > 20000 from totals),
    'trades', coalesce((
      select json_agg(json_build_object(
               'wallet_key', r.wallet_key,
               'transaction_id', r.transaction_id,
               'side', r.side,
               'date', r.date,
               'type_id', r.type_id,
               'quantity', r.quantity,
               'unit_price', r.unit_price,
               'gross', r.gross,
               'client_id', r.client_id,
               'location_id', r.location_id,
               'link_rule', r.link_rule,
               'agrees', r.agrees,
               'sales_tax', r.sales_tax,
               'tax_basis', r.tax_basis,
               'broker_fee', r.broker_fee,
               'fee_basis', r.fee_basis,
               'net', case when r.side = 'sell' then r.gross - r.sales_tax - r.broker_fee
                           else r.gross + r.broker_fee end
             ) order by r.date desc, r.transaction_id desc)
      from (select * from rows order by date desc, transaction_id desc limit 20000) r
    ), '[]'::json),
    'totals', (
      select json_build_object(
        'trades', t.trades, 'linked', t.linked, 'no_journal_row', t.no_journal_row,
        'unlinked', t.unlinked, 'disagree', t.disagree,
        'gross_sold', t.gross_sold, 'gross_bought', t.gross_bought,
        'sales_tax', t.sales_tax, 'broker_fee', t.broker_fee, 'net_sold', t.net_sold
      )
      from totals t
    ),
    'unallocated', (
      select json_build_object(
        'sales_tax', l.sales_tax - t.sales_tax,
        'broker_fee', l.broker_fee - t.broker_fee
      )
      from fee_lines l, totals t
    )
  )
  into v_result;

  return v_result;
end;
$$;

revoke execute on function public.ledger_sales(date, date, text, text) from public, anon;
grant execute on function public.ledger_sales(date, date, text, text) to authenticated, service_role;

-- ── The /asset jobs term (migration 20261130080258) ─────────────────
-- At the end because asset_value_jobs() is a SQL function, whose body is
-- checked at creation against universe_structure and user_settings.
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

-- ── Ledger stage 5 (docs/ledger/stage-5.md) ────────────────────────────────
-- Same DDL as migration 20261201184116_ledger_run.sql: the stored runs
-- (ledger_run, ledger_entry, ledger_line), the balance trigger (I-4), the
-- run status rules and ledger_run_activate() (I-10), ledger_run_check(), and
-- the view ledger_books. Rollback: docs/ledger/rollback-stage-5.sql.

-- ── ledger_run ────────────────────────────────────────────────────────────
-- status:
--   building  the job writes the entries and lines; nobody reads it as books
--   checked   ledger_run_check() passed; it can become active
--   active    the books of the group for this kind (one at a time)
--   retired   was active; it can become active again ("go back")
-- user_id is the group: the account whose ledger_group() the build read.
-- source_marks: the newest source ids and times the build read.
-- checksum: sha256 of the canonical lines (src/ledger/build.ts canonicalLine;
-- ledger_run_checksum() below gives the same text).
create table public.ledger_run (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('receivable')),
  params jsonb not null default '{}'::jsonb,
  rule_version integer not null,
  source_marks jsonb not null default '{}'::jsonb,
  entry_count integer not null default 0,
  line_count integer not null default 0,
  checksum text,
  checks jsonb not null default '{}'::jsonb,
  checks_ok boolean not null default false,
  status text not null default 'building'
    check (status in ('building', 'checked', 'active', 'retired')),
  created_at timestamptz not null default now(),
  checked_at timestamptz,
  activated_at timestamptz,
  retired_at timestamptz
);
-- I-10: a reader sees one run. One active run for each group and kind.
create unique index ledger_run_one_active_idx
  on public.ledger_run (user_id, kind) where status = 'active';
create index ledger_run_user_id_idx on public.ledger_run (user_id, kind, created_at desc);

alter table public.ledger_run enable row level security;
create policy "Groups read their own runs"
  on public.ledger_run
  for select
  to authenticated
  using (user_id = (select auth.uid()));

grant select on public.ledger_run to authenticated;
grant select, insert, update, delete on public.ledger_run to service_role;

-- ── ledger_entry ──────────────────────────────────────────────────────────
-- source_kind and source_id name the event: 'contract' and the contract id,
-- 'journal' and '<wallet>:<entry id>', 'write_off' and the contract id.
-- memo is a code (src/ledger/receivable.ts MEMO), not free text.
create table public.ledger_entry (
  run_id bigint not null references public.ledger_run (id) on delete cascade,
  entry_id integer not null check (entry_id > 0),
  event_at timestamptz not null,
  source_kind text not null,
  source_id text not null,
  estimated boolean not null default false,
  memo text not null,
  primary key (run_id, entry_id)
);
-- ledger_books reads the active run by a date window.
create index ledger_entry_run_event_at_idx on public.ledger_entry (run_id, event_at);

alter table public.ledger_entry enable row level security;
create policy "Groups read the entries of their own runs"
  on public.ledger_entry
  for select
  to authenticated
  using (run_id in (select r.id from public.ledger_run r where r.user_id = (select auth.uid())));

grant select on public.ledger_entry to authenticated;
grant select, insert, delete on public.ledger_entry to service_role;

-- ── ledger_line ───────────────────────────────────────────────────────────
-- Debit is positive, as in ledger_cash_line. The entity is a registration
-- (registration_id) or a corporation (corporation_id) of the group; it is
-- not a foreign key, so that a lost registration cannot change a run.
create table public.ledger_line (
  run_id bigint not null,
  entry_id integer not null,
  line_no smallint not null check (line_no > 0),
  account_code text not null references public.ledger_account (code),
  amount_cents bigint not null,
  registration_id uuid,
  corporation_id bigint,
  counterparty_id bigint,
  type_id bigint,
  units bigint,
  primary key (run_id, entry_id, line_no),
  foreign key (run_id, entry_id) references public.ledger_entry (run_id, entry_id) on delete cascade,
  check (num_nonnulls(registration_id, corporation_id) <= 1)
);

alter table public.ledger_line enable row level security;
create policy "Groups read the lines of their own runs"
  on public.ledger_line
  for select
  to authenticated
  using (run_id in (select r.id from public.ledger_run r where r.user_id = (select auth.uid())));

grant select on public.ledger_line to authenticated;
grant select, insert, delete on public.ledger_line to service_role;

-- ── I-4: each entry sums to zero ──────────────────────────────────────────
-- A deferred constraint trigger: checked at commit, so the lines of one
-- entry can go in with several statements of one transaction. A line whose
-- entry is gone (a run deleted with its cascade) sums to zero.
create or replace function public.ledger_line_balance()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  k_run bigint := case when tg_op = 'DELETE' then old.run_id else new.run_id end;
  k_entry integer := case when tg_op = 'DELETE' then old.entry_id else new.entry_id end;
  total numeric;
begin
  select sum(l.amount_cents) into total
  from public.ledger_line l
  where l.run_id = k_run and l.entry_id = k_entry;
  if coalesce(total, 0) <> 0 then
    raise exception 'ledger entry % of run % does not balance: % cents', k_entry, k_run, total
      using errcode = '23514';
  end if;
  return null;
end
$$;

create constraint trigger ledger_line_balanced
  after insert or update or delete on public.ledger_line
  deferrable initially deferred
  for each row execute function public.ledger_line_balance();

-- ── A run is written only while it is building ────────────────────────────
-- Statement triggers with the new rows: an insert into a run that is not
-- `building` is refused. Entries and lines have no update grant.
create or replace function public.ledger_run_is_building()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if exists (
    select 1 from new_rows n join public.ledger_run r on r.id = n.run_id where r.status <> 'building'
  ) then
    raise exception 'a ledger run is written only while its status is building' using errcode = '55000';
  end if;
  return null;
end
$$;

create trigger ledger_entry_building
  after insert on public.ledger_entry
  referencing new table as new_rows
  for each statement execute function public.ledger_run_is_building();

create trigger ledger_line_building
  after insert on public.ledger_line
  referencing new table as new_rows
  for each statement execute function public.ledger_run_is_building();

-- ── I-10: the status rules of a run ───────────────────────────────────────
-- building → checked   only with checks_ok
-- checked  → active    only with checks_ok
-- retired  → active    only with checks_ok (go back)
-- active   → retired
-- Once a run leaves `building`, its group, kind, parameters, counts,
-- checksum and checks do not change. An active run cannot be deleted.
create or replace function public.ledger_run_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    if old.status = 'active' then
      raise exception 'ledger run % is active; activate another run before it is deleted', old.id
        using errcode = '55000';
    end if;
    return old;
  end if;

  if old.status <> 'building' and (
       new.user_id is distinct from old.user_id or new.kind is distinct from old.kind
    or new.params is distinct from old.params or new.rule_version is distinct from old.rule_version
    or new.source_marks is distinct from old.source_marks or new.entry_count is distinct from old.entry_count
    or new.line_count is distinct from old.line_count or new.checksum is distinct from old.checksum
    or new.checks is distinct from old.checks or new.checks_ok is distinct from old.checks_ok) then
    raise exception 'ledger run % is %; only its status can change', old.id, old.status using errcode = '55000';
  end if;

  if new.status is distinct from old.status and not (
       (old.status = 'building' and new.status = 'checked' and new.checks_ok)
    or (old.status in ('checked', 'retired') and new.status = 'active' and new.checks_ok)
    or (old.status = 'active' and new.status = 'retired')) then
    raise exception 'ledger run %: % → % is not permitted (checks_ok %)', old.id, old.status, new.status, new.checks_ok
      using errcode = '55000';
  end if;
  return new;
end
$$;

create trigger ledger_run_guard
  before update or delete on public.ledger_run
  for each row execute function public.ledger_run_guard();

-- ── ledger_run_checksum() ─────────────────────────────────────────────────
-- sha256 of the canonical lines of a run, one line of text for each
-- ledger_line, in entry and line order. The text is the one of
-- src/ledger/build.ts canonicalLine: the fields joined by '|', a null as
-- the empty string, the event time in epoch milliseconds, a boolean as 1 or 0.
create or replace function public.ledger_run_checksum(p_run_id bigint)
returns text
language sql
stable
set search_path = public
as $$
  select encode(sha256(convert_to(coalesce(string_agg(
           concat_ws('|',
             e.entry_id,
             round(extract(epoch from e.event_at) * 1000)::bigint,
             e.source_kind,
             e.source_id,
             case when e.estimated then 1 else 0 end,
             e.memo,
             l.line_no,
             l.account_code,
             l.amount_cents,
             coalesce(l.registration_id::text, ''),
             coalesce(l.corporation_id::text, ''),
             coalesce(l.counterparty_id::text, ''),
             coalesce(l.type_id::text, ''),
             coalesce(l.units::text, '')),
           E'\n' order by l.entry_id, l.line_no), ''), 'UTF8')), 'hex')
  from public.ledger_line l
  join public.ledger_entry e on e.run_id = l.run_id and e.entry_id = l.entry_id
  where l.run_id = p_run_id;
$$;

revoke execute on function public.ledger_run_checksum(bigint) from public, anon;
grant execute on function public.ledger_run_checksum(bigint) to authenticated, service_role;

-- ── ledger_run_check() ────────────────────────────────────────────────────
-- The checks of a run that is `building`, in the database. All pass: the
-- status becomes `checked`. One fails: the run stays `building` with the
-- results in `checks`, and cannot become active.
--   counts      the stored entries and lines equal the counts the job wrote
--   balanced    each entry sums to zero (I-4; the trigger already refuses)
--   lines       each entry has at least two lines
--   equation    all lines of the run sum to zero (I-12 for the run)
--   checksum    the stored lines give the checksum the job computed (I-6)
--   deposit     no counterparty has a debit 2200 balance (more taken than paid)
create or replace function public.ledger_run_check(p_run_id bigint)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  r public.ledger_run;
  n_entries bigint;
  n_lines bigint;
  n_unbalanced bigint;
  n_short bigint;
  total numeric;
  stored_checksum text;
  n_over bigint;
  result jsonb;
  ok boolean;
begin
  select * into r from public.ledger_run where id = p_run_id for update;
  if not found then
    raise exception 'no ledger run %', p_run_id using errcode = 'P0002';
  end if;
  if r.status <> 'building' then
    raise exception 'ledger run % is %, not building', p_run_id, r.status using errcode = '55000';
  end if;

  select count(*) into n_entries from public.ledger_entry where run_id = p_run_id;
  select count(*), coalesce(sum(amount_cents), 0) into n_lines, total from public.ledger_line where run_id = p_run_id;
  select count(*) filter (where s <> 0), count(*) filter (where c < 2) into n_unbalanced, n_short
  from (
    select e.entry_id, coalesce(sum(l.amount_cents), 0) as s, count(l.line_no) as c
    from public.ledger_entry e
    left join public.ledger_line l on l.run_id = e.run_id and l.entry_id = e.entry_id
    where e.run_id = p_run_id
    group by e.entry_id
  ) x;
  stored_checksum := public.ledger_run_checksum(p_run_id);
  select count(*) into n_over from (
    select l.counterparty_id
    from public.ledger_line l
    where l.run_id = p_run_id and l.account_code = '2200'
    group by l.counterparty_id
    having sum(l.amount_cents) > 0
  ) x;

  result := jsonb_build_object(
    'counts', jsonb_build_object('ok', n_entries = r.entry_count and n_lines = r.line_count,
                                 'entries', n_entries, 'lines', n_lines),
    'balanced', jsonb_build_object('ok', n_unbalanced = 0, 'unbalanced', n_unbalanced),
    'lines', jsonb_build_object('ok', n_short = 0, 'short', n_short),
    'equation', jsonb_build_object('ok', total = 0, 'sum_cents', total),
    'checksum', jsonb_build_object('ok', stored_checksum = r.checksum, 'stored', stored_checksum),
    'deposit', jsonb_build_object('ok', n_over = 0, 'overdrawn_counterparties', n_over));
  ok := (select bool_and((v->>'ok')::boolean) from jsonb_each(result) as t (k, v));

  update public.ledger_run
     set checks = result,
         checks_ok = ok,
         status = case when ok then 'checked' else status end,
         checked_at = now()
   where id = p_run_id;
  return result || jsonb_build_object('ok', ok);
end
$$;

revoke execute on function public.ledger_run_check(bigint) from public, anon, authenticated;
grant execute on function public.ledger_run_check(bigint) to service_role;

-- ── ledger_run_activate() ─────────────────────────────────────────────────
-- I-10: makes one run the active run of its group and kind, and retires the
-- run that was active, in one transaction. The run must have passed its
-- checks: `checked`, or `retired` (it was active before: this is "go
-- back"). A reader in another transaction sees the old run or the new run,
-- never both and never none. Service role only.
create or replace function public.ledger_run_activate(p_run_id bigint)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  r public.ledger_run;
  previous bigint;
begin
  select * into r from public.ledger_run where id = p_run_id for update;
  if not found then
    raise exception 'no ledger run %', p_run_id using errcode = 'P0002';
  end if;
  if r.status = 'active' then
    return jsonb_build_object('active', r.id, 'retired', null);
  end if;
  if r.status not in ('checked', 'retired') or not r.checks_ok then
    raise exception 'ledger run % is % (checks_ok %); only a checked run can become active',
      p_run_id, r.status, r.checks_ok using errcode = '55000';
  end if;

  -- The retire goes first: the unique index allows one active run.
  update public.ledger_run
     set status = 'retired', retired_at = now()
   where user_id = r.user_id and kind = r.kind and status = 'active'
  returning id into previous;
  update public.ledger_run
     set status = 'active', activated_at = now(), retired_at = null
   where id = p_run_id;
  return jsonb_build_object('active', p_run_id, 'retired', previous);
end
$$;

revoke execute on function public.ledger_run_activate(bigint) from public, anon, authenticated;
grant execute on function public.ledger_run_activate(bigint) to service_role;

-- ── ledger_books ──────────────────────────────────────────────────────────
-- The full books: the cash lines of stage 2 (source 'cash'), and the lines
-- of each active run the caller can read (source 'run'). Amounts in ISK,
-- debit positive. Security invoker: the journals' policies decide the cash
-- lines, and the run policies decide the run lines.
--
-- A read gives a date window. The cash branch then uses the journals'
-- (owner, date) indexes, as ledger_cash_line does; the run branch uses
-- ledger_entry_run_event_at_idx.
create view public.ledger_books
with (security_invoker = true)
as
select
  'cash'::text as source,
  null::bigint as run_id,
  c.registration_id,
  c.corporation_id,
  c.division,
  c.account_code,
  c.amount,
  c.date,
  c.ref_type as kind,
  c.entry_id::text as source_id,
  false as estimated,
  c.first_party_id,
  c.second_party_id,
  null::bigint as counterparty_id,
  null::bigint as type_id,
  null::bigint as units
from public.ledger_cash_line c
union all
select
  'run'::text,
  l.run_id,
  l.registration_id,
  l.corporation_id,
  null::smallint,
  l.account_code,
  (l.amount_cents::numeric / 100)::numeric(20, 2),
  e.event_at,
  e.memo,
  e.source_kind || ':' || e.source_id,
  e.estimated,
  null::bigint,
  null::bigint,
  l.counterparty_id,
  l.type_id,
  l.units
from public.ledger_line l
join public.ledger_entry e on e.run_id = l.run_id and e.entry_id = l.entry_id
join public.ledger_run r on r.id = l.run_id
where r.status = 'active';

grant select on public.ledger_books to authenticated;
grant select on public.ledger_books to service_role;

-- ── private_doc ───────────────────────────────────────────────────────────
-- Texts this deployment serves that must not live in the public repository:
-- one row per named document. The first is `goon-voice`, the members' full
-- goon voice, which MCP `get_goon_voice` serves to a member of Goonswarm
-- Federation in place of the public docs/goon-voice-SKILL.md.
--
-- The text never comes through a migration (the repository is public). It is
-- loaded by `pnpm run private-doc -- <name> <file>` on the owner's machine.
--
-- PRIVATE. RLS is on with no policy, and anon/authenticated hold no grant, so
-- the only reader is the service role, which the MCP tool uses only after it
-- checked the caller's alliance.
create table public.private_doc (
  name       text primary key check (name ~ '^[a-z0-9][a-z0-9-]*$'),
  body       text not null,
  updated_at timestamptz not null default now()
);

alter table public.private_doc enable row level security;
revoke all on public.private_doc from public, anon, authenticated;
grant select, insert, update, delete on public.private_doc to service_role;

-- ── Posting Wrapped ───────────────────────────────────────────────────────
-- /2026wrapped and /2026wrapped/<slug> (docs/posting-wrapped.md): one page of
-- forum statistics per member of the Goonfleet forum, measured from the
-- owner's local archive of that forum by `pnpm run wrapped-export` and loaded
-- by `pnpm run wrapped-import`. MEMBERS-ONLY CONTENT.
--
-- Three tables:
--   wrapped_poster  one row per (year, poster): the page, as two documents.
--   wrapped_index   one row per year: the board-wide page.
--   wrapped_share   the audience a poster opened their own page to.
--
-- wrapped_poster and wrapped_index are service-role only, like goonwiki_page:
-- RLS is on with no policy, and anon/authenticated hold no grant. The pages
-- read them through the service role only after src/app/2026wrapped/access.ts
-- said who the viewer is. Nothing else may read them.
create table public.wrapped_poster (
  year            int    not null check (year between 2006 and 2100),
  -- The page's address: the poster's name in lower case with everything that
  -- is not a letter or digit turned to `-`; a colliding slug carries the
  -- member number.
  slug            text   not null check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  -- The forum's member number (the archive's author.id). WHO OWNS THE PAGE:
  -- the account whose gice_account.gice_id is this number. Never 0, which is
  -- the archive's catch-all for guests and deleted members.
  forum_member_id bigint not null check (forum_member_id > 0),
  name            text   not null,
  place           int    not null,
  posts           int    not null,
  -- What anyone the owner shared the page with may see.
  doc             jsonb  not null,
  -- For the owner alone: the names of the members they talk with, and the
  -- SKILL.md that carries their verbatim example posts. A page opened through
  -- a share never selects this column.
  owner_doc       jsonb  not null,
  updated_at      timestamptz not null default now(),
  primary key (year, slug),
  unique (year, forum_member_id)
);

alter table public.wrapped_poster enable row level security;
revoke all on public.wrapped_poster from public, anon, authenticated;
grant select, insert, update, delete on public.wrapped_poster to service_role;

create table public.wrapped_index (
  year       int primary key check (year between 2006 and 2100),
  doc        jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.wrapped_index enable row level security;
revoke all on public.wrapped_index from public, anon, authenticated;
grant select, insert, update, delete on public.wrapped_index to service_role;

-- ── wrapped_share ─────────────────────────────────────────────────────────
-- The audience for one account's own Posting Wrapped page of one year. The
-- standard Revision 3 audience row (corporation_ids / alliance_ids / secret;
-- fully public = the row that names no one), user_id-keyed like `corpse_share`
-- and `bpo_share`, plus the year.
--
-- The row names an ACCOUNT, not a page: which page it opens is decided when
-- the page is read, by following the page's forum_member_id to the account
-- that holds that GICE number (gice_account). So a share can only ever open
-- the sharer's own page, and an account with no GICE link shares nothing,
-- whatever row it writes.
--
-- No row means not shared: the page is its owner's alone.
create table public.wrapped_share (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  year int not null check (year between 2006 and 2100),
  corporation_ids bigint[] not null default '{}',
  alliance_ids bigint[] not null default '{}',
  secret text,
  created_at timestamptz not null default now(),
  unique (user_id, year)
);

alter table public.wrapped_share enable row level security;

-- The owner manages their own rows outright (the `corpse_share` shape).
create policy "Users manage own wrapped share"
  on public.wrapped_share
  for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Audience discovery, the array policy every Revision 3 share table carries:
-- the page asks this table, as the viewer, whether a share is aimed at them.
-- A link-only row matches nobody here (RLS cannot see a URL token; signed
-- links resolve at the app layer).
create policy "Audience reads wrapped shares aimed at them"
  on public.wrapped_share
  for select
  to anon, authenticated
  using (public.share_audience_matches(corporation_ids, alliance_ids, secret));

grant select                         on public.wrapped_share to anon;
grant select, insert, update, delete on public.wrapped_share to authenticated;
grant all                            on public.wrapped_share to service_role;
