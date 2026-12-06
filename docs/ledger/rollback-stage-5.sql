-- Rollback of ledger stage 5 (docs/ledger/stage-5.md): the stored runs.
-- Apply as a NEW migration (never edit or rename the original). It drops the
-- view, the three functions, the three tables and their triggers, with every
-- run in them, and the account 2200 that stage 5 added. It names no source
-- table, and stages 1 to 3 are left as they
-- are: the cash lines stay in ledger_cash_line. Tested in test/sql/ledger_run.sql.
drop view if exists public.ledger_books;
drop function if exists public.ledger_run_activate(bigint);
drop function if exists public.ledger_run_check(bigint);
drop function if exists public.ledger_run_checksum(bigint);
drop table if exists public.ledger_line;
drop table if exists public.ledger_entry;
drop table if exists public.ledger_run;
drop function if exists public.ledger_run_guard();
drop function if exists public.ledger_run_is_building();
drop function if exists public.ledger_line_balance();
delete from public.ledger_account where code = '2200';
