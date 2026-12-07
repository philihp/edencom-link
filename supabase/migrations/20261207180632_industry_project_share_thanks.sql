-- Industry projects: public by default, and the thank-you mail
-- (docs/industry-project/design.md sections 6 and 8).
--
--   * industry_project_share: the audience of a project, the Revision 3 shape
--     of bpo_share. A trigger gives each new project the row that names no
--     one (public), and each project that exists gets it here.
--   * industry_project.thank_contributors: the owner's switch for the
--     thank-you EVE mail (on by default).
--   * industry_project_thanks: who got that mail, per project.

alter table public.industry_project
  add column thank_contributors boolean not null default true;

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
-- Who got the thank-you EVE mail of a project (design section 6, "Thank-you
-- mail"): one row per project and pilot, so no pilot gets the mail twice and
-- a later run can find everyone who has none. The row is written BEFORE the
-- mail is queued; request_id is the use-once id of the mail in mail_send_log,
-- so a run that stopped between the two is finished by the next run with the
-- same id and never sends a second mail. queued_at says the mail is in
-- mail_send_log; mail_log_id points at it (null again if that row goes with
-- its sender's registration).
--
-- character_id is the EVE id of the pilot. units is what the pilot had
-- delivered to the project when the mail was written.
--
-- The owner of the project reads its rows. Only the service role writes
-- (src/app/industry/project/sendThanks.ts).
create table public.industry_project_thanks (
  project_id   uuid   not null references public.industry_project(id) on delete cascade,
  character_id bigint not null,
  name         text   not null,
  units        bigint not null check (units > 0),
  request_id   uuid   not null default gen_random_uuid(),
  mail_log_id  bigint references public.mail_send_log(id) on delete set null,
  queued_at    timestamptz,
  created_at   timestamptz not null default now(),
  primary key (project_id, character_id)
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

-- Every project that exists is public from now on, as a new one is.
insert into public.industry_project_share (project_id)
select p.id from public.industry_project p
on conflict (project_id) do nothing;
