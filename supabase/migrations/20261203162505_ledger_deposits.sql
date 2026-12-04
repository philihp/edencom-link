-- Ledger stage 5, rule version 2 (docs/ledger/stage-5.md "The
-- contract-sale rule"): a zero-price contract to an outsider is a gift, or a
-- sale paid in advance. The payment is a customer deposit until the contract
-- takes it. The receivable and its write-off are gone (the owner, 2026-12-03).
--
-- This migration adds the account 2200 Customer deposits and replaces the
-- `receivable` check of ledger_run_check() (no counterparty with a negative
-- 1400 balance) with the `deposit` check (no counterparty with a debit 2200
-- balance). No table changes. No run is stored in production yet (the build
-- job has not run there), so no stored run carries the old check.
--
-- Rollback: docs/ledger/rollback-stage-5.sql drops the whole stage, 2200
-- included.

-- ── 2200 Customer deposits ────────────────────────────────────────────────
-- Keep it in step with src/ledger/chart.ts and schema.sql.
-- @ledger_account_seed_stage5
insert into public.ledger_account (code, name, kind, parent_code) values
  ('2200', 'Customer deposits', 'liability', null)
on conflict (code) do nothing;
-- @end

-- ── ledger_run_check() ────────────────────────────────────────────────────
-- The checks of a run that is `building`, in the database. All pass: the
-- status becomes `checked`. One fails: the run stays `building` with the
-- results in `checks`, and cannot become active.
--   counts      the stored entries and lines equal the counts the job wrote
--   balanced    each entry sums to zero (I-4; the trigger already refuses)
--   lines       each entry has at least two lines
--   equation    all lines of the run sum to zero (I-12 for the run)
--   checksum    the stored lines give the checksum the job computed (I-6)
--   deposit     no counterparty has a debit 2200 balance (more taken than paid)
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
  n_over bigint;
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
  select count(*) into n_over from (
    select l.counterparty_id
    from public.ledger_line l
    where l.run_id = p_run_id and l.account_code = '2200'
    group by l.counterparty_id
    having sum(l.amount_cents) > 0
  ) x;

  result := jsonb_build_object(
    'counts', jsonb_build_object('ok', n_entries = r.entry_count and n_lines = r.line_count,
                                 'entries', n_entries, 'lines', n_lines),
    'balanced', jsonb_build_object('ok', n_unbalanced = 0, 'unbalanced', n_unbalanced),
    'lines', jsonb_build_object('ok', n_short = 0, 'short', n_short),
    'equation', jsonb_build_object('ok', total = 0, 'sum_cents', total),
    'checksum', jsonb_build_object('ok', stored_checksum = r.checksum, 'stored', stored_checksum),
    'deposit', jsonb_build_object('ok', n_over = 0, 'overdrawn_counterparties', n_over));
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

