-- SQL-level coverage for the alert rules (docs/discord-bot/08-configurable-alerts.md,
-- migration 20261220174650_notification_rule.sql): the den and fuel rules are
-- seeded for accounts with a channel and made on the first linked channel, a
-- rule's parameters must fit its kind, and RLS keeps a user to their own rules
-- and their own channels.
--
-- Run against a THROWAWAY database from the repo root:
-- DATABASE_URL='postgresql://…/throwaway' pnpm run test:sql
begin;

do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
do $$ begin create role service_role nologin; exception when duplicate_object then null; end $$;

create schema if not exists auth;
create or replace function auth.uid() returns uuid
language sql stable
as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create table auth.users (id uuid primary key);
grant usage on schema auth to authenticated;
grant execute on function auth.uid() to authenticated;

create table public.discord_channel (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  guild_id text not null,
  channel_id text not null,
  linked_by_discord_user_id text not null,
  disabled_at timestamptz,
  unique (user_id, channel_id)
);
alter table public.discord_channel enable row level security;
create policy "Users read own linked channels"
  on public.discord_channel for select to authenticated
  using (user_id = (select auth.uid()));
grant select on public.discord_channel to authenticated;

create table public.notification (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  source text not null
);

insert into auth.users values
  ('00000000-0000-0000-0000-00000000000a'),
  ('00000000-0000-0000-0000-00000000000b');
-- A has a channel before the migration; B has none.
insert into public.discord_channel (id, user_id, guild_id, channel_id, linked_by_discord_user_id)
values ('aaaaaaaa-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'g', 'c1', 'd');

\i supabase/migrations/20261220174650_notification_rule.sql

do $$
begin
  -- The seed gave A both rules, on, and B nothing.
  assert (select count(*) from public.notification_rule
          where user_id = '00000000-0000-0000-0000-00000000000a' and enabled) = 2, 'A seeded';
  assert (select count(*) from public.notification_rule
          where user_id = '00000000-0000-0000-0000-00000000000b') = 0, 'B not seeded';

  -- A second channel for A keeps its rules as they are.
  update public.notification_rule set enabled = false
  where user_id = '00000000-0000-0000-0000-00000000000a' and kind = 'structure-fuel';
  insert into public.discord_channel (user_id, guild_id, channel_id, linked_by_discord_user_id)
  values ('00000000-0000-0000-0000-00000000000a', 'g', 'c2', 'd');
  assert (select count(*) from public.notification_rule
          where user_id = '00000000-0000-0000-0000-00000000000a') = 2, 'A still has 2 rules';
  assert not (select enabled from public.notification_rule
              where user_id = '00000000-0000-0000-0000-00000000000a' and kind = 'structure-fuel'),
         'the turned-off rule stays off';

  -- B's first channel makes B's rules.
  insert into public.discord_channel (id, user_id, guild_id, channel_id, linked_by_discord_user_id)
  values ('bbbbbbbb-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000b', 'g', 'c3', 'd');
  assert (select count(*) from public.notification_rule
          where user_id = '00000000-0000-0000-0000-00000000000b' and enabled) = 2, 'B made on link';
end $$;

-- A rule must fit its kind.
do $$
begin
  begin
    insert into public.notification_rule (user_id, kind)
    values ('00000000-0000-0000-0000-00000000000a', 'trade');
    raise exception 'a trade rule with no side was accepted';
  exception when check_violation then null;
  end;
  begin
    insert into public.notification_rule (user_id, kind, min_isk)
    values ('00000000-0000-0000-0000-00000000000a', 'contract', 1000000000);
    raise exception 'a contract rule with no events was accepted';
  exception when check_violation then null;
  end;
  begin
    insert into public.notification_rule (user_id, kind, side, percentile)
    values ('00000000-0000-0000-0000-00000000000a', 'mercenary-den', 'buy', 95);
    raise exception 'a den rule with parameters was accepted';
  exception when check_violation then null;
  end;
  begin
    insert into public.notification_rule (user_id, kind)
    values ('00000000-0000-0000-0000-00000000000a', 'mercenary-den');
    raise exception 'a second den rule was accepted';
  exception when unique_violation then null;
  end;
  insert into public.notification_rule (user_id, kind, side, percentile)
  values ('00000000-0000-0000-0000-00000000000a', 'trade', 'sell', 95);
  insert into public.notification_rule (user_id, kind, min_isk, contract_events)
  values ('00000000-0000-0000-0000-00000000000a', 'contract', 1000000000, array['delivered', 'completed']);
end $$;

-- RLS: A sees and changes only A's rules, and points them only at A's channels.
set local role authenticated;
set local test.uid = '00000000-0000-0000-0000-00000000000a';

do $$
declare
  changed int;
begin
  assert (select count(*) from public.notification_rule) = 4, 'A reads its own 4 rules';

  update public.notification_rule set enabled = false
  where user_id = '00000000-0000-0000-0000-00000000000b';
  get diagnostics changed = row_count;
  assert changed = 0, 'A cannot change B''s rules';

  update public.notification_rule set discord_channel_id = 'aaaaaaaa-0000-0000-0000-000000000001'
  where kind = 'mercenary-den';
  get diagnostics changed = row_count;
  assert changed = 1, 'A points a rule at its own channel';

  begin
    update public.notification_rule set discord_channel_id = 'bbbbbbbb-0000-0000-0000-000000000001'
    where kind = 'mercenary-den';
    raise exception 'A pointed a rule at B''s channel';
  exception when insufficient_privilege then null;
  end;

  begin
    insert into public.notification_rule (user_id, kind, side, min_isk)
    values ('00000000-0000-0000-0000-00000000000b', 'trade', 'buy', 1);
    raise exception 'A wrote a rule for B';
  exception when insufficient_privilege then null;
  end;
end $$;

reset role;

-- Removing a channel puts the rules that name it back on every channel.
do $$
begin
  delete from public.discord_channel where id = 'aaaaaaaa-0000-0000-0000-000000000001';
  assert (select discord_channel_id from public.notification_rule
          where user_id = '00000000-0000-0000-0000-00000000000a' and kind = 'mercenary-den') is null,
         'the den rule is back on every channel';
end $$;

rollback;
