#!/usr/bin/env python3
"""Back up and restore the whole database on a disposable LOCAL Postgres 17 only.

Runs the same two scripts as a release and the Rollback Database workflow. Only the
private storage in between is replaced, by a folder. Supabase's own schemas are
stand-ins, and the database is used by a role that isn't a superuser, as it is there.
"""
import importlib.util, json, os, re, subprocess, sys, tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urlsplit
sys.dont_write_bytecode = True

ROOT = Path(__file__).resolve().parent.parent


def load(name, file):
    spec = importlib.util.spec_from_file_location(name, ROOT / 'scripts' / file)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


runner, pg = load('runner', 'migration-runner.py'), load('pg', 'pg-with-url.py')
MARKER = load('restore', 'restore-database.py').MARKER
url = os.environ['TEST_DATABASE_URL']
parsed = urlsplit(url)
assert parsed.hostname in ('localhost', '127.0.0.1') and parsed.path.startswith('/budget_release_test'), 'Disposable local test database required'
OWNER = 'restore_test_owner'  # What Supabase calls "postgres": it owns the app's tables but isn't a superuser.
PASSWORD = 'local-proof-only'
server = pg.connection_env(url)


def psql(source, env):
    result = subprocess.run(['psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1'], input=source, text=True, capture_output=True, env=env)
    if result.returncode:
        raise AssertionError(result.stderr[-3000:])
    return result.stdout.strip()


SUPABASE = f"""
DO $$ DECLARE name text; BEGIN
  FOREACH name IN ARRAY ARRAY['postgres','anon','authenticated','service_role','supabase_auth_admin','supabase_storage_admin','supabase_realtime_admin','{OWNER}'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname=name) THEN EXECUTE format('CREATE ROLE %I', name); END IF;
  END LOOP;
END $$;
ALTER ROLE service_role BYPASSRLS;
ALTER ROLE {OWNER} LOGIN NOSUPERUSER BYPASSRLS PASSWORD '{PASSWORD}';
-- Supabase lets this role add policies to its tables. Plain Postgres needs a membership for that.
GRANT supabase_storage_admin, supabase_realtime_admin TO {OWNER};

CREATE SCHEMA extensions; CREATE EXTENSION "uuid-ossp" SCHEMA extensions; CREATE EXTENSION pgcrypto SCHEMA extensions;
CREATE SCHEMA auth AUTHORIZATION supabase_auth_admin;
CREATE TABLE auth.users(id uuid PRIMARY KEY, email text, raw_user_meta_data jsonb, raw_app_meta_data jsonb,
  created_at timestamptz DEFAULT now(), last_sign_in_at timestamptz, email_confirmed_at timestamptz,
  deleted_at timestamptz, banned_until timestamptz);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT current_user::text $$;
ALTER TABLE auth.users OWNER TO supabase_auth_admin; ALTER TABLE auth.users ENABLE ROW LEVEL SECURITY;
-- It may use the logins and add a trigger, but it doesn't own them, so it can't drop one.
GRANT ALL ON auth.users TO {OWNER};
CREATE SCHEMA storage AUTHORIZATION supabase_storage_admin;
CREATE TABLE storage.buckets(id text PRIMARY KEY, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT extensions.uuid_generate_v4(), bucket_id text, name text, owner uuid);
CREATE FUNCTION storage.foldername(name text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$ SELECT string_to_array(name,'/') $$;
ALTER TABLE storage.buckets OWNER TO supabase_storage_admin; ALTER TABLE storage.objects OWNER TO supabase_storage_admin; ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
CREATE SCHEMA realtime AUTHORIZATION supabase_realtime_admin;
CREATE TABLE realtime.messages(topic text, extension text, payload jsonb);
CREATE FUNCTION realtime.topic() RETURNS text LANGUAGE sql STABLE AS $$ SELECT ''::text $$;
CREATE FUNCTION realtime.send(payload jsonb, event text, topic text, private boolean) RETURNS void LANGUAGE sql AS $$ SELECT $$;
ALTER TABLE realtime.messages OWNER TO supabase_realtime_admin; ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY;
GRANT USAGE ON SCHEMA auth, storage, realtime, extensions TO {OWNER}, anon, authenticated, service_role;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

-- Everything new in public starts out open to every API role, so what migrations took away has to be taken away again.
ALTER DEFAULT PRIVILEGES FOR ROLE {OWNER} IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE {OWNER} IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE {OWNER} IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;

-- A superuser owns these, and a backup of the whole database lists them.
CREATE FUNCTION extensions.pgrst_ddl_watch() RETURNS event_trigger LANGUAGE plpgsql AS $$ BEGIN NOTIFY pgrst, 'reload schema'; END $$;
CREATE EVENT TRIGGER pgrst_ddl_watch ON ddl_command_end EXECUTE FUNCTION extensions.pgrst_ddl_watch();
CREATE PUBLICATION supabase_realtime; ALTER PUBLICATION supabase_realtime OWNER TO {OWNER};
CREATE PUBLICATION supabase_realtime_messages_publication FOR TABLE realtime.messages;
"""


def migration(file):
    body = runner.unwrapped(file.read_text())
    # Three can't run on an empty database: a second copy, one that links goals before it makes them,
    # and one that needs a column the live database got by hand.
    if file.name == '008_add_merchant_groups.sql':
        body = ''
    if file.name.startswith('012_'):
        start, end = body.index('-- Add linked_goal_id'), body.index('-- Create goals table')
        body = body[:start] + body[end:] + '\n' + body[start:end]
    if file.name.startswith('172_'):
        body = 'ALTER TABLE imported_transactions ADD COLUMN IF NOT EXISTS source_identifier text;' + body
    return f"BEGIN;\n{body}\nINSERT INTO public._migrations(migration_name) VALUES('{file.name}');\nCOMMIT;\n"


class Lab:
    """One disposable database. A copy of another when there is one."""
    def __init__(self, part, copied=None):
        self.name = f'{parsed.path[1:]}_restore_{part}'
        self.url = f'postgresql://{OWNER}:{PASSWORD}@{parsed.hostname}:{parsed.port or 5432}/{self.name}?sslmode=disable'
        self.remove()
        psql(f'CREATE DATABASE {self.name}' + (f' TEMPLATE {copied.name}' if copied else ''), server)
        if not copied:
            self.sql(SUPABASE)
        self.sql(f'ALTER DATABASE {self.name} OWNER TO {OWNER}; ALTER DATABASE {self.name} SET search_path = "$user", public, extensions')

    def remove(self):
        psql(f'DROP DATABASE IF EXISTS {self.name} WITH (FORCE)', server)

    def sql(self, source):
        return psql(source, {**server, 'PGDATABASE': self.name})

    def as_owner(self, source):
        return psql(source, pg.connection_env(self.url))

    def migrate(self):
        self.as_owner('CREATE TABLE public._migrations(id SERIAL PRIMARY KEY, migration_name TEXT NOT NULL UNIQUE, executed_at TIMESTAMPTZ NOT NULL DEFAULT now());'
            + ''.join(migration(file) for file in sorted((ROOT / 'migrations').glob('*.sql'))))

    def build(self):
        self.migrate()
        # The write pause from the hosting move is still installed. It's in a schema of its own.
        self.as_owner((ROOT / 'scripts/cutover/install-write-barrier.sql').read_text().replace("'postgres'", f"'{OWNER}'"))
        self.sql(FILL)

    def everything(self):
        found = [json.loads(spelled(line)) for line in self.sql(LIST).splitlines()]
        result = {(kind, name): value for kind, name, value in found}
        assert len(result) == len(found), 'Two things have the same name'
        return result

    def check_same(self, before, what):
        wrong = differences(before, self.everything())
        assert not wrong, f'{what}: {len(wrong)} things differ, such as ' + '; '.join(f'{key}: {str(was)[:300]} is now {str(now)[:300]}' for key, (was, now) in list(wrong.items())[:5])

    def run(self, *command, ok=True, path='', typed=''):
        """Run one of our scripts as the app's own login. Nothing it shows may hold a password or a saved record."""
        result = subprocess.run(command, cwd=ROOT, env={**os.environ, 'PATH': path + os.environ['PATH'], 'SUPABASE_DB_URL': self.url}, input=typed, capture_output=True, text=True)
        shown = result.stdout + result.stderr
        assert (result.returncode == 0) == ok, shown[-3000:]
        assert PASSWORD not in shown and 'Made up' not in shown and PERSON not in shown, 'Private details were shown'
        return shown

    def restore(self, backup, ok=True):
        with tempfile.NamedTemporaryFile(suffix='.sql') as file:
            file.write(backup)
            file.flush()
            return self.run('python3', 'scripts/restore-database.py', file.name, ok=ok)

    def restore_by_hand(self, backup, ok=True, answer='yes'):
        """The same, with the script a person runs. It asks first, and reads the database's address from a file."""
        with tempfile.TemporaryDirectory() as directory:
            file, settings = Path(directory) / 'backup.sql', Path(directory) / '.env.test'
            file.write_bytes(backup)
            settings.write_text(f"SUPABASE_DB_URL='{self.url}'\n")
            return self.run('env', '-u', 'CI', '-u', 'SKIP_CONFIRM', 'bash', 'scripts/restore-supabase.sh', str(file), str(settings), ok=ok, typed=answer + '\n')


# One row in every table. Every number is 1, and every id and text is the same, so whatever a row points at exists.
PERSON = '00000000-0000-4000-8000-000000000001'
TEXT = 'Made up \\ "row"\ttab\n\\.\n-- Name: x; Type: EXTENSION; Schema: -; Owner: -\né€'
# Where a table's rules ask for more than that.
CHOSEN = {
    'account_checks': {'result': 'skip'}, 'agent_clients': {'redirect_uris': ['https://app.invalid/']}, 'ai_reports': {'next_review': '2026-01-05'},
    'global_merchant_pattern_rejections': {'rejected_suggested_display_name': 'Made up'}, 'usage_events': {'event': 'opened'},
    'goals': {'goal_type': 'envelope', 'purpose': 'purchase', 'linked_category_id': 1},
    'campaign_visits': {'user_id': PERSON, 'signup_started_at': '2026-01-05', 'campaign': 'spring'},
}
FILL = r"""
DO $fill$ DECLARE t record; c record; made jsonb; choice text; BEGIN
  SET LOCAL session_replication_role = replica;
  INSERT INTO auth.users(id, email) VALUES ('PERSON', 'someone@example.invalid');
  FOR t IN SELECT oid, relname, oid::regclass AS name FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' ORDER BY relname LOOP
    made := '{}';
    FOR c IN SELECT a.attname, a.attnotnull, format_type(a.atttypid, NULL) AS kind, CASE WHEN a.atttypmod > 4 THEN a.atttypmod - 4 ELSE 1000 END AS size,
        (SELECT string_agg(pg_get_constraintdef(k.oid), ' ') FROM pg_constraint k WHERE k.conrelid = t.oid AND k.contype = 'c' AND a.attnum = ANY (k.conkey)) AS checks
      FROM pg_attribute a WHERE a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = '' LOOP
      choice := substring(c.checks FROM c.attname || '\)?(?:::text)? = (?:ANY \(+ARRAY\[)?''([^'']+)''');
      CONTINUE WHEN c.checks IS NOT NULL AND choice IS NULL AND NOT c.attnotnull;
      made := made || jsonb_build_object(c.attname, CASE
        WHEN c.kind IN ('json', 'jsonb') THEN CASE WHEN c.checks LIKE '%''array''%' THEN '[]' ELSE jsonb_build_object('made', $text$TEXT$text$::text) END
        WHEN choice IS NOT NULL THEN to_jsonb(choice)
        WHEN c.kind = 'uuid' THEN '"PERSON"'
        WHEN c.kind IN ('bigint', 'integer', 'smallint', 'numeric', 'double precision', 'real') THEN '1'
        WHEN c.kind = 'boolean' THEN 'true'
        WHEN c.kind = 'date' OR c.kind LIKE 'timestamp%' THEN '"2026-01-05"'
        WHEN c.kind LIKE '%[]' THEN '[]'
        ELSE to_jsonb(left($text$TEXT$text$, c.size)) END);
    END LOOP;
    made := made || coalesce($chosen$CHOSEN$chosen$::jsonb -> t.relname, '{}');
    BEGIN
      EXECUTE format('INSERT INTO %1$s OVERRIDING SYSTEM VALUE SELECT * FROM jsonb_populate_record(NULL::%1$s, $1) ON CONFLICT DO NOTHING', t.name) USING made;
    EXCEPTION WHEN check_violation OR not_null_violation THEN END;
  END LOOP;
END $fill$;
SELECT setval('public.transactions_id_seq', 42), setval('public.user_profiles_id_seq', 1);
ALTER PUBLICATION supabase_realtime ADD TABLE public.categories;
""".replace('PERSON', PERSON).replace('TEXT', TEXT).replace('CHOSEN', json.dumps(CHOSEN))

# Everything there is to compare, one [kind, name, value] a line. It asks Postgres itself, not the views the restore uses.
OURS = "nspname !~ '^pg_' AND nspname <> 'information_schema'"
GIVEN = "(SELECT json_agg(json_build_array(CASE grantee WHEN 0 THEN 'PUBLIC' ELSE grantee::regrole::text END, privilege_type, is_grantable) ORDER BY grantee::regrole::text, privilege_type) FROM aclexplode({}))"
LIST = rf"""SET search_path = '';
SELECT json_build_array('table', c.oid::regclass, json_build_array(c.relkind, c.relowner::regrole, c.relrowsecurity, c.relforcerowsecurity, c.reloptions, c.relreplident, c.relpersistence,
  {GIVEN.format('''coalesce(c.relacl, acldefault(CASE c.relkind WHEN 'S' THEN 's' ELSE 'r' END::"char", c.relowner))''')}))
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE {OURS} AND c.relkind <> 'i';
SELECT json_build_array('column', a.attrelid::regclass || '.' || a.attname, json_build_array(rank() OVER (PARTITION BY a.attrelid ORDER BY a.attnum), format_type(a.atttypid, a.atttypmod), a.attnotnull,
  a.attidentity, a.attgenerated, a.attcollation::regcollation, pg_get_expr(d.adbin, d.adrelid), {GIVEN.format('a.attacl')}))
  FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
  WHERE {OURS} AND c.relkind <> 'i' AND a.attnum > 0 AND NOT a.attisdropped;
SELECT json_build_array('constraint', c.conrelid::regclass || ' ' || c.conname, json_build_array(pg_get_constraintdef(c.oid), c.convalidated)) FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace WHERE {OURS};
SELECT json_build_array('index', c.oid::regclass, pg_get_indexdef(c.oid)) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE {OURS} AND c.relkind = 'i';
SELECT json_build_array('policy', schemaname || '.' || tablename || ' ' || policyname, json_build_array(permissive, roles, cmd, qual, with_check)) FROM pg_policies;
SELECT json_build_array('trigger', t.tgrelid::regclass || ' ' || t.tgname, json_build_array(pg_get_triggerdef(t.oid), t.tgenabled)) FROM pg_trigger t WHERE NOT t.tgisinternal;
SELECT json_build_array('function', p.oid::regprocedure, json_build_array(pg_get_functiondef(p.oid), p.proowner::regrole, {GIVEN.format("coalesce(p.proacl, acldefault('f', p.proowner))")}))
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE {OURS} AND p.prokind <> 'a';
SELECT json_build_array('sequence', schemaname || '.' || sequencename, to_json(s)) FROM pg_sequences s;
SELECT json_build_array('sequence owner', d.objid::regclass, d.refobjid::regclass || ' ' || d.refobjsubid) FROM pg_depend d JOIN pg_class c ON c.oid = d.objid AND c.relkind = 'S'
  WHERE d.classid = 'pg_class'::regclass AND d.refclassid = 'pg_class'::regclass AND d.deptype IN ('a', 'i');
SELECT json_build_array('schema', nspname, json_build_array(nspowner::regrole, {GIVEN.format("coalesce(nspacl, acldefault('n', nspowner))")})) FROM pg_namespace WHERE {OURS};
SELECT json_build_array('new things', defaclrole::regrole || ' ' || defaclnamespace::regnamespace || ' ' || defaclobjtype::text, {GIVEN.format('defaclacl')}) FROM pg_default_acl;
SELECT json_build_array('comment', pg_describe_object(classoid, objoid, objsubid), description) FROM pg_description WHERE objoid >= 16384;
SELECT json_build_array('type', t.oid::regtype, json_build_array(t.typtype, (SELECT json_agg(enumlabel ORDER BY enumsortorder) FROM pg_enum WHERE enumtypid = t.oid)))
  FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE {OURS} AND t.typelem = 0;
SELECT json_build_array('live updates', pubname || ' ' || schemaname || '.' || tablename, json_build_array(attnames, rowfilter)) FROM pg_publication_tables;
SELECT json_build_array('event trigger', evtname, evtfoid::regproc) FROM pg_event_trigger;
SELECT json_build_array('extension', extname, extnamespace::regnamespace) FROM pg_extension;
SELECT format($$SELECT json_build_array('rows', %L, coalesce(json_agg(to_jsonb(t) ORDER BY t::text), '[]')) FROM %s t$$, c.oid::regclass, c.oid::regclass)
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE {OURS} AND c.relkind = 'r' \gexec
"""


def spelled(line):
    """Postgres writes the same list of allowed values another way once it has been restored: (ARRAY[a, b])::text[] or ARRAY[(a)::text, (b)::text]."""
    if line.startswith('["rows"'):
        return line
    return re.sub(r'\(ARRAY\[([^]]*)\]\)::text\[\]', lambda found: 'ARRAY[' + ', '.join(f'({value})::text' for value in found[1].split(', ')) + ']', line)


def differences(before, now):
    return {key: (before.get(key), now.get(key)) for key in sorted(before.keys() | now.keys()) if before.get(key) != now.get(key)}


# Leaves the app with a new table that uses budgets, a function gone, permissions opened and taken, and outside policies changed.
NEWER_RELEASE = """
BEGIN; SET LOCAL budget_ops.operator_bypass = 'on';
CREATE TYPE newer_kind AS ENUM ('one'); CREATE TABLE newer_things(id bigserial PRIMARY KEY, budget_id bigint NOT NULL REFERENCES budget_accounts(id), kind newer_kind);
INSERT INTO newer_things(budget_id) VALUES (1); CREATE VIEW newer_view AS SELECT id FROM budget_accounts;
CREATE FUNCTION newer_answer(b budget_accounts) RETURNS SETOF newer_things LANGUAGE sql AS $$ SELECT * FROM newer_things WHERE budget_id = b.id $$;
DROP FUNCTION create_user_profile() CASCADE; DROP FUNCTION is_current_user_admin() CASCADE; DROP TABLE tags CASCADE;
ALTER TABLE accounts DROP COLUMN balance CASCADE; ALTER TABLE accounts ADD COLUMN newer_note text; UPDATE categories SET name = 'Changed'; DELETE FROM transaction_splits; SELECT nextval('transactions_id_seq');
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO anon; REVOKE ALL ON categories FROM authenticated;
DROP POLICY "Owners can use their budgets' backup files" ON storage.objects;
CREATE POLICY "Newer" ON storage.objects FOR SELECT USING (EXISTS (SELECT 1 FROM newer_things)); CREATE POLICY "Owners can use their budgets' backup files" ON storage.objects FOR INSERT WITH CHECK (false);
ALTER PUBLICATION supabase_realtime DROP TABLE categories; ALTER PUBLICATION supabase_realtime ADD TABLE newer_things;
INSERT INTO _migrations(migration_name) VALUES ('999_newer.sql');
COMMIT;
"""


def round_trips(lab, workflow, good):
    # Writes are paused during a restore, and the pause is about today, so it stays.
    lab.as_owner("SELECT budget_ops.set_write_freeze(true, 'Restore rehearsal')")
    before = lab.everything()
    workflow(lab)
    lab.check_same(before, 'Restoring over the same database')
    print('PASS: a restore over the same database leaves every table, row, policy, trigger, function and permission as it was')

    lab.as_owner(NEWER_RELEASE)
    lab.as_owner('CREATE SCHEMA budget_replaced; CREATE TABLE budget_replaced.accounts AS SELECT * FROM accounts')  # An earlier restore was cut off at the end.
    changed = {kind for kind, _ in differences(before, lab.everything())}
    assert changed >= {'table', 'column', 'constraint', 'policy', 'trigger', 'function', 'sequence', 'type', 'live updates', 'rows'}, changed
    workflow(lab)
    lab.check_same(before, 'Restoring over a newer release')
    print('PASS: a restore over a newer release takes away what it added and brings back what it changed, inside the app and out')

    lab.as_owner("SELECT budget_ops.set_write_freeze(false, 'Restore rehearsal is over')")
    # The made-up admin has opted in. Verify both signup triggers still work under the auth role.
    lab.sql(f"UPDATE auth.users SET email_confirmed_at = now() WHERE id = '{PERSON}'")
    lab.sql("SET ROLE supabase_auth_admin; INSERT INTO auth.users(id) VALUES ('00000000-0000-4000-8000-000000000003')")
    assert lab.sql("SELECT is_admin FROM user_profiles WHERE user_id = '00000000-0000-4000-8000-000000000003'") == 'f'
    assert lab.sql("SELECT count(*) FROM signup_email_outbox WHERE user_id = '00000000-0000-4000-8000-000000000003' AND sent_at IS NULL") == '1'
    print('PASS: a new login still gets a profile and queues one admin alert after a restore')


def failures(lab, workflow, good):
    lab.as_owner(NEWER_RELEASE)
    before = lab.everything()

    def refuse(reason, backup):
        shown = lab.restore(backup, ok=False)
        assert reason in shown and 'nothing was changed' in shown, shown
    refuse('did not start', good[:len(good) // 2])
    refuse('did not start', b'SELECT 1;\n-- PostgreSQL database dump complete\n')
    refuse('at "saved" with database error 22012', good + b'SELECT 1/0;\n')
    # An outside policy of the newer release can't go back without its table.
    refuse('at "keep-live" with database error 42P01', good[:good.index(MARKER)])
    shown = lab.restore_by_hand(good + b'SELECT 1/0;\n', ok=False)
    assert 'nothing was changed' in shown and 'Restore failed' in shown and 'successfully' not in shown, shown
    assert 'canceled' in lab.restore_by_hand(good, answer='no')
    lab.check_same(before, 'A failed restore')
    lab.as_owner('CREATE SCHEMA elsewhere; CREATE VIEW elsewhere.report AS SELECT id FROM budget_accounts')
    before = lab.everything()
    refuse('view elsewhere.report', good)
    lab.check_same(before, 'A refused restore')
    print('PASS: a restore that fails at any step changes nothing, says where it stopped and shows no saved records')


# Has a budget of its own (2) with everything in it, and added one of everything to the first person's budget (1).
PARTNER = '00000000-0000-4000-8000-000000000004'
# Only had a budget of its own, with an asset a goal holds on to.
ALONE = '00000000-0000-4000-8000-000000000005'
ADD_TO_SHARED = """
DO $$ DECLARE l record; made jsonb; BEGIN
  SET LOCAL session_replication_role = replica;
  FOR l IN SELECT c.conrelid::regclass AS name, a.attname AS person, format_type(i.atttypid, NULL) AS id FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
      LEFT JOIN pg_attribute i ON i.attrelid = c.conrelid AND i.attname = 'id' WHERE c.contype = 'f' AND c.confrelid = 'auth.users'::regclass AND c.conrelid <> 'budget_accounts'::regclass LOOP
    made := jsonb_build_object(l.person, 'PARTNER') || CASE l.id WHEN 'uuid' THEN jsonb_build_object('id', gen_random_uuid()) WHEN 'text' THEN '{}' ELSE jsonb_build_object('id', 3) END;
    BEGIN
      EXECUTE format('INSERT INTO %1$s OVERRIDING SYSTEM VALUE SELECT (jsonb_populate_record(t, $1)).* FROM %1$s t WHERE t.%2$I = $2 LIMIT 1 ON CONFLICT DO NOTHING', l.name, l.person) USING made, 'PERSON'::uuid;
    EXCEPTION WHEN check_violation THEN END;
  END LOOP;
END $$;
""".replace('PERSON', PERSON).replace('PARTNER', PARTNER)
# What's about a person, so it goes with their login.
ABOUT_A_PERSON = {'account_invitations', 'account_moves', 'account_users', 'admin_api_keys', 'admin_notification_recipients', 'agent_codes', 'ai_categorization_history', 'ai_conversations', 'ai_insights_cache',
    'ai_usage_tracking', 'api_keys', 'budget_checkins', 'budget_counting', 'envelope_pins', 'forecast_settings', 'interface_feedback', 'notifications', 'push_subscriptions', 'recurring_charge_alerts',
    'recurring_charge_messages', 'recurring_charge_preferences', 'user_ai_preferences', 'user_notification_preferences', 'user_profiles', 'user_subscriptions',
    'admin_plan_changes', 'campaign_visits', 'signup_email_outbox'}

# What goes along with their keys, chats and moves.
GOES_ALONG = {'account_move_rows', 'agent_tokens', 'ai_reports', 'api_key_idempotency'}


def deleted_logins(lab, workflow, good):
    # Somebody deleted their login after the backup was made.
    lab.sql(FILL.replace(PERSON, PARTNER).replace("THEN '1'", "THEN '2'").replace('Made up', 'Made up too').replace('someone@', 'partner@').replace('ALTER PUBLICATION', '-- ALTER PUBLICATION'))
    lab.sql(ADD_TO_SHARED)
    lab.sql(f"""BEGIN; SET LOCAL session_replication_role = replica; INSERT INTO auth.users(id) VALUES ('{ALONE}');
      INSERT INTO budget_accounts SELECT (jsonb_populate_record(b, '{{"id": 5, "owner_id": "{ALONE}", "public_id": "{ALONE}"}}')).* FROM budget_accounts b WHERE id = 1;
      INSERT INTO non_cash_assets SELECT (jsonb_populate_record(a, '{{"id": 5, "account_id": 5, "user_id": "{ALONE}"}}')).* FROM non_cash_assets a WHERE id = 1;
      INSERT INTO goals SELECT (jsonb_populate_record(g, '{{"id": 5, "account_id": 5, "user_id": "{ALONE}", "goal_type": "asset-linked", "purpose": "retirement", "linked_category_id": null, "linked_non_cash_asset_id": 5}}')).* FROM goals g WHERE id = 1; COMMIT;""")
    rows = lambda: {name.removeprefix('public.'): value for (kind, name), value in lab.everything().items() if kind == 'rows' and name.startswith('public.')}
    before = rows()
    shared = {table for table, saved in before.items() if any(PARTNER in row.values() and not {2, 5} & {row.get(key) for key in ('id', 'account_id', 'budget_account_id')} for row in saved)}
    assert shared >= {'accounts', 'categories', 'transactions', 'loans', 'settings', 'user_backups', 'category_balance_audit', 'account_users', 'api_keys', 'notifications'}, shared
    about = lambda saved: {table for table in ABOUT_A_PERSON if any(PARTNER in row.values() for row in saved[table])}
    assert about(before) == ABOUT_A_PERSON, f'Give these a row: {ABOUT_A_PERSON - about(before)}'
    with tempfile.TemporaryDirectory() as directory:
        lab.run('bash', 'scripts/backup-with-metadata.sh', directory)
        saved, = Path(directory).glob('*.sql')
        backup = saved.read_bytes()

    lab.sql(f"BEGIN; SET LOCAL session_replication_role = replica; DELETE FROM auth.users WHERE id IN ('{PARTNER}', '{ALONE}'); COMMIT")
    lab.as_owner("SELECT budget_ops.set_write_freeze(true, 'Restore rehearsal')")
    shown = lab.restore(backup)
    assert 'deleted after this backup was made: 2.' in shown and 'Of those, 1 added something' in shown, shown
    now = rows()
    assert not about(now), about(now)
    # Nothing is left of their own budgets, and the first person's budget has everything it had, with what the partner added.
    of_theirs = lambda row: bool({2, 5} & {value for key, value in row.items() if (key == 'id' or key.endswith('_id')) and isinstance(value, int)})
    left = {table: found for table, saved in now.items() if table not in ('global_merchants',) and (found := [row for row in saved if of_theirs(row)])}
    assert {row['id'] for row in now['budget_accounts']} == {1} and not [table for table, found in left.items() if any(row.get('account_id') == 2 or row.get('budget_account_id') == 2 for row in found)], left
    wrong = {}
    for table, saved in before.items():
        if table == 'budget_resource_versions':  # An open page looks again.
            continue
        wanted = [row for row in saved if not of_theirs(row) and not (table in ABOUT_A_PERSON | GOES_ALONG and PARTNER in row.values())]
        if [row for row in now[table] if not of_theirs(row)] != wanted:
            wrong[table] = [row for row in wanted if row not in now[table]] or now[table]
    assert not wrong, wrong
    assert lab.sql(f"SELECT id, email IS NULL FROM auth.users WHERE id <> '{PERSON}'") == f'{PARTNER}|t'
    assert lab.sql("SELECT frozen FROM budget_ops.write_control") == 't'
    print('PASS: after somebody deletes their login, an older backup still goes back, without their own budgets and with what they added to somebody else\'s')


def older_backups(lab, workflow, good):
    older = good[:good.index(MARKER)]
    before = lab.everything()
    shown = lab.restore_by_hand(older)
    assert 'Check who may use' not in shown and 'successfully' in shown, shown
    lab.check_same(before, 'Restoring an older backup over the same database')
    lab.as_owner('DROP TABLE tags CASCADE; DROP FUNCTION is_current_user_admin() CASCADE')
    shown = lab.restore(older)
    assert 'Check who may use TABLE public.tags.' in shown and 'Check who may use ROUTINE public.is_current_user_admin().' in shown, shown
    wrong = differences(before, lab.everything())
    assert {name for kind, name in wrong if kind in ('table', 'function')} == {'public.tags', 'public.tags_id_seq', 'public.is_current_user_admin()'}, wrong.keys()
    # These two policies went with the function, so today's database couldn't say what they were.
    assert {name for kind, name in wrong if kind not in ('table', 'function')} == {f'storage.objects Admins can {what} merchant logos' for what in ('upload', 'delete')}, wrong.keys()
    assert lab.sql("SELECT bool_or(has_table_privilege(who, 'public.tags', 'SELECT') OR has_function_privilege(who, 'public.is_current_user_admin()', 'EXECUTE')) FROM unnest(ARRAY['anon', 'authenticated']) who") == 'f'
    assert lab.sql("SELECT has_table_privilege('service_role', 'public.tags', 'SELECT')") == 't'
    print('PASS: an older backup keeps the permissions the live database has, and what only the backup knows stays closed')


def main(folder, labs):
    first = Lab('made')
    labs.append(first)
    first.build()
    before = first.everything()
    empty = [name for (kind, name), rows in before.items() if kind == 'rows' and name.startswith('public.') and not rows]
    assert len(empty) < 10, f'Give these a made-up row: {empty}'

    # Private storage, replaced by a folder. private-backup.test.mjs covers the real one.
    node = folder / 'bin/node'
    node.parent.mkdir()
    node.write_text(f'#!/bin/sh\ncase "$2" in upload) cp "$3" "{folder}/$(basename "$4")";; download) cp "{folder}/$(basename "$3")" "$4";; *) exit 1;; esac\n')
    node.chmod(0o700)
    path = f'{node.parent}:'
    first.run('bash', 'scripts/create-private-backup.sh', path=path)
    first.check_same(before, 'Making a backup changed the database')
    saved, = folder.glob('*.enc')
    first.run('python3', 'scripts/extract-private-backup.py', str(saved), str(folder / 'extracted'))
    good = (folder / 'extracted/backup.sql').read_bytes()

    assert 'run: bash scripts/restore-private-backup.sh "$BACKUP_OBJECT"' in (ROOT / '.github/workflows/rollback.yml').read_text(), 'The workflow runs something else'

    def workflow(lab):
        lab.run('bash', 'scripts/restore-private-backup.sh', f'production/{saved.name}', path=path)
    parts = [round_trips, failures, deleted_logins, older_backups]
    labs += [Lab(part.__name__, first) for part in parts]
    with ThreadPoolExecutor() as pool:
        for done in [pool.submit(part, lab, workflow, good) for part, lab in zip(parts, labs[1:])]:
            done.result()


if __name__ == '__main__':
    labs = []
    with tempfile.TemporaryDirectory() as directory:
        try:
            main(Path(directory), labs)
        finally:
            for lab in labs:
                lab.remove()
