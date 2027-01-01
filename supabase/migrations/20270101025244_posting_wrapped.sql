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
create table if not exists public.wrapped_poster (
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

create table if not exists public.wrapped_index (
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
create table if not exists public.wrapped_share (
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
drop policy if exists "Users manage own wrapped share" on public.wrapped_share;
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
drop policy if exists "Audience reads wrapped shares aimed at them" on public.wrapped_share;
create policy "Audience reads wrapped shares aimed at them"
  on public.wrapped_share
  for select
  to anon, authenticated
  using (public.share_audience_matches(corporation_ids, alliance_ids, secret));

grant select                         on public.wrapped_share to anon;
grant select, insert, update, delete on public.wrapped_share to authenticated;
grant all                            on public.wrapped_share to service_role;
