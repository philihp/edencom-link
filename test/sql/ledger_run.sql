-- SQL-level coverage for migrations 20261201184116_ledger_run.sql and
-- 20261203162505_ledger_deposits.sql (ledger
-- stage 5, docs/ledger/stage-5.md): ledger_run, ledger_entry, ledger_line,
-- the balance trigger, ledger_run_check(), ledger_run_activate() and the
-- view ledger_books.
--
-- Pinned here:
--   I-4   an entry whose lines do not sum to zero is refused at commit (the
--         deferred trigger; `set constraints … immediate` forces the check
--         inside this one transaction);
--   I-6   ledger_run_checksum() makes the text of src/ledger/build.ts
--         canonicalLine (the same text test/ledgerBuild.test.ts pins);
--   I-10  only a checked run becomes active; one active run per group; the
--         change to a new run and the change back; an active run cannot be
--         deleted; a run is written only while building;
--   I-11  an outsider and a member who is not in the group read zero rows
--         from the three tables and no run line from ledger_books; anon reads
--         nothing; authenticated cannot write or call the two run functions;
--   the rollback drops the stage 5 objects and no source table.
--
-- Run against a THROWAWAY database from the repo root:
--
--   DATABASE_URL='postgresql://…/throwaway' pnpm run test:sql
--
-- Everything runs inside one transaction and rolls back.
begin;

do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
do $$ begin create role service_role nologin; exception when duplicate_object then null; end $$;

create schema if not exists auth;
create or replace function auth.uid() returns uuid
language sql stable
as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;

-- Stand-ins with the production policies.
create table public.registration (
  id uuid primary key,
  user_id uuid,
  character_id bigint not null,
  corporation_id bigint
);
alter table public.registration enable row level security;
create policy "own registrations" on public.registration for select to authenticated
  using (user_id = (select auth.uid()));
grant select on public.registration to anon, authenticated;

create or replace function public.my_corporation_ids()
returns setof bigint
language sql
stable
as $$
  select r.corporation_id
  from public.registration r
  where r.user_id = (select auth.uid()) and r.corporation_id is not null;
$$;
grant execute on function public.my_corporation_ids() to authenticated;

create table public.character_wallet_journal (
  registration_id uuid not null references public.registration (id),
  entry_id bigint not null,
  date timestamptz not null,
  ref_type text not null,
  amount numeric(20, 2),
  balance numeric(20, 2),
  first_party_id bigint,
  second_party_id bigint,
  context_id bigint,
  context_id_type text,
  primary key (registration_id, entry_id)
);
alter table public.character_wallet_journal enable row level security;
create policy "Users read own journal" on public.character_wallet_journal for select to authenticated
  using (registration_id in (select id from public.registration where user_id = (select auth.uid())));
grant select on public.character_wallet_journal to authenticated;

create table public.corp_wallet_journal (
  corporation_id bigint not null,
  division smallint not null,
  entry_id bigint not null,
  date timestamptz not null,
  ref_type text not null,
  amount numeric(20, 2),
  balance numeric(20, 2),
  first_party_id bigint,
  second_party_id bigint,
  context_id bigint,
  context_id_type text,
  primary key (corporation_id, division, entry_id)
);
alter table public.corp_wallet_journal enable row level security;
create policy "Users read journal for own corps" on public.corp_wallet_journal for select to authenticated
  using (corporation_id in (
    select corporation_id from public.registration
    where user_id = (select auth.uid()) and corporation_id is not null
  ));
grant select on public.corp_wallet_journal to authenticated;

create table public.corp_job_access (
  registration_id uuid not null references public.registration (id),
  corporation_id bigint not null,
  job text not null,
  primary key (registration_id, corporation_id, job)
);
alter table public.corp_job_access enable row level security;
create policy "Users read own corp job access" on public.corp_job_access for select to authenticated
  using (registration_id in (select id from public.registration where user_id = (select auth.uid())));
grant select on public.corp_job_access to authenticated;

\ir ../../supabase/migrations/20261119091512_ledger_check.sql
\ir ../../supabase/migrations/20261120104657_ledger_hidden_credits.sql
\ir ../../supabase/migrations/20261126210114_ledger_cash.sql

create table if not exists auth.users (id uuid primary key);
insert into auth.users values
  ('00000000-0000-0000-0000-00000000000a'),
  ('00000000-0000-0000-0000-00000000000b'),
  ('00000000-0000-0000-0000-00000000000c')
on conflict do nothing;

\ir ../../supabase/migrations/20261201184116_ledger_run.sql
\ir ../../supabase/migrations/20261203162505_ledger_deposits.sql

-- Account A: characters a1 (char 9001) and a2 (char 9002), both in corp
-- 98000001; a1 directs it. Account B: b1 (char 9101), a member of 98000001
-- who is not a director. Account C: no character (the outsider).
insert into public.registration values
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000000a', 9001, 98000001),
  ('00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-00000000000a', 9002, 98000001),
  ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-00000000000b', 9101, 98000001);
insert into public.corp_job_access values
  ('00000000-0000-0000-0000-0000000000a1', 98000001, 'corp-structures');

insert into public.character_wallet_journal
  (registration_id, entry_id, date, ref_type, amount, balance, first_party_id, second_party_id)
values
  -- The buyer pays a1 in advance for the contract below.
  ('00000000-0000-0000-0000-0000000000a1', 50, '2026-08-20 10:00Z', 'player_donation', 4800.00, 4800.00, 777, 9001),
  ('00000000-0000-0000-0000-0000000000b1', 60, '2026-09-01 11:15Z', 'bounty_prizes',      9.00,    9.00, 1000125, 9101);

create or replace function pg_temp.check(ok boolean, message text) returns void
language plpgsql as $$ begin if not coalesce(ok, false) then raise exception 'FAILED: %', message; end if; end $$;

-- ── A run of account A, written as the job writes it (service role) ───────
-- The entries of test/ledgerBuild.test.ts "paid in advance": 4,800.00
-- deposited on 2026-08-20 10:00, then a zero-price contract of 1,000
-- Tritanium completed at 2026-09-01 10:15 takes the deposit.
insert into public.ledger_run (user_id, kind, params, rule_version, entry_count, line_count)
values ('00000000-0000-0000-0000-00000000000a', 'receivable', '{"as_of": "2026-09-11", "deposit_days": 90}', 2, 2, 4);

create temp table run1 on commit drop as select max(id) as id from public.ledger_run;

insert into public.ledger_entry (run_id, entry_id, event_at, source_kind, source_id, estimated, memo)
select id, 1, '2026-08-20 10:00Z'::timestamptz, 'journal', '00000000-0000-0000-0000-0000000000a1:50', false, 'deposit' from run1
union all
select id, 2, '2026-09-01 10:15Z'::timestamptz, 'contract', '1', false, 'paid_in_advance' from run1;
insert into public.ledger_line
  (run_id, entry_id, line_no, account_code, amount_cents, registration_id, corporation_id, counterparty_id, type_id, units)
select id, 1, 1, '4900',  480000, '00000000-0000-0000-0000-0000000000a1'::uuid, null::bigint, 777, null::bigint, null::bigint from run1
union all select id, 1, 2, '2200', -480000, '00000000-0000-0000-0000-0000000000a1', null, 777, null, null from run1
union all select id, 2, 1, '2200',  480000, '00000000-0000-0000-0000-0000000000a1', null, 777, null, null from run1
union all select id, 2, 2, '4100', -480000, '00000000-0000-0000-0000-0000000000a1', null, 777, 34, 1000 from run1;
set constraints public.ledger_line_balanced immediate;
set constraints public.ledger_line_balanced deferred;

-- ── I-6: the checksum text is the text of build.ts canonicalLine ──────────
select pg_temp.check(
  public.ledger_run_checksum((select id from run1)) = encode(sha256(convert_to(
    '1|1787220000000|journal|00000000-0000-0000-0000-0000000000a1:50|0|deposit|1|4900|480000|00000000-0000-0000-0000-0000000000a1||777||' || E'\n' ||
    '1|1787220000000|journal|00000000-0000-0000-0000-0000000000a1:50|0|deposit|2|2200|-480000|00000000-0000-0000-0000-0000000000a1||777||' || E'\n' ||
    '2|1788257700000|contract|1|0|paid_in_advance|1|2200|480000|00000000-0000-0000-0000-0000000000a1||777||' || E'\n' ||
    '2|1788257700000|contract|1|0|paid_in_advance|2|4100|-480000|00000000-0000-0000-0000-0000000000a1||777|34|1000',
    'UTF8')), 'hex'),
  'I-6: ledger_run_checksum() gives the canonical text of build.ts');

-- ── I-4: an unbalanced entry is refused at commit ─────────────────────────
do $$
declare refused boolean := false;
begin
  begin
    insert into public.ledger_entry (run_id, entry_id, event_at, source_kind, source_id, memo)
    values ((select id from run1), 3, '2026-09-02 10:00Z', 'contract', '2', 'paid_in_advance');
    insert into public.ledger_line (run_id, entry_id, line_no, account_code, amount_cents)
    values ((select id from run1), 3, 1, '2200', 100), ((select id from run1), 3, 2, '4100', -99);
    set constraints public.ledger_line_balanced immediate;
  exception when check_violation then refused := true;
  end;
  if not refused then raise exception 'FAILED: I-4: an unbalanced entry was accepted'; end if;
end $$;
set constraints public.ledger_line_balanced deferred;
select pg_temp.check((select count(*) from public.ledger_entry where run_id = (select id from run1)) = 2,
  'I-4: the refused entry left no row');

-- ── ledger_run_check(): a wrong checksum fails, the run stays building ────
update public.ledger_run set checksum = 'not the checksum' where id = (select id from run1);
select pg_temp.check(not (public.ledger_run_check((select id from run1))->>'ok')::boolean, 'a wrong checksum fails');
select pg_temp.check(
  (select status = 'building' and not checks_ok and not (checks->'checksum'->>'ok')::boolean
     and (checks->'balanced'->>'ok')::boolean and (checks->'equation'->>'ok')::boolean
   from public.ledger_run where id = (select id from run1)),
  'the failed run stays building, with the failed check recorded');

do $$ begin
  perform public.ledger_run_activate((select id from run1));
  raise exception 'FAILED: I-10: a run that failed its checks became active';
exception when object_not_in_prerequisite_state then null;
end $$;
do $$ begin
  update public.ledger_run set status = 'active' where id = (select id from run1);
  raise exception 'FAILED: I-10: a building run was set active directly';
exception when object_not_in_prerequisite_state then null;
end $$;

-- The job's checksum: now the check passes.
update public.ledger_run set checksum = public.ledger_run_checksum(id) where id = (select id from run1);
select pg_temp.check((public.ledger_run_check((select id from run1))->>'ok')::boolean, 'the right checksum passes');
select pg_temp.check((select status from public.ledger_run where id = (select id from run1)) = 'checked', 'checked');

do $$ begin
  insert into public.ledger_entry (run_id, entry_id, event_at, source_kind, source_id, memo)
  values ((select id from run1), 9, '2026-09-03 10:00Z', 'contract', '9', 'paid_in_advance');
  raise exception 'FAILED: an entry went into a run that is not building';
exception when object_not_in_prerequisite_state then null;
end $$;
do $$ begin
  update public.ledger_run set checksum = 'x' where id = (select id from run1);
  raise exception 'FAILED: a checked run changed its checksum';
exception when object_not_in_prerequisite_state then null;
end $$;

-- ── I-10: activate, change to a second run, go back ───────────────────────
select pg_temp.check((public.ledger_run_activate((select id from run1))->>'active')::bigint = (select id from run1),
  'run 1 becomes active');

-- The deposit check: a contract that takes more than was deposited fails.
do $$
declare result jsonb;
begin
  begin
    insert into public.ledger_run (user_id, kind, rule_version, entry_count, line_count)
    values ('00000000-0000-0000-0000-00000000000a', 'receivable', 2, 1, 2);
    insert into public.ledger_entry (run_id, entry_id, event_at, source_kind, source_id, memo)
    select max(id), 1, '2026-09-01 10:15Z', 'contract', '1', 'paid_in_advance' from public.ledger_run;
    insert into public.ledger_line (run_id, entry_id, line_no, account_code, amount_cents, counterparty_id)
    select max(id), 1, 1, '2200', 100, 777 from public.ledger_run
    union all select max(id), 1, 2, '4100', -100, 777 from public.ledger_run;
    update public.ledger_run set checksum = public.ledger_run_checksum(id) where id = (select max(id) from public.ledger_run);
    result := public.ledger_run_check((select max(id) from public.ledger_run));
    raise exception 'undo';
  exception when raise_exception then null;
  end;
  if (result->>'ok')::boolean or (result->'deposit'->>'ok')::boolean
     or (result->'deposit'->>'overdrawn_counterparties')::int <> 1 then
    raise exception 'FAILED: an overdrawn deposit passed the check: %', result;
  end if;
end $$;

-- Run 2: the same group, as if the contract were a gift: the deposit is
-- released 90 days after it came.
insert into public.ledger_run (user_id, kind, rule_version, entry_count, line_count)
values ('00000000-0000-0000-0000-00000000000a', 'receivable', 2, 2, 4);
create temp table run2 on commit drop as select max(id) as id from public.ledger_run;
insert into public.ledger_entry (run_id, entry_id, event_at, source_kind, source_id, estimated, memo)
select id, 1, '2026-08-20 10:00Z'::timestamptz, 'journal', '00000000-0000-0000-0000-0000000000a1:50', false, 'deposit' from run2
union all select id, 2, '2026-11-18 10:00Z'::timestamptz, 'deposit_release', '00000000-0000-0000-0000-0000000000a1:50', false, 'deposit_released' from run2;
insert into public.ledger_line (run_id, entry_id, line_no, account_code, amount_cents, registration_id, counterparty_id)
select id, 1, 1, '4900', 480000, '00000000-0000-0000-0000-0000000000a1'::uuid, 777 from run2
union all select id, 1, 2, '2200', -480000, '00000000-0000-0000-0000-0000000000a1', 777 from run2
union all select id, 2, 1, '2200', 480000, '00000000-0000-0000-0000-0000000000a1', 777 from run2
union all select id, 2, 2, '4900', -480000, '00000000-0000-0000-0000-0000000000a1', 777 from run2;
update public.ledger_run set checksum = public.ledger_run_checksum(id) where id = (select id from run2);
select pg_temp.check((public.ledger_run_check((select id from run2))->>'ok')::boolean, 'run 2 passes');

do $$ begin
  update public.ledger_run set status = 'active' where id = (select id from run2);
  raise exception 'FAILED: I-10: two runs of one group were active';
exception when unique_violation then null;
end $$;

select pg_temp.check((public.ledger_run_activate((select id from run2))->>'retired')::bigint = (select id from run1),
  'activating run 2 retires run 1');
select pg_temp.check(
  (select count(*) from public.ledger_run where status = 'active') = 1
  and (select status from public.ledger_run where id = (select id from run1)) = 'retired',
  'I-10: one active run');
select pg_temp.check(
  (select count(*) from public.ledger_books where source = 'run') = 4
  and (select count(*) from public.ledger_books where source = 'run' and account_code = '4100') = 0
  and (select sum(amount) from public.ledger_books where source = 'run' and account_code = '2200') = 0,
  'ledger_books reads the active run only');

select pg_temp.check((public.ledger_run_activate((select id from run1))->>'active')::bigint = (select id from run1),
  'go back: run 1 is active again');
select pg_temp.check(
  (select status from public.ledger_run where id = (select id from run2)) = 'retired'
  and (select sum(amount) from public.ledger_books where source = 'run' and account_code = '4100') = -4800.00,
  'go back: run 2 retired, the books read run 1');
select pg_temp.check(
  (select count(*) from public.ledger_books where source = 'cash') = (select count(*) from public.ledger_cash_line),
  'ledger_books carries every cash line');
select pg_temp.check(
  (select sum(amount) from public.ledger_books where registration_id = '00000000-0000-0000-0000-0000000000a1') = 0,
  'I-12: the books of a1 sum to zero');

do $$ begin
  delete from public.ledger_run where id = (select id from run1);
  raise exception 'FAILED: an active run was deleted';
exception when object_not_in_prerequisite_state then null;
end $$;

-- ── I-11: as account A, the group ─────────────────────────────────────────
set local role authenticated;
select set_config('test.uid', '00000000-0000-0000-0000-00000000000a', true);
select pg_temp.check((select count(*) from public.ledger_run) = 2, 'A reads its two runs');
select pg_temp.check((select count(*) from public.ledger_entry) = 4, 'A reads its entries');
select pg_temp.check((select count(*) from public.ledger_line) = 8, 'A reads its lines');
select pg_temp.check((select count(*) from public.ledger_books where source = 'run') = 4, 'A reads the active run');
select pg_temp.check((select count(*) from public.ledger_books where source = 'cash') = 2, 'A reads its cash lines');
do $$ begin
  insert into public.ledger_run (user_id, kind, rule_version) values ('00000000-0000-0000-0000-00000000000a', 'receivable', 1);
  raise exception 'FAILED: authenticated wrote a run';
exception when insufficient_privilege then null;
end $$;

-- ── I-11: as account B, a member of the corporation, not a director ───────
select set_config('test.uid', '00000000-0000-0000-0000-00000000000b', true);
select pg_temp.check((select count(*) from public.ledger_run) = 0, 'B reads no run');
select pg_temp.check((select count(*) from public.ledger_entry) = 0, 'B reads no entry');
select pg_temp.check((select count(*) from public.ledger_line) = 0, 'B reads no line');
select pg_temp.check((select count(*) from public.ledger_books where source = 'run') = 0, 'B reads no run line');

-- ── I-11: as account C, the outsider ──────────────────────────────────────
select set_config('test.uid', '00000000-0000-0000-0000-00000000000c', true);
select pg_temp.check((select count(*) from public.ledger_run) = 0, 'C reads no run');
select pg_temp.check((select count(*) from public.ledger_entry) = 0, 'C reads no entry');
select pg_temp.check((select count(*) from public.ledger_line) = 0, 'C reads no line');
select pg_temp.check((select count(*) from public.ledger_books) = 0, 'C reads nothing from ledger_books');
reset role;

select pg_temp.check(
  not has_table_privilege('anon', 'public.ledger_run', 'select')
  and not has_table_privilege('anon', 'public.ledger_entry', 'select')
  and not has_table_privilege('anon', 'public.ledger_line', 'select')
  and not has_table_privilege('anon', 'public.ledger_books', 'select'),
  'anon: no stage 5 object');
select pg_temp.check(
  not has_function_privilege('authenticated', 'public.ledger_run_activate(bigint)', 'execute')
  and not has_function_privilege('authenticated', 'public.ledger_run_check(bigint)', 'execute')
  and not has_function_privilege('anon', 'public.ledger_run_checksum(bigint)', 'execute')
  and has_function_privilege('service_role', 'public.ledger_run_activate(bigint)', 'execute'),
  'the run functions are service role only');
select pg_temp.check(
  not has_table_privilege('authenticated', 'public.ledger_line', 'insert')
  and not has_table_privilege('service_role', 'public.ledger_line', 'update')
  and not has_table_privilege('service_role', 'public.ledger_entry', 'update'),
  'no write for authenticated; no update of a stored line');

-- ── Old runs: a retired run is deleted with its entries and lines ─────────
delete from public.ledger_run where id = (select id from run2);
set constraints public.ledger_line_balanced immediate;
set constraints public.ledger_line_balanced deferred;
select pg_temp.check((select count(*) from public.ledger_line where run_id = (select id from run2)) = 0,
  'a retired run goes with its lines');

-- ── The rollback ──────────────────────────────────────────────────────────
\ir ../../docs/ledger/rollback-stage-5.sql
select pg_temp.check(to_regclass('public.ledger_run') is null, 'rollback drops ledger_run');
select pg_temp.check(to_regclass('public.ledger_entry') is null, 'rollback drops ledger_entry');
select pg_temp.check(to_regclass('public.ledger_line') is null, 'rollback drops ledger_line');
select pg_temp.check(to_regclass('public.ledger_books') is null, 'rollback drops ledger_books');
select pg_temp.check(to_regprocedure('public.ledger_run_activate(bigint)') is null, 'rollback drops ledger_run_activate');
select pg_temp.check(to_regprocedure('public.ledger_run_check(bigint)') is null, 'rollback drops ledger_run_check');
select pg_temp.check(to_regprocedure('public.ledger_line_balance()') is null, 'rollback drops the trigger function');
select pg_temp.check(
  (select count(*) from public.character_wallet_journal) = 2
  and to_regclass('public.ledger_cash_line') is not null
  and to_regclass('public.ledger_account') is not null,
  'rollback leaves the source tables and stage 2 alone');

\echo 'ledger_run: all checks passed'
rollback;
