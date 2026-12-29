-- Remove what move-aside.sql put away, one thing at a time so each step is small. Nothing outside
-- it uses it. Safe to run again, and when there's nothing to remove.
SET search_path = '';
SET client_min_messages = warning;
SET lock_timeout = '60s';
SELECT format('DROP %s %s CASCADE', CASE relkind WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW' WHEN 'f' THEN 'FOREIGN TABLE' ELSE 'TABLE' END || ' IF EXISTS', oid::regclass)
FROM pg_class WHERE relnamespace = to_regnamespace('budget_replaced') AND relkind IN ('r', 'p', 'v', 'm', 'f') ORDER BY relkind IN ('r', 'p'), relname \gexec
DROP SCHEMA IF EXISTS budget_replaced CASCADE;
