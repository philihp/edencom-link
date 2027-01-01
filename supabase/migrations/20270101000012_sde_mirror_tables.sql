-- Every SDE mirror table (the sde_* tables with a _key and a data column),
-- with the planner's row estimate, for the /sde explorer's index and its
-- table-name whitelist. PostgREST's OpenAPI listing answers only the service
-- role, so the anon client reads the catalog through this. Invoker rights:
-- pg_class and pg_attribute are readable by every role.
create or replace function public.sde_mirror_tables()
returns table (table_name text, estimated_rows bigint)
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  select c.relname::text, greatest(c.reltuples, 0)::bigint
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relkind in ('r', 'p')
    and c.relname like 'sde\_%'
    and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = '_key' and not a.attisdropped)
    and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'data' and not a.attisdropped)
  order by c.relname
$$;

grant execute on function public.sde_mirror_tables() to anon, authenticated, service_role;
