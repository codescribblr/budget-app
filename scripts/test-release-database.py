#!/usr/bin/env python3
"""Integration checks against a disposable local Postgres 17 database only."""
import concurrent.futures, importlib.util, json, os, re, subprocess, tempfile, time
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

# An app with an API key moves the same money as a person making the same change.
# These are the real commands, so they get a database of their own.
maker,stranger=tokens;shared=env['PGDATABASE'];sql('DROP DATABASE IF EXISTS budget_release_test_keys');sql('CREATE DATABASE budget_release_test_keys');env['PGDATABASE']='budget_release_test_keys'
sql("""CREATE SCHEMA auth; GRANT USAGE ON SCHEMA auth TO authenticated,service_role; CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE TABLE budget_accounts(id bigint PRIMARY KEY,owner_id uuid,deleted_at timestamptz); CREATE TABLE account_users(account_id bigint,user_id uuid,status text,role text);
CREATE TABLE agent_codes(id bigint); CREATE TABLE api_keys(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text,agent_host text,budget_account_id bigint,created_by uuid,permissions jsonb,revoked_at timestamptz,expires_at timestamptz);
CREATE TABLE categories(id bigint PRIMARY KEY,account_id bigint,name text,is_system boolean DEFAULT false,is_buffer boolean,current_balance numeric(10,2) DEFAULT 100,updated_at timestamptz);
CREATE TABLE accounts(id bigint PRIMARY KEY,account_id bigint,name text,balance numeric,include_in_totals boolean); CREATE TABLE pending_checks(id bigint,account_id bigint,type text,amount numeric);
CREATE TABLE credit_cards(id bigint PRIMARY KEY,account_id bigint,name text,current_balance numeric,credit_limit numeric,available_credit numeric,include_in_totals boolean);
CREATE TABLE global_merchants(id bigint PRIMARY KEY); CREATE TABLE merchant_groups(id bigint PRIMARY KEY,account_id bigint,display_name text,global_merchant_id bigint);
CREATE TABLE tags(id bigint PRIMARY KEY,account_id bigint); CREATE TABLE tag_rules(account_id bigint,tag_id bigint,is_active boolean,rule_type text,rule_value text);
CREATE TABLE transactions(id bigserial PRIMARY KEY,user_id uuid,budget_account_id bigint,date text NOT NULL,description text NOT NULL,total_amount numeric(10,2),transaction_type text,is_historical boolean,account_id bigint,credit_card_id bigint,merchant_group_id bigint,merchant_override_id bigint,updated_at timestamptz);
CREATE TABLE transaction_splits(id bigserial PRIMARY KEY,transaction_id bigint REFERENCES transactions(id) ON DELETE CASCADE,category_id bigint,amount numeric(10,2)); CREATE TABLE transaction_tags(transaction_id bigint,tag_id bigint);
CREATE TABLE queued_imports(id bigint PRIMARY KEY,account_id bigint);
CREATE TABLE category_balance_audit(id bigserial PRIMARY KEY,category_id bigint,account_id bigint,user_id uuid,old_balance numeric,new_balance numeric,change_amount numeric,change_type text,transaction_id bigint REFERENCES transactions(id) ON DELETE SET NULL,description text,metadata jsonb)""")
for name in ('131_guarded_account_edits','133_atomic_envelope_commands','135_atomic_transaction_commands','151_category_review'):sql((root/f'migrations/{name}.sql').read_text())
made_by=(root/'migrations/177_who_changed_a_balance.sql').read_text();made_by=made_by[made_by.index('CREATE OR REPLACE FUNCTION public.change_made_by()'):made_by.index('DO $tables$')]
sql(made_by+"ALTER TABLE category_balance_audit ADD COLUMN made_by text DEFAULT change_made_by();"+''.join(f'CREATE TABLE {table}(id bigserial PRIMARY KEY,account_id bigint,budget_account_id bigint);' for table in 'category_monthly_funding loans non_cash_assets goals income_streams settings user_feature_flags automatic_import_setups csv_import_templates merchant_mappings merchant_category_rules recurring_transactions recurring_charges account_invitations user_backups'.split()))
sql((root/'migrations/179_agent_changes.sql').read_text())
for _ in range(2):sql((root/'migrations/183_api_transaction_writes.sql').read_text())
# Budget 1 is changed by its owner and budget 2 by a key its owner made. Envelopes and accounts end in the same digit.
sql(f"INSERT INTO auth.users VALUES('{maker}'),('{stranger}'); INSERT INTO budget_accounts VALUES(1,'{maker}'),(2,'{maker}'),(3,'{stranger}'); INSERT INTO categories(id,account_id,name,is_system) SELECT b*10+n,b,n,n=2 FROM generate_series(1,3) b,generate_series(0,2) n; INSERT INTO accounts(id,account_id) VALUES(10,1),(20,2); INSERT INTO credit_cards(id,account_id) VALUES(10,1),(20,2)")
def new_key(budget,person):return sql(f"INSERT INTO api_keys(name,budget_account_id,created_by,permissions) VALUES('Helper',{budget},'{person}','[\"transactions:write\"]') RETURNING id")
key=new_key(2,maker);record=lambda budget,by:f"SELECT start_agent_action({budget},'{by}','DELETE','{{}}') \\g /dev/null\n"
def sign_in(budget,by=None,start=True):return f"""SELECT set_config('request.jwt.claim.sub','{maker if budget==1 else ''}',false),set_config('request.headers',CASE WHEN {budget}>1 THEN json_build_object('x-agent-action',gen_random_uuid())::text END,false) \\g /dev/null
SET ROLE {'authenticated' if budget==1 else 'service_role'};
{record(start if start is not True else budget,by or key) if budget>1 and start else ''}"""
def save(budget,transaction,patch,remove=False,by=None,ok=True,start=True):
 value=json.dumps(patch(budget*10) if callable(patch) else patch);target=transaction or 'NULL'
 call=f"save_transaction_command(1,{target},:revision,'{value}',{remove},{'NULL' if transaction else 'gen_random_uuid()'})" if budget==1 else f"save_transaction_for_key({budget},{target},:revision,'{value}',{remove})"
 answer=sql(f"""SELECT coalesce((SELECT quote_literal(revision) FROM transactions WHERE id={target}),'NULL') AS revision \\gset
{sign_in(budget,by,start)}SELECT {call}""",ok);return ok and json.loads(answer)
def money():return json.loads(sql("SELECT json_agg(json_build_array((SELECT string_agg(name||'='||current_balance,' ' ORDER BY id) FROM categories WHERE account_id=b.id),(SELECT coalesce(string_agg(c.name||' '||a.change_type||' '||a.change_amount,', ' ORDER BY a.id),'') FROM category_balance_audit a JOIN categories c ON c.id=a.category_id WHERE a.account_id=b.id)) ORDER BY b.id) FROM budget_accounts b"))
def parts(*amounts):return lambda b:{'date':'2026-12-01','description':'Made-up shop','splits':[{'category_id':b+n,'amount':amount} for n,amount in enumerate(amounts)]}
def also(start,**more):return lambda b:{**start(b),**more}
expense,income,past,split=parts(30),also(parts(30),transaction_type='income'),also(parts(30),is_historical=True),parts(30,12.5,5)
changes=[(start,patch) for start in (expense,income,past,split) for patch in (None,{'transaction_type':'income'},{'transaction_type':'expense'},{'is_historical':True},{'is_historical':False},{'date':'2026-12-02'},lambda b:{'account_id':b},lambda b:{'credit_card_id':b},lambda b:{'splits':parts(50)(b)['splits']},lambda b:{'splits':parts(10,20)(b)['splits']},{'splits':[],'total_amount':30})]
def change(budget):made=save(budget,None,start)['record']['id'];return save(budget,made,patch or {},patch is None)['status']
with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
 for start,patch in changes:
  assert list(pool.map(change,(1,2)))==['saved','saved']
  found=money();assert found[0]==found[1], (start(0),patch,found)
  sql("DELETE FROM category_balance_audit; DELETE FROM transactions; UPDATE categories SET current_balance=100")
save(2,None,expense);assert money()[1][0]=='0=70.00 1=100.00 2=100.00' and sql("SELECT made_by||' '||user_id FROM category_balance_audit")==f'agent {maker}'
with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:list(pool.map(lambda _:save(2,None,parts(5)),range(8)))
assert money()[1][0]=='0=30.00 1=100.00 2=100.00', 'none of eight at once is lost'
assert sql("SELECT count(*) FROM agent_changes WHERE table_name='categories'")>'0', 'the record shows the money that moved'
# A key reaches only its own budget, and only while its maker may still edit it. What isn't recorded isn't saved.
transaction=sql('SELECT min(id) FROM transactions');before=money();theirs=new_key(3,stranger)
assert save(3,transaction,{},True,theirs)['status']=='missing'
save(2,None,lambda b:parts(5)(b+10),ok=False);save(2,transaction,{},True,theirs,False,start=3);save(2,transaction,{},True,ok=False,start=False);save(2,transaction,{},True,new_key(2,stranger),False)
for role in ('anon','authenticated'):sql(f"SET ROLE {role}; SELECT save_transaction_for_key(2,NULL,NULL,'{{}}')",False)
assert money()==before and sql('SELECT count(*) FROM transactions')=='9'
print('PASS: a transaction saved with an API key moves the same money as in the app, even many at once; a key reaches only its own budget, while its maker may edit it')

# An import moves its money in the same step as it saves, so nothing else that happens at that moment is lost.
sql("""CREATE TABLE imported_transactions(id bigserial PRIMARY KEY,user_id uuid,account_id bigint,import_date text NOT NULL,source_type text,source_identifier text,transaction_date text,merchant text,description text,amount numeric(10,2) NOT NULL,hash text NOT NULL,metadata jsonb,UNIQUE(account_id,hash));
CREATE TABLE imported_transaction_links(imported_transaction_id bigint NOT NULL,transaction_id bigint NOT NULL REFERENCES transactions(id) ON DELETE CASCADE);
ALTER TABLE tags ADD COLUMN name text; INSERT INTO tags VALUES(10,1),(11,1),(20,2),(21,2); INSERT INTO tag_rules SELECT id/10,id,true,'description','shop' FROM tags WHERE id%10=1""")
for _ in range(2):sql((root/'migrations/185_import_transactions.sql').read_text())
def reset():sql("DELETE FROM category_balance_audit; DELETE FROM transactions; DELETE FROM transaction_tags; DELETE FROM imported_transactions; UPDATE categories SET current_balance=100")
def bring(budget,rows,ok=True,**who):
 items=[{'hash':mark,'amount':sum(split['amount'] for split in patch(budget*10)['splits']),'merchant':'Shop','metadata':{},'patch':patch(budget*10)} for mark,patch in rows.items()]
 answer=sql(f"{sign_in(budget,**who)}SELECT import_transactions({budget},'CSV Import','bank.csv','{json.dumps(items)}')",ok);return ok and json.loads(answer)
def at_once(*calls):
 # Hold every budget until all the calls are waiting for one, so they really do overlap.
 hold=f"BEGIN; SELECT 1 FROM budget_accounts FOR UPDATE; DO $$ BEGIN FOR n IN 1..1000 LOOP PERFORM pg_stat_clear_snapshot(); IF (SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock')={len(calls)} THEN RETURN; END IF; PERFORM pg_sleep(0.01); END LOOP; RAISE 'They never overlapped'; END $$; COMMIT"
 with concurrent.futures.ThreadPoolExecutor(max_workers=len(calls)+1) as pool:
  held=pool.submit(sql,hold)
  while sql("SELECT count(*) FROM pg_locks l JOIN pg_class c ON c.oid=l.relation WHERE c.relname='budget_accounts' AND l.mode='RowShareLock' AND l.granted")=='0':time.sleep(0.01)
  results=[pool.submit(call) for call in calls];held.result();return [result.result() for result in results]
saved=lambda:sql("SELECT (SELECT count(*) FROM transactions)||' '||(SELECT count(*) FROM transaction_splits)||' '||(SELECT count(*) FROM category_balance_audit)||' '||(SELECT count(*) FROM imported_transactions)||' '||(SELECT count(*) FROM imported_transaction_links)")
for budget in (1,2):
 reset();at_once(*[lambda n=n:bring(budget,{f'row {n}':parts(5)}) for n in range(8)])
 assert money()[budget-1][0]=='0=60.00 1=100.00 2=100.00', 'none of eight imports at once is lost'
 reset();at_once(*[lambda n=n:bring(budget,{f'row {n}':parts(5)}) if n%2 else save(budget,None,parts(5)) for n in range(8)])
 assert money()[budget-1][0]=='0=60.00 1=100.00 2=100.00', 'nor is a transaction someone adds during one'
 reset();twice=at_once(*[lambda:bring(budget,{'one':parts(30),'two':parts(12)})]*2)
 assert sorted(result['imported'] for result in twice)==[0,2] and [row['reason'] for result in twice for row in result['skippedItems']]==['Already imported']*2
 assert money()[budget-1][0]=='0=58.00 1=100.00 2=100.00' and saved()=='2 2 2 2 2', 'approved twice, saved once'
 # A failure partway saves nothing, so trying again moves the money. Budget 1 has no envelope 20, nor budget 2 envelope 30.
 reset();bring(budget,{'one':parts(30),'bad':lambda b:parts(5)(b+10)},ok=False);assert saved()=='0 0 0 0 0'
 sql('ALTER TABLE imported_transaction_links RENAME TO away');bring(budget,{'one':parts(30)},ok=False);sql('ALTER TABLE away RENAME TO imported_transaction_links')
 assert saved()=='0 0 0 0 0' and money()[budget-1][0]=='0=100.00 1=100.00 2=100.00'
 bring(budget,{'one':parts(30)});assert money()[budget-1][0]=='0=70.00 1=100.00 2=100.00' and saved()=='1 1 1 1 1'
print('PASS: imports at once keep every change to an envelope; one approved twice counts once; a failure partway saves nothing')
# A person and a key get the same result. Past rows and the system envelope don't move, and only the chosen tags are added.
reset()
for budget in (1,2):
 mixed={'late':also(split,date='2026-12-03',description='Later shop'),'early':also(income,date='2026-12-01',tag_ids=[budget*10,999]),'past':past}
 assert bring(budget,mixed)=={'imported':3,'skippedItems':[]}
 assert bring(budget,{**mixed,'new':expense})=={'imported':1,'skippedItems':[{'description':name,'reason':'Already imported'} for name in ('Later shop','Made-up shop','Made-up shop')]}, 'listed in the order sent'
 assert (found:=money()[budget-1])==['0=70.00 1=87.50 2=100.00','0 transaction_import 30, 0 transaction_import -30, 1 transaction_import -12.5, 0 transaction_import -30'], found
 assert sql(f"SELECT string_agg(DISTINCT made_by||' '||(metadata->>'import_file_name'),',') FROM category_balance_audit WHERE account_id={budget}")==f"{'person' if budget==1 else 'agent'} bank.csv"
assert sql("SELECT string_agg(tag_id::text,',' ORDER BY tag_id) FROM transaction_tags")=='10,20'
# Imports used to stop halfway. One without its envelopes is finished. One that has them may have moved its money, so that stays.
for budget in (1,2):
 for halfway,left in ((False,'70.00'),(True,'100.00')):
  reset();stuck=sql(f"INSERT INTO imported_transactions(account_id,import_date,amount,hash) VALUES({budget},'2026-12-01',30,'one'); INSERT INTO transactions(budget_account_id,date,description,total_amount,transaction_type,is_historical) VALUES({budget},'2026-12-01','Made-up shop',30,'expense',false) RETURNING id")
  if halfway:sql(f"INSERT INTO transaction_splits(transaction_id,category_id,amount) VALUES({stuck},{budget*10},30)")
  assert bring(budget,{'one':expense})=={'imported':1,'skippedItems':[]}
  assert money()[budget-1][0]==f'0={left} 1=100.00 2=100.00' and sql("SELECT string_agg(id::text,',') FROM transactions")==stuck
# Only someone who may edit the budget can import into it, and what a key does has to be recorded.
reset();bring(2,{'one':expense},ok=False,start=False);bring(2,{'one':expense},ok=False,by=theirs,start=3);bring(2,{'one':expense},ok=False,by=new_key(2,stranger));bring(1,{'':expense},ok=False)
for role,person in (('anon',maker),('authenticated',stranger),('service_role','')):sql(f"SELECT set_config('request.jwt.claim.sub','{person}',false); SET ROLE {role}; SELECT import_transactions(1,'CSV Import','bank.csv','[]')",False)
assert saved()=='0 0 0 0 0'
print('PASS: a person and an API key import alike; a half-finished import is completed once; nobody else can import into a budget')
# Merging duplicates, and the money an API key adds, start from the balance that's there when their turn comes. Envelope 2 is the buffer.
sql("""ALTER TABLE categories ADD COLUMN is_archived boolean,ADD COLUMN monthly_amount numeric; UPDATE categories SET is_buffer=true WHERE id%10=2;
ALTER TABLE user_feature_flags ADD COLUMN feature_name text,ADD COLUMN enabled boolean; INSERT INTO user_feature_flags(account_id,feature_name,enabled) VALUES(1,'income_buffer',true),(2,'income_buffer',true);
ALTER TABLE category_monthly_funding ADD COLUMN user_id uuid,ADD COLUMN category_id bigint,ADD COLUMN month date,ADD COLUMN funded_amount numeric,ADD COLUMN target_amount numeric,ADD COLUMN updated_at timestamptz,ADD UNIQUE(user_id,category_id,month);
UPDATE accounts SET balance=1000,include_in_totals=true""")
sql((root/'migrations/166_allow_fully_funded_shortfall.sql').read_text())
for _ in range(2):sql((root/'migrations/186_merge_transactions.sql').read_text())
def merge(keep,*others,patch=expense,ok=True,role='authenticated',person=maker):return sql(f"SELECT set_config('request.jwt.claim.sub','{person}',false) \\g /dev/null\nSET ROLE {role}; SELECT merge_transactions(1,{keep},ARRAY[{','.join(map(str,others))}]::bigint[],'{json.dumps(patch(10))}')",ok)
def add_money(ok=True,**command):return sql(f"{sign_in(2)}SELECT change_budget_for_agent(2,'{json.dumps([{'do':'money','command':command}])}','{{}}')",ok)
def fund(envelope,amount,ok=True):return add_money(ok,kind='allocate',source='manual',month='2026-12-01',allocations=[{'categoryId':envelope,'amount':amount}])
def went(call):
 try:call();return True
 except AssertionError:return False
new_ones=lambda budget,count,patch=parts(5):[save(budget,None,patch)['record']['id'] for _ in range(count)]
reset();ids=new_ones(1,8);at_once(*[lambda n=n:merge(*ids[n:n+2],patch=parts(5)) for n in range(0,8,2)],*[lambda:save(1,None,parts(5))]*2,lambda:bring(1,{'row':parts(5)}))
assert money()[0][0]=='0=65.00 1=100.00 2=100.00', 'four merges at once, two new transactions and an import'
reset();ids=new_ones(1,4);at_once(lambda:save(1,ids[0],{},True),lambda:save(1,ids[1],{'splits':parts(20)(10)['splits'],'total_amount':20}),lambda:merge(ids[2],ids[3],patch=parts(5)),lambda:save(1,None,parts(5)))
assert money()[0][0]=='0=70.00 1=100.00 2=100.00', 'a delete, an edit, a merge and a new one at once'
reset();ids=new_ones(1,3);assert sorted(at_once(*[lambda:went(lambda:merge(*ids,patch=parts(5)))]*2))==[False,True] and money()[0][0]=='0=95.00 1=100.00 2=100.00', 'merged twice, counted once'
reset();at_once(*[lambda:fund(20,5)]*3,*[lambda:add_money(kind='buffer-add',amount=7)]*2,lambda:add_money(kind='buffer-release',amount=20),lambda:save(2,None,parts(5)),lambda:bring(2,{'row':parts(5)}))
assert money()[1][0]=='0=105.00 1=100.00 2=94.00' and sql("SELECT sum(funded_amount) FROM category_monthly_funding")=='15', 'money added with a key while a transaction and an import use the same envelopes'
assert sql("SELECT string_agg(DISTINCT change_type||' '||made_by,', ' ORDER BY change_type||' '||made_by) FROM category_balance_audit WHERE change_type NOT LIKE 'transaction%'")=='allocation_manual agent, income_buffer_fund agent'
print('PASS: merges, edits, deletes, new transactions, imports and money added with a key keep every change when they overlap')
# The one that stays answers for every import. Past ones never took money, so they give none back.
reset();ids=new_ones(1,1,split)+new_ones(1,1,income)+new_ones(1,1,past)
sql(f"INSERT INTO imported_transactions(id,account_id,import_date,amount,hash) SELECT n,1,'2026-12-01',5,n FROM generate_series(1001,1003) n; INSERT INTO imported_transaction_links VALUES(1001,{ids[0]}),(1001,{ids[1]}),(1002,{ids[1]}),(1003,{ids[2]})")
merge(ids[0],ids[1],ids[2],patch=lambda b:{**parts(40,7.5)(b),'date':'2026-12-05','is_historical':False})
assert (found:=money()[0])==['0=60.00 1=92.50 2=100.00','0 transaction_create -30, 1 transaction_create -12.5, 0 transaction_create 30, 0 transaction_merge -30.00, 0 transaction_merge -10.00, 1 transaction_merge 5.00'], found
assert sql("SELECT string_agg(id||' '||date||' '||total_amount,',') FROM transactions")==f'{ids[0]} 2026-12-05 47.50' and sql("SELECT string_agg(imported_transaction_id||' '||transaction_id,',' ORDER BY imported_transaction_id) FROM imported_transaction_links")==','.join(f'{n} {ids[0]}' for n in (1001,1002,1003))
assert sql("SELECT DISTINCT made_by||' '||(metadata->>'merged_transaction_ids') FROM category_balance_audit WHERE change_type='transaction_merge'")==f'person {ids}'
# A failure partway saves nothing. The last one here is only found after the others are gone.
reset();ids=new_ones(1,3);theirs_too=save(2,None,parts(5))['record']['id'];before=money(),saved()
for bad in (lambda:merge(ids[0],ids[1],theirs_too,patch=parts(5),ok=False),lambda:merge(theirs_too,ids[1],patch=parts(5),ok=False),lambda:merge(ids[0],ids[1],ids[1],patch=parts(5),ok=False),lambda:merge(ids[0],ids[0],patch=parts(5),ok=False),lambda:merge(*ids,patch=parts(6),ok=False)):bad()
for role,person in (('anon',maker),('authenticated',stranger),('service_role',maker)):merge(*ids,patch=parts(5),ok=False,role=role,person=person)
for amount,envelope in ((5,10),(5,22),(5000,20)):fund(envelope,amount,ok=False)
add_money(False,kind='buffer-add',amount=5000);add_money(False,kind='buffer-release',amount=101)
assert (money(),saved())==before
print('PASS: a merge keeps every import and only moves money once; a failure partway saves nothing; nobody else can merge, and a key adds no more than there is')
env['PGDATABASE']=shared;sql('DROP DATABASE budget_release_test_keys')

# The tables behind the Subscriptions & bills pages.
recurring=(root/'migrations/175_recurring_charges.sql').read_text()
access=(root/'migrations/045_fix_function_search_path.sql').read_text()
owner,editor,viewer,stranger=[f'00000000-0000-0000-0000-00000000001{n}' for n in range(4)]
sql("CREATE SCHEMA auth; GRANT USAGE ON SCHEMA auth TO authenticated; CREATE TABLE auth.users(id uuid PRIMARY KEY); CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$; CREATE TABLE budget_accounts(id bigserial PRIMARY KEY,owner_id uuid); CREATE TABLE account_users(account_id bigint,user_id uuid,role text,status text); CREATE TABLE transactions(id bigserial PRIMARY KEY,budget_account_id bigint); CREATE TABLE recurring_transactions(id bigserial PRIMARY KEY,user_id uuid,budget_account_id bigint,is_active boolean); CREATE TABLE notification_types(id text PRIMARY KEY,name text,description text,category text,default_enabled boolean,default_email_enabled boolean,default_in_app_enabled boolean,default_push_enabled boolean,requires_account_context boolean); CREATE TABLE notifications(id bigserial PRIMARY KEY,user_id uuid,budget_account_id bigint,notification_type_id text,sent_at timestamptz); GRANT ALL ON transactions,recurring_transactions TO service_role")
for name in ('user_has_account_access','user_has_account_write_access'):
 start=access.index(f'CREATE OR REPLACE FUNCTION {name}(');sql(access[start:access.index('$$;',start)+3])
for _ in range(2):sql(recurring)
sql(f"INSERT INTO auth.users VALUES('{owner}'),('{editor}'),('{viewer}'),('{stranger}'); INSERT INTO budget_accounts VALUES(1,'{owner}'),(2,'{owner}'),(3,'{stranger}'); INSERT INTO account_users VALUES(1,'{editor}','editor','active'),(1,'{viewer}','viewer','active'),(1,'{stranger}','editor','removed'); INSERT INTO transactions SELECT n,CASE WHEN n<4 THEN 1 ELSE 3 END FROM generate_series(1,4) n; INSERT INTO recurring_transactions(user_id,budget_account_id,is_active) VALUES('{owner}',1,true),('{owner}',2,true),('{editor}',1,true)")
charge=sql("SET ROLE service_role; INSERT INTO recurring_charges(budget_account_id,search_key,name,kind,status,rhythm,price,expected_cents,rule,because) VALUES(1,'sample','Sample','subscription','active','monthly','fixed',1799,'known-biller','Made up') RETURNING id")
sql(f"INSERT INTO recurring_charge_transactions VALUES(1,{charge})");sql(f"INSERT INTO recurring_charge_transactions VALUES(1,{charge})",False)
def person(user,source,ok=True):return sql(f"SET ROLE authenticated; SET \"request.jwt.claim.sub\"='{user}'; {source}",ok)
for user,seen in ((owner,'1'),(editor,'1'),(viewer,'1'),(stranger,'0')):
 for table in ('recurring_charges','recurring_charge_transactions'):assert person(user,f"SELECT count(*) FROM {table}")==seen
for user,changed in ((owner,'1'),(editor,'1'),(viewer,'0'),(stranger,'0')):
 assert person(user,"WITH c AS (UPDATE recurring_charges SET choice='hide' RETURNING 1) SELECT count(*) FROM c")==changed
# People write their own choices. Everything else belongs to the server.
person(owner,"UPDATE recurring_charges SET expected_cents=1",False);person(owner,"DELETE FROM recurring_charges",False)
person(owner,"UPDATE recurring_charge_budgets SET system='new'",False);person(owner,"SELECT save_recurring_charges(1,NULL,NULL,'2026-12-27','[]')",False)
sql("SET ROLE anon; SELECT * FROM recurring_charges",False)
person(viewer,f"INSERT INTO recurring_charge_preferences(charge_id,user_id,upcoming) VALUES({charge},'{viewer}',false)")
person(viewer,f"INSERT INTO recurring_charge_preferences(charge_id,user_id) VALUES({charge},'{owner}')",False)
person(stranger,f"INSERT INTO recurring_charge_preferences(charge_id,user_id) VALUES({charge},'{stranger}')",False)
assert person(owner,"SELECT count(*) FROM recurring_charge_preferences")=='0'
print('PASS: recurring charges are read by members and kept or hidden by editors; alert choices are personal; strangers and removed members see nothing')
def alert(user,budget,kind,ok=True):sql(f"SET ROLE service_role; INSERT INTO notifications(user_id,budget_account_id,notification_type_id) VALUES('{user}',{budget},'{kind}')",ok)
sql("GRANT ALL ON notifications TO service_role; GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO service_role")
old,new='recurring_transaction_upcoming','recurring_charge_upcoming'
alert(owner,1,old);alert(owner,1,new,False)
for user in (viewer,stranger):person(user,"SELECT set_recurring_system(1,'new')",False)
person(owner,"SELECT set_recurring_system(3,'new')",False);sql("SELECT set_recurring_system(1,'new')",False)
person(editor,"SELECT set_recurring_system(1,'new')")
# Everyone leaves the old alerts, but the owner still gets them from budget 2.
for user in (owner,editor):alert(user,1,old,False)
alert(editor,1,new);alert(owner,1,new,False);alert(owner,2,old)
person(owner,"SELECT set_recurring_system(2,'new')");alert(owner,1,new);alert(owner,2,old,False)
# A repeated click changes nothing, and there's a way back.
person(owner,"SELECT set_recurring_system(1,'new')")
assert sql("SELECT switched_by FROM recurring_charge_budgets WHERE budget_account_id=1")==editor
person(owner,"SELECT set_recurring_system(1,'old')");alert(editor,1,old);alert(editor,1,new,False)
# Restoring a backup brings back what was already sent, whichever system sent it.
sql(f"SET ROLE service_role; INSERT INTO notifications(user_id,budget_account_id,notification_type_id,sent_at) VALUES('{editor}',1,'{new}',now())")
assert sql("SELECT count(*) FROM recurring_transactions WHERE is_active")=='3'
alert(owner,1,'import_completed')
print('PASS: a budget moves once and can go back; no person can get old and new recurring alerts')
# A search updates what it finds again, adds what's new, and never touches a choice.
def save(seen,*items,budget=1):
 rows=','.join(f'{{"id":{i or "null"},"search_key":"{name}","name":"{name}","kind":"bill","status":"active","rhythm":"monthly","rhythm_sure":true,"price":"varies","expected_cents":500,"next_date":"2027-01-05","rule":"same-day","because":"Made up","choice":{choice},"payments":{paid}}}' for i,name,choice,paid in items)
 return sql(f"SET ROLE service_role; SELECT save_recurring_charges({budget},{seen and repr(seen) or 'NULL'},NULL,'2026-12-27','[{rows}]')")
seen=lambda:sql("SELECT checked_at FROM recurring_charge_budgets WHERE budget_account_id=1")
links=lambda:sql("SELECT string_agg(transaction_id||':'||charge_id,',' ORDER BY transaction_id) FROM recurring_charge_transactions")
assert save(None,(charge,'Again','null',[1]))=='' and sql("SELECT name FROM recurring_charges")=='Sample'
person(owner,"SELECT set_recurring_system(1,'new')")
second=save(None,(charge,'Again','null',[1,2]),(None,'Second','"keep"',[3,4]))
second=second.strip('{}').split(',');assert second[0]==charge;second=second[1]
assert sql("SELECT string_agg(name||' '||choice,',' ORDER BY id) FROM recurring_charges")=='Again hide,Second keep'
assert links()==f'1:{charge},2:{charge},3:{second}', "another budget's payment stays out"
# Another search finished first, so this one is out of date.
assert save(None,(None,'Late','null',[1]))==''
# A payment can move. An item that's gone keeps what's left, so its choice isn't lost.
save(seen(),(second,'Second','null',[2,3]));assert links()==f'1:{charge},2:{second},3:{second}'
assert sql(f"SELECT status||' '||choice FROM recurring_charges WHERE id={charge}")=='no hide'
# A row from another budget can't be overwritten.
save(seen(),(charge,'Sample','null',[1]),(second,'Second','null',[3]));person(stranger,"SELECT set_recurring_system(3,'new')")
assert save(None,(charge,'Theirs','null',[1]),budget=3)!='{'+charge+'}' and sql(f"SELECT name FROM recurring_charges WHERE id={charge}")=='Sample'
assert links()==f'1:{charge},3:{second}'
sql(f"DELETE FROM recurring_charges WHERE id<>{charge}")
print('PASS: a search saves once, keeps choices and alerts on the same item, and stays inside its budget')
# One message a day, one roundup a week, and never the same news twice.
other=sql("INSERT INTO recurring_charges(budget_account_id,search_key,name,kind,status,rhythm,price,expected_cents,rule,because) VALUES(3,'other','Other','bill','active','monthly','fixed',500,'same-amount','Made up') RETURNING id")
def claim(day,week,*alerts,user=owner):
 found=','.join(f'{{"charge_id":{c},"type":"{t}","occasion":"{o}","date":"2026-12-29","cents":1799}}' for c,t,o in alerts)
 return sql(f"SET ROLE service_role; SELECT claim_recurring_message('{user}',1,'{day}',{week and repr(week) or 'NULL'},'[{found}]')")
due,rise=(charge,'upcoming','week:2026-12-27'),(charge,'increased','charge:1')
first=claim('2026-12-27','2026-12-27',due,(other,'upcoming','week:2026-12-27'));assert first
assert sql("SELECT string_agg(charge_id::text,',') FROM recurring_charge_alerts")==charge
assert claim('2026-12-27',None,rise)=='' and claim('2026-12-28','2026-12-27',rise)==''
assert claim('2026-12-28',None,rise) and claim('2026-12-29',None,rise)==''
assert claim('2027-01-03','2027-01-03',(charge,'upcoming','week:2027-01-03')) and claim('2026-12-27','2026-12-27',due,user=viewer)
assert sql("SELECT count(*) FROM recurring_charge_messages")=='4'
for user,mine in ((owner,'3'),(viewer,'1'),(editor,'0'),(stranger,'0')):
 for table in ('recurring_charge_messages','recurring_charge_alerts'):assert person(user,f"SELECT count(*) FROM {table}")==mine
person(owner,f"SELECT claim_recurring_message('{owner}',1,'2027-02-01',NULL,'[]')",False)
person(owner,"DELETE FROM recurring_charge_messages",False)
sql("UPDATE recurring_charge_budgets SET system='old' WHERE budget_account_id=2");assert claim('2027-02-01',None,(charge,'increased','charge:9'))=='', 'budget 2 still sends the owner old alerts'
print('PASS: one message a day, one roundup a week, nothing told twice or from another budget; each person sees only their own')
# The write barrier test runs next in the same database and makes its own auth schema.
sql("DROP TABLE recurring_charge_alerts,recurring_charge_messages,recurring_charge_preferences,recurring_charge_transactions,recurring_charges,recurring_charge_budgets,notifications,notification_types,recurring_transactions,transactions,merchant_groups,merchant_mappings,account_users,budget_accounts; DROP FUNCTION gets_old_recurring_alerts,claim_recurring_message,save_recurring_charges,one_recurring_alert_system,set_recurring_system,user_has_account_access,user_has_account_write_access; DROP SCHEMA auth CASCADE")

# What people use. It belongs to the person, not to the budget.
usage=(root/'migrations/176_usage_events.sql').read_text()
made_by=(root/'migrations/177_who_changed_a_balance.sql').read_text()
sql("""CREATE SCHEMA auth; GRANT USAGE ON SCHEMA auth TO authenticated,service_role; CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE TABLE budget_accounts(id bigint PRIMARY KEY,owner_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,deleted_at timestamptz,name text);
CREATE TABLE account_users(account_id bigint,user_id uuid,status text);
CREATE TABLE categories(id bigint PRIMARY KEY,account_id bigint REFERENCES budget_accounts(id) ON DELETE CASCADE,name text);
CREATE TABLE transactions(id bigint PRIMARY KEY,budget_account_id bigint,date text,transaction_type text DEFAULT 'expense',is_historical boolean NOT NULL DEFAULT false,description text);
CREATE TABLE accounts(id bigint,account_id bigint,name text,account_type text,balance numeric,updated_at timestamptz);
CREATE TABLE credit_cards(id bigint,account_id bigint,name text,current_balance numeric,available_credit numeric,credit_limit numeric,updated_at timestamptz);
CREATE TABLE loans(account_id bigint,name text); CREATE TABLE goals(account_id bigint,name text); CREATE TABLE tags(account_id bigint,name text); CREATE TABLE non_cash_assets(account_id bigint,name text);
CREATE TABLE income_streams(account_id bigint,name text); CREATE TABLE merchant_groups(account_id bigint,display_name text); CREATE TABLE pending_checks(account_id bigint,description text);
CREATE TABLE transaction_splits(transaction_id bigint,category_id bigint);
CREATE TABLE ai_usage_tracking(user_id uuid,feature_type text,timestamp timestamptz DEFAULT now());
CREATE TABLE budget_setups(user_id uuid,status text,step text,created_at timestamptz DEFAULT now());
CREATE TABLE budget_checkins(user_id uuid,cadence text,period_start date,items jsonb,completed_at timestamptz);
CREATE TABLE api_keys(id bigint PRIMARY KEY,created_by uuid,agent_client_id uuid);
CREATE TABLE api_key_usage_log(api_key_id bigint,created_at timestamptz DEFAULT now());
CREATE TABLE category_balance_audit(id bigserial,user_id uuid,description text,created_at timestamptz DEFAULT now());
CREATE TABLE account_balance_audit(id bigserial,account_id bigint,budget_account_id bigint,user_id uuid,old_balance numeric,new_balance numeric,change_amount numeric,change_type text,description text,created_at timestamptz DEFAULT now());
CREATE TABLE credit_card_balance_audit(id bigserial,credit_card_id bigint,budget_account_id bigint,user_id uuid,old_available_credit numeric,new_available_credit numeric,change_amount numeric,change_type text,description text,metadata jsonb,created_at timestamptz DEFAULT now());
CREATE TABLE loan_balance_audit(id bigserial,user_id uuid,description text,created_at timestamptz DEFAULT now());
CREATE TABLE asset_value_audit(id bigserial,user_id uuid,description text,created_at timestamptz DEFAULT now());
CREATE TABLE plaid_items(id uuid,account_id bigint,institution text,mappings jsonb,revision uuid,lifecycle text,incident uuid,checked_at timestamptz,status text,error_code text,last_success timestamptz,next_check timestamptz);
INSERT INTO account_balance_audit(user_id,description) VALUES(gen_random_uuid(),'Plaid balance refresh'),(gen_random_uuid(),'Something else');
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role; GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO service_role,authenticated; GRANT INSERT,SELECT ON category_balance_audit TO authenticated""")
for _ in range(2):sql(usage);sql(made_by)
sql(f"INSERT INTO auth.users VALUES('{owner}'),('{editor}'),('{viewer}'),('{stranger}'); INSERT INTO budget_accounts VALUES(1,'{owner}'),(2,'{owner}'),(3,'{stranger}'); INSERT INTO account_users VALUES(1,'{editor}','active'),(1,'{viewer}','removed'); INSERT INTO categories VALUES(10,1,'Sample one'),(11,1,'Sample two'),(30,3,'Theirs')")
def server(source,ok=True):return sql(f'SET ROLE service_role; {source}',ok)
visit='00000000-0000-4000-8000-0000000000aa'
def record(user,*events,budget=1,device='phone',version='r-123-1-abcdef',ok=True):
 return server("SELECT record_usage('{}',{},'{}','{}','{}','{}')".format(user,budget,device,visit,version,json.dumps(events).replace("'","''")),ok)
def page(name,**more):return {'event':'page_opened','page':name,**more}
def tap(label=None,**more):return {'event':'tapped','page':'/new','kind':'button',**({'label':label} if label else {}),**more}
total=lambda:int(sql("SELECT count(*) FROM usage_events"))
last=lambda column:sql(f"SELECT {column} FROM usage_events ORDER BY id DESC LIMIT 1")
record(owner,page('/new',ago=9000,details={'width':390,'dark':True}),tap('Move money',place='Quick actions',ago=4000),{'event':'saved','page':'/new','target':'POST /api/transfers/envelopes','details':{'status':200}});assert total()==3
assert sql("SELECT string_agg(round(extract(epoch FROM now()-created_at))::text,',' ORDER BY id) FROM usage_events").startswith('9,4,'), 'each one keeps its own time'
record(editor,page('/new'))
# Nothing but our own words, addresses and plain numbers fits. What doesn't is refused.
for words in ('$42.50','42.50','4250','1,200 left','sample@example.test','x'*81):
 record(owner,tap(words),ok=False);record(owner,tap(place=words),ok=False);record(owner,page(words),ok=False);record(owner,tap(target=words),ok=False);record(owner,tap(kind=words),ok=False);record(owner,{'event':words,'page':'/new'},ok=False);record(owner,page('/new'),version=words,ok=False)
for address in ('/new/budget/42','/api/goals/42/progress','/new/budget/12345x','/new?q=Corner','/new/Corner Market','Corner Market','new','POST Corner'):record(owner,page(address),ok=False);record(owner,tap(target=address),ok=False)
for details in ({'note':'Corner Market'},{'Note':1},{'a list':[1]},{'inside':{'a':1}},{'list':[1,2]},{'list':['Corner']},{'nothing':None},[4250],'Corner Market',42):record(owner,page('/new',details=details),ok=False)
record(owner,page('/new'),device='My phone',ok=False)
record(owner,{**page('/new'),'amount':4250,'merchant':'Corner Market','note':'Secret words'})
saved=sql("SELECT string_agg(to_jsonb(u)::text,' ') FROM usage_events u");assert not any(private in saved for private in ('4250','Corner','Secret'))
# Our own word is left out when the person also uses it as a name, wherever they use it. The tap still counts.
sql("UPDATE budget_accounts SET name='Household' WHERE id=2; INSERT INTO accounts(account_id,name) VALUES(1,'Checking'); INSERT INTO credit_cards(account_id,name) VALUES(1,'Travel card'); INSERT INTO loans VALUES(1,'Car loan'); INSERT INTO goals VALUES(1,'New roof'); INSERT INTO tags VALUES(1,'Work trip'); INSERT INTO non_cash_assets VALUES(1,'Cabin'); INSERT INTO income_streams VALUES(1,'Side job'); INSERT INTO merchant_groups VALUES(1,'Hardware store'); INSERT INTO pending_checks VALUES(1,'Piano lessons'); INSERT INTO transactions(id,budget_account_id,description) VALUES(900,1,'Transfer'); INSERT INTO accounts(account_id,name) VALUES(3,'Reports')")
for name in ('Household','sample ONE','Checking','Travel card','Car loan','New roof','Work trip','Cabin','Side job','Hardware store','Piano lessons','Transfer'):
 record(owner,tap(name,place='Quick actions'));assert last("coalesce(label,'-')||' '||place")=='- Quick actions',name
 record(owner,tap('Move money',place=name));assert last("label||' '||coalesce(place,'-')")=='Move money -',name
record(owner,tap('Reports'));assert last('label')=='Reports', "someone else's name changes nothing"
record(stranger,tap('Checking'),budget=3);assert last('label')=='Checking'
# One bad event saves none of its group, and only people in the budget can add to it.
before=total();record(owner,page('/new'),page('Not a page'),ok=False);assert total()==before
for user,budget in ((stranger,1),(viewer,1),(owner,3)):record(user,page('/new'),budget=budget,ok=False)
# Each person reads their own and nobody else's. Only the server writes or reports.
for user,mine in ((owner,'29'),(editor,'1'),(viewer,'0'),(stranger,'1')):assert person(user,"SELECT count(*) FROM usage_events")==mine
for wrong in (f"INSERT INTO usage_events(user_id,budget_account_id,event,page,device,tab,version) VALUES(auth.uid(),1,'page_opened','/new','phone','{visit}','r-123')","DELETE FROM usage_events",f"SELECT record_usage(auth.uid(),1,'phone','{visit}','r-123','[]')","SELECT usage_names_among(auth.uid(),'{{checking}}')","SELECT usage_report(30,'UTC')","SELECT usage_who(30,'UTC')","SELECT * FROM usage_envelopes(auth.uid(),1,30)"):person(owner,wrong,False)
sql("SET ROLE anon; SELECT * FROM usage_events",False)
print('PASS: usage only fits our own words, never money or what people name things; people see only their own; only the server writes or reports')
# A new kind of event, page or detail needs nothing here.
record(owner,{'event':'something_new','page':'/new/brand-new/[id]','kind':'dial','item':7,'details':{'brand_new':3}});assert last("event||' '||page||' '||kind||' '||item_id||' '||details")=='something_new /new/brand-new/[id] dial 7 {"brand_new": 3}'
# A broken page can't fill the table. Old rows stay, and someone's rows go when they do.
sql(f"DELETE FROM usage_events; INSERT INTO usage_events(user_id,budget_account_id,event,page,device,tab,version) SELECT '{owner}',1,'page_opened','/new','phone','{visit}','r-123' FROM generate_series(1,20000)")
record(owner,page('/new'));assert total()==20000
sql(f"DELETE FROM usage_events; INSERT INTO usage_events(user_id,budget_account_id,event,page,device,tab,version,created_at) SELECT u::uuid,1,'page_opened','/new','phone','{visit}','r-123',now()-interval '5 years' FROM (VALUES('{owner}'),('{editor}')) v(u)")
sql("DELETE FROM categories WHERE id=10");assert total()==2
sql(f"DELETE FROM auth.users WHERE id='{editor}'");assert total()==1
sql(f"DELETE FROM usage_events; INSERT INTO auth.users VALUES('{editor}'); INSERT INTO categories VALUES(10,1,'Sample one')")
# Saving never waits for the rows a money move has locked, or locks them itself.
with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
 move=pool.submit(sql,"BEGIN; SELECT 1 FROM budget_accounts WHERE id=1 FOR UPDATE; SELECT 1 FROM categories WHERE id=10 FOR UPDATE; SELECT 1 FROM accounts WHERE account_id=1 FOR UPDATE; SELECT pg_sleep(3); COMMIT;")
 time.sleep(1);sql(f"SET lock_timeout='500ms'; SET ROLE service_role; SELECT record_usage('{owner}',1,'phone','{visit}','r-123','{json.dumps([page('/new/budget/[id]',item=10),tap('Move money')])}')");assert not move.done();move.result()
sql("DELETE FROM usage_events; DELETE FROM accounts; DELETE FROM credit_cards; DELETE FROM transactions")
print('PASS: new pages and events need no database change; saves never touch rows that money needs; a daily limit holds; rows stay until their person goes')
# Made-up use with known answers: noon two days ago and yesterday, so no day line is crossed.
def past(user,days,minutes,event,where,device='phone',**more):
 columns={'user_id':user,'budget_account_id':1,'event':event,'page':where,'device':device,'tab':visit,'version':'r-123',**more};fields=','.join(columns);values=','.join('NULL' if v is None else "'"+(json.dumps(v) if isinstance(v,dict) else str(v))+"'" for v in columns.values())
 sql(f"INSERT INTO usage_events({fields},created_at) VALUES({values},(current_date-{days}+time '12:00')+interval '{minutes} minutes')")
sql("ALTER DATABASE "+parsed.path[1:]+" SET timezone='UTC'")
names={'POST /api/allocations/batch':'fund_envelopes','POST /api/transfers/envelopes':'move_money','POST /api/checkins':''}
flows=[{'key':'fund','starts':['page_opened /new/payday'],'ends':['saved POST /api/allocations/batch']},{'key':'import','starts':['field_used file /new/imports'],'ends':['saved POST /api/import/queue-manual']},{'key':'never','starts':['page_opened /new/nowhere'],'ends':[]}]
def usage_report(days=30,without=None):return json.loads(server(f"SELECT usage_report({days},'UTC',{repr(without) if without else 'NULL'},'{json.dumps(names)}','{json.dumps(flows)}')"))
past(owner,2,0,'page_opened','/new');past(owner,2,.5,'tapped','/new',kind='link',label='Paycheck',place='Quick actions');past(owner,2,1,'page_left','/new',details={'seconds':60})
past(owner,2,1,'page_opened','/new/payday');past(owner,2,2,'saved','/new/payday',target='POST /api/allocations/batch');past(owner,2,2.02,'saved','/new/payday',target='POST /api/allocations/batch')
past(owner,2,3,'saved','/new/payday',target='POST /api/checkins');past(owner,2,4,'failed','/new/payday',target='POST /api/allocations/batch',details={'status':500})
past(owner,2,29,'page_opened','/new/budget/[id]',item_id=10)
past(owner,2,60,'page_opened','/new/payday')                                     # 31 quiet minutes: a second visit
past(owner,1,0,'page_opened','/new/budget',device='desktop');past(owner,1,1,'saved','/new/budget',target='POST /api/transfers/envelopes',device='desktop')
past(owner,1,2,'item_opened','/new/budget',kind='envelope',item_id=11,device='desktop');past(owner,1,3,'item_opened','/new/budget',kind='transaction',item_id=11,device='desktop')
past(editor,1,0,'page_opened','/transactions');past(editor,1,1,'saved','/transactions',target='POST /api/transfers/envelopes');past(editor,1,2,'saved','/transactions',target='POST /api/tag-rules');past(editor,1,3,'page_opened','/help')
past(editor,1,4,'field_used','/new/imports',kind='file')
sql(f"INSERT INTO transactions(id,budget_account_id,date) VALUES(1,1,current_date::text),(2,1,current_date::text),(3,1,'2020-01-01'); INSERT INTO transaction_splits VALUES(1,11),(2,11),(3,10); INSERT INTO ai_usage_tracking VALUES('{owner}','chat'),('{owner}','prediction'); INSERT INTO budget_setups VALUES('{owner}','draft','bills'),('{editor}','complete','done'); INSERT INTO budget_checkins SELECT '{owner}','weekly',current_date,jsonb_build_object('accounts',to_char(t-interval '5 minutes',f),'review',to_char(t,f)),NULL FROM (SELECT now() AT TIME ZONE 'UTC' AS t,'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"' AS f) x")
report=usage_report()
assert [report[k] for k in ('people','cameBack','activeDays')]==[2,1,3], report
assert report['visits']=={'all':4,'phone':3,'desktop':1,'modern':4,'classic':1}, report['visits']
assert [(d['phone'],d['desktop']) for d in report['days']]==[(2,0),(1,1)]
pages={p['page']:(p['opens'],p['people'],p['firsts'],p['minutes']) for p in report['pages']}
assert pages=={'/new':(1,1,1,1),'/new/payday':(2,1,1,0),'/new/budget/[id]':(1,1,0,0),'/new/budget':(1,1,1,0),'/transactions':(1,1,1,0),'/help':(1,1,0,0)}, pages
assert {(n['page'],n['next'],n['times']) for n in report['next']}=={('/new','/new/payday',1),('/new/payday','/new/budget/[id]',1),('/new/payday','left',1),('/new/budget/[id]','left',1),('/new/budget','left',1),('/transactions','/help',1),('/help','left',1)}
assert report['taps']==[{'page':'/new','kind':'link','label':'Paycheck','place':'Quick actions','times':1,'people':1}]
assert {f['feature']:(f['uses'],f['people'],f['cameBack']) for f in report['features']}=={'move_money':(2,2,0),'fund_envelopes':(1,1,0),'assistant':(1,1,0),'POST /api/tag-rules':(1,1,0)}, report['features']
assert [(t['page'],t['target'],t['times'],t['people']) for t in report['trouble']]==[('/new/payday','fund_envelopes',1,1)]
assert report['flows']=={'fund':[2,1],'import':[1,0]}, report['flows']
assert {(s['status'],s['step']) for s in report['setups']}=={('draft','bills'),('complete',None)}
assert report['checkins']==[{'cadence':'weekly','done':False,'lastStep':'review','times':1}]
# A month's check-in starts on the 1st, so it's the day of the last step that counts, even in a short period.
sql(f"""INSERT INTO budget_checkins VALUES('{owner}','monthly',current_date-26,jsonb_build_object('reports',to_char(now() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),now()),('{owner}','daily',current_date-26,jsonb_build_object('accounts',to_char((now()-interval '26 days') AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),NULL)""")
assert [c['cadence'] for c in usage_report(7)['checkins'] if c['cadence']!='weekly']==['monthly']
sql("DELETE FROM budget_checkins WHERE cadence<>'weekly'")
assert report['envelopes']=={'looks':2,'people':1,'opened':2,'withoutBuying':1}
text=json.dumps(report)
assert not any(private in text for private in (owner,editor,'Sample','example.test'))
alone=usage_report(without=owner);assert alone['people']==1 and {f['feature'] for f in alone['features']}=={'POST /api/tag-rules','move_money'} and alone['checkins']==[]
assert usage_report(1)['visits']['all']==0 and usage_report(1)['flows']=={}
assert json.loads(server("SELECT usage_report(30,'UTC')"))['flows']=={}, 'works before the app gives it any names'
assert server(f"SELECT category_id||':'||looks||':'||purchases FROM usage_envelopes('{owner}',1,30)").split()==['11:1:2','10:1:0']
assert server(f"SELECT looks||':'||purchases FROM usage_envelopes('{editor}',1,30)")=='0:2', "never someone else's looks"
print('PASS: visits, time on pages, next steps, taps, trouble, repeat use, unfinished work and envelope looks add up on made-up data, with no names or ids')
# Who changed a balance. Old rows are only labeled when that's certain.
assert sql("SELECT string_agg(coalesce(made_by,'?'),',' ORDER BY id) FROM account_balance_audit")=='bank,?'
sql("DELETE FROM account_balance_audit")
assert person(owner,f"INSERT INTO category_balance_audit(user_id) VALUES('{owner}') RETURNING made_by")=='person'
assert server(f"INSERT INTO category_balance_audit(user_id) VALUES('{owner}') RETURNING made_by")=='app'
assert server(f"INSERT INTO category_balance_audit(user_id,made_by) VALUES('{owner}','agent') RETURNING made_by")=='agent'
server(f"INSERT INTO category_balance_audit(user_id,made_by) VALUES('{owner}','someone')",False)
# The bank refresh says "bank", and the rest of it is still what migration 167 wrote.
def body(source):
 start=source.index('CREATE OR REPLACE FUNCTION public.apply_plaid_sync');return source[start:source.index('END $$;',start)]
earlier=body(next((root/'migrations').glob('167_*.sql')).read_text())
assert body(made_by).replace(',made_by)',')').replace(",'bank')",')')==earlier
bank='00000000-0000-0000-0000-0000000000b1'
sql(f"""CREATE TABLE plaid_pilots(account_id bigint,owner_id uuid); CREATE TABLE user_subscriptions(account_id bigint,tier text,status text);
CREATE TABLE automatic_import_setups(id bigserial,account_id bigint,user_id uuid,source_type text,source_identifier text,integration_name text,bank_name text,is_active boolean,last_fetch_at timestamptz,last_error text,last_successful_fetch_at timestamptz);
CREATE UNIQUE INDEX ON automatic_import_setups(account_id,source_identifier) WHERE source_type='plaid';
CREATE TABLE queued_imports(account_id bigint,import_setup_id bigint,transaction_date text,description text,merchant text,amount numeric,transaction_type text,hash text,target_account_id bigint,target_credit_card_id bigint,status text,source_batch_id text,original_data jsonb,updated_at timestamptz);
CREATE UNIQUE INDEX ON queued_imports(account_id,hash) WHERE hash LIKE 'plaid:%';
CREATE FUNCTION plaid_transaction_fields(jsonb,jsonb) RETURNS TABLE(day text,description text,direction text) LANGUAGE sql AS $$ SELECT '','','' $$;
CREATE FUNCTION merge_waiting_automatic_imports(bigint) RETURNS void LANGUAGE sql AS $$ SELECT $$;
INSERT INTO plaid_items(id,account_id,institution,mappings,revision,lifecycle) VALUES('{bank}',1,'Sample Bank','[{{"remote":"a","target":5,"kind":"checking"}},{{"remote":"b","target":6,"kind":"credit_card"}}]','{bank}','active');
INSERT INTO plaid_pilots VALUES(1,'{owner}'); INSERT INTO user_subscriptions VALUES(1,'premium','active');
INSERT INTO accounts VALUES(5,1,NULL,'checking',10,now()-interval '1 day'); INSERT INTO credit_cards VALUES(6,1,NULL,20,80,100,now()-interval '1 day');
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role; GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO service_role""")
assert server(f"""SELECT apply_plaid_sync('{bank}','{bank}','[{{"remote":"a","current":12,"posted":[],"removed":[]}},{{"remote":"b","current":25,"available":75,"posted":[],"removed":[]}}]','[]',now(),'connected',NULL,'')""")=='t'
assert sql("SELECT (SELECT string_agg(made_by||new_balance,',') FROM account_balance_audit)||' '||(SELECT string_agg(made_by||new_available_credit,',') FROM credit_card_balance_audit)")=='bank12 bank75'
sql(f"INSERT INTO api_keys VALUES(1,'{owner}',gen_random_uuid()),(2,'{owner}',NULL); INSERT INTO api_key_usage_log(api_key_id) VALUES(1),(1),(2)")
who=json.loads(server("SELECT usage_who(30,'UTC')"))
assert {(c['kind'],c['who'],c['times']) for c in who['changes']}=={('envelopes','person',1),('envelopes','app',1),('envelopes','agent',1),('accounts','bank',2)} and who['requests']=={'agents':2,'apps':1}, who
assert json.loads(server(f"SELECT usage_who(30,'UTC','{owner}')"))=={'changes':[],'requests':{'agents':0,'apps':0}}
print('PASS: each balance change says whether a person, the bank, an agent or the app made it; the bank refresh is otherwise unchanged')
sql("DROP SCHEMA auth CASCADE; DROP TABLE usage_events,budget_accounts,account_users,categories,transactions,transaction_splits,ai_usage_tracking,budget_setups,budget_checkins,api_keys,api_key_usage_log,category_balance_audit,account_balance_audit,credit_card_balance_audit,loan_balance_audit,asset_value_audit,plaid_items,plaid_pilots,user_subscriptions,automatic_import_setups,queued_imports,accounts,credit_cards,loans,goals,tags,non_cash_assets,income_streams,merchant_groups,pending_checks CASCADE; DROP FUNCTION only_numbers,only_our_address,only_our_words,usage_names_among,record_usage,usage_envelopes,usage_report,usage_who,change_made_by,apply_plaid_sync,plaid_transaction_fields,merge_waiting_automatic_imports")

# What an AI agent changes. Nothing is saved without its record, and nothing can edit the record.
agents=(root/'migrations/179_agent_changes.sql').read_text()
plain={table:'account_id' for table in 'category_monthly_funding accounts credit_cards loans non_cash_assets goals income_streams pending_checks settings user_feature_flags queued_imports automatic_import_setups csv_import_templates merchant_groups merchant_mappings merchant_category_rules tags tag_rules account_users account_invitations user_backups'.split()}|{'recurring_transactions':'budget_account_id','recurring_charges':'budget_account_id'}
sql("""CREATE SCHEMA auth; GRANT USAGE ON SCHEMA auth TO authenticated,service_role; CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE TABLE budget_accounts(id bigint PRIMARY KEY,name text,owner_id uuid); CREATE TABLE agent_codes(id bigint);
CREATE TABLE api_keys(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text,agent_host text,budget_account_id bigint,created_by uuid,permissions jsonb,revoked_at timestamptz,expires_at timestamptz);
CREATE TABLE categories(id bigserial PRIMARY KEY,revision uuid DEFAULT gen_random_uuid(),user_id uuid,account_id bigint,name text,monthly_amount numeric,current_balance numeric,sort_order int,notes text,category_type text,monthly_target numeric,annual_target numeric,target_balance numeric);
CREATE TABLE transactions(id bigint PRIMARY KEY,budget_account_id bigint,description text); CREATE TABLE transaction_tags(id bigint,transaction_id bigint,tag_id bigint);
CREATE TABLE transaction_splits(id bigserial PRIMARY KEY,transaction_id bigint REFERENCES transactions(id) ON DELETE CASCADE,category_id bigint,amount numeric);
"""+''.join(f'CREATE TABLE {table}(id bigserial PRIMARY KEY,{column} bigint,name text);' for table,column in plain.items())+f"""
CREATE FUNCTION lock_budget_write(bigint) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF NOT EXISTS(SELECT 1 FROM public.budget_accounts WHERE id=$1 AND owner_id=auth.uid()) THEN RAISE EXCEPTION 'no'; END IF; END $$;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role,authenticated; GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO service_role,authenticated;
INSERT INTO auth.users VALUES('{owner}'),('{stranger}'); INSERT INTO budget_accounts VALUES(1,'Sample','{owner}'),(2,'Theirs','{stranger}');
INSERT INTO categories(id,account_id,name,current_balance) VALUES(10,1,'Groceries',50),(11,1,'Gas',5),(20,2,'Theirs',50); INSERT INTO transactions VALUES(1,1,'SHELL OIL'),(2,2,'THEIR SHOP'); INSERT INTO transaction_splits(transaction_id,category_id,amount) VALUES(1,10,30)""")
for _ in range(2):sql(agents)
def key(name,*scopes,budget=1,more='NULL,NULL'):return sql(f"INSERT INTO api_keys(name,agent_host,budget_account_id,created_by,permissions,revoked_at,expires_at) VALUES('{name}','{name}.test',{budget},'{owner}','{json.dumps(scopes)}',{more}) RETURNING id")
writer=key('Helper','categories:read','categories:write');reader=key('Reader','categories:read')
def agent(action,source,ok=True,role='service_role'):return sql(f"""SELECT set_config('request.headers','{{"x-agent-action":"{action}"}}',false) \\g /dev/null
SET ROLE {role}; {source}""",ok)
def start(action,connection=writer,budget=1,ok=True):return agent(action,f"SELECT start_agent_action({budget},'{connection}','update_envelopes','{{}}')",ok)
act=lambda n:f'00000000-0000-0000-0000-0000000000{n}'
for connection,budget in ((reader,1),(writer,2),(key('Gone','goals:write',more='now(),NULL'),1),(key('Old','goals:write',more="NULL,now()-interval '1 day'"),1)):start(act('a0'),connection,budget,False)
server(f"SELECT start_agent_action(1,'{writer}','x','{{}}')",False)
agent(act('a1'),"UPDATE categories SET current_balance=1 WHERE id=10",False)
assert sql('SELECT count(*) FROM agent_actions')=='0' and sql('SELECT current_balance FROM categories WHERE id=10')=='50', 'nothing is saved without its record'
start(act('a1'));start(act('a1'),ok=False)
agent(act('a1'),"UPDATE categories SET current_balance=40,name='Food' WHERE id=10; UPDATE categories SET sort_order=sort_order WHERE id=11; DELETE FROM transaction_splits WHERE transaction_id=1; INSERT INTO transaction_splits(transaction_id,category_id,amount) VALUES(1,11,30)")
for theirs in ("UPDATE categories SET current_balance=0 WHERE id=20","DELETE FROM categories WHERE id=20","INSERT INTO transaction_splits(transaction_id,category_id,amount) VALUES(2,20,1)","UPDATE categories SET account_id=2 WHERE id=10"):agent(act('a1'),theirs,False)
agent(act('a1'),"SELECT finish_agent_action(true,'Changed one'); SELECT finish_agent_action(false,'Changed my mind')")
assert sql("SELECT app_name||' '||app_host||' '||approved_by||' '||status||' '||result FROM agent_actions")==f'Helper Helper.test {owner} done Changed one'
rows=json.loads(sql("SELECT json_agg(json_build_array(table_name,record_name,operation,before,after) ORDER BY id) FROM agent_changes"))
assert rows[0]==['categories','Food','changed',{'name':'Groceries','current_balance':50},{'name':'Food','current_balance':40}], rows
assert [(row[:3],(row[3] or row[4])['category_id']) for row in rows[1:]]==[(['transaction_splits','SHELL OIL','removed'],10),(['transaction_splits','SHELL OIL','added'],11)], rows
assert sql("SELECT string_agg(names::text,' ' ORDER BY id) FROM agent_changes")=='{} {"categories:10": "Food"} {"categories:11": "Gas"}'
# Other people's own changes aren't an agent's, even when they claim to be.
person(owner,"UPDATE categories SET current_balance=41 WHERE id=10");server("UPDATE categories SET current_balance=42 WHERE id=10");agent(act('a1'),"UPDATE categories SET current_balance=43 WHERE id=10",role='authenticated')
assert sql('SELECT count(*) FROM agent_changes')=='3'
for table in ('agent_actions','agent_changes'):
 for attempt in (f'DELETE FROM {table}',f'TRUNCATE {table} CASCADE',f'UPDATE {table} SET id=id',f'INSERT INTO {table} DEFAULT VALUES'):agent(act('a1'),attempt,False)
 for role in ('anon','authenticated'):sql(f'SET ROLE {role}; SELECT count(*) FROM {table}',False)
for role in ('anon','authenticated'):
 for call in (f"start_agent_action(1,'{writer}','x','{{}}')","finish_agent_action(true,'x')","change_budget_for_agent(1,'[]')"):agent(act('a2'),f'SELECT {call}',False,role)
# A list of changes is made as the owner who approved the agent, all of it or none of it.
start(act('a2'));new='{"do":"envelope","values":{"name":"Vacation","monthly_amount":20}}';version=sql('SELECT revision FROM categories WHERE id=11')
def change(steps,expected='{}',budget=1,action=act('a2'),ok=True):return agent(action,f"SELECT change_budget_for_agent({budget},'[{steps}]','{expected}')",ok)
for steps,expected,budget,action in ((new,'{}',2,act('a2')),(new,'{}',1,act('a1')),(new,'{}',1,act('a9')),(new,'{"categories:11":"%s"}'%act('00'),1,act('a2')),(new,'{"categories:20":"%s"}'%sql('SELECT revision FROM categories WHERE id=20'),1,act('a2')),(new+',{"do":"nonsense"}','{}',1,act('a2'))):change(steps,expected,budget,action,False)
assert sql("SELECT count(*) FROM categories WHERE name='Vacation'")=='0'
assert json.loads(change(new,'{"categories:11":"%s"}'%version))[0]['status']=='saved'
assert sql("SELECT user_id||' '||account_id FROM categories WHERE name='Vacation'")==f'{owner} 1' and sql(f"SELECT operation||' '||record_name FROM agent_changes WHERE action_id='{act('a2')}'")=='added Vacation'
# Disconnecting keeps the history.
sql('DELETE FROM api_keys');assert sql("SELECT count(*)||' '||min(app_name) FROM agent_actions")=='2 Helper'
print('PASS: an agent changes only the budget it was approved for; each change is saved with who, when, before and after, or not at all; nobody can edit that record')

# What is owed on a card, and the record of each time an account was checked at the bank.
sql("""ALTER TABLE budget_accounts ADD COLUMN deleted_at timestamptz; ALTER TABLE account_users ADD COLUMN user_id uuid,ADD COLUMN status text,ADD COLUMN role text;
ALTER TABLE accounts ADD COLUMN balance numeric(10,2),ADD COLUMN account_type text,ADD COLUMN include_in_totals boolean,ADD COLUMN sort_order int,ADD COLUMN updated_at timestamptz,ADD COLUMN revision uuid DEFAULT gen_random_uuid();
ALTER TABLE credit_cards ADD COLUMN credit_limit numeric(10,2),ADD COLUMN available_credit numeric(10,2),ADD COLUMN current_balance numeric(10,2),ADD COLUMN include_in_totals boolean,ADD COLUMN sort_order int,ADD COLUMN statement_balance numeric(10,2),
 ADD COLUMN statement_balance_as_of date,ADD COLUMN carried_debt_balance numeric(12,2),ADD COLUMN carried_debt_as_of date,ADD COLUMN updated_at timestamptz,ADD COLUMN revision uuid DEFAULT gen_random_uuid();
CREATE TABLE account_balance_audit(id bigserial PRIMARY KEY,account_id bigint,budget_account_id bigint,user_id uuid,old_balance numeric,new_balance numeric,change_amount numeric,change_type text);
CREATE TABLE credit_card_balance_audit(id bigserial PRIMARY KEY,credit_card_id bigint,budget_account_id bigint,user_id uuid,old_available_credit numeric,new_available_credit numeric,change_amount numeric,change_type text,metadata jsonb);
INSERT INTO accounts(id,account_id,name,balance) VALUES(1,1,'Checking',5),(2,2,'Theirs',5); INSERT INTO credit_cards(id,account_id,name,credit_limit,available_credit,current_balance) VALUES(1,1,'Card',100,70,20)""")
for _ in range(2):sql((root/'migrations/187_account_checks.sql').read_text())
start(act('a3'),key('Helper','accounts:write'))
steps=lambda *each,ok=True,budget=1:agent(act('a3'),f"SELECT change_budget_for_agent({budget},'{json.dumps(each)}','{{}}')",ok)
card=lambda patch,**more:steps({'do':'account','kind':'card','id':1,'patch':patch},**more)
amounts=lambda:sql("SELECT credit_limit||' '||available_credit||' '||current_balance FROM credit_cards WHERE id=1")
card({'name':'New name','credit_limit':100});assert amounts()=='100.00 70.00 20.00', 'a rename leaves a pending charge alone'
card({'current_balance':25,'available_credit':65});assert amounts()=='100.00 65.00 25.00'
card({'available_credit':60});assert amounts()=='100.00 60.00 40.00', 'entering only the available credit still works out what is owed'
card({'current_balance':1.005},ok=False);card({'current_balance':'5'},ok=False)
assert sql("SELECT string_agg((metadata->>'old_outstanding')||'>'||(metadata->>'new_outstanding'),' ' ORDER BY id) FROM credit_card_balance_audit")=='20.00>25.00 25.00>40.00'
def saw(minutes,balance=5,record=1,ok=True,**more):return steps({'do':'checks','checks':[{'kind':'bank_account','record_id':record,'topic':'balance','result':'verified','observed_at':sql(f"SELECT now()-interval '{minutes} minutes'"),'balance':balance,**more}]},ok=ok)
saw(60);saw(30,6);saw(45,7);again=sql('SELECT max(observed_at) FROM account_checks');steps({'do':'checks','checks':[{'kind':'bank_account','record_id':1,'topic':'balance','result':'verified','observed_at':again,'balance':6}]})
assert sql("SELECT string_agg(balance::text,' ' ORDER BY id) FROM account_checks")=='5.00 6.00', 'a repeat or an older look adds nothing'
assert server("SELECT balance||' '||(action_id IS NOT NULL) FROM latest_account_checks(1)")=='6.00 true' and server('SELECT count(*) FROM latest_account_checks(2)')=='0'
for bad in (lambda:saw(1,record=2,ok=False),lambda:saw(-30,ok=False),lambda:saw(1,kind='nonsense',ok=False),lambda:saw(1,balance=None,ok=False),lambda:saw(1,topic='transactions',covers_from='2026-12-02',covers_to='2026-12-01',ok=False)):bad()
steps({'do':'account','kind':'account','id':1,'patch':{'balance':9}},{'do':'checks','checks':[{'kind':'bank_account','record_id':2,'topic':'balance','result':'failed'}]},ok=False)
assert sql('SELECT balance FROM accounts WHERE id=1')=='5.00' and sql('SELECT count(*) FROM account_checks')=='2', 'a check that fails undoes the balances sent with it'
for attempt in ('DELETE FROM account_checks','UPDATE account_checks SET balance=0',"INSERT INTO account_checks(budget_account_id,kind,record_id,topic,result) VALUES(1,'loan',1,'balance','failed')","SELECT save_account_checks(1,'[]')"):agent(act('a3'),attempt,False)
for role in ('anon','authenticated'):
 for attempt in ('SELECT count(*) FROM account_checks','SELECT * FROM latest_account_checks(1)'):sql(f'SET ROLE {role}; {attempt}',False)
print('PASS: what is owed on a card can differ from its limit less its available credit; checks are added only with a recorded action, newest last, and nobody can edit one')
# Transactions an agent uploads. Each has a fingerprint, so it waits for review once.
sql("""DROP TABLE IF EXISTS automatic_import_setups,imported_transactions CASCADE;
CREATE TABLE automatic_import_setups(id bigserial PRIMARY KEY,account_id bigint,user_id uuid,created_by uuid,source_type text,source_identifier text,integration_name text,is_active boolean,is_historical boolean,source_config jsonb);
CREATE TABLE imported_transactions(id bigserial PRIMARY KEY,account_id bigint,hash text);
ALTER TABLE queued_imports ADD COLUMN IF NOT EXISTS import_setup_id bigint,ADD COLUMN IF NOT EXISTS transaction_date text,ADD COLUMN IF NOT EXISTS description text,ADD COLUMN IF NOT EXISTS merchant text,ADD COLUMN IF NOT EXISTS suggested_merchant text,ADD COLUMN IF NOT EXISTS amount numeric(10,2),
 ADD COLUMN IF NOT EXISTS transaction_type text,ADD COLUMN IF NOT EXISTS hash text,ADD COLUMN IF NOT EXISTS original_data jsonb,ADD COLUMN IF NOT EXISTS target_account_id bigint,ADD COLUMN IF NOT EXISTS target_credit_card_id bigint,ADD COLUMN IF NOT EXISTS status text,ADD COLUMN IF NOT EXISTS is_historical boolean,
 ADD COLUMN IF NOT EXISTS source_batch_id text,ADD COLUMN IF NOT EXISTS csv_data jsonb,ADD COLUMN IF NOT EXISTS csv_analysis jsonb,ADD COLUMN IF NOT EXISTS csv_fingerprint text,ADD COLUMN IF NOT EXISTS csv_file_name text,ADD COLUMN IF NOT EXISTS processing_tasks jsonb,ADD COLUMN IF NOT EXISTS reviewed_at timestamptz,ADD COLUMN IF NOT EXISTS reviewed_by uuid,ADD COLUMN IF NOT EXISTS updated_at timestamptz;
DELETE FROM queued_imports; CREATE SEQUENCE IF NOT EXISTS queued_test_ids START 9000; ALTER TABLE queued_imports ALTER COLUMN id DROP IDENTITY IF EXISTS; ALTER TABLE queued_imports ALTER COLUMN id SET DEFAULT nextval('queued_test_ids'); GRANT USAGE ON SEQUENCE queued_test_ids TO service_role""")
for _ in range(2):sql((root/'migrations/188_bank_uploads.sql').read_text())
row=lambda mark,**more:{'hash':f'bank:{mark}','transaction_date':'2026-12-01','description':'Made-up shop','merchant':'Shop','amount':5,'transaction_type':'expense','target_account_id':1,**more}
upload=lambda *rows,ok=True,back=[],budget=1:steps({'do':'upload','upload':{'rows':rows,'file':{'csv_data':[['Date']]},'bring_back':back}},ok=ok,budget=budget)
waiting=lambda:sql("SELECT string_agg(hash||' '||status||coalesce(' '||csv_data::text,''),', ' ORDER BY hash) FROM queued_imports")
assert json.loads(upload(row('a'),row('b')))[0]['added']==['bank:a','bank:b'] and json.loads(upload(row('b'),row('c')))[0]['added']==['bank:c']
assert waiting()=='bank:a pending [["Date"]], bank:b pending, bank:c pending [["Date"]]' and sql('SELECT count(*) FROM automatic_import_setups')=='1'
sql("UPDATE queued_imports SET status='rejected' WHERE hash='bank:a'; INSERT INTO imported_transactions(account_id,hash) VALUES(1,'bank:deleted')")
left=sql("SELECT id FROM queued_imports WHERE hash='bank:a'");assert json.loads(upload(row('a'),row('deleted')))[0]['added']==[]
assert json.loads(upload(back=[int(left)]))[0]['brought_back']==[int(left)] and waiting().startswith('bank:a pending')
for bad in (row('x',target_account_id=2),row('x',target_account_id=None),row('x',target_credit_card_id=1),row('x',amount=0),row('x',amount=None),row('x',hash='plain')):upload(row('y'),bad,ok=False)
steps({'do':'upload','upload':{'rows':[row('z')]}},{'do':'checks','checks':[{'kind':'bank_account','record_id':1,'topic':'transactions','result':'verified'}]},ok=False)
assert sql('SELECT count(*) FROM queued_imports')=='3', 'a check that fails undoes the upload sent with it'
agent(act('a3'),"SELECT save_bank_upload(1,'{\"rows\":[]}')",False)
with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:list(pool.map(lambda _:upload(row('r1'),row('r2')),range(6)))
assert sql("SELECT count(*) FROM queued_imports WHERE hash LIKE 'bank:r%'")=='2', 'six uploads at once'
print('PASS: an uploaded transaction waits for review once, stays out when a person left it out, and goes only to the budget\'s own accounts; an upload and its check are saved together')
# Days of transactions that were checked. Ones in a row or that overlap are one range.
for _ in range(2):sql((root/'migrations/189_checked_days.sql').read_text())
looked=lambda first,last,**more:{'kind':'bank_account','record_id':1,'topic':'transactions','result':'verified','covers_from':f'2026-11-{first:02}','covers_to':f'2026-11-{last:02}',**more}
sql('ALTER TABLE account_checks DISABLE TRIGGER USER; DELETE FROM account_checks')
steps({'do':'checks','checks':[looked(1,3),looked(4,5),looked(5,8),looked(12,12),looked(2,2),looked(20,25,result='failed'),{**looked(20,25),'topic':'balance','result':'skip'}]})
assert server("SELECT string_agg(covers_from||' '||covers_to,', ') FROM checked_days(1) WHERE kind='bank_account' AND record_id=1")=='2026-11-12 2026-11-12, 2026-11-01 2026-11-08' and server('SELECT count(*) FROM checked_days(2)')=='0'
steps({'do':'checks','checks':[looked(1,1,topic='balance',result='failed',observed_at=f'2026-11-{day}T12:00:00Z',problem=day) for day in ('20','10')]})
assert server("SELECT problem FROM latest_account_checks(1) WHERE topic='balance' AND result='failed'")=='20', 'an older look that arrives late'
sql('ALTER TABLE account_checks ENABLE TRIGGER USER')
for role in ('anon','authenticated'):sql(f'SET ROLE {role}; SELECT * FROM checked_days(1)',False)
print('PASS: days that were checked join into ranges, for one budget only, and a failed or older check hides nothing')
sql(f"DROP SCHEMA auth CASCADE; DROP TABLE account_checks,account_balance_audit,credit_card_balance_audit,agent_changes,agent_actions,agent_codes,api_keys,budget_accounts,categories,transactions,transaction_tags,transaction_splits,{','.join(plain)} CASCADE; DROP FUNCTION agent_action_id,change_made_by,start_agent_action,finish_agent_action,record_agent_change,change_budget_for_agent,lock_budget_write,save_guarded_account,save_account_checks,save_bank_upload")

# The day's net worth snapshot. The app saves it with the person's own access each time a balance changes.
snapshots=(root/'migrations/181_update_net_worth_snapshots.sql').read_text()
original=(root/'migrations/075_add_account_balance_audit.sql').read_text();start_at=original.index('CREATE TABLE IF NOT EXISTS net_worth_snapshots')
sql(f"""CREATE SCHEMA auth; GRANT USAGE ON SCHEMA auth TO authenticated;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE TABLE budget_accounts(id bigint PRIMARY KEY,owner_id uuid); CREATE TABLE account_users(account_id bigint,user_id uuid,role text,status text); GRANT SELECT ON account_users TO authenticated;
INSERT INTO budget_accounts VALUES(1,'{owner}'),(3,'{stranger}');
INSERT INTO account_users VALUES(1,'{owner}','owner','active'),(1,'{editor}','editor','active'),(1,'{viewer}','viewer','active'),(1,'{stranger}','editor','removed'),(3,'{stranger}','owner','active');""")
for name in ('user_has_account_access','user_has_account_write_access'):
 at=access.index(f'CREATE OR REPLACE FUNCTION {name}(');sql(access[at:access.index('$$;',at)+3])
sql(original[start_at:original.index('COMMENT ON TABLE',start_at)]+"GRANT ALL ON net_worth_snapshots TO service_role,authenticated; GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO service_role,authenticated")
def snapshot(worth,day='2026-12-28',budget=1):return f"INSERT INTO net_worth_snapshots(budget_account_id,snapshot_date,net_worth) VALUES({budget},'{day}',{worth}) ON CONFLICT(budget_account_id,snapshot_date) DO UPDATE SET budget_account_id=excluded.budget_account_id,snapshot_date=excluded.snapshot_date,net_worth=excluded.net_worth"
def saved():return sql("SELECT string_agg(budget_account_id||':'||snapshot_date||':'||net_worth,' ' ORDER BY budget_account_id,snapshot_date) FROM net_worth_snapshots")
person(owner,snapshot(100));person(owner,snapshot(150),False);assert saved()=='1:2026-12-28:100.00', 'the refusal that migration 181 fixes'
for _ in range(2):sql(snapshots)
for user,worth in ((owner,200),(editor,300),(owner,250)):person(user,snapshot(worth));assert saved()==f'1:2026-12-28:{worth}.00'
# The daily job's row can be updated too, and the job can update a person's.
server(snapshot(400));person(owner,snapshot(450));assert saved()=='1:2026-12-28:450.00'
server(snapshot(460));assert saved()=='1:2026-12-28:460.00'
for user in (viewer,stranger):
 person(user,snapshot(1),False);person(user,snapshot(1,'2026-12-29'),False)
 assert person(user,"UPDATE net_worth_snapshots SET net_worth=1 WHERE budget_account_id=1 RETURNING id")==''
person(owner,snapshot(1,budget=3),False);person(owner,"UPDATE net_worth_snapshots SET budget_account_id=3",False);sql(f"SET ROLE anon; {snapshot(1)}",False)
assert saved()=='1:2026-12-28:460.00' and person(viewer,"SELECT count(*) FROM net_worth_snapshots")=='1'
print("PASS: every balance change updates that day's net worth snapshot; viewers can only read it; outsiders and other budgets are refused")

# Balance history, and restoring a backup. A restore uses the person's own access: it deletes a budget's rows, then adds the saved ones.
guarded=(root/'migrations/182_guard_balance_history.sql').read_text()
sql(f"""CREATE TABLE auth.users(id uuid PRIMARY KEY); INSERT INTO auth.users VALUES('{owner}'),('{editor}'),('{viewer}'),('{stranger}');
CREATE TABLE transactions(id bigint PRIMARY KEY); CREATE TABLE categories(id bigint PRIMARY KEY,account_id bigint); CREATE TABLE accounts(LIKE categories INCLUDING ALL);
CREATE TABLE credit_cards(LIKE categories INCLUDING ALL); CREATE TABLE loans(LIKE categories INCLUDING ALL); CREATE TABLE non_cash_assets(LIKE categories INCLUDING ALL);""")
sql((root/'migrations/067_add_category_balance_audit.sql').read_text());sql(original[:start_at]+'COMMIT;')
# Each history table: what it belongs to, and the names of its columns.
histories={'category_balance_audit':('categories','category_id','account_id','balance'),'account_balance_audit':('accounts','account_id','budget_account_id','balance'),
 'credit_card_balance_audit':('credit_cards','credit_card_id','budget_account_id','available_credit'),'loan_balance_audit':('loans','loan_id','budget_account_id','balance'),
 'asset_value_audit':('non_cash_assets','asset_id','budget_account_id','value')}
sql(''.join(f"INSERT INTO {parent} VALUES(1,1),(3,3);" for parent,*_ in histories.values())+"GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role,authenticated; GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO service_role,authenticated")
def entry(table,signed,budget=1):
 _,item,scope,amount=histories[table]
 return f"INSERT INTO {table}({item},{scope},user_id,old_{amount},new_{amount},change_amount,change_type) VALUES({budget},{budget},'{signed}',0,5,5,'manual_edit')"
def entries(table):return sql(f"SELECT count(*) FROM {table}")
restore="DELETE FROM net_worth_snapshots WHERE budget_account_id=1; INSERT INTO net_worth_snapshots(budget_account_id,snapshot_date,net_worth) VALUES(1,'2026-12-27',500),(1,'2026-12-28',600)"
server(snapshot(700,'2026-12-20'));server(snapshot(700,budget=3))
for table in histories:person(viewer,entry(table,viewer))
person(owner,restore,False);assert saved()=='1:2026-12-20:700.00 1:2026-12-28:460.00 3:2026-12-28:700.00', 'the leftovers that migration 182 fixes'
for _ in range(2):sql(guarded)
for table,(parent,*_) in histories.items():
 sql(f"DELETE FROM {table}")
 for user in (owner,editor):person(user,entry(table,user))
 server(entry(table,owner));assert entries(table)=='3'
 for user in (viewer,stranger):person(user,entry(table,user),False)
 person(viewer,entry(table,owner),False);person(editor,entry(table,owner),False);person(owner,entry(table,owner,3),False);sql(f"SET ROLE anon; {entry(table,owner)}",False)
 # Nobody can erase history on its own. It goes with the account, card, loan, asset or envelope, which a restore deletes.
 for user in (owner,viewer):assert person(user,f"DELETE FROM {table} RETURNING id")=='' and entries(table)=='3'
 assert person(viewer,f"SELECT count(*) FROM {table}")=='3' and person(stranger,f"SELECT count(*) FROM {table}")=='0'
 person(owner,f"DELETE FROM {parent} WHERE account_id=1");assert entries(table)=='0'
for user in (viewer,stranger):
 assert person(user,"DELETE FROM net_worth_snapshots WHERE budget_account_id=1 RETURNING id")==''
 person(user,restore,False);assert saved()=='1:2026-12-20:700.00 1:2026-12-28:460.00 3:2026-12-28:700.00'
for user in (owner,editor):
 server(snapshot(700,'2026-12-20'));person(user,restore);assert saved()=='1:2026-12-27:500.00 1:2026-12-28:600.00 3:2026-12-28:700.00'
print('PASS: only owners and editors add balance history, in their own name; a restore replaces a budget\'s net worth snapshots and no other budget\'s')
# A person's notifications. A restore deletes the person's own for that budget, then adds the saved ones.
for name in ('058_add_notification_system','060_add_notifications_insert_policy'):sql((root/f'migrations/{name}.sql').read_text())
sql("GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role,authenticated; GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO service_role,authenticated")
def notify(user,title,budget=1):return f"INSERT INTO notifications(user_id,budget_account_id,notification_type_id,title,message) VALUES('{user}',{budget},'import_completed','{title}','x');"
def titles():return sql("SELECT string_agg(title,' ' ORDER BY title,id) FROM notifications")
bring_back=f"DELETE FROM notifications WHERE budget_account_id=1 AND user_id='{owner}'; {notify(owner,'saved')}"
sql(notify(owner,'saved')+notify(owner,'newer')+notify(owner,'other-budget',3)+notify(owner,'no-budget','NULL')+notify(editor,'theirs')+"INSERT INTO notification_delivery_log(notification_id,channel,status) SELECT id,'in_app','sent' FROM notifications")
person(owner,bring_back);assert titles()=='newer no-budget other-budget saved saved theirs', 'the duplicates that migration 184 fixes'
for _ in range(2):sql((root/'migrations/184_delete_own_notifications.sql').read_text())
for _ in range(2):person(owner,bring_back);assert titles()=='no-budget other-budget saved theirs'
server(bring_back);assert titles()=='no-budget other-budget saved theirs'
# Nobody can delete another person's, whatever their role in the budget.
for user in (owner,viewer,stranger):assert person(user,f"DELETE FROM notifications WHERE user_id='{editor}' RETURNING id")==''
assert person(viewer,"DELETE FROM notifications RETURNING id")=='' and sql("SET ROLE anon; DELETE FROM notifications",False)=='' and titles()=='no-budget other-budget saved theirs'
print("PASS: a restore replaces the person's own notifications for that budget, without duplicates; nobody can delete another person's")
sql(f"DROP SCHEMA auth CASCADE; DROP TABLE notification_delivery_log,notifications,user_notification_preferences,notification_types,net_worth_snapshots,budget_accounts,account_users,transactions,{','.join(histories)},{','.join(parent for parent,*_ in histories.values())}; DROP FUNCTION user_has_account_access,user_has_account_write_access")

# Envelopes pinned to the home page. Each person has their own, only on envelopes they can see.
home=(root/'migrations/180_home_page.sql').read_text()
sql("""CREATE SCHEMA auth; GRANT USAGE ON SCHEMA auth TO authenticated; CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE TABLE budget_accounts(id bigint PRIMARY KEY,owner_id uuid); CREATE TABLE account_users(account_id bigint,user_id uuid,role text,status text);
CREATE TABLE categories(id bigint PRIMARY KEY,account_id bigint); CREATE TABLE notification_types(id text PRIMARY KEY,description text);
GRANT SELECT ON budget_accounts,account_users,categories TO authenticated;
INSERT INTO notification_types VALUES('recurring_charge_upcoming','old'),('other','kept')""")
start=access.index('CREATE OR REPLACE FUNCTION user_has_account_access(');sql(access[start:access.index('$$;',start)+3])
sql(f"INSERT INTO auth.users VALUES('{owner}'),('{viewer}'),('{stranger}'); INSERT INTO budget_accounts VALUES(1,'{owner}'),(2,'{owner}'),(3,'{stranger}'); INSERT INTO account_users VALUES(1,'{viewer}','viewer','active'),(1,'{stranger}','editor','removed'); INSERT INTO categories VALUES(10,1),(20,2),(30,3)")
for _ in range(2):sql(home)
pin=lambda user,envelope,ok=True:person(user,f"INSERT INTO envelope_pins(user_id,category_id) VALUES('{user}',{envelope})",ok)
pin(owner,10);pin(owner,20);pin(viewer,10)
for user,envelope in ((owner,30),(viewer,20),(stranger,10),(owner,10)):pin(user,envelope,False)
person(stranger,f"INSERT INTO envelope_pins(user_id,category_id) VALUES('{owner}',30)",False)
assert [person(user,'SELECT count(*) FROM envelope_pins') for user in (owner,viewer,stranger)]==['2','1','0']
person(viewer,'DELETE FROM envelope_pins');assert sql('SELECT count(*) FROM envelope_pins')=='2'
person(owner,'UPDATE envelope_pins SET category_id=10',False);sql('SET ROLE anon; SELECT count(*) FROM envelope_pins',False)
sql('DELETE FROM categories WHERE id=20');assert sql('SELECT count(*) FROM envelope_pins')=='1'
assert sql("SELECT string_agg(description,'|' ORDER BY id) FROM notification_types")=='kept|Once a week, with the subscriptions and bills expected in the next 7 days'
print('PASS: pins belong to one person, only on envelopes in their own budgets, and go away with the envelope')
sql("DROP SCHEMA auth CASCADE; DROP TABLE envelope_pins,budget_accounts,account_users,categories,notification_types CASCADE; DROP FUNCTION user_has_account_access")

# Premium belongs to the person who pays, and covers every budget they own.
per_person=(root/'migrations/190_premium_per_person.sql').read_text()
person_premium="JOIN user_subscriptions s ON s.account_id=b.id AND s.tier='premium' AND s.status IN ('active','trialing') WHERE b.id=i.account_id;"
assert body(made_by).replace(person_premium,"WHERE b.id=i.account_id AND public.budget_has_premium(b.id);")==body(per_person), 'the bank refresh changed by more than who has Premium'
one,twice,moved,none=[f'00000000-0000-0000-0000-0000000000c{n}' for n in range(1,5)]
sql(f"""CREATE SCHEMA auth; GRANT USAGE ON SCHEMA auth TO authenticated;
CREATE TABLE budget_accounts(id bigint PRIMARY KEY,owner_id uuid,deleted_at timestamptz); CREATE TABLE plaid_items(id uuid); CREATE TABLE user_feature_flags(id bigint); CREATE TABLE refreshed(id bigint);
CREATE FUNCTION mark_budget_resource(p_id bigint,p_resource text) RETURNS void LANGUAGE sql AS $$ INSERT INTO public.refreshed VALUES(p_id) $$;
CREATE TABLE user_subscriptions(id bigserial PRIMARY KEY,account_id bigint NOT NULL UNIQUE REFERENCES budget_accounts(id) ON DELETE CASCADE,user_id uuid,tier text,status text,stripe_subscription_id text,updated_at timestamptz DEFAULT now());
ALTER TABLE user_subscriptions ENABLE ROW LEVEL SECURITY; GRANT ALL ON user_subscriptions TO authenticated,service_role;
CREATE POLICY "Account owners can insert subscriptions" ON user_subscriptions FOR INSERT WITH CHECK (true); CREATE POLICY "Account owners can update subscriptions" ON user_subscriptions FOR UPDATE USING (true);
INSERT INTO budget_accounts VALUES(1,'{one}',NULL),(2,'{one}',NULL),(3,'{twice}',NULL),(4,'{twice}',NULL),(5,'{moved}',now()),(6,'{moved}',NULL),(7,'{none}',NULL);
INSERT INTO user_subscriptions(account_id,user_id,tier,status,stripe_subscription_id,updated_at) VALUES(1,'{one}','free','active',NULL,now()),(2,'{none}','premium','trialing','s2',now()-interval '1 year'),
(3,'{twice}','premium','active','s3',now()-interval '1 year'),(4,'{twice}','premium','active','s4',now()),(5,NULL,'premium','active','s5',now()-interval '1 year'),(6,'{moved}','free','active',NULL,now())""")
sql(per_person)
covered=lambda:sql("SELECT string_agg(id::text,',' ORDER BY id) FROM budget_accounts WHERE budget_has_premium(id)")
assert covered()=='1,2,3,4,6', 'every budget an owner has, but not a deleted one or somebody without Premium'
assert sql("SELECT string_agg(stripe_subscription_id,',') FROM user_subscriptions WHERE user_id IS NULL AND stripe_subscription_id IS NOT NULL")=='s3', 'paying twice is set aside, and nothing is canceled'
sql("DELETE FROM budget_accounts WHERE id=2");assert covered()=='1,3,4,6', 'a deleted budget takes no plan with it'
sql("DELETE FROM refreshed");sql(f"UPDATE user_subscriptions SET status='past_due' WHERE user_id='{twice}'")
assert covered()=='1,6' and sql("SELECT string_agg(id::text,',' ORDER BY id) FROM refreshed")=='3,4'
sql(f"INSERT INTO user_subscriptions(user_id,tier,status) VALUES('{one}','premium','active')",False)
sql(f"SET ROLE authenticated; INSERT INTO user_subscriptions(user_id,tier,status) VALUES('{none}','premium','active')",False)
for name in ('budget_subscription','budget_has_premium'):sql(f'SET ROLE authenticated; SELECT {name}(1)',False)
print('PASS: one plan covers every budget its owner has, survives deleting any of them, and only the server can change it')
sql("DROP SCHEMA auth CASCADE; DROP FUNCTION budget_subscription,budget_has_premium,mark_budget_resource,save_guarded_feature,apply_plaid_sync; DROP TABLE user_subscriptions,budget_accounts,plaid_items,user_feature_flags,refreshed CASCADE; DROP FUNCTION track_owner_subscription")

# Deleting a budget stops everything that runs for it, and leaves every other budget alone.
running="""SELECT string_agg(concat_ws(' ',b.id,(SELECT count(*) FROM api_keys WHERE budget_account_id=b.id AND revoked_at IS NULL),(SELECT lifecycle FROM plaid_items WHERE account_id=b.id),
(SELECT count(*) FROM plaid_link_sessions WHERE account_id=b.id),(SELECT count(*) FROM automatic_import_setups WHERE account_id=b.id AND is_active),(SELECT count(*) FROM integration_settings WHERE account_id=b.id AND is_enabled),
(SELECT count(*) FROM account_invitations WHERE account_id=b.id AND expires_at>now()),(SELECT count(*) FROM notifications WHERE budget_account_id=b.id AND sent_at IS NULL)),', ' ORDER BY b.id) FROM budget_accounts b"""
sql(f"""CREATE SCHEMA auth; GRANT USAGE ON SCHEMA auth TO authenticated; CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT '{one}'::uuid $$;
CREATE TABLE budget_accounts(id bigint PRIMARY KEY,owner_id uuid,name text,deleted_at timestamptz); CREATE TABLE account_users(account_id bigint,user_id uuid,role text,status text);
CREATE TABLE api_keys(budget_account_id bigint,revoked_at timestamptz,updated_at timestamptz); CREATE TABLE plaid_link_sessions(account_id bigint);
CREATE TABLE plaid_items(account_id bigint,lifecycle text,incident uuid,revision uuid,next_check timestamptz); CREATE TABLE automatic_import_setups(account_id bigint,is_active boolean);
CREATE TABLE integration_settings(account_id bigint,is_enabled boolean); CREATE TABLE account_invitations(account_id bigint,accepted_at timestamptz,expires_at timestamptz);
CREATE TABLE notifications(budget_account_id bigint,scheduled_for timestamptz,sent_at timestamptz);
INSERT INTO budget_accounts VALUES(1,'{one}','Kept',NULL),(2,'{one}','Deleted next',NULL),(3,'{one}','Deleted before',now()),(4,'{twice}','Shared',NULL),(5,'{twice}','Shared, only to look',NULL);
INSERT INTO account_users VALUES(4,'{one}','editor','active'),(5,'{one}','viewer','active');
INSERT INTO api_keys SELECT id FROM budget_accounts; INSERT INTO plaid_link_sessions SELECT id FROM budget_accounts; INSERT INTO plaid_items SELECT id,'active' FROM budget_accounts;
INSERT INTO automatic_import_setups SELECT id,true FROM budget_accounts; INSERT INTO integration_settings SELECT id,true FROM budget_accounts;
INSERT INTO account_invitations SELECT id,NULL,now()+interval '1 day' FROM budget_accounts; INSERT INTO notifications SELECT id,now(),NULL FROM budget_accounts""")
sql((root/'migrations/192_stop_deleted_budgets.sql').read_text())
going,stopped='1 active 1 1 1 1 1','0 disconnecting 0 0 0 0 0'
assert sql(running)==f'1 {going}, 2 {going}, 3 {stopped}, 4 {going}, 5 {going}', 'a budget deleted earlier is caught up'
sql("UPDATE budget_accounts SET name='Renamed' WHERE id=1; UPDATE budget_accounts SET deleted_at=now() WHERE id=2")
assert sql(running)==f'1 {going}, 2 {stopped}, 3 {stopped}, 4 {going}, 5 {going}', 'only the deleted budget stops'
opened=lambda name:sql(f"SELECT string_agg(id::text,',' ORDER BY id) FROM budget_accounts WHERE {name}(id)")
assert opened('user_has_account_access')=='1,4,5' and opened('user_has_account_write_access')=='1,4', 'nobody opens a deleted budget, not even its owner'
for name in ('stop_budget(1)','stop_deleted_budget()'):sql(f'SET ROLE authenticated; SELECT {name}',False)
print('PASS: a deleted budget stops its keys, banks, imports, invitations and alerts, and nobody can open it')
sql("DROP SCHEMA auth CASCADE; DROP TABLE budget_accounts,account_users,api_keys,plaid_link_sessions,plaid_items,automatic_import_setups,integration_settings,account_invitations,notifications CASCADE; DROP FUNCTION stop_budget,stop_deleted_budget,user_has_account_access,user_has_account_write_access")

# One login makes, names, copies and brings back several budgets. The limit is the plan's, whatever arrives at the same time.
made=(root/'migrations/193_create_and_switch_budgets.sql').read_text();server_only=(root/'migrations/194_budgets_are_made_by_the_server.sql').read_text()
sql(f"""DROP TABLE IF EXISTS merchant_groups,merchant_mappings,tags,tag_rules,csv_import_templates,user_feature_flags CASCADE;
CREATE TABLE budget_accounts(id bigserial PRIMARY KEY,owner_id uuid,name text NOT NULL,deleted_at timestamptz,updated_at timestamptz); CREATE TABLE user_profiles(user_id uuid PRIMARY KEY);
CREATE TABLE account_users(account_id bigint REFERENCES budget_accounts(id) ON DELETE CASCADE,user_id uuid,role text,status text,accepted_at timestamptz,UNIQUE(account_id,user_id));
CREATE TABLE user_subscriptions(user_id uuid,tier text,status text);
CREATE TABLE user_feature_flags(account_id bigint,user_id uuid,feature_name text,enabled boolean,enabled_at timestamptz,disabled_at timestamptz,requires_premium boolean);
CREATE TABLE merchant_groups(id bigserial PRIMARY KEY,account_id bigint,user_id uuid,display_name text,global_merchant_id bigint);
CREATE TABLE merchant_mappings(id bigserial PRIMARY KEY,account_id bigint,user_id uuid,merchant_group_id bigint,pattern text,normalized_pattern text,is_automatic boolean,confidence_score numeric,updated_at timestamptz,UNIQUE(account_id,user_id,pattern));
CREATE TABLE tags(id bigserial PRIMARY KEY,account_id bigint,user_id uuid,name text,color text,description text); CREATE TABLE tag_rules(account_id bigint,user_id uuid,tag_id bigint,rule_type text,rule_value text,priority int,is_active boolean);
CREATE TABLE csv_import_templates(id bigserial PRIMARY KEY,account_id bigint,user_id uuid,template_name text,fingerprint text,column_count int,date_column int,amount_column int,description_column int,debit_column int,credit_column int,date_format text,has_headers boolean,skip_rows int,transaction_type_column int,amount_sign_convention text,status_column int,last_used timestamptz);
ALTER TABLE budget_accounts ENABLE ROW LEVEL SECURITY; GRANT ALL ON ALL TABLES IN SCHEMA public TO authenticated,service_role; GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO authenticated,service_role;
CREATE POLICY "Users can create their own budget accounts" ON budget_accounts FOR INSERT WITH CHECK (true);
INSERT INTO budget_accounts(owner_id,name,deleted_at) VALUES('{one}','Home',NULL),('{one}',' home ',NULL),('{one}','Home',now()),('{twice}','Home',NULL);
INSERT INTO user_subscriptions VALUES('{one}','premium','trialing'),('{twice}','premium','past_due')""")
sql(made)
names=lambda user:sql(f"SELECT string_agg(id||':'||name,',' ORDER BY id) FROM budget_accounts WHERE owner_id='{user}' AND deleted_at IS NULL")
assert names(one)=='1:Home,2:home 2' and names(twice)=='4:Home', 'only a second budget with the same name is renamed'
create=lambda user,name,more='':json.loads(server(f"SELECT create_budget('{user}','{name}'{more})"))
restore_it=lambda user,budget:json.loads(server(f"SELECT restore_budget('{user}',{budget})"))
assert create(one,'HOME')=={'problem':'name'} and create(one,'Rentals',",'blue',4")=={'problem':'copy'} and create(twice,'Rentals')=={'problem':'limit'}
sql(f"""INSERT INTO user_feature_flags(account_id,user_id,feature_name,enabled) VALUES(1,'{one}','goals',true),(1,'{one}','loans',false);
INSERT INTO merchant_groups(account_id,user_id,display_name) VALUES(1,'{one}','Shop'),(1,'{twice}','Shop'),(1,'{one}','Cafe'),(4,'{twice}','Elsewhere');
INSERT INTO merchant_mappings(account_id,user_id,merchant_group_id,pattern) VALUES(1,'{one}',1,'SHOP 1'),(1,'{twice}',2,'SHOP 1'),(1,'{one}',3,'CAFE');
INSERT INTO tags(account_id,user_id,name) VALUES(1,'{one}','Trip'); INSERT INTO tag_rules VALUES(1,'{one}',1,'merchant','Cafe',1,true),(1,'{one}',1,'category','10',1,true);
INSERT INTO csv_import_templates(account_id,user_id,template_name,fingerprint) VALUES(1,'{one}','Bank','f1'),(1,'{twice}','Bank again','f1')""")
rentals=create(one,' Rentals ',",'blue',1")['id']
assert sql(f"SELECT b.name||' '||b.color||' '||m.role||' '||m.status FROM budget_accounts b JOIN account_users m ON m.account_id=b.id WHERE b.id={rentals}")=='Rentals blue owner active'
assert sql(f"SELECT string_agg(feature_name||enabled,',' ORDER BY feature_name) FROM user_feature_flags WHERE account_id={rentals}")=='goalstrue,loansfalse'
assert sql(f"SELECT string_agg(m.pattern||' '||g.display_name||' '||(g.account_id=m.account_id),',' ORDER BY m.pattern) FROM merchant_mappings m JOIN merchant_groups g ON g.id=m.merchant_group_id WHERE m.account_id={rentals}")=='CAFE Cafe true,SHOP 1 Shop true'
assert sql(f"SELECT string_agg(r.rule_type||' '||t.name||' '||(t.account_id=r.account_id),',') FROM tag_rules r JOIN tags t ON t.id=r.tag_id WHERE r.account_id={rentals}")=='merchant Trip true', "a rule that points at an envelope isn't copied"
assert sql(f"SELECT count(*) FROM csv_import_templates WHERE account_id={rentals}")=='1' and sql("SELECT count(*) FROM merchant_groups WHERE account_id=1")=='3'
# Each keeps its change open for a moment, so all of them really do overlap.
slowly=lambda call:json.loads(sql(f"BEGIN; SET LOCAL ROLE service_role; SELECT {call}; SELECT pg_sleep(0.3); COMMIT").splitlines()[0])
with concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:answers=list(pool.map(slowly,[f"create_budget('{one}','Made {n}')" for n in range(4)]+[f"restore_budget('{one}',3)"]))
assert sum('id' in answer for answer in answers)==2 and sum(answer.get('problem') in ('limit','full') for answer in answers)==3, 'five at once, with room for two'
sql(f"UPDATE budget_accounts SET deleted_at=now(),name='Home' WHERE id=3; DELETE FROM budget_accounts WHERE name LIKE 'Made %'; INSERT INTO budget_accounts(owner_id,name) SELECT '{one}','Made '||n FROM generate_series(1,2) n")
assert restore_it(one,3)=={'problem':'full'} and restore_it(twice,3)=={'problem':'gone'}
sql(f"INSERT INTO user_profiles VALUES('{one}',2); UPDATE budget_accounts SET deleted_at=now() WHERE id=2; DELETE FROM account_users WHERE account_id=3; INSERT INTO account_users VALUES(3,'{one}','owner','removed'),(3,'{twice}','editor','active')")
assert restore_it(one,3)=={'id':3,'name':'Home 2'} and restore_it(one,3)=={'problem':'gone'}, 'its old name was taken'
assert sql("SELECT string_agg(role||' '||status,',') FROM account_users WHERE account_id=3")=='owner active', "the people it was shared with don't come back with it"
sql("UPDATE budget_accounts SET deleted_at=now() WHERE id=4")
assert 'id' in create(twice,'Home') and create(twice,'Another')=={'problem':'limit'} and restore_it(twice,4)=={'id':4,'name':'Home 2'}, 'without Premium, what was theirs still comes back'
sql("UPDATE budget_accounts SET deleted_at=now()-interval '31 days' WHERE id=2");assert restore_it(one,2)=={'problem':'gone'}
sql("DELETE FROM budget_accounts WHERE id=2");assert sql("SELECT default_budget_id IS NULL FROM user_profiles")=='t'
sql("UPDATE budget_accounts SET name='RENTALS' WHERE id=1",False);sql("UPDATE budget_accounts SET color='chartreuse' WHERE id=1",False)
sql("SET ROLE authenticated; INSERT INTO budget_accounts(owner_id,name) VALUES(NULL,'Past the limit')")
sql(f"CREATE SCHEMA IF NOT EXISTS auth; GRANT USAGE ON SCHEMA auth TO authenticated; CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT '{one}'::uuid $$; CREATE POLICY own ON budget_accounts FOR SELECT USING (owner_id=auth.uid()); UPDATE budget_accounts SET deleted_at=NULL WHERE id=3")
sql(server_only);sql("SET ROLE authenticated; INSERT INTO budget_accounts(owner_id,name) VALUES(NULL,'Past the limit again')",False)
mine=lambda change:sql(f"SET ROLE authenticated; WITH done AS (UPDATE budget_accounts SET {change} RETURNING id) SELECT string_agg(id::text,',') FROM done")
assert mine("name='Named again' WHERE id=3")=='3' and mine('deleted_at=now() WHERE id=3')=='3' and mine('deleted_at=NULL WHERE id=3')=='' and mine("name='Not mine' WHERE id=4")=='', 'an owner names and deletes a budget, but only the server brings it back'
for call in (f"create_budget('{one}','x')",f"restore_budget('{one}',3)",f"budget_limit('{one}')",f"copy_budget_settings(1,3,'{one}')"):sql(f'SET ROLE authenticated; SELECT {call}',False)
sql("DROP SCHEMA auth CASCADE; DROP TABLE budget_accounts,user_profiles,account_users,user_subscriptions,user_feature_flags,merchant_groups,merchant_mappings,tags,tag_rules,csv_import_templates CASCADE; DROP FUNCTION budget_limit,copy_budget_settings,count_owned_budgets,create_budget,free_budget_name,restore_budget")
print('PASS: one login makes several budgets with their own names, copies settings but nothing that points at an envelope, brings a deleted one back, and never passes its limit')

# What counts in somebody's totals is their own choice, for budgets they can open, and nobody else sees it.
sql(f"""CREATE SCHEMA IF NOT EXISTS auth; CREATE TABLE auth.users(id uuid PRIMARY KEY); INSERT INTO auth.users VALUES('{one}'),('{twice}');
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT current_setting('test.who')::uuid $$; GRANT USAGE ON SCHEMA auth TO authenticated;
CREATE TABLE budget_accounts(id bigint PRIMARY KEY); CREATE TABLE user_profiles(user_id uuid PRIMARY KEY); INSERT INTO budget_accounts VALUES(1),(2); INSERT INTO user_profiles VALUES('{one}');
CREATE FUNCTION user_has_account_access(account_id_param bigint) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT account_id_param=1 OR auth.uid()='{twice}' $$""")
sql((root/'migrations/195_what_counts_across_budgets.sql').read_text())
def person(user,statement,works=True):return sql(f"SET test.who='{user}'; SET ROLE authenticated; {statement}",works)
choose=lambda user,budget,column,value:f"INSERT INTO budget_counting(user_id,account_id,{column}) VALUES('{user}',{budget},{value}) ON CONFLICT(user_id,account_id) DO UPDATE SET {column}=excluded.{column}"
person(one,choose(one,1,'net_worth','false'));person(one,choose(one,1,'retirement','true'));person(one,choose(one,1,'retirement','false'))
assert person(one,"SELECT account_id||' '||net_worth||' '||retirement FROM budget_counting")=='1 false false', 'one switch leaves the other alone'
person(one,choose(one,2,'net_worth','true'),False);person(one,choose(twice,1,'net_worth','true'),False)
person(twice,choose(twice,1,'net_worth','true'))
assert person(twice,"SELECT string_agg(account_id||' '||net_worth||' '||coalesce(retirement::text,'none'),',') FROM budget_counting")=='1 true none', 'only their own choices'
person(one,'DELETE FROM budget_counting',False);person(twice,f"UPDATE budget_counting SET net_worth=NULL WHERE user_id='{one}'")
assert sql(f"SELECT net_worth FROM budget_counting WHERE user_id='{one}'")=='f' and sql('SELECT different_accounts FROM user_profiles')=='{}'
sql('DELETE FROM budget_accounts WHERE id=1');assert sql('SELECT count(*) FROM budget_counting')=='0'
sql('DROP TABLE budget_counting,budget_accounts,user_profiles; DROP SCHEMA auth CASCADE; DROP FUNCTION user_has_account_access')
print('PASS: each person chooses what counts for them, for budgets they can open')

# Accounts move to another budget of the same person with everything that belongs to them. The two add up to the same as before, and it can all be undone.
# These tables have only what a move reads. After the slash is the column for the budget. "b>x" is a link that clears when x goes, and "b>>x" goes with x.
shapes='''user_backups/account_id: created_at z
accounts/account_id: name t, balance n, include_in_totals f, sort_order b, linked_goal_id b>goals
credit_cards/account_id: name t, current_balance n, credit_limit n, available_credit n, include_in_totals f, sort_order b
loans/account_id: name t, balance n, include_in_net_worth f, sort_order b, linked_non_cash_asset_id b>non_cash_assets
non_cash_assets/account_id: name t, current_value n, sort_order b, updated_at z
categories/account_id: user_id u, name t, current_balance n, monthly_amount n, monthly_target n, annual_target n, target_balance n, is_goal f, is_system f, is_buffer f, is_archived f, notes t, sort_order b
goals/account_id: name t, sort_order b, linked_account_id b>accounts, linked_credit_card_id b>credit_cards, linked_loan_id b>loans, linked_non_cash_asset_id b>non_cash_assets, linked_category_id b>categories, funding_category_id b>categories
income_streams/account_id: name t, annual_income n, sort_order b, linked_non_cash_asset_id b>non_cash_assets
pending_checks/account_id: description t, amount n, type t
transactions/budget_account_id: date t, description t, total_amount n, account_id b>accounts, credit_card_id b>credit_cards, merchant_group_id b>merchant_groups, revision u
transaction_splits: transaction_id b>>transactions, category_id b>>categories, amount n
transaction_tags: transaction_id b>>transactions, tag_id b>>tags
transaction_category_evidence/account_id: transaction_id b>>transactions, signature t
ai_categorization_history: id u, transaction_id b>>transactions, suggested_category_id b>categories, user_chosen_category_id b>categories
merchant_groups/account_id: user_id u, display_name t, global_merchant_id b
merchant_mappings/account_id: user_id u, merchant_group_id b>>merchant_groups, pattern t, normalized_pattern t, is_automatic f, confidence_score n, updated_at z
merchant_category_rules/account_id: user_id u, merchant_group_id b>>merchant_groups, category_id b>>categories, usage_count b
merchant_recommendations/account_id: transaction_id b>transactions
tags/account_id: user_id u, name t
tag_rules/account_id: user_id u, tag_id b>>tags, rule_type t, rule_value t
recurring_transactions/budget_account_id: merchant_group_id b>merchant_groups, category_id b>categories, account_id b>accounts, credit_card_id b>credit_cards
recurring_transaction_matches: recurring_transaction_id b>>recurring_transactions, transaction_id b>>transactions
recurring_missed_occurrences/budget_account_id: recurring_transaction_id b>>recurring_transactions
recurring_charges/budget_account_id: name t
recurring_charge_transactions: charge_id b>>recurring_charges, transaction_id b>>transactions
recurring_charge_budgets/budget_account_id: system t, switched_at z
csv_import_templates/account_id: user_id u, fingerprint t, target_account_id b>accounts, target_credit_card_id b>credit_cards
automatic_import_setups/account_id: user_id u, created_by u, source_type t, source_identifier t, integration_name t, bank_name t, is_active f, source_config j, last_error t, error_count b, account_numbers t, estimated_monthly_cost n, last_month_transaction_count b, target_account_id b>accounts, target_credit_card_id b>credit_cards, csv_mapping_template_id b>csv_import_templates
queued_imports/account_id: import_setup_id b>>automatic_import_setups, hash t, status t, source_batch_id t, automatic_import_origin_batch t, target_account_id b>accounts, target_credit_card_id b>credit_cards, imported_transaction_id b>transactions, suggested_category_id b>categories, csv_mapping_template_id b>csv_import_templates, category_review j, category_suggestion j
imported_transactions/account_id: hash t, metadata j
imported_transaction_links: imported_transaction_id b>>imported_transactions, transaction_id b>>transactions
duplicate_group_reviews/budget_account_id: transaction_ids a
plaid_items/account_id: id u, institution t, lifecycle t, mappings j, revision u
user_feature_flags/account_id: user_id u, feature_name t, enabled f, enabled_at z, disabled_at z, requires_premium f
account_checks/budget_account_id: kind t, record_id b
net_worth_snapshots/budget_account_id: snapshot_date d, total_accounts n, total_credit_cards n, total_loans n, total_assets n, net_worth n
account_balance_audit/budget_account_id: account_id b>>accounts, transaction_id b>transactions
credit_card_balance_audit/budget_account_id: credit_card_id b>>credit_cards
loan_balance_audit/budget_account_id: loan_id b>>loans
asset_value_audit/budget_account_id: asset_id b>>non_cash_assets
rentcast_valuations/account_id: asset_id b>>non_cash_assets
category_balance_audit/account_id: category_id b>>categories
category_monthly_funding/account_id: category_id b>>categories'''
sorts=dict(b='bigint',t='text',n='numeric',f='boolean DEFAULT false',d='date',z='timestamptz DEFAULT now()',j='jsonb',u='uuid DEFAULT gen_random_uuid()',a='bigint[]')
tables,make,link=[],[],[]
for line in shapes.splitlines():
 head,columns=line.split(': ');name,_,home=head.partition('/');tables.append(name)
 columns=([f'{home} b>>budget_accounts'] if home else [])+columns.split(', ')
 made=[] if 'id u' in columns else ['id bigserial PRIMARY KEY']
 for column in columns:
  label,kind=column.split(' ');needed=kind[1:3]=='>>';parent=kind[1:].strip('>')
  made.append(f"{label} {sorts[kind[0]]}{' NOT NULL' if needed else ''}{' PRIMARY KEY' if label=='id' else ''}")
  if parent:link.append(f"ALTER TABLE {name} ADD FOREIGN KEY ({label}) REFERENCES {parent}(id) ON DELETE {'CASCADE' if needed else 'SET NULL'};")
 make.append(f"CREATE TABLE {name}({', '.join(made)});")
steps=(root/'migrations/196_move_accounts_between_budgets.sql').read_text()
sql(f"DROP TABLE IF EXISTS budget_accounts,{','.join(tables)} CASCADE; CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY); INSERT INTO auth.users VALUES('{one}'),('{twice}'); CREATE TABLE budget_accounts(id bigserial PRIMARY KEY,owner_id uuid,name text,deleted_at timestamptz);"+''.join(make+link)+'''
ALTER TABLE recurring_charge_budgets ADD UNIQUE(budget_account_id); ALTER TABLE user_feature_flags ADD UNIQUE(account_id,feature_name); ALTER TABLE net_worth_snapshots ADD UNIQUE(budget_account_id,snapshot_date); ALTER TABLE merchant_category_rules ADD UNIQUE(user_id,merchant_group_id,category_id);
CREATE TABLE marked(budget bigint,resource text); CREATE FUNCTION mark_budget_resource(p_budget_id bigint,p_resource text) RETURNS void LANGUAGE sql AS 'INSERT INTO public.marked VALUES(p_budget_id,p_resource)';
CREATE FUNCTION budget_available_money(p_budget_id bigint) RETURNS numeric LANGUAGE sql STABLE AS $$ SELECT coalesce((SELECT sum(balance) FROM public.accounts WHERE account_id=p_budget_id AND include_in_totals),0)-coalesce((SELECT sum(current_balance) FROM public.categories WHERE account_id=p_budget_id AND (NOT is_system OR is_buffer)),0)
 -coalesce((SELECT sum(current_balance) FROM public.credit_cards WHERE account_id=p_budget_id AND include_in_totals),0)+coalesce((SELECT sum(CASE WHEN type='income' THEN amount ELSE -amount END) FROM public.pending_checks WHERE account_id=p_budget_id),0) $$;
CREATE FUNCTION transaction_category_signature(p_id bigint) RETURNS text LANGUAGE sql STABLE AS $$ SELECT md5(jsonb_build_array(t.description,t.merchant_group_id,(SELECT jsonb_agg(jsonb_build_array(category_id,amount) ORDER BY category_id,amount) FROM public.transaction_splits WHERE transaction_id=t.id))::text) FROM public.transactions t WHERE t.id=p_id $$;
CREATE FUNCTION update_updated_at_column() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN NEW.updated_at=now(); RETURN NEW; END'; CREATE FUNCTION new_revision() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN NEW.revision=gen_random_uuid(); RETURN NEW; END';
CREATE TRIGGER revised BEFORE UPDATE ON transactions FOR EACH ROW EXECUTE FUNCTION new_revision();'''+steps)
# Personal is budget 1 and Rentals is 2. Oak checking, its card, the house, its mortgage and the Repairs envelope move. Home checking and Groceries stay.
sql(f"""INSERT INTO budget_accounts(owner_id,name) VALUES('{one}','Personal'),('{one}','Rentals'),('{twice}','Theirs');
INSERT INTO accounts(account_id,name,balance,include_in_totals) VALUES(1,'Home checking',1000,true),(1,'Oak checking',500.10,true),(2,'Elm checking',20,true),(3,'Not theirs',7,true);
INSERT INTO credit_cards(account_id,name,current_balance,credit_limit,available_credit,include_in_totals) VALUES(1,'Oak card',75.25,1000,924.75,true); INSERT INTO non_cash_assets(account_id,name,current_value,updated_at) VALUES(1,'Oak house',200000,'2026-01-02');
INSERT INTO loans(account_id,name,balance,include_in_net_worth,linked_non_cash_asset_id) VALUES(1,'Oak mortgage',150000.55,true,1); INSERT INTO income_streams(account_id,name,annual_income,linked_non_cash_asset_id) VALUES(1,'Oak rent',24000,1);
INSERT INTO categories(account_id,user_id,name,current_balance,monthly_amount,is_system) VALUES(1,'{one}','Transfer',0,0,true),(1,'{one}','Groceries',300,400,false),(1,'{one}','Repairs',200.10,50,false),(2,'{one}','Transfer',0,0,true),(2,'{one}',' repairs ',5,5,false);
INSERT INTO merchant_groups(account_id,user_id,display_name) VALUES(1,'{one}','Hardware Barn'),(2,'{one}','Water Co'),(1,'{one}','Water co'),(1,'{one}','HARDWARE BARN'); INSERT INTO merchant_mappings(account_id,user_id,merchant_group_id,pattern) VALUES(1,'{one}',1,'BARN 12'),(1,'{one}',1,'BARN 99'),(1,'{one}',3,'WATER');
INSERT INTO transactions(budget_account_id,date,description,total_amount,account_id,credit_card_id,merchant_group_id) VALUES(1,'2026-03-01','BARN 12',10,2,NULL,1),(1,'2026-03-02','WATER',30,2,NULL,3),(1,'2026-03-03','BARN 12',5,1,NULL,1),(1,'2026-03-04','Cash repair',8,NULL,NULL,NULL),(1,'2026-03-05','Card payment',9,NULL,1,NULL),(1,'2026-03-06','Market',40,1,NULL,NULL);
INSERT INTO transaction_splits(transaction_id,category_id,amount) VALUES(1,3,10),(2,3,20),(2,2,10),(3,3,5),(4,3,8),(5,1,9),(6,2,40);
INSERT INTO merchant_category_rules(account_id,user_id,merchant_group_id,category_id,usage_count) VALUES(1,'{one}',1,3,4),(1,'{one}',4,3,9); INSERT INTO tags(account_id,user_id,name) VALUES(1,'{one}','Oak'); INSERT INTO tag_rules(account_id,user_id,tag_id,rule_type,rule_value) VALUES(1,'{one}',1,'category','3');
INSERT INTO transaction_tags(transaction_id,tag_id) VALUES(1,1),(6,1); INSERT INTO transaction_category_evidence(account_id,transaction_id,signature) SELECT 1,id,transaction_category_signature(id) FROM transactions; INSERT INTO ai_categorization_history(transaction_id,suggested_category_id) VALUES(2,2),(3,3);
INSERT INTO goals(account_id,name,linked_account_id) VALUES(1,'New roof',2); INSERT INTO goals(account_id,name,linked_loan_id,funding_category_id) VALUES(1,'Pay off Oak',1,2); UPDATE accounts SET linked_goal_id=1 WHERE id=2;
INSERT INTO recurring_transactions(budget_account_id,merchant_group_id,category_id,account_id) VALUES(1,3,2,2); INSERT INTO recurring_transaction_matches(recurring_transaction_id,transaction_id) VALUES(1,2),(1,6);
INSERT INTO recurring_charges(budget_account_id,name) VALUES(1,'Water'),(1,'Hardware'); INSERT INTO recurring_charge_transactions(charge_id,transaction_id) VALUES(1,2),(2,1),(2,3); INSERT INTO recurring_charge_budgets(budget_account_id,system) VALUES(1,'new');
INSERT INTO automatic_import_setups(account_id,user_id,source_type,source_identifier,is_active) VALUES(1,'{one}','manual','manual-1',true); INSERT INTO imported_transactions(account_id,hash) VALUES(1,'a'),(1,'b'),(2,'b'),(1,'c');
INSERT INTO imported_transaction_links(imported_transaction_id,transaction_id) VALUES(1,1),(2,2),(4,6); INSERT INTO queued_imports(account_id,import_setup_id,hash,status,source_batch_id,target_account_id,imported_transaction_id) VALUES(1,1,'a','imported','x',2,1),(1,1,'c','imported','x',1,6),(1,1,'w','pending','y',1,NULL);
INSERT INTO plaid_items(account_id,institution,lifecycle,mappings) VALUES(1,'First Example Bank','active','[{{"remote":"r1","kind":"account","target":1,"cursor":"c1"}},{{"remote":"r2","kind":"account","target":2,"cursor":"c1"}}]');
INSERT INTO user_feature_flags(account_id,user_id,feature_name,enabled) VALUES(1,'{one}','loans',true),(1,'{one}','goals',true),(1,'{one}','ai_chat',true),(2,'{one}','loans',false); INSERT INTO duplicate_group_reviews(budget_account_id,transaction_ids) VALUES(1,'{{1,2}}'),(1,'{{1,3}}');
INSERT INTO account_balance_audit(budget_account_id,account_id,transaction_id) VALUES(1,2,1),(1,1,3); INSERT INTO asset_value_audit(budget_account_id,asset_id) VALUES(1,1); INSERT INTO category_monthly_funding(account_id,category_id) VALUES(1,3),(1,2); INSERT INTO account_checks(budget_account_id,kind,record_id) VALUES(1,'bank_account',2),(1,'loan',1),(1,'bank_account',1);
INSERT INTO net_worth_snapshots(budget_account_id,snapshot_date,total_accounts,total_credit_cards,total_loans,total_assets,net_worth) VALUES(1,current_date-1,1500,75,150000,200000,51425)""")
def everything():return set(sql(' UNION ALL '.join(f"SELECT '{name} '||(to_jsonb(x)-'revision')::text FROM {name} x" for name in tables)).splitlines())
def same(before,why,but=()):
 changed=sorted(row for row in before^everything() if row.split()[0] not in but);assert not changed,(why,changed)
answer=lambda call:json.loads(server(f'SELECT {call}'))
picks=dict(accounts=[2],cards=[1],loans=[1],assets=[1],envelopes=[3])
preview=lambda what=picks,who=one,start=1,end=2:answer(f"preview_account_move('{who}',{start},{end},'{json.dumps(what)}')")
go=lambda n,check,who=one:answer(f"move_accounts('{who}','00000000-0000-0000-0000-0000000000d{n}',1,2,'{json.dumps(picks)}','{check}',NULL,NULL)")
undo_it=lambda n,only_try=False,who=one:f"undo_account_move('{who}','00000000-0000-0000-0000-0000000000d{n}',{only_try})"
undo=lambda *how,**more:answer(undo_it(*how,**more))
first=everything();seen=preview();same(first,'a preview changes nothing')
assert [seen[side][when]['netWorth'] for side in ('from','to') for when in ('before','after')]==[51424.30,1000,20,50444.30] and [seen[side][when]['available'] for side in ('from','to') for when in ('before','after')]==[924.75,700,15,239.75], seen
assert seen['transactions']==4 and seen['already']==1 and seen['copies']=={'to':['Groceries'],'from':['Repairs']} and seen['sameNames']==['Repairs'] and seen['tools']==['goals','loans'], seen
assert seen['banks']==[{'name':'First Example Bank','accounts':['Oak checking'],'left':1}] and {(end['kind'],end['name']) for end in seen['looseEnds']}=={('envelopes','Groceries'),('accounts','Home checking'),('income','Oak rent')}, seen
assert preview(who=twice)==preview(end=3)==preview(end=1)=={'problem':'budget'} and preview(dict(accounts=[1,4]))==preview(dict(envelopes=[1]))=={'problem':'gone'} and preview({})=={'problem':'nothing'}
assert preview(dict(accounts=[1]))=={'problem':'waiting','waiting':[{'name':'Home checking','count':1}]}, 'imports that wait for review come first'
assert go(1,'not what they saw')=={'problem':'changed'} and go(1,seen['check'],twice)=={'problem':'budget'}
# A table that's added later and ties the two budgets together stops a move, though nothing in it knows about that table.
sql('CREATE TABLE added_later(id bigserial PRIMARY KEY,account_id bigint REFERENCES budget_accounts(id),bank bigint REFERENCES accounts(id)); INSERT INTO added_later(account_id,bank) VALUES(1,2)')
assert go(1,seen['check'])['problem']==preview()['problem']=='unsafe';sql('DROP TABLE added_later')
same(first,'a refused move changes nothing');assert sql('SELECT count(*) FROM account_moves')=='0'
done=go(1,seen['check']);assert done=={name:value for name,value in seen.items() if name!='looseEnds'}, 'the move is what the preview said'
where=lambda name,column='account_id':sql(f"SELECT string_agg(id||':'||{column},' ' ORDER BY id) FROM {name}")
assert where('accounts')=='1:1 2:2 3:2 4:3' and where('transactions','budget_account_id')=='1:2 2:2 3:1 4:2 5:2 6:1' and where('goals')=='1:2 2:2' and where('loans')==where('non_cash_assets')==where('credit_cards')=='1:2'
filed=sql("SELECT string_agg(t.id||' '||c.account_id||' '||c.name||' '||c.is_archived||' '||c.current_balance,',' ORDER BY s.id) FROM transaction_splits s JOIN transactions t ON t.id=s.transaction_id JOIN categories c ON c.id=s.category_id")
assert filed=='1 2 Repairs false 200.10,2 2 Repairs false 200.10,2 2 Groceries true 0,3 1 Repairs true 0,4 2 Repairs false 200.10,5 2 Transfer false 0,6 1 Groceries false 300', filed
assert sql("SELECT string_agg(t.id||' '||g.account_id||' '||g.display_name,',' ORDER BY t.id) FROM transactions t JOIN merchant_groups g ON g.id=t.merchant_group_id")=='1 2 Hardware Barn,2 2 Water Co,3 1 Hardware Barn', "a merchant it has already isn't made again"
assert sql("SELECT string_agg(r.account_id||' '||g.account_id||' '||r.usage_count,',') FROM merchant_category_rules r JOIN merchant_groups g ON g.id=r.merchant_group_id")=='2 2 9', 'two merchants that become one keep the rule that was used most'
assert sql("SELECT string_agg(t.id||' '||i.account_id||' '||i.hash,',' ORDER BY t.id) FROM imported_transaction_links l JOIN transactions t ON t.id=l.transaction_id JOIN imported_transactions i ON i.id=l.imported_transaction_id")=='1 2 a,2 2 b,6 1 c', 'the same file still adds nothing twice'
assert sql('SELECT bool_and(signature=transaction_category_signature(transaction_id)) FROM transaction_category_evidence')=='t' and sql('SELECT mappings FROM plaid_items')=='[{"kind": "account", "cursor": "c1", "remote": "r1", "target": 1}, {"kind": "account", "cursor": null, "remote": "r2", "target": null, "excluded": true}]'
assert sql("SELECT string_agg(budget_account_id||' '||net_worth::float,',' ORDER BY budget_account_id) FROM net_worth_snapshots WHERE snapshot_date=(now() AT TIME ZONE 'UTC')::date")=='1 1000,2 50444.3' and sql('SELECT count(DISTINCT (budget,resource)) FROM marked')=='12' and sql('SELECT updated_at::date FROM non_cash_assets')=='2026-01-02'
assert sql('SELECT budget_crossings(1,2)')=='{}' and sql("SELECT string_agg(account_id||feature_name,',' ORDER BY account_id,feature_name) FROM user_feature_flags WHERE enabled")=='1ai_chat,1goals,1loans,2goals,2loans'
after=everything();assert go(1,seen['check'])==done|{'again':True} and undo(1,True)=={'undone':True} and undo(1,who=twice)=={'problem':'gone'};same(after,'asking again and trying an undo change nothing')
since=lambda change:json.loads(sql(f"BEGIN; {change}; SET LOCAL ROLE service_role; SELECT {undo_it(1)}; ROLLBACK"))
assert since("UPDATE accounts SET balance=501 WHERE id=2; UPDATE transactions SET description='Edited' WHERE id=4")=={'problem':'edited','edited':{'accounts':{'count':1,'names':['Oak checking']},'transactions':{'count':1,'names':['Edited']}}}
assert since("INSERT INTO transactions(budget_account_id,date,description,total_amount,account_id) VALUES(2,'2026-04-01','New there',1,2)")['problem']=='used', "a new purchase can't be left without its account"
kept=('net_worth_snapshots','user_feature_flags','recurring_charge_budgets')
assert undo(1)==undo(1)=={'undone':True};same(first,'an undo puts everything back',kept);assert sql('SELECT count(*) FROM account_move_rows')=='0'
# Restoring a backup in between gives the envelope that was left for old purchases a new id. What was learned from those isn't in a backup.
again=lambda:sql("WITH again AS (INSERT INTO categories(account_id,name,current_balance,is_archived) VALUES(1,'Repairs',0,true) RETURNING id), old AS (SELECT id FROM categories WHERE account_id=1 AND name ILIKE 'repairs') UPDATE transaction_splits SET category_id=(SELECT id FROM again) WHERE category_id IN (SELECT id FROM old); DELETE FROM categories c WHERE account_id=1 AND name ILIKE 'repairs' AND NOT EXISTS (SELECT 1 FROM transaction_splits WHERE category_id=c.id)")
assert 'from' in go(2,preview()['check']);again()
assert undo(2)=={'undone':True};same(first,'so does one after a restore',(*kept,'ai_categorization_history','transaction_category_evidence'))
# With two envelopes of the same name nobody can tell which one those were in, so they stay in the archived one.
picks['envelopes'].append(int(sql(f"INSERT INTO categories(account_id,user_id,name,current_balance) VALUES(1,'{one}','REPAIRS',0) RETURNING id")));sql(f"UPDATE transaction_splits SET category_id={picks['envelopes'][1]} WHERE transaction_id=6")
assert 'from' in go(3,preview()['check']);again()
assert undo(3)=={'undone':True} and sql("SELECT count(DISTINCT c.id)||' '||bool_and(c.is_archived) FROM transaction_splits s JOIN categories c ON c.id=s.category_id WHERE s.transaction_id IN (3,6)")=='1 true' and sql('SELECT budget_crossings(1,2)')=='{}'
for call in (f"preview_account_move('{one}',1,2,'{{}}')",f"move_accounts('{one}','{one}',1,2,'{{}}','',NULL,NULL)",undo_it(1),f"account_move_options('{one}',1)",'budget_sums(1)',"move_ids('{}','accounts')"):sql(f'SET ROLE authenticated; SELECT {call}',False)
sql('SET ROLE authenticated; SELECT * FROM account_moves',False)
sql(f"DROP TABLE account_move_rows,account_moves,marked,budget_accounts,{','.join(tables)} CASCADE; DROP SCHEMA auth CASCADE; DROP FUNCTION mark_budget_resource,budget_available_money,transaction_category_signature,update_updated_at_column,new_revision,{','.join(re.findall(r'CREATE FUNCTION public[.](?!run_account_move_undo)(\w+)',steps))}")
print('PASS: accounts move with everything that belongs to them, and nothing counts twice or stays tied together; what a person saw is what happens, once; an undo puts it all back unless something changed; only the server can do it')
