#!/usr/bin/env python3
"""Integration checks against a disposable local Postgres 17 database only."""
import concurrent.futures, importlib.util, os, subprocess, tempfile, time
from pathlib import Path
from urllib.parse import urlsplit
root=Path(__file__).resolve().parent.parent
spec=importlib.util.spec_from_file_location('runner',root/'scripts/migration-runner.py');runner=importlib.util.module_from_spec(spec);spec.loader.exec_module(runner)
spec=importlib.util.spec_from_file_location('pg',root/'scripts/pg-with-url.py');pg=importlib.util.module_from_spec(spec);spec.loader.exec_module(pg)
url=os.environ['TEST_DATABASE_URL'];parsed=urlsplit(url)
assert parsed.hostname in ('localhost','127.0.0.1') and parsed.path.startswith('/budget_release_test'), 'Disposable local test database required'
env=pg.connection_env(url)
def sql(source,ok=True):
 result=subprocess.run(['psql','-X','-qAt','-v','ON_ERROR_STOP=1'],input=source,text=True,capture_output=True,env=env)
 if ok and result.returncode:raise AssertionError(result.stderr)
 if not ok:assert result.returncode!=0
 return result.stdout.strip()
assert sql("SELECT count(*) FROM pg_tables WHERE schemaname='public'")=='0', 'Test database must be empty'
with tempfile.TemporaryDirectory() as directory:
 path=Path(directory)
 path.joinpath('001_atomic.sql').write_text('BEGIN; CREATE TABLE atomic_probe(id int); INSERT INTO atomic_probe VALUES(1); SELECT 1/0; COMMIT;')
 script,_=runner.render(path,'pre-deploy');sql(script,False)
 assert sql("SELECT to_regclass('public.atomic_probe') IS NULL")=='t'
 assert sql('SELECT count(*) FROM public._migrations')=='0'
 path.joinpath('001_atomic.sql').write_text('BEGIN; CREATE TABLE atomic_probe(id int); SELECT pg_sleep(1); INSERT INTO atomic_probe VALUES(1); COMMIT;')
 path.joinpath('002_contract.sql').write_text('-- migration-phase: post-deploy\nCREATE TABLE contract_probe(id int);')
 script,_=runner.render(path,'pre-deploy')
 with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
  futures=[pool.submit(sql,script) for _ in range(2)]
  for future in futures:future.result()
 assert sql('SELECT count(*) FROM atomic_probe')=='1'
 assert sql("SELECT to_regclass('public.contract_probe') IS NULL")=='t'
 sql(runner.render(path,'post-deploy')[0]);assert sql('SELECT count(*) FROM public._migrations')=='2'
print('PASS: concurrent migration runners serialize; SQL and history roll back together; phases stay separate')
sql("DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon; END IF; IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated; END IF; IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role; END IF; END $$; CREATE TABLE scheduled_jobs(id bigserial PRIMARY KEY,job_type text NOT NULL,status text NOT NULL,scheduled_for timestamptz NOT NULL,started_at timestamptz,completed_at timestamptz,error_message text,metadata jsonb);")
sql((root/'migrations/156_atomic_scheduled_job_claims.sql').read_text())
sql("INSERT INTO scheduled_jobs(job_type,status,scheduled_for) VALUES('proof','pending',now()-interval '1 minute')")
tokens=['00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002']
with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
 results=list(pool.map(lambda token:sql(f"SET ROLE service_role; SELECT count(*) FROM claim_scheduled_job(1,'{token}');"),tokens))
assert sorted(results)==['0','1']
winner=tokens[results.index('1')];loser=tokens[results.index('0')]
assert sql(f"SELECT renew_scheduled_job(1,'{loser}')")=='f'
assert sql(f"SELECT finish_scheduled_job(1,'{loser}',true,'wrong',now()+interval '1 day')")=='f'
assert sql(f"SELECT renew_scheduled_job(1,'{winner}')")=='t'
assert sql(f"SELECT finish_scheduled_job(1,'{winner}',true,'done',now()+interval '1 day')")=='t'
assert sql('SELECT status FROM scheduled_jobs WHERE id=1')=='completed'
assert sql("SELECT count(*) FROM scheduled_jobs WHERE job_type='proof' AND status='pending'")=='1'
sql("INSERT INTO scheduled_jobs(job_type,status,scheduled_for) VALUES('proof','pending',now())",False)
assert sql(f"SELECT count(*) FROM claim_scheduled_job(1,'{winner}')")=='0'
sql("UPDATE scheduled_jobs SET scheduled_for=now()-interval '1 minute' WHERE id=2")
assert sql(f"SELECT count(*) FROM claim_scheduled_job(2,'{winner}')")=='1'
sql("UPDATE scheduled_jobs SET lease_expires_at=now()-interval '1 second' WHERE id=2")
assert sql(f"SELECT finish_scheduled_job(2,'{winner}',true,'late',NULL)")=='f'
assert sql('SELECT expire_scheduled_job_leases()')=='1'
assert sql(f"SELECT count(*) FROM claim_scheduled_job(2,'{loser}')")=='0'
assert sql('SELECT status FROM scheduled_jobs WHERE id=2')=='failed'
for role in ('anon','authenticated'):
 sql(f"SET ROLE {role}; SELECT claim_scheduled_job(1,'{loser}');",False)
assert sql('SELECT sum(attempt) FROM scheduled_jobs')=='2'
print('PASS: only one worker claims a due job; stale tokens cannot renew/finish; expired jobs require review; browser roles denied')

# Restore the same synthetic merchant data into a second budget owned by the
# same user without weakening duplicate protection inside either budget.
sql("CREATE TABLE merchant_groups(id bigserial PRIMARY KEY,account_id bigint,user_id uuid NOT NULL,display_name text NOT NULL,UNIQUE(user_id,display_name)); CREATE TABLE merchant_mappings(id bigserial PRIMARY KEY,account_id bigint,user_id uuid NOT NULL,pattern text NOT NULL,UNIQUE(user_id,pattern));")
for table,column in [('merchant_groups','display_name'),('merchant_mappings','pattern')]:
 sql(f"INSERT INTO {table}(account_id,user_id,{column}) VALUES(1,'{tokens[0]}','Synthetic merchant'),(NULL,'{tokens[0]}','Legacy merchant')")
 sql(f"INSERT INTO {table}(account_id,user_id,{column}) VALUES(2,'{tokens[0]}','Synthetic merchant')",False)
before=sql("SELECT (SELECT json_agg(t ORDER BY id) FROM merchant_groups t)::text || (SELECT json_agg(t ORDER BY id) FROM merchant_mappings t)::text")
sql((root/'migrations/157_scope_merchant_uniqueness_to_budget.sql').read_text())
sql((root/'migrations/157_scope_merchant_uniqueness_to_budget.sql').read_text())
assert sql("SELECT (SELECT json_agg(t ORDER BY id) FROM merchant_groups t)::text || (SELECT json_agg(t ORDER BY id) FROM merchant_mappings t)::text")==before
for table,column in [('merchant_groups','display_name'),('merchant_mappings','pattern')]:
 sql(f"INSERT INTO {table}(account_id,user_id,{column}) VALUES(2,'{tokens[0]}','Synthetic merchant')")
 sql(f"INSERT INTO {table}(account_id,user_id,{column}) VALUES(2,'{tokens[0]}','Synthetic merchant')",False)
 sql(f"INSERT INTO {table}(account_id,user_id,{column}) VALUES(NULL,'{tokens[0]}','Legacy merchant')",False)
 sql(f"INSERT INTO {table}(account_id,user_id,{column}) VALUES(2,'{tokens[1]}','Synthetic merchant')")
print('PASS: merchant uniqueness includes the budget; same-budget and legacy duplicates remain blocked; existing rows and collaborator semantics preserved; migration rerun safe')

# supabase-schema.sql stores imported_transactions.import_date as text, but
# 001_initial_schema.sql makes it timestamptz. A migration has to work with either one.
for kind in ('text','timestamptz'):
 sql(f"CREATE TABLE imported_transactions(id bigserial PRIMARY KEY,user_id uuid,account_id bigint,import_date {kind} NOT NULL,source_type text,source_identifier text,transaction_date text,merchant text,description text,amount numeric,hash text,metadata jsonb); CREATE TABLE imported_transaction_links(imported_transaction_id bigint,transaction_id bigint);")
 for _ in range(2):sql((root/'migrations/172_budget_history_import.sql').read_text())
 sql("INSERT INTO imported_transactions(account_id,import_date,source_identifier,transaction_date,metadata) SELECT 1,now(),'history:ynab:'||n,'2026-0'||n||'-01','{\"created\":true}' FROM generate_series(1,2) n; INSERT INTO imported_transaction_links SELECT id,id FROM imported_transactions; UPDATE imported_transactions SET import_date=now()-interval '1 day' WHERE id=2;")
 assert sql("SELECT string_agg(import_id,',') FROM list_budget_history(1) WHERE imported_at<=now()")=='1,2'
 assert sql("SELECT count(*) FROM list_budget_history(2)")=='0'
 sql("SET ROLE anon; SELECT * FROM list_budget_history(1);",False)
 sql("DROP FUNCTION list_budget_history,import_budget_history,undo_budget_history; DROP TABLE imported_transactions,imported_transaction_links;")
print('PASS: the history migration applies and lists past imports whether import dates are stored as text or as times; anonymous access denied')

# An agent connection is an api_keys row that no key opens. Its sign-in records
# belong to the server alone and go when the connection goes.
# Supabase gives service_role BYPASSRLS, so match it here.
sql("ALTER ROLE service_role BYPASSRLS; CREATE SCHEMA IF NOT EXISTS auth; CREATE TABLE IF NOT EXISTS auth.users(id uuid PRIMARY KEY); CREATE TABLE IF NOT EXISTS budget_accounts(id bigserial PRIMARY KEY); CREATE TABLE api_keys(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text NOT NULL)")
for _ in range(2):sql((root/'migrations/173_agent_connections.sql').read_text())
sql(f"INSERT INTO auth.users(id) VALUES('{tokens[0]}') ON CONFLICT DO NOTHING; INSERT INTO budget_accounts(id) VALUES(900) ON CONFLICT DO NOTHING")
app=sql("SET ROLE service_role; INSERT INTO agent_clients(name,redirect_uris) VALUES('Agent','{https://agent.test/callback}') RETURNING id")
link=sql(f"INSERT INTO api_keys(name,agent_client_id) VALUES('Agent','{app}') RETURNING id")
sql(f"INSERT INTO api_keys(name) VALUES('Ordinary key'); INSERT INTO agent_codes(code_hash,client_id,user_id,budget_account_id,redirect_uri,code_challenge,expires_at,api_key_id) VALUES('c','{app}','{tokens[0]}',900,'https://agent.test/callback','x',now(),'{link}'); INSERT INTO agent_tokens(token_hash,api_key_id,kind,expires_at) VALUES('t','{link}','access',now())")
sql("INSERT INTO agent_clients(name,redirect_uris) VALUES('No way back','{}')",False)
for role in ('anon','authenticated'):
 for table in ('agent_clients','agent_codes','agent_tokens'):sql(f"SET ROLE {role}; SELECT * FROM {table};",False)
 sql(f"SET ROLE {role}; SELECT clean_agent_records();",False)
# The daily cleanup keeps every approved app, however old, and lets unapproved ones go.
sql("GRANT ALL ON api_keys TO service_role; UPDATE agent_codes SET expires_at=now()-interval '2 days'; UPDATE agent_clients SET last_used_at=now()-interval '1 year'; INSERT INTO agent_clients(name,redirect_uris,last_used_at) SELECT v.name,'{https://agent.test/callback}',now()-v.age FROM (VALUES('Forgotten',interval '91 days'),('Waiting',interval '89 days')) v(name,age)")
assert sql("SET ROLE service_role; SELECT clean_agent_records()")=='3'
assert sql("SELECT string_agg(name,',' ORDER BY name) FROM agent_clients")=='Agent,Waiting'
assert sql("SELECT (SELECT count(*) FROM agent_tokens)||','||(SELECT count(*) FROM agent_codes)")=='0,0'
sql("INSERT INTO agent_clients(name,redirect_uris) SELECT 'Flood','{https://agent.test/callback}' FROM generate_series(1,20005)")
assert sql("SET ROLE service_role; SELECT clean_agent_records()")=='6'
assert sql("SELECT count(*)||','||count(*) FILTER(WHERE name='Agent')||','||count(*) FILTER(WHERE name='Waiting') FROM agent_clients")=='20001,1,0'
sql(f"INSERT INTO agent_tokens(token_hash,api_key_id,kind,expires_at) VALUES('t2','{link}','access',now()); DELETE FROM api_keys WHERE id='{link}'")
assert sql("SELECT (SELECT count(*) FROM agent_tokens)||','||(SELECT count(*) FROM agent_codes)||','||(SELECT string_agg(name,',') FROM api_keys)")=='0,0,Ordinary key'
sql("DROP FUNCTION clean_agent_records; DROP TABLE agent_tokens,agent_codes,api_keys,agent_clients,budget_accounts; DROP SCHEMA auth CASCADE")
print('PASS: agent sign-in records are server-only, rerun safe, cleaned up daily, and leave with their connection; ordinary keys unaffected')
