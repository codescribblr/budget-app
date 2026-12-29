#!/usr/bin/env python3
"""Restore a budget from inside the app, on a disposable LOCAL Postgres 17 only.

Builds a database from every migration, puts PostgREST in front of it the way Supabase
does, and runs app-restore.test.ts against it. Every record is made up. Needs Docker.
"""
import importlib.util, os, secrets, subprocess, sys, time, urllib.error, urllib.request
from pathlib import Path
sys.dont_write_bytecode = True

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location('database', ROOT / 'scripts/test-database-restore.py')
database = importlib.util.module_from_spec(spec)
spec.loader.exec_module(database)

# What only matters once requests come in through PostgREST. It passes who is asking as one setting,
# and Supabase's own "postgres" role owns the app's functions, which some of the app's rules look for.
PEOPLE_CAN_ASK = f"""
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
DO $$ DECLARE f record; BEGIN
  FOR f IN SELECT oid::regprocedure AS name FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND prokind = 'f' LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO postgres', f.name);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticator') THEN CREATE ROLE authenticator; END IF;
END $$;
ALTER ROLE authenticator LOGIN NOINHERIT PASSWORD '{database.PASSWORD}';
-- Supabase's limit for each request. A restore has to be allowed more.
ALTER ROLE authenticator SET statement_timeout = '8s';
GRANT anon, authenticated, service_role TO authenticator;
"""


def main():
    lab = database.Lab('app')
    server = f'jarback-app-restore-{secrets.token_hex(4)}'
    secret = secrets.token_hex(32)
    try:
        lab.build()
        lab.sql(PEOPLE_CAN_ASK)
        address = f'postgres://authenticator:{database.PASSWORD}@host.docker.internal:{database.parsed.port or 5432}/{lab.name}'
        subprocess.run(['docker', 'run', '-d', '--rm', '--name', server, '--add-host', 'host.docker.internal:host-gateway', '-p', '127.0.0.1::3000',
            '-e', f'PGRST_DB_URI={address}', '-e', 'PGRST_DB_SCHEMAS=public', '-e', 'PGRST_DB_ANON_ROLE=anon', '-e', 'PGRST_DB_MAX_ROWS=1000', '-e', f'PGRST_JWT_SECRET={secret}',
            'postgrest/postgrest:v13.0.7'], check=True, stdout=subprocess.DEVNULL)
        port = subprocess.run(['docker', 'port', server, '3000/tcp'], check=True, capture_output=True, text=True).stdout.split(':')[-1].strip()
        api = f'http://127.0.0.1:{port}'
        for _ in range(60):
            try:
                urllib.request.urlopen(f'{api}/tags?limit=0')
                break
            except urllib.error.HTTPError as error:
                if error.code < 500:
                    break
            except OSError:
                pass
            time.sleep(0.5)
        else:
            sys.exit('PostgREST did not start:\n' + subprocess.run(['docker', 'logs', server], capture_output=True, text=True).stderr[-2000:])
        address = f'postgresql://{database.parsed.username}:{database.parsed.password}@{database.parsed.hostname}:{database.parsed.port or 5432}/{lab.name}?sslmode=disable'
        return subprocess.run(['npx', 'vitest', 'run', 'scripts/app-restore.test.ts', *sys.argv[1:]], cwd=ROOT,
            env={**os.environ, 'APP_RESTORE_DATABASE': address, 'APP_RESTORE_API': api, 'APP_RESTORE_SECRET': secret}).returncode
    finally:
        subprocess.run(['docker', 'rm', '-f', server], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        lab.remove()


if __name__ == '__main__':
    sys.exit(main())
