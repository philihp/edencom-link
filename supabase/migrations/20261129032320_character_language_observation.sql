-- The language ledger: who saw which EVE character write in which locale, on
-- which day (MCP remember_language). See the schema.sql section.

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

