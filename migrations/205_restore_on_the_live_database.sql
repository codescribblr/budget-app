-- =====================================================
-- Migration 205: Restoring a backup works on the live database
-- =====================================================
-- Description: Every restore failed on the live site. In each request, Supabase
--              refuses an UPDATE or DELETE that has no WHERE, also inside a
--              function, and restore_backup starts by emptying its work table
--              that way. Nothing was ever changed or lost by it. A plain
--              Postgres doesn't have that rule, so no test saw this. Now
--              test-moves-and-restores.py looks for these in every function.
--
--              Only that one statement changes. The rest of restore_backup is
--              still the one from migration 202, so a newer version starts from
--              that one, with this in it.
-- =====================================================
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $do$
DECLARE
  v_was text := pg_get_functiondef('public.restore_backup(uuid, bigint, uuid, text[], text, bigint, jsonb, text[], date)'::regprocedure);
  v_now text := replace(v_was, 'DELETE FROM pg_temp.restoring;', 'DELETE FROM pg_temp.restoring WHERE true;');
BEGIN
  IF v_now = v_was THEN RAISE EXCEPTION 'restore_backup is not the one from migration 202'; END IF;
  EXECUTE v_now;
END $do$;

COMMIT;
