#!/usr/bin/env python3
"""Exercise real envelope SQL against an empty, disposable local PostgreSQL database."""
import importlib.util
import os
from pathlib import Path
import subprocess
from urllib.parse import urlsplit

root = Path(__file__).resolve().parent.parent
url = os.environ['TEST_DATABASE_URL']
parsed = urlsplit(url)
assert parsed.hostname in ('localhost', '127.0.0.1') and parsed.path.startswith('/budget_envelope_test')
spec = importlib.util.spec_from_file_location('pg', root / 'scripts/pg-with-url.py')
pg = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pg)
env = pg.connection_env(url)

def sql(source):
    result = subprocess.run(['psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1'], input=source,
                            text=True, capture_output=True, env=env)
    assert result.returncode == 0, result.stderr
    return result.stdout.strip()

assert sql("SELECT count(*) FROM pg_tables WHERE schemaname='public'") == '0'
# Minimal table fixture; the command, access check, available-money calculation,
# revision trigger and operation/audit writes below use the real migration SQL.
sql("""
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role; END IF;
END $$;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$
 SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
CREATE TABLE budget_accounts(id bigint PRIMARY KEY, owner_id uuid, deleted_at timestamptz);
CREATE TABLE account_users(account_id bigint,user_id uuid,status text,role text);
CREATE TABLE categories(id bigint PRIMARY KEY,account_id bigint,name text,
 current_balance numeric(12,2),monthly_amount numeric(12,2) DEFAULT 0,
 is_system boolean DEFAULT false,is_buffer boolean DEFAULT false,
 is_archived boolean DEFAULT false,updated_at timestamptz);
CREATE TABLE accounts(account_id bigint,balance numeric,include_in_totals boolean);
CREATE TABLE credit_cards(account_id bigint,current_balance numeric,credit_limit numeric,
 available_credit numeric,include_in_totals boolean);
CREATE TABLE pending_checks(account_id bigint,type text,amount numeric);
CREATE TABLE user_feature_flags(account_id bigint,feature_name text,enabled boolean);
CREATE TABLE category_balance_audit(category_id bigint,account_id bigint,user_id uuid,
 old_balance numeric,new_balance numeric,change_amount numeric,change_type text,metadata jsonb);
CREATE TABLE category_monthly_funding(account_id bigint,user_id uuid,category_id bigint,
 month date,funded_amount numeric,target_amount numeric,updated_at timestamptz,
 UNIQUE(user_id,category_id,month));
""")
revision_source = (root / 'migrations/131_guarded_account_edits.sql').read_text()
start = revision_source.index('CREATE FUNCTION public.replace_financial_revision')
end = revision_source.index('$$;', start) + 3
sql(revision_source[start:end])
original = (root / 'migrations/133_atomic_envelope_commands.sql').read_text()
sql(original.split('-- Serialize direct balance writers too.')[0] + '\nCOMMIT;')
setup = """
INSERT INTO auth.users VALUES('00000000-0000-0000-0000-000000000001');
INSERT INTO budget_accounts VALUES(1,'00000000-0000-0000-0000-000000000001',null);
INSERT INTO accounts VALUES(1,1000,true);
INSERT INTO categories(id,account_id,name,current_balance) VALUES(1,1,'Envelope',19462.38),(2,1,'Other',0);
"""
sql(setup)
auth = "SET request.jwt.claim.sub='00000000-0000-0000-0000-000000000001';"
# Reproduce the exact reported negative Available to Save before the fix.
sql(auth + """
DO $$ BEGIN
 IF public.budget_available_money(1)<>-18462.38 THEN RAISE EXCEPTION 'Wrong fixture'; END IF;
 BEGIN
  PERFORM public.run_envelope_command(1,gen_random_uuid(),jsonb_build_object('kind','set-balance',
   'categoryId',1,'amount',19562.38,'expectedRevisions',jsonb_build_object('1',(SELECT revision FROM categories WHERE id=1))));
  RAISE EXCEPTION 'Expected old restriction';
 EXCEPTION WHEN invalid_parameter_value THEN
  IF SQLERRM<>'Amount exceeds available to save.' THEN RAISE; END IF;
 END;
END $$;
""")
print('PASS: reproduced negative-available save rejection before migration')
migration = (root / 'migrations/158_allow_manual_envelope_overallocation.sql').read_text()
sql(migration)
sql(migration)  # replacement is safe to reapply
sql(auth + """
DO $$
DECLARE command jsonb; saved jsonb; op uuid:=gen_random_uuid(); rev uuid;
BEGIN
 SELECT revision INTO rev FROM categories WHERE id=1;
 command:=jsonb_build_object('kind','set-balance','categoryId',1,'amount',19562.38,'expectedRevisions',jsonb_build_object('1',rev));
 saved:=public.run_envelope_command(1,op,command);
 IF saved->>'status'<>'saved' OR public.budget_available_money(1)<>-18562.38 THEN RAISE EXCEPTION 'Negative available save failed'; END IF;
 IF (SELECT count(*) FROM category_balance_audit)<>1 OR (SELECT change_amount FROM category_balance_audit)<>100 THEN RAISE EXCEPTION 'Wrong audit'; END IF;
 IF public.run_envelope_command(1,op,command)<>saved OR (SELECT count(*) FROM category_balance_audit)<>1 THEN RAISE EXCEPTION 'Retry duplicated change'; END IF;
 IF public.run_envelope_command(1,gen_random_uuid(),command)->>'status'<>'conflict' THEN RAISE EXCEPTION 'Stale revision accepted'; END IF;
 BEGIN
  PERFORM public.run_envelope_command(1,gen_random_uuid(),command-'expectedRevisions');
  RAISE EXCEPTION 'Missing revision accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 SELECT revision INTO rev FROM categories WHERE id=1;
 command:=command||jsonb_build_object('expectedRevisions',jsonb_build_object('1',rev));
 BEGIN
  PERFORM public.run_envelope_command(1,gen_random_uuid(),command||'{"amount":1.001}');
  RAISE EXCEPTION 'Invalid amount accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 PERFORM set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',true);
 BEGIN
  PERFORM public.run_envelope_command(1,gen_random_uuid(),command);
  RAISE EXCEPTION 'Other user accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
 BEGIN
  PERFORM public.run_envelope_command(1,gen_random_uuid(),'{"kind":"transfer","categoryId":2,"toCategoryId":1,"amount":1}');
  RAISE EXCEPTION 'Unfunded transfer accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN
  PERFORM public.run_envelope_command(1,gen_random_uuid(),'{"kind":"allocate","month":"2026-11-01","allocations":[{"categoryId":1,"amount":1}]}');
  RAISE EXCEPTION 'Unfunded allocation accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 -- A reduction works while still negative, and a positive starting amount may cross zero.
 PERFORM public.run_envelope_command(1,gen_random_uuid(),command||'{"amount":19400}');
 UPDATE accounts SET balance=19450;
 SELECT revision INTO rev FROM categories WHERE id=1;
 command:=command||jsonb_build_object('amount',19500,'expectedRevisions',jsonb_build_object('1',rev));
 saved:=public.run_envelope_command(1,gen_random_uuid(),command);
 IF saved->>'status'<>'saved' OR public.budget_available_money(1)<>-50 THEN RAISE EXCEPTION 'Crossing zero failed'; END IF;
 IF (SELECT count(*) FROM category_monthly_funding)<>0 THEN RAISE EXCEPTION 'Manual edit counted as funding'; END IF;
 IF (SELECT balance FROM accounts)<>19450 THEN RAISE EXCEPTION 'Bank balance changed'; END IF;
 IF has_function_privilege('anon','public.run_envelope_command(bigint,uuid,jsonb)','EXECUTE')
  OR NOT has_function_privilege('authenticated','public.run_envelope_command(bigint,uuid,jsonb)','EXECUTE') THEN RAISE EXCEPTION 'Function grants changed'; END IF;
END $$;
""")
print('PASS: negative balance, crossing zero, reductions, audit, safe replay, revision/access/amount guards, unchanged transfer/funding rules')

sql((root / 'migrations/166_allow_fully_funded_shortfall.sql').read_text())
sql(auth + """
DO $$
DECLARE command jsonb := '{"kind":"allocate","month":"2026-12-01","expectedAvailable":-50,"allocations":[{"categoryId":2,"amount":25}]}';
        op uuid := gen_random_uuid(); saved jsonb;
BEGIN
 BEGIN
  PERFORM public.run_envelope_command(1, op, command);
  RAISE EXCEPTION 'Ordinary funding accepted a shortfall';
 EXCEPTION WHEN invalid_parameter_value THEN
  IF SQLERRM <> 'Amount exceeds available to save.' THEN RAISE; END IF;
 END;
 command := command || '{"allowShortfall":true}';
 saved := public.run_envelope_command(1, op, command);
 IF saved->>'status' <> 'saved' OR public.budget_available_money(1) <> -75
    OR (SELECT funded_amount FROM category_monthly_funding WHERE category_id=2) IS DISTINCT FROM 25
 THEN RAISE EXCEPTION 'Fully Fund failed'; END IF;
 IF public.run_envelope_command(1, op, command) <> saved OR public.budget_available_money(1) <> -75
 THEN RAISE EXCEPTION 'Fully Fund replay changed balances'; END IF;
 IF public.run_envelope_command(1, gen_random_uuid(), command)->>'status' <> 'conflict'
 THEN RAISE EXCEPTION 'Stale Fully Fund accepted'; END IF;
END $$;
""")
print('PASS: explicit Fully Fund records monthly funding below zero, with stale balance and retry protection')
