-- Rollback of ledger stage 3 (docs/ledger/stage-3.md): the links and the
-- sales net of fees. Apply as a NEW migration (never edit or rename the
-- original). It drops the function and the view. It names no source table,
-- and stages 1 and 2 are left as they are. Tested in test/sql/ledger_sales.sql.
drop function if exists public.ledger_sales(date, date, text, text);
drop view if exists public.ledger_trade_link;
