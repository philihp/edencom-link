-- SQL-level coverage for the language ledger (character_language_observation,
-- its tally view and character_language_observe()). The rules Postgres
-- enforces rather than the app does:
--
--   * an observer records a locale only for the sender of a mail in their own
--     mail copy, on the day that mail was sent — through the function or by a
--     direct insert;
--   * one observer, one character, one locale, one day is one row, so many
--     mails on one day are one vote;
--   * the ledger is append-only: authenticated can neither update nor delete;
--   * every established account reads every row, observer included; anon and
--     an anonymous session read none;
--   * the tally counts observers, so one observer cannot outvote two.
--
-- Run against a THROWAWAY database from the repo root (it creates stand-in
-- tables named after the real ones): DATABASE_URL='postgresql://…/throwaway'
-- pnpm run test:sql. Everything runs in one transaction and rolls back.
begin;

do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
do $$ begin create role service_role nologin; exception when duplicate_object then null; end $$;

create schema if not exists auth;
create or replace function auth.uid() returns uuid
language sql stable
as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create or replace function auth.jwt() returns jsonb
language sql stable
as $$ select jsonb_build_object('is_anonymous', coalesce(nullif(current_setting('test.anonymous', true), ''), 'false')::boolean) $$;
grant usage on schema auth to anon, authenticated;
create table if not exists auth.users (id uuid primary key);

-- Stand-ins. The real tables carry much more; the policies read only these.
create table public.registration (
  id uuid primary key,
  user_id uuid
);
create table public.character_mail (
  registration_id uuid   not null references public.registration(id) on delete cascade,
  mail_id         bigint not null,
  from_id         bigint not null,
  sent_at         timestamptz not null,
  primary key (registration_id, mail_id)
);
alter table public.character_mail enable row level security;
create policy "Users read own mail"
  on public.character_mail
  for select
  to authenticated
  using (
    registration_id in (
      select id from public.registration where user_id = (select auth.uid())
    )
  );

create or replace function public.is_established_account()
returns boolean
language sql
stable
as $$
  select
    coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false) is not true
    or exists (select 1 from public.registration r where r.user_id = (select auth.uid()));
$$;
grant execute on function public.is_established_account() to authenticated;

grant usage on schema public to anon, authenticated;
grant select on public.registration to authenticated;
grant select on public.character_mail to authenticated;

-- The objects under test, verbatim from the migration.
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

\set alice     'a0000000-0000-0000-0000-000000000000'
\set bob       'b0000000-0000-0000-0000-000000000000'
\set carol     'c0000000-0000-0000-0000-000000000000'
\set alice_reg '00000000-0000-0000-0000-0000000000aa'
\set bob_reg   '00000000-0000-0000-0000-0000000000bb'
\set carol_reg '00000000-0000-0000-0000-0000000000cc'

insert into auth.users values (:'alice'), (:'bob'), (:'carol');
insert into public.registration values (:'alice_reg', :'alice'), (:'bob_reg', :'bob'), (:'carol_reg', :'carol');

-- Pierre (2112000001) mails alice twice on one day and once the next; he
-- mails bob once. Hans (2112000002) mails only carol.
insert into public.character_mail values
  (:'alice_reg', 900, 2112000001, '2026-11-01T08:00:00Z'),
  (:'alice_reg', 901, 2112000001, '2026-11-01T23:59:00Z'),
  (:'alice_reg', 902, 2112000001, '2026-11-02T00:01:00Z'),
  (:'bob_reg',   950, 2112000001, '2026-11-03T12:00:00Z'),
  (:'carol_reg', 970, 2112000002, '2026-11-04T12:00:00Z');

set local role authenticated;

-- ── The function records the sender and the day from the mail ─────────────
do $$
declare
  r jsonb;
begin
  perform set_config('test.uid', 'a0000000-0000-0000-0000-000000000000', true);
  r := public.character_language_observe(900, 'fr');
  assert (r ->> 'character_id')::bigint = 2112000001, format('wrong character: %s', r);
  assert r ->> 'observed_on' = '2026-11-01', format('wrong day: %s', r);
  assert (r ->> 'recorded')::boolean, 'the first observation was not recorded';

  -- Another mail the same day is the same vote.
  r := public.character_language_observe(901, 'fr');
  assert not (r ->> 'recorded')::boolean, 'a second mail on one day was counted twice';

  -- The next day is a new observation; so is a second locale.
  r := public.character_language_observe(902, 'fr');
  assert (r ->> 'recorded')::boolean, 'the next day was not recorded';
  r := public.character_language_observe(900, 'en');
  assert (r ->> 'recorded')::boolean, 'a second locale was not recorded';
end $$;

-- ── Only mail in one's own copy ───────────────────────────────────────────
do $$
begin
  perform set_config('test.uid', 'a0000000-0000-0000-0000-000000000000', true);
  perform public.character_language_observe(970, 'de');
  raise exception 'alice recorded a language from carol''s mail';
exception when no_data_found then
  null;
end $$;

do $$
begin
  -- A direct insert naming a character alice never received mail from.
  perform set_config('test.uid', 'a0000000-0000-0000-0000-000000000000', true);
  insert into public.character_language_observation (character_id, locale, observed_on)
  values (2112000002, 'de', '2026-11-04');
  raise exception 'alice inserted an observation with no mail behind it';
exception when insufficient_privilege then
  null;
end $$;

do $$
begin
  -- The right character on a day no mail of hers was sent.
  perform set_config('test.uid', 'a0000000-0000-0000-0000-000000000000', true);
  insert into public.character_language_observation (character_id, locale, observed_on)
  values (2112000001, 'de', '2026-11-20');
  raise exception 'alice inserted an observation on a made-up day';
exception when insufficient_privilege then
  null;
end $$;

do $$
begin
  -- Nobody writes in someone else's name.
  perform set_config('test.uid', 'a0000000-0000-0000-0000-000000000000', true);
  insert into public.character_language_observation (user_id, character_id, locale, observed_on)
  values ('b0000000-0000-0000-0000-000000000000', 2112000001, 'fr', '2026-11-03');
  raise exception 'alice wrote a row as bob';
exception when insufficient_privilege then
  null;
end $$;

do $$
begin
  perform set_config('test.uid', 'a0000000-0000-0000-0000-000000000000', true);
  perform public.character_language_observe(900, 'Français');
  raise exception 'a locale that is not a tag was stored';
exception when check_violation then
  null;
end $$;

-- ── Append-only ───────────────────────────────────────────────────────────
do $$
begin
  perform set_config('test.uid', 'a0000000-0000-0000-0000-000000000000', true);
  update public.character_language_observation set locale = 'de';
  raise exception 'alice edited the ledger';
exception when insufficient_privilege then
  null;
end $$;

do $$
begin
  perform set_config('test.uid', 'a0000000-0000-0000-0000-000000000000', true);
  delete from public.character_language_observation;
  raise exception 'alice deleted from the ledger';
exception when insufficient_privilege then
  null;
end $$;

-- ── The vote ──────────────────────────────────────────────────────────────
do $$
declare
  n int;
  best text;
begin
  -- Bob and carol each see Pierre write English: two observers outvote
  -- alice's two days of French. Carol has no mail from Pierre, so she cannot.
  perform set_config('test.uid', 'b0000000-0000-0000-0000-000000000000', true);
  perform public.character_language_observe(950, 'en');

  -- Bob reads the whole ledger, alice's rows and her user id included.
  select count(*) into n from public.character_language_observation
  where user_id = 'a0000000-0000-0000-0000-000000000000';
  assert n = 3, format('bob reads %s of alice''s rows, expected 3', n);

  select locale into best from public.character_language_tally
  where character_id = 2112000001
  order by observers desc, observations desc, last_observed desc
  limit 1;
  assert best = 'en', format('best language is %s, expected en (two observers)', best);

  select observations into n from public.character_language_tally
  where character_id = 2112000001 and locale = 'fr';
  assert n = 2, format('French has %s observations, expected 2 (one per day)', n);
end $$;

-- ── Readers ───────────────────────────────────────────────────────────────
do $$
declare
  n int;
begin
  -- An anonymous session with no character is not a member yet.
  perform set_config('test.uid', 'd0000000-0000-0000-0000-000000000000', true);
  perform set_config('test.anonymous', 'true', true);
  select count(*) into n from public.character_language_observation;
  assert n = 0, format('an anonymous session read %s ledger rows', n);
  perform set_config('test.anonymous', '', true);
end $$;

reset role;
set local role anon;
do $$
begin
  perform count(*) from public.character_language_observation;
  raise exception 'anon read the ledger';
exception when insufficient_privilege then
  null;
end $$;
reset role;

select 'character_language_observation: ok';
rollback;
