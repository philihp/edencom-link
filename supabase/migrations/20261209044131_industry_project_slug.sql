-- A readable name for the address of an industry project
-- (/industry/project/<slug>), set by the owner on the project page. Null is
-- no slug: the page is at its id only. When a project has a slug, the page
-- at its id sends the browser on to the slug (docs/industry-project/
-- design.md section 8). One slug names one project of all accounts.
--
-- Lower case letters, digits and single dashes, 1 to 64 characters, and
-- never the shape of a uuid, so that an address is an id or a slug and
-- never both.
alter table public.industry_project
  add column if not exists slug text
    check (
      slug is null
      or (
        char_length(slug) between 1 and 64
        and slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
        and slug !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      )
    );

create unique index if not exists industry_project_slug_idx on public.industry_project (slug);
