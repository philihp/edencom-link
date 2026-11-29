-- character_mining: ESI /characters/{id}/mining/, the personal mining ledger
-- (docs/industry-flow/design.md section 3.1). One row per character, day,
-- solar system and ore type, with the quantity mined. ESI keeps 30 days; the
-- character-mining job overwrites the rows it sees (a day's figure grows while
-- the day is open) and never deletes, so the table keeps every day it saw.
--
-- Why it exists: mined ore, ice and gas arrive in a hangar with no market
-- transaction, contract or job behind them. This is the record of that income.
create table if not exists public.character_mining (
  registration_id uuid not null references public.registration(id) on delete cascade,
  date date not null,
  solar_system_id bigint not null,
  type_id bigint not null,
  quantity bigint not null,
  seen_at timestamptz not null default now(),
  primary key (registration_id, date, solar_system_id, type_id)
);
create index if not exists character_mining_date_idx
  on public.character_mining (date);

alter table public.character_mining enable row level security;
drop policy if exists "Users read own mining" on public.character_mining;
create policy "Users read own mining"
  on public.character_mining
  for select
  to authenticated
  using (
    registration_id in (
      select id from public.registration where user_id = (select auth.uid())
    )
  );

grant select on public.character_mining to authenticated;
grant all    on public.character_mining to service_role;
