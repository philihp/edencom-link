-- Ledger stage 5: stored entries in numbered runs, and the receivable of a
-- zero-price contract (docs/ledger/plan.md layer 4; docs/ledger/stage-5.md
-- is the contract).
--
-- THIS MIGRATION WAITS FOR GATES 1 TO 3 (plan.md, stage protocol step 4),
-- unless the owner says to merge before. On merge day it gets a new
-- timestamp from the clock if main has a newer one (check-migrations.mjs).
--
-- Three tables, three triggers, three functions and one view. No job is
-- scheduled, and nothing here writes to a source table (guard C1): the
-- build job (src/jobs/ledgerBuild.js) reads the contracts and the journals,
-- and writes only to the three tables below.
--
--   ledger_run             one row for each build: group, kind, parameters,
--                          counts, checksum, checks, status
--   ledger_entry           the entries of a run
--   ledger_line            the lines of an entry, in integer cents
--   ledger_line_balanced   deferred constraint trigger: the lines of an
--                          entry sum to zero at commit (I-4)
--   ledger_run_guard       the status rules of a run (I-10), and no delete of
--                          an active run
--   ledger_run_check()     the checks in the database; sets `checked`
--   ledger_run_activate()  one active run per group and kind (I-10)
--   ledger_books           the cash lines of stage 2 and the lines of the
--                          active run (view)
--
-- RLS (I-11): a group reads its own runs, and the entries and lines through
-- the run. Writes are service role only. `anon` reads nothing. The two
-- functions that change a run are service role only.
--
-- Rollback: docs/ledger/rollback-stage-5.sql (tested in test/sql/ledger_run.sql).

-- ── ledger_run ────────────────────────────────────────────────────────────
-- status:
--   building  the job writes the entries and lines; nobody reads it as books
--   checked   ledger_run_check() passed; it can become active
--   active    the books of the group for this kind (one at a time)
--   retired   was active; it can become active again ("go back")
-- user_id is the group: the account whose ledger_group() the build read.
-- source_marks: the newest source ids and times the build read.
-- checksum: sha256 of the canonical lines (src/ledger/build.ts canonicalLine;
-- ledger_run_checksum() below gives the same text).
create table public.ledger_run (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('receivable')),
  params jsonb not null default '{}'::jsonb,
  rule_version integer not null,
  source_marks jsonb not null default '{}'::jsonb,
  entry_count integer not null default 0,
  line_count integer not null default 0,
  checksum text,
  checks jsonb not null default '{}'::jsonb,
  checks_ok boolean not null default false,
  status text not null default 'building'
    check (status in ('building', 'checked', 'active', 'retired')),
  created_at timestamptz not null default now(),
  checked_at timestamptz,
  activated_at timestamptz,
  retired_at timestamptz
);
-- I-10: a reader sees one run. One active run for each group and kind.
create unique index ledger_run_one_active_idx
  on public.ledger_run (user_id, kind) where status = 'active';
create index ledger_run_user_id_idx on public.ledger_run (user_id, kind, created_at desc);

alter table public.ledger_run enable row level security;
create policy "Groups read their own runs"
  on public.ledger_run
  for select
  to authenticated
  using (user_id = (select auth.uid()));

grant select on public.ledger_run to authenticated;
grant select, insert, update, delete on public.ledger_run to service_role;

-- ── ledger_entry ──────────────────────────────────────────────────────────
-- source_kind and source_id name the event: 'contract' and the contract id,
-- 'journal' and '<wallet>:<entry id>', 'write_off' and the contract id.
-- memo is a code (src/ledger/receivable.ts MEMO), not free text.
create table public.ledger_entry (
  run_id bigint not null references public.ledger_run (id) on delete cascade,
  entry_id integer not null check (entry_id > 0),
  event_at timestamptz not null,
  source_kind text not null,
  source_id text not null,
  estimated boolean not null default false,
  memo text not null,
  primary key (run_id, entry_id)
);
-- ledger_books reads the active run by a date window.
create index ledger_entry_run_event_at_idx on public.ledger_entry (run_id, event_at);

alter table public.ledger_entry enable row level security;
create policy "Groups read the entries of their own runs"
  on public.ledger_entry
  for select
  to authenticated
  using (run_id in (select r.id from public.ledger_run r where r.user_id = (select auth.uid())));

grant select on public.ledger_entry to authenticated;
grant select, insert, delete on public.ledger_entry to service_role;

-- ── ledger_line ───────────────────────────────────────────────────────────
-- Debit is positive, as in ledger_cash_line. The entity is a registration
-- (registration_id) or a corporation (corporation_id) of the group; it is
-- not a foreign key, so that a lost registration cannot change a run.
create table public.ledger_line (
  run_id bigint not null,
  entry_id integer not null,
  line_no smallint not null check (line_no > 0),
  account_code text not null references public.ledger_account (code),
  amount_cents bigint not null,
  registration_id uuid,
  corporation_id bigint,
  counterparty_id bigint,
  type_id bigint,
  units bigint,
  primary key (run_id, entry_id, line_no),
  foreign key (run_id, entry_id) references public.ledger_entry (run_id, entry_id) on delete cascade,
  check (num_nonnulls(registration_id, corporation_id) <= 1)
);

alter table public.ledger_line enable row level security;
create policy "Groups read the lines of their own runs"
  on public.ledger_line
  for select
  to authenticated
  using (run_id in (select r.id from public.ledger_run r where r.user_id = (select auth.uid())));

grant select on public.ledger_line to authenticated;
grant select, insert, delete on public.ledger_line to service_role;

-- ── I-4: each entry sums to zero ──────────────────────────────────────────
-- A deferred constraint trigger: checked at commit, so the lines of one
-- entry can go in with several statements of one transaction. A line whose
-- entry is gone (a run deleted with its cascade) sums to zero.
create or replace function public.ledger_line_balance()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  k_run bigint := case when tg_op = 'DELETE' then old.run_id else new.run_id end;
  k_entry integer := case when tg_op = 'DELETE' then old.entry_id else new.entry_id end;
  total numeric;
begin
  select sum(l.amount_cents) into total
  from public.ledger_line l
  where l.run_id = k_run and l.entry_id = k_entry;
  if coalesce(total, 0) <> 0 then
    raise exception 'ledger entry % of run % does not balance: % cents', k_entry, k_run, total
      using errcode = '23514';
  end if;
  return null;
end
$$;

create constraint trigger ledger_line_balanced
  after insert or update or delete on public.ledger_line
  deferrable initially deferred
  for each row execute function public.ledger_line_balance();

-- ── A run is written only while it is building ────────────────────────────
-- Statement triggers with the new rows: an insert into a run that is not
-- `building` is refused. Entries and lines have no update grant.
create or replace function public.ledger_run_is_building()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if exists (
    select 1 from new_rows n join public.ledger_run r on r.id = n.run_id where r.status <> 'building'
  ) then
    raise exception 'a ledger run is written only while its status is building' using errcode = '55000';
  end if;
  return null;
end
$$;

create trigger ledger_entry_building
  after insert on public.ledger_entry
  referencing new table as new_rows
  for each statement execute function public.ledger_run_is_building();

create trigger ledger_line_building
  after insert on public.ledger_line
  referencing new table as new_rows
  for each statement execute function public.ledger_run_is_building();

-- ── I-10: the status rules of a run ───────────────────────────────────────
-- building → checked   only with checks_ok
-- checked  → active    only with checks_ok
-- retired  → active    only with checks_ok (go back)
-- active   → retired
-- Once a run leaves `building`, its group, kind, parameters, counts,
-- checksum and checks do not change. An active run cannot be deleted.
create or replace function public.ledger_run_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    if old.status = 'active' then
      raise exception 'ledger run % is active; activate another run before it is deleted', old.id
        using errcode = '55000';
    end if;
    return old;
  end if;

  if old.status <> 'building' and (
       new.user_id is distinct from old.user_id or new.kind is distinct from old.kind
    or new.params is distinct from old.params or new.rule_version is distinct from old.rule_version
    or new.source_marks is distinct from old.source_marks or new.entry_count is distinct from old.entry_count
    or new.line_count is distinct from old.line_count or new.checksum is distinct from old.checksum
    or new.checks is distinct from old.checks or new.checks_ok is distinct from old.checks_ok) then
    raise exception 'ledger run % is %; only its status can change', old.id, old.status using errcode = '55000';
  end if;

  if new.status is distinct from old.status and not (
       (old.status = 'building' and new.status = 'checked' and new.checks_ok)
    or (old.status in ('checked', 'retired') and new.status = 'active' and new.checks_ok)
    or (old.status = 'active' and new.status = 'retired')) then
    raise exception 'ledger run %: % → % is not permitted (checks_ok %)', old.id, old.status, new.status, new.checks_ok
      using errcode = '55000';
  end if;
  return new;
end
$$;

create trigger ledger_run_guard
  before update or delete on public.ledger_run
  for each row execute function public.ledger_run_guard();

-- ── ledger_run_checksum() ─────────────────────────────────────────────────
-- sha256 of the canonical lines of a run, one line of text for each
-- ledger_line, in entry and line order. The text is the one of
-- src/ledger/build.ts canonicalLine: the fields joined by '|', a null as
-- the empty string, the event time in epoch milliseconds, a boolean as 1 or 0.
create or replace function public.ledger_run_checksum(p_run_id bigint)
returns text
language sql
stable
set search_path = public
as $$
  select encode(sha256(convert_to(coalesce(string_agg(
           concat_ws('|',
             e.entry_id,
             round(extract(epoch from e.event_at) * 1000)::bigint,
             e.source_kind,
             e.source_id,
             case when e.estimated then 1 else 0 end,
             e.memo,
             l.line_no,
             l.account_code,
             l.amount_cents,
             coalesce(l.registration_id::text, ''),
             coalesce(l.corporation_id::text, ''),
             coalesce(l.counterparty_id::text, ''),
             coalesce(l.type_id::text, ''),
             coalesce(l.units::text, '')),
           E'\n' order by l.entry_id, l.line_no), ''), 'UTF8')), 'hex')
  from public.ledger_line l
  join public.ledger_entry e on e.run_id = l.run_id and e.entry_id = l.entry_id
  where l.run_id = p_run_id;
$$;

revoke execute on function public.ledger_run_checksum(bigint) from public, anon;
grant execute on function public.ledger_run_checksum(bigint) to authenticated, service_role;

-- ── ledger_run_check() ────────────────────────────────────────────────────
-- The checks of a run that is `building`, in the database. All pass: the
-- status becomes `checked`. One fails: the run stays `building` with the
-- results in `checks`, and cannot become active.
--   counts      the stored entries and lines equal the counts the job wrote
--   balanced    each entry sums to zero (I-4; the trigger already refuses)
--   lines       each entry has at least two lines
--   equation    all lines of the run sum to zero (I-12 for the run)
--   checksum    the stored lines give the checksum the job computed (I-6)
--   receivable  no counterparty has a negative 1400 balance
create or replace function public.ledger_run_check(p_run_id bigint)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  r public.ledger_run;
  n_entries bigint;
  n_lines bigint;
  n_unbalanced bigint;
  n_short bigint;
  total numeric;
  stored_checksum text;
  n_negative bigint;
  result jsonb;
  ok boolean;
begin
  select * into r from public.ledger_run where id = p_run_id for update;
  if not found then
    raise exception 'no ledger run %', p_run_id using errcode = 'P0002';
  end if;
  if r.status <> 'building' then
    raise exception 'ledger run % is %, not building', p_run_id, r.status using errcode = '55000';
  end if;

  select count(*) into n_entries from public.ledger_entry where run_id = p_run_id;
  select count(*), coalesce(sum(amount_cents), 0) into n_lines, total from public.ledger_line where run_id = p_run_id;
  select count(*) filter (where s <> 0), count(*) filter (where c < 2) into n_unbalanced, n_short
  from (
    select e.entry_id, coalesce(sum(l.amount_cents), 0) as s, count(l.line_no) as c
    from public.ledger_entry e
    left join public.ledger_line l on l.run_id = e.run_id and l.entry_id = e.entry_id
    where e.run_id = p_run_id
    group by e.entry_id
  ) x;
  stored_checksum := public.ledger_run_checksum(p_run_id);
  select count(*) into n_negative from (
    select l.counterparty_id
    from public.ledger_line l
    where l.run_id = p_run_id and l.account_code = '1400'
    group by l.counterparty_id
    having sum(l.amount_cents) < 0
  ) x;

  result := jsonb_build_object(
    'counts', jsonb_build_object('ok', n_entries = r.entry_count and n_lines = r.line_count,
                                 'entries', n_entries, 'lines', n_lines),
    'balanced', jsonb_build_object('ok', n_unbalanced = 0, 'unbalanced', n_unbalanced),
    'lines', jsonb_build_object('ok', n_short = 0, 'short', n_short),
    'equation', jsonb_build_object('ok', total = 0, 'sum_cents', total),
    'checksum', jsonb_build_object('ok', stored_checksum = r.checksum, 'stored', stored_checksum),
    'receivable', jsonb_build_object('ok', n_negative = 0, 'negative_counterparties', n_negative));
  ok := (select bool_and((v->>'ok')::boolean) from jsonb_each(result) as t (k, v));

  update public.ledger_run
     set checks = result,
         checks_ok = ok,
         status = case when ok then 'checked' else status end,
         checked_at = now()
   where id = p_run_id;
  return result || jsonb_build_object('ok', ok);
end
$$;

revoke execute on function public.ledger_run_check(bigint) from public, anon, authenticated;
grant execute on function public.ledger_run_check(bigint) to service_role;

-- ── ledger_run_activate() ─────────────────────────────────────────────────
-- I-10: makes one run the active run of its group and kind, and retires the
-- run that was active, in one transaction. The run must have passed its
-- checks: `checked`, or `retired` (it was active before: this is "go
-- back"). A reader in another transaction sees the old run or the new run,
-- never both and never none. Service role only.
create or replace function public.ledger_run_activate(p_run_id bigint)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  r public.ledger_run;
  previous bigint;
begin
  select * into r from public.ledger_run where id = p_run_id for update;
  if not found then
    raise exception 'no ledger run %', p_run_id using errcode = 'P0002';
  end if;
  if r.status = 'active' then
    return jsonb_build_object('active', r.id, 'retired', null);
  end if;
  if r.status not in ('checked', 'retired') or not r.checks_ok then
    raise exception 'ledger run % is % (checks_ok %); only a checked run can become active',
      p_run_id, r.status, r.checks_ok using errcode = '55000';
  end if;

  -- The retire goes first: the unique index allows one active run.
  update public.ledger_run
     set status = 'retired', retired_at = now()
   where user_id = r.user_id and kind = r.kind and status = 'active'
  returning id into previous;
  update public.ledger_run
     set status = 'active', activated_at = now(), retired_at = null
   where id = p_run_id;
  return jsonb_build_object('active', p_run_id, 'retired', previous);
end
$$;

revoke execute on function public.ledger_run_activate(bigint) from public, anon, authenticated;
grant execute on function public.ledger_run_activate(bigint) to service_role;

-- ── ledger_books ──────────────────────────────────────────────────────────
-- The full books: the cash lines of stage 2 (source 'cash'), and the lines
-- of each active run the caller can read (source 'run'). Amounts in ISK,
-- debit positive. Security invoker: the journals' policies decide the cash
-- lines, and the run policies decide the run lines.
--
-- A read gives a date window. The cash branch then uses the journals'
-- (owner, date) indexes, as ledger_cash_line does; the run branch uses
-- ledger_entry_run_event_at_idx.
create view public.ledger_books
with (security_invoker = true)
as
select
  'cash'::text as source,
  null::bigint as run_id,
  c.registration_id,
  c.corporation_id,
  c.division,
  c.account_code,
  c.amount,
  c.date,
  c.ref_type as kind,
  c.entry_id::text as source_id,
  false as estimated,
  c.first_party_id,
  c.second_party_id,
  null::bigint as counterparty_id,
  null::bigint as type_id,
  null::bigint as units
from public.ledger_cash_line c
union all
select
  'run'::text,
  l.run_id,
  l.registration_id,
  l.corporation_id,
  null::smallint,
  l.account_code,
  (l.amount_cents::numeric / 100)::numeric(20, 2),
  e.event_at,
  e.memo,
  e.source_kind || ':' || e.source_id,
  e.estimated,
  null::bigint,
  null::bigint,
  l.counterparty_id,
  l.type_id,
  l.units
from public.ledger_line l
join public.ledger_entry e on e.run_id = l.run_id and e.entry_id = l.entry_id
join public.ledger_run r on r.id = l.run_id
where r.status = 'active';

grant select on public.ledger_books to authenticated;
grant select on public.ledger_books to service_role;
