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
create table if not exists public.industry_project_slug (
  slug         text        primary key check (
                 char_length(slug) between 1 and 64
                 and slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
                 and slug !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
               ),
  project_id   uuid        not null references public.industry_project(id) on delete cascade,
  created_at   timestamptz not null default now(),
  last_used_at timestamptz not null default now()
);
create index if not exists industry_project_slug_project_idx
  on public.industry_project_slug (project_id, last_used_at desc, created_at desc);

alter table public.industry_project_slug enable row level security;
drop policy if exists "Users manage slugs of own industry projects" on public.industry_project_slug;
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

-- The slugs a project already has.
insert into public.industry_project_slug (slug, project_id, created_at, last_used_at)
select slug, id, updated_at, updated_at
from public.industry_project
where slug is not null
on conflict (slug) do nothing;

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

drop trigger if exists industry_project_slug_record on public.industry_project;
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

drop trigger if exists industry_project_slug_forget on public.industry_project_slug;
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
