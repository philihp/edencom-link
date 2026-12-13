-- Drop market_price_over_time, the SCD-2 market price history that migration
-- 20261213173030 copied into market_price_version and retired.
--
-- Checked on production on 2026-12-13 after the copy: 11,612,754 versions in
-- the slim table, the 42,837 open rows in market_price_current, a past price
-- equal from market_price_at() and from this table, the Sheets route correct
-- for a live read and for `at=`, and the 20:03 UTC market-prices run ok on
-- the slim tables. Nothing reads or writes this table. The owner approved the
-- drop on 2026-12-13. It frees about 2.0 GB.
--
-- The lock_timeout makes the drop fail quickly, not wait, if a long read of
-- the table is in progress. Run the Migrate workflow again in that case.
set lock_timeout = '10s';

drop table if exists public.market_price_over_time;

reset lock_timeout;
