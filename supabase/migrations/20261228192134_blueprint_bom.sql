-- The raw-material BOMs of every Tech II ship blueprint, one JSON blob per
-- blueprint holding every rig and ME choice (src/blueprintBom.ts has the shape
-- and the reader, bomFor). Written by the sde-mirror workflow's encodeBoms step
-- (src/jobs/blueprintBoms.js) after each SDE build; rows of a blueprint gone
-- from the build are swept. Public read (SDE-derived, no player data); writes
-- are service-role only (the workflow).
create table if not exists public.blueprint_bom (
  blueprint_type_id bigint primary key,
  product_type_id bigint not null,
  data jsonb not null,
  sde_build bigint not null,
  updated_at timestamptz not null default now()
);
create index if not exists blueprint_bom_product_idx on public.blueprint_bom (product_type_id);
alter table public.blueprint_bom enable row level security;
create policy "Everyone reads blueprint boms" on public.blueprint_bom for select to anon, authenticated using (true);
grant select on public.blueprint_bom to anon, authenticated;
grant all    on public.blueprint_bom to service_role;
