-- Alert rules that each user sets (docs/discord-bot/08-configurable-alerts.md,
-- PR 1 of its plan). One row = one rule of one account. The den and fuel
-- alerts become two rule kinds, so a user can turn them off; trade and
-- contract rules use the other columns in later PRs.

create table public.notification_rule (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null
    check (kind in ('trade', 'contract', 'mercenary-den', 'structure-fuel')),
  enabled boolean not null default true,
  -- null = every live channel of the account; removing the channel puts the
  -- rule back on every channel rather than losing it
  discord_channel_id uuid references public.discord_channel(id) on delete set null,
  side text check (side in ('buy', 'sell', 'both')),
  percentile numeric(4, 1) check (percentile >= 50 and percentile < 100),
  min_isk numeric(20, 2) check (min_isk >= 0),
  contract_events text[]
    check (contract_events <@ array['delivered', 'completed', 'failed']::text[]),
  include_corp boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint notification_rule_params check (
    case kind
      when 'trade' then
        side is not null
        and (percentile is not null or min_isk is not null)
        and contract_events is null
      when 'contract' then
        min_isk is not null
        and coalesce(cardinality(contract_events), 0) > 0
        and side is null
        and percentile is null
      else
        side is null
        and percentile is null
        and min_isk is null
        and contract_events is null
        and not include_corp
    end
  )
);

create index notification_rule_user_id_idx on public.notification_rule (user_id);
create index notification_rule_discord_channel_id_idx on public.notification_rule (discord_channel_id);
-- One den rule and one fuel rule per account: they have no parameters.
create unique index notification_rule_singleton_idx
  on public.notification_rule (user_id, kind)
  where kind in ('mercenary-den', 'structure-fuel');

create or replace function public.notification_rule_touch()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger notification_rule_touch
  before update on public.notification_rule
  for each row execute function public.notification_rule_touch();

alter table public.notification_rule enable row level security;
create policy "Users read own notification rules"
  on public.notification_rule
  for select
  to authenticated
  using (user_id = (select auth.uid()));
create policy "Users write own notification rules"
  on public.notification_rule
  for insert
  to authenticated
  with check (
    user_id = (select auth.uid())
    and (
      discord_channel_id is null
      or exists (
        select 1 from public.discord_channel c
        where c.id = discord_channel_id and c.user_id = (select auth.uid())
      )
    )
  );
create policy "Users change own notification rules"
  on public.notification_rule
  for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and (
      discord_channel_id is null
      or exists (
        select 1 from public.discord_channel c
        where c.id = discord_channel_id and c.user_id = (select auth.uid())
      )
    )
  );
create policy "Users remove own notification rules"
  on public.notification_rule
  for delete
  to authenticated
  using (user_id = (select auth.uid()));

grant select, insert, update, delete on public.notification_rule to authenticated;
grant all                            on public.notification_rule to service_role;

-- Which rule made an outbox row, for "last alert" per rule in settings.
-- Nullable: rows from before the rules have none.
alter table public.notification
  add column rule_id uuid references public.notification_rule(id) on delete set null;
create index notification_rule_id_idx on public.notification (rule_id);

-- An account that links its first channel gets the den and fuel rules, on, so
-- the alerts it got before the rules still come. A row that exists (turned
-- off, say) is kept. Invoker rights: the interactions route writes channels
-- on the service role.
create or replace function public.notification_rule_defaults()
returns trigger
language plpgsql
as $$
begin
  insert into public.notification_rule (user_id, kind)
  values (new.user_id, 'mercenary-den'), (new.user_id, 'structure-fuel')
  on conflict (user_id, kind) where kind in ('mercenary-den', 'structure-fuel') do nothing;
  return new;
end;
$$;

create trigger discord_channel_rule_defaults
  after insert on public.discord_channel
  for each row execute function public.notification_rule_defaults();

-- The accounts that already have a channel.
insert into public.notification_rule (user_id, kind)
select distinct c.user_id, k.kind
from public.discord_channel c
cross join (values ('mercenary-den'), ('structure-fuel')) as k (kind)
on conflict (user_id, kind) where kind in ('mercenary-den', 'structure-fuel') do nothing;
