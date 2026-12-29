-- Move everything in the app's schema out of the way, so nothing a newer release added is left
-- behind. Dropping it all here would need more locks than a small database has room for, so
-- remove-old.sql does that afterward. The schema itself stays, with its permissions.
-- Runs after describe.sql, in the same transaction as the rest of the restore.
SET statement_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET lock_timeout = '60s';

-- Policies and triggers can be put back. Anything else outside would be lost, so stop.
SELECT 'NOTE: ' || pg_describe_object(classid, objid, 0) || ' uses the app''s tables or functions, and a restore can''t put it back'
FROM pg_temp.outside_users WHERE (classid, objid) NOT IN (SELECT classid, objid FROM pg_temp.outside_links);
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_temp.outside_users WHERE (classid, objid) NOT IN (SELECT classid, objid FROM pg_temp.outside_links)) THEN
    RAISE EXCEPTION USING ERRCODE = 'BR001', MESSAGE = 'Something outside the app would be lost';
  END IF;
END $$;

-- Backups from before permissions were saved use what's here now.
CREATE TEMP TABLE live_things AS SELECT thing, part FROM pg_temp.app_things;
CREATE TEMP TABLE live_permissions AS SELECT thing, part, allow FROM pg_temp.app_permissions;
CREATE TEMP TABLE live_links AS SELECT take_away, put_back FROM pg_temp.outside_links;

CREATE SCHEMA budget_replaced;
DO $$ DECLARE one record; BEGIN
  EXECUTE coalesce((SELECT string_agg(take_away, ' ') FROM live_links), '');
  -- A table takes its indexes, rules and own sequences along.
  FOR one IN SELECT objid::regclass AS name FROM pg_temp.app_objects JOIN pg_class ON oid = objid WHERE classid = 'pg_class'::regclass AND relkind IN ('r', 'p', 'v', 'm', 'f') LOOP
    EXECUTE format('ALTER TABLE %s SET SCHEMA budget_replaced', one.name);
  END LOOP;
  FOR one IN SELECT objid::regclass AS name FROM pg_temp.app_objects JOIN pg_class ON oid = objid WHERE classid = 'pg_class'::regclass AND relkind = 'S' LOOP
    EXECUTE format('ALTER SEQUENCE %s SET SCHEMA budget_replaced', one.name);
  END LOOP;
  FOR one IN SELECT objid::regprocedure AS name FROM pg_temp.app_objects WHERE classid = 'pg_proc'::regclass LOOP
    EXECUTE format('ALTER ROUTINE %s SET SCHEMA budget_replaced', one.name);
  END LOOP;
  FOR one IN SELECT objid::regtype AS name FROM pg_temp.app_objects JOIN pg_type ON oid = objid WHERE classid = 'pg_type'::regclass AND typelem = 0 LOOP
    EXECUTE format('ALTER TYPE %s SET SCHEMA budget_replaced', one.name);
  END LOOP;
END $$;

SELECT 'NOTE: ' || pg_describe_object(classid, objid, 0) || ' is in the app''s schema, and a restore doesn''t know how to replace it' FROM pg_temp.app_objects;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_temp.app_objects) THEN RAISE EXCEPTION USING ERRCODE = 'BR001', MESSAGE = 'Something in the app''s schema is left'; END IF;
END $$;
