-- For a backup from before permissions were saved: keep the ones the live database had, and put
-- its outside policies and triggers back.
DO $$ BEGIN
  EXECUTE coalesce((SELECT string_agg(l.allow, ' ') FROM live_permissions l JOIN pg_temp.app_things t ON t.thing = l.thing AND t.part IS NOT DISTINCT FROM l.part), '');
END $$;
-- Nobody knows who could use what only the backup has. The server needs it, and it's the least that works.
CREATE TEMP TABLE unknown_things AS SELECT t.thing FROM pg_temp.app_things t
  WHERE t.part IS NULL AND NOT EXISTS (SELECT 1 FROM live_things l WHERE l.thing = t.thing AND l.part IS NULL);
DO $$ BEGIN EXECUTE coalesce((SELECT string_agg(format('GRANT ALL ON %s TO service_role;', thing), ' ') FROM unknown_things), ''); END $$;
SELECT 'NOTE: Check who may use ' || thing || '. This backup doesn''t say, so only the server can for now' FROM unknown_things ORDER BY 1;
DO $$ BEGIN EXECUTE coalesce((SELECT string_agg(put_back, ' ') FROM live_links), ''); END $$;
