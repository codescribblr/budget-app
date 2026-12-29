-- New tables and functions start out open to every API role on Supabase. Close them all,
-- so only the permissions that come next are left.
SET search_path = '';
DO $$ BEGIN EXECUTE coalesce((SELECT string_agg(remove, ' ') FROM pg_temp.app_permissions), ''); END $$;
