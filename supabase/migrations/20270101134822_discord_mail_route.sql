-- Discord questions as EVE mail (docs/discord-bot/09-mail-router.md).
--
-- discord_mail_route: one row per question asked in the Edencom Discord
-- server (/ask or the "Ask Edencom" message menu). Its mail_id is also the
-- mail_id of the character_mail row that carries the question, from
-- character id 0, into the mailbox of registration_id. ESI's mail ids are
-- int32, so the ids here start at 10^12 and never meet a real one. The
-- channel and message are where the answer is posted back.
--
-- discord_mail_reply: every answer the mail router posted (or tried to) for a
-- question, logged before Discord is called, its request_id used once — the
-- rule mail_send_log keeps for EVE.
--
-- Both service-role only: RLS on, no policy, no anon or authenticated grant.

create table public.discord_mail_route (
  mail_id               bigint generated always as identity (start with 1000000000000) primary key,
  registration_id       uuid not null references public.registration(id) on delete cascade,
  guild_id              text not null,
  channel_id            text not null,
  message_id            text,
  interaction_id        text unique,
  asker_discord_user_id text not null,
  asker_name            text,
  question              text not null,
  subject               text not null,
  created_at            timestamptz not null default now(),
  answered_at           timestamptz
);
create index discord_mail_route_registration_idx on public.discord_mail_route (registration_id, created_at desc);
create index discord_mail_route_asker_idx on public.discord_mail_route (asker_discord_user_id, created_at desc);
alter table public.discord_mail_route enable row level security;
revoke all on public.discord_mail_route from anon, authenticated;
grant all on public.discord_mail_route to service_role;

create table public.discord_mail_reply (
  id                  bigint generated always as identity primary key,
  route_mail_id       bigint not null references public.discord_mail_route(mail_id) on delete cascade,
  user_id             uuid not null references auth.users(id) on delete cascade,
  registration_id     uuid not null references public.registration(id) on delete cascade,
  request_id          uuid not null,
  body                text not null,
  status              text not null check (status in ('pending', 'ok', 'error')),
  discord_message_ids text[] not null default '{}',
  error               text,
  created_at          timestamptz not null default now(),
  finished_at         timestamptz
);
create unique index discord_mail_reply_request_id_idx on public.discord_mail_reply (request_id);
create index discord_mail_reply_route_idx on public.discord_mail_reply (route_mail_id);
alter table public.discord_mail_reply enable row level security;
revoke all on public.discord_mail_reply from anon, authenticated;
grant all on public.discord_mail_reply to service_role;
