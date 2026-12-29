-- Runs after describe.sql when a backup is made. What it prints goes at the end of the dump.
SELECT allow FROM pg_temp.app_permissions ORDER BY thing, part, allow;
SELECT put_back FROM pg_temp.outside_links ORDER BY put_back;
