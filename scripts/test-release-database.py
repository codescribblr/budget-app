#!/usr/bin/env python3
"""Integration checks against a disposable local Postgres 17 database only."""
import concurrent.futures, importlib.util, itertools, json, os, subprocess, tempfile, time, uuid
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
CREATE TABLE api_keys(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),budget_account_id bigint,created_by uuid,name text,agent_host text,agent_client_id uuid,key_prefix text,permissions jsonb,expires_at timestamptz,revoked_at timestamptz,updated_at timestamptz); CREATE TABLE plaid_link_sessions(account_id bigint);
CREATE TABLE plaid_items(account_id bigint,lifecycle text,incident uuid,revision uuid,next_check timestamptz); CREATE TABLE automatic_import_setups(account_id bigint,is_active boolean);
CREATE TABLE integration_settings(account_id bigint,is_enabled boolean); CREATE TABLE account_invitations(account_id bigint,accepted_at timestamptz,expires_at timestamptz);
CREATE TABLE notifications(budget_account_id bigint,scheduled_for timestamptz,sent_at timestamptz);
INSERT INTO budget_accounts VALUES(1,'{one}','Kept',NULL),(2,'{one}','Deleted next',NULL),(3,'{one}','Deleted before',now()),(4,'{twice}','Shared',NULL),(5,'{twice}','Shared, only to look',NULL);
INSERT INTO account_users VALUES(4,'{one}','editor','active'),(5,'{one}','viewer','active');
INSERT INTO api_keys(budget_account_id) SELECT id FROM budget_accounts; INSERT INTO plaid_link_sessions SELECT id FROM budget_accounts; INSERT INTO plaid_items SELECT id,'active' FROM budget_accounts;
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

# One AI app can use several budgets of the person who approved it. Every other key stays with its one budget.
sql(f"""CREATE TABLE agent_codes(id bigint); CREATE FUNCTION agent_action_id() RETURNS uuid LANGUAGE sql AS $$ SELECT gen_random_uuid() $$;
CREATE TABLE agent_actions(id uuid,budget_account_id bigint,api_key_id uuid,app_name text,app_host text,approved_by uuid,tool text,request jsonb);
INSERT INTO budget_accounts VALUES(6,'{one}','Rentals',NULL),(7,'{one}','Shop',NULL)""")
sql((root/'migrations/200_agent_budgets.sql').read_text())
def connect(budget,column="agent_client_id",value="'00000000-0000-0000-0000-0000000000d1'"):return sql(f"INSERT INTO api_keys(budget_account_id,created_by,name,permissions,{column}) VALUES({budget},'{one}','App','[\"goals:write\"]',{value}) RETURNING id")
helper,ordinary,by_key=connect(1),connect(1,'key_prefix',"'jbk_live_a'"),connect(1,'key_prefix',"'jbk_ak_a'")
uses=lambda key:sql(f"SET ROLE service_role; SELECT string_agg(id::text,',') FROM agent_budgets('{key}')")
allow=lambda key,*budgets,who=one:sql(f"SET ROLE service_role; SELECT set_agent_budgets('{key}','{who}',ARRAY[{','.join(map(str,budgets))}]::bigint[])")
begin=lambda key,budget,ok=True:sql(f"SET ROLE service_role; SELECT start_agent_action({budget},'{key}','x','{{}}')",ok)
sql('GRANT ALL ON api_keys,budget_accounts TO service_role')
assert [uses(key) for key in (helper,ordinary,by_key)]==['1','1','1'], 'a connection from before keeps its one budget'
assert allow(helper,6,1,7)=='t' and allow(by_key,6)=='t' and (uses(helper),uses(by_key))==('1,6,7','6')
for refused in ((helper,1,4),(helper,2),(helper,99),(helper,),(ordinary,1,6)):assert allow(*refused)=='f', refused
assert allow(helper,1,who=twice)=='f' and (uses(helper),uses(ordinary))==('1,6,7','1'), 'nothing changes when one of them is refused'
for budget in (1,6,7):begin(helper,budget)
for key,budget in ((helper,4),(ordinary,6),(by_key,1)):begin(key,budget,False)
sql(f"UPDATE budget_accounts SET owner_id='{twice}' WHERE id=7");assert uses(helper)=='1,6', 'a budget somebody else owns now is gone from it'
sql(f"UPDATE budget_accounts SET owner_id='{one}' WHERE id=7; UPDATE budget_accounts SET deleted_at=now() WHERE id=1")
live=lambda key:sql(f"SELECT revoked_at IS NULL FROM api_keys WHERE id='{key}'")
assert (uses(helper),live(helper),live(ordinary),live(by_key))==('6,7','t','f','t') and sql(f"SELECT budget_account_id FROM api_keys WHERE id='{helper}'")=='6', 'deleting its first budget leaves it the others'
sql("UPDATE budget_accounts SET deleted_at=now() WHERE id=6");assert (uses(helper),live(helper),live(by_key))==('7','t','f')
sql("UPDATE budget_accounts SET deleted_at=now() WHERE id=7");assert (uses(helper),live(helper))==('','f') and sql('SELECT count(*) FROM agent_extra_budgets')=='0', 'with none left, it ends'
for role in ('anon','authenticated'):
 for attempt in ('SELECT * FROM agent_extra_budgets',f"SELECT agent_budgets('{helper}')",f"SELECT set_agent_budgets('{helper}','{one}','{{4}}')"):sql(f'SET ROLE {role}; {attempt}',False)
print('PASS: an AI app uses only budgets its owner has, keeps the rest when one is deleted, and an ordinary key stays with one')
sql("DROP SCHEMA auth CASCADE; DROP TABLE agent_extra_budgets,agent_actions,agent_codes,budget_accounts,account_users,api_keys,plaid_link_sessions,plaid_items,automatic_import_setups,integration_settings,account_invitations,notifications CASCADE; DROP FUNCTION stop_budget,stop_deleted_budget,user_has_account_access,user_has_account_write_access,agent_action_id,agent_budgets,set_agent_budgets,start_agent_action")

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

# What goes with a login depends on every table, so this part runs on the whole database, built from every migration.
own,env=env,{**env,'PGDATABASE':'budget_release_test_everything'}
subprocess.run(['psql','-X','-q','-v','ON_ERROR_STOP=1','-c','DROP DATABASE IF EXISTS budget_release_test_everything','-c','CREATE DATABASE budget_release_test_everything'],check=True,env=own)
sql("""CREATE SCHEMA auth; CREATE SCHEMA storage; CREATE SCHEMA extensions; CREATE SCHEMA realtime; CREATE EXTENSION "uuid-ossp"; CREATE EXTENSION pgcrypto SCHEMA extensions; CREATE PUBLICATION supabase_realtime;
CREATE TABLE auth.users(id uuid PRIMARY KEY,email text,raw_user_meta_data jsonb,raw_app_meta_data jsonb,created_at timestamptz DEFAULT now(),last_sign_in_at timestamptz,
 email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.who',true),'')::uuid $$; CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT current_user::text $$;
CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]); CREATE TABLE storage.objects(id uuid PRIMARY KEY,bucket_id text,name text,owner uuid);
CREATE FUNCTION storage.foldername(name text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$ SELECT string_to_array(name,'/') $$;
CREATE TABLE realtime.messages(topic text,extension text,payload jsonb); CREATE FUNCTION realtime.topic() RETURNS text LANGUAGE sql AS $$ SELECT '' $$; CREATE FUNCTION realtime.send(payload jsonb,event text,topic text,private boolean) RETURNS void LANGUAGE sql AS $$ SELECT $$;
GRANT USAGE ON SCHEMA auth,public,realtime TO anon,authenticated,service_role; ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon,authenticated,service_role; ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon,authenticated,service_role;""")
def migration(file):
 body=runner.unwrapped(file.read_text())
 # Three that can't run on an empty database: a second copy, one that links goals before it makes them, and one that needs a column the live database got by hand.
 if file.name=='008_add_merchant_groups.sql':return ''
 if file.name.startswith('012_'):
  start,end=body.index('-- Add linked_goal_id'),body.index('-- Create goals table');body=body[:start]+body[end:]+'\n'+body[start:end]
 if file.name.startswith('172_'):body='ALTER TABLE imported_transactions ADD COLUMN IF NOT EXISTS source_identifier text;'+body
 return f'BEGIN;\n{body}\nCOMMIT;\n'
sql(''.join(migration(file) for file in sorted((root/'migrations').glob('*.sql'))))

# Every column that names a person, and what happens to it. A new one has to be decided on: add it to the made-up rows below, or to the list of what goes.
names=json.loads(sql("""SELECT json_agg(json_build_array(t.relname,a.attname,CASE WHEN s.required THEN 'owner' WHEN NOT s.required THEN 'nobody' ELSE c.confdeltype::text END))
FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=c.conkey[1] LEFT JOIN shared_record_columns() s ON s.record_table=c.conrelid AND s.person=a.attname
WHERE c.contype='f' AND c.confrelid='auth.users'::regclass AND t.relnamespace='public'::regnamespace"""))
undecided={f'{table}.{column}' for table,column,fate in names if fate=='c'}^set("""budget_accounts.owner_id account_users.user_id user_subscriptions.user_id user_profiles.user_id api_keys.created_by agent_codes.user_id ai_conversations.user_id ai_insights_cache.user_id ai_usage_tracking.user_id
 ai_categorization_history.user_id user_ai_preferences.user_id notifications.user_id admin_notification_recipients.user_id user_notification_preferences.user_id push_subscriptions.user_id forecast_settings.user_id usage_events.user_id
 signup_email_outbox.user_id campaign_visits.user_id admin_plan_changes.user_id
 interface_feedback.user_id budget_checkins.user_id budget_counting.user_id envelope_pins.user_id recurring_charge_messages.user_id recurring_charge_alerts.user_id recurring_charge_preferences.user_id account_moves.owner_id""".split())
assert not undecided, f'does {undecided} go with the person?'
# History shows who made a change, so it can't say the owner did.
assert {fate for table,_,fate in names if table.endswith('_audit')}=={'nobody'}
# Only an admin has these. They keep an admin's login from being deleted.
assert {f'{table}.{column}' for table,column,fate in names if fate in 'ar'}=={'global_merchants.created_by','global_merchant_suggestions.reviewed_by','admin_api_keys.created_by'}

# Two people can both have one of these in the same budget. The step says which stays, so a table that's new here needs that too.
assert set(json.loads(sql("SELECT json_agg(DISTINCT i.indrelid::regclass::text) FROM pg_index i JOIN shared_record_columns() s ON s.record_table=i.indrelid JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attname=s.person WHERE i.indisunique AND a.attnum=ANY(i.indkey)")))=={'merchant_groups','merchant_mappings','merchant_category_rules','recurring_user_feedback','category_monthly_funding','settings'}

owner,partner,helper,friend=people=[f'00000000-0000-4000-8000-00000000000{n}' for n in range(1,5)]
needs=json.loads(sql("SELECT json_object_agg(name,columns) FROM (SELECT t.relname name,json_object_agg(a.attname,format_type(a.atttypid,NULL)) FILTER (WHERE a.attnotnull AND NOT a.atthasdef AND a.attidentity='') columns FROM pg_class t JOIN pg_attribute a ON a.attrelid=t.oid WHERE t.relnamespace='public'::regnamespace AND t.relkind='r' AND a.attnum>0 AND NOT a.attisdropped GROUP BY 1) t"))
numbers=itertools.count(100);waiting=[]
def add(table,**row):
 # What a row needs and wasn't given is made up.
 made=next(numbers)
 for column,kind in (needs[table] or {}).items():
  if column not in row:row[column]=str(uuid.UUID(int=made)) if kind=='uuid' else {} if kind=='jsonb' else [] if kind.endswith('[]') else '2026-01-05' if kind=='date' or kind.startswith('timestamp') else made if kind in ('bigint','integer','numeric') else f'made up {made}'
 columns=','.join(row);waiting.append(f"INSERT INTO {table}({columns}) OVERRIDING SYSTEM VALUE SELECT {columns} FROM json_populate_record(null::{table},$row${json.dumps(row)}$row$);")
def save():
 sql('BEGIN;'+''.join(waiting)+'COMMIT;');waiting.clear()
def everything(budget,person):
 """One of everything a person can add to a budget."""
 n=next(numbers);mine={'user_id':person,'account_id':budget};theirs={'user_id':person,'budget_account_id':budget}
 for table in ('categories','accounts','credit_cards','loans','tags'):add(table,id=n,**mine,**({'account_type':'checking'} if table=='accounts' else {}))
 add('non_cash_assets',id=n,account_id=budget,asset_type='other');add('merchant_groups',id=n,**mine);add('transactions',id=n,merchant_group_id=n,account_id=n,**theirs)
 add('transaction_splits',transaction_id=n,category_id=n);add('imported_transactions',id=n,**mine);add('imported_transaction_links',imported_transaction_id=n,transaction_id=n)
 add('merchant_mappings',merchant_group_id=n,**mine);add('merchant_category_rules',merchant_group_id=n,category_id=n,**mine);add('merchant_recommendations',transaction_id=n,reviewed_by=person,**mine)
 for table in ('pending_checks','settings','user_backups','csv_import_templates','budget_operations'):add(table,**mine,**({'type':'expense'} if table=='pending_checks' else {'created_by':person} if table=='user_backups' else {}))
 add('goals',goal_type='envelope',linked_category_id=n,**mine);add('category_monthly_funding',category_id=n,funded_amount=5,**mine);add('user_feature_flags',**mine)
 add('account_invitations',account_id=budget,invited_by=person,role='viewer');add('tag_rules',tag_id=n,rule_type='merchant',**mine);add('transaction_tags',transaction_id=n,tag_id=n)
 add('automatic_import_setups',id=n,source_type='email',created_by=person,**mine);add('queued_imports',import_setup_id=n,account_id=budget,transaction_type='expense',reviewed_by=person)
 add('recurring_transactions',id=n,merchant_group_id=n,frequency='monthly',transaction_type='expense',**theirs);add('recurring_missed_occurrences',recurring_transaction_id=n,**theirs)
 add('recurring_user_feedback',merchant_group_id=n,frequency='monthly',feedback_type='confirmed',**theirs)
 add('category_balance_audit',category_id=n,change_type='allocation_manual',**mine)
 for table,record in (('account_balance_audit','account_id'),('credit_card_balance_audit','credit_card_id'),('loan_balance_audit','loan_id'),('asset_value_audit','asset_id')):add(table,**{record:n},change_type='manual_edit',**theirs)
 add('global_merchants',id=n);add('category_review_preferences',account_id=budget,merchant_id=n,updated_by=person);add('import_category_runs',kind='ai',**mine)
 add('transaction_category_evidence',transaction_id=n,account_id=budget,source='reviewed',actor=person)
for person in people:waiting.append(f"INSERT INTO auth.users(id) VALUES('{person}');")
# The owner's own, one of the owner's that's deleted and can still come back, and the partner's.
for budget,person in ((1,owner),(2,owner),(3,partner)):add('budget_accounts',id=budget,owner_id=person,deleted_at='2026-01-05' if budget==2 else None)
for budget,person in ((1,owner),(1,partner),(1,helper),(2,partner)):everything(budget,person)
for table,person in (('budget_setups','user_id'),('plaid_pilots','owner_id')):add(table,**{'account_id':1,person:partner})
add('account_users',account_id=1,user_id=helper,role='editor',invited_by=partner)
# What's about the partner.
add('categories',id=1,user_id=partner,account_id=3);add('transactions',id=1,user_id=partner,budget_account_id=3)
here={'user_id':partner,'account_id':1};about={'user_id':partner,'budget_account_id':1}
add('account_users',role='editor',status='removed',**here);add('user_subscriptions',**here);add('agent_clients',id=str(uuid.UUID(int=1)),redirect_uris=['https://app.test/']);add('api_keys',id=str(uuid.UUID(int=1)),budget_account_id=1,created_by=partner);add('agent_codes',client_id=str(uuid.UUID(int=1)),**about)
waiting.append("INSERT INTO notification_types(id,name,category) VALUES('proof','Proof','proof');")
add('ai_conversations',**here);add('ai_insights_cache',**here);add('ai_usage_tracking',feature_type='chat',**here);add('ai_categorization_history',transaction_id=1,user_id=partner);add('user_ai_preferences',user_id=partner)
add('notifications',notification_type_id='proof',user_id=partner);add('user_notification_preferences',notification_type_id='proof',user_id=partner);add('push_subscriptions',user_id=partner);add('forecast_settings',user_id=partner)
add('admin_notifications',id=1,target_type='user');add('admin_notification_recipients',admin_notification_id=1,user_id=partner)
add('usage_events',version='proof1',device='phone',event='open',page='/new',**about);add('interface_feedback',page_path='/new',kind='problem',**here);add('budget_checkins',cadence='weekly',**here);add('budget_counting',**here);add('envelope_pins',user_id=partner,category_id=1)
add('recurring_charges',id=1,budget_account_id=1,kind='bill',status='active',rhythm='monthly',price='fixed');add('recurring_charge_preferences',charge_id=1,user_id=partner);add('recurring_charge_messages',id=1,**about);add('recurring_charge_alerts',charge_id=1,message_id=1,type='upcoming',user_id=partner)
# Private reports and queued mail belong to the login, not the shared budget.
add('signup_email_outbox',user_id=partner)
add('campaign_visits',user_id=partner,signup_started_at='2026-01-05',landing_page='/signup',source='google',medium='cpc',campaign='launch')
add('admin_plan_changes',user_id=partner,change='activated')
add('signup_email_recipient',user_id=partner)
# Accounts the partner moved into their own budget.
add('account_moves',owner_id=partner,from_budget=3,to_budget=3)
# Names that already clear themselves.
add('duplicate_group_reviews',budget_account_id=1,reviewed_by=partner);add('agent_actions',budget_account_id=1,approved_by=partner)
save()
tables=json.loads(sql("SELECT json_agg(relname) FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='r' AND relname<>'budget_resource_versions'"))
def every_row():
 found=sql(' UNION ALL '.join(f"SELECT jsonb_build_array('{table}',coalesce(jsonb_agg(r ORDER BY r::text),'[]')) FROM {table} r" for table in tables))
 return dict(map(json.loads,found.splitlines()))
def after(rows,person):
 """What should be left without this person: their name is the owner's or nobody's, and only what's about them is gone."""
 left={}
 for table,held in rows.items():
  theirs={column:fate for name,column,fate in names if name==table};left[table]=[]
  for row in held:
   mine=[column for column in theirs if row[column]==person]
   if any(theirs[column]=='c' for column in mine) or 3 in (row.get('budget_account_id'),row.get('account_id')):continue
   left[table].append({**row,**{column:owner if theirs[column]=='owner' else None for column in mine}})
 return left
same=lambda one,other:{table:sorted(map(json.dumps,one[table])) for table in one}=={table:sorted(map(json.dumps,other[table])) for table in other}
keep=lambda person,works=True:sql(f"SET ROLE service_role; SELECT keep_shared_records('{person}')",works)
def delete_login(person):
 # The same three steps as the app.
 keep(person);sql(f"DELETE FROM budget_accounts WHERE owner_id='{person}'; DELETE FROM auth.users WHERE id='{person}'")
before=every_row()
unproven={f'{table}.{column}' for table,column,fate in names if fate in ('owner','nobody','c') and not any(row[column]==partner for row in before[table])}
assert not unproven, f'the partner needs a made-up row for {unproven}'

for role in ('anon','authenticated'):
 for call in (f"keep_shared_records('{partner}')",'shared_record_columns()'):sql(f'SET ROLE {role}; SELECT {call}',False)
# When one record can't be handed over, none are.
sql("CREATE FUNCTION refuse() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'No'; END $$; CREATE TRIGGER refuse BEFORE UPDATE ON loans FOR EACH ROW EXECUTE FUNCTION refuse()")
keep(partner,False);assert same(every_row(),before);sql('DROP TRIGGER refuse ON loans')

expected=after(before,partner)
assert sum(row['account_id']==1 for row in before['categories'])==3 and len(expected['categories'])==4
delete_login(partner);now=every_row()
wrong=[table for table in tables if not same({table:now[table]},{table:expected[table]})]
assert not wrong, f'{wrong} changed when a login was deleted: '+json.dumps([(expected[table],now[table]) for table in wrong[:1]])
print('PASS: when somebody deletes their login, budgets they shared stay the same to the last revision and date, only what was about them goes, and a failure changes nothing')

# The owner and the helper both have the same merchant, bank wording, rule, answer, funding month and setting. A friend has a rule for each of the two merchants.
for person,n in ((owner,1),(helper,2)):
 mine={'user_id':person,'account_id':1}
 add('merchant_groups',id=n,display_name='Corner shop',**mine)
 if n==1:add('global_merchants',id=1);add('categories',id=1,name='Groceries',current_balance=40,**mine)
 add('transactions',id=n,user_id=person,budget_account_id=1,merchant_group_id=n,description=f'Purchase {n}');add('transaction_splits',transaction_id=n,category_id=1)
 add('merchant_mappings',merchant_group_id=n,pattern='CORNER',**mine);add('merchant_mappings',merchant_group_id=n,pattern=f'CORNER {n}',**mine)
 add('merchant_category_rules',merchant_group_id=n,category_id=1,pattern='CORNER',**mine);add('merchant_category_rules',merchant_group_id=n,category_id=1,user_id=friend,account_id=1)
 for who in (person,friend):add('recurring_user_feedback',user_id=who,budget_account_id=1,merchant_group_id=n,frequency='monthly',feedback_type='confirmed' if n==1 else 'dismissed')
 # Both have the first bill. The helper's second one has another price, and the owner dismissed the third.
 bill=dict(user_id=person,budget_account_id=1,merchant_group_id=n,merchant_name='Corner shop',transaction_type='expense',is_active=True,tracking_status='confirmed',interval=1)
 add('recurring_transactions',frequency='monthly',expected_amount=5,**bill)
 if n==2:add('recurring_transactions',frequency='monthly',expected_amount=9,**bill)
 add('recurring_transactions',frequency='yearly',expected_amount=30,**{**bill,'is_active':n==2,'tracking_status':'confirmed' if n==2 else 'dismissed'})
 add('merchant_recommendations',transaction_id=n,original_merchant_group_id=n,**mine)
 add('category_monthly_funding',category_id=1,month='2026-02-01',funded_amount=10*n,target_amount=50,**mine)
 # The helper saved the first setting last, and the owner saved the second one last.
 for key,late in (('first',n==2),('second',n==1)):add('settings',key=key,value=f'saved by {n}',updated_at='2026-02-02' if late else '2026-02-01',**mine)
 add('settings',key='income_scenario_streams',value=f'tried by {n}',updated_at=f'2026-02-0{n}',**mine)
save()
sql("UPDATE merchant_groups SET global_merchant_id=1 WHERE id=2; INSERT INTO transaction_category_evidence(transaction_id,account_id,signature,source,session_id,actor) SELECT id,1,transaction_category_signature(id),'reviewed','proof',user_id FROM transactions WHERE id IN (1,2)")
# Everything a person sees in the budget, by name.
def seen():return json.loads(sql("""SELECT json_build_object(
 'purchases',(SELECT json_agg(json_build_array(t.id,t.description,t.total_amount,g.display_name,(SELECT json_agg(json_build_array(c.name,s.amount) ORDER BY c.name) FROM transaction_splits s JOIN categories c ON c.id=s.category_id WHERE s.transaction_id=t.id),
   e.signature=transaction_category_signature(t.id)) ORDER BY t.id) FROM transactions t LEFT JOIN merchant_groups g ON g.id=t.merchant_group_id LEFT JOIN transaction_category_evidence e ON e.transaction_id=t.id WHERE t.budget_account_id=1),
 'balances',(SELECT json_agg(b ORDER BY b::text) FROM (SELECT 'envelope' kind,id,name,current_balance,revision FROM categories WHERE account_id=1 UNION ALL SELECT 'account',id,name,balance,revision FROM accounts WHERE account_id=1 UNION ALL SELECT 'card',id,name,current_balance,revision FROM credit_cards WHERE account_id=1 UNION ALL SELECT 'loan',id,name,balance,revision FROM loans WHERE account_id=1) b),
 'merchants',(SELECT json_agg(DISTINCT display_name) FROM merchant_groups WHERE account_id=1),
 'wording',(SELECT json_agg(DISTINCT m.pattern||' > '||g.display_name) FROM merchant_mappings m JOIN merchant_groups g ON g.id=m.merchant_group_id WHERE m.account_id=1),
 'rules',(SELECT json_agg(DISTINCT coalesce(g.display_name,'')||' '||coalesce(r.pattern,'')||' > '||c.name) FROM merchant_category_rules r JOIN categories c ON c.id=r.category_id LEFT JOIN merchant_groups g ON g.id=r.merchant_group_id WHERE r.account_id=1),
 'charges',(SELECT json_agg(DISTINCT jsonb_build_array(g.display_name,r.frequency,r.expected_amount,r.tracking_status)) FROM recurring_transactions r LEFT JOIN merchant_groups g ON g.id=r.merchant_group_id WHERE r.budget_account_id=1),
 'suggestions',(SELECT json_agg(json_build_array(r.id,g.display_name) ORDER BY r.id) FROM merchant_recommendations r LEFT JOIN merchant_groups g ON g.id=r.original_merchant_group_id WHERE r.account_id=1),
 'funded',(SELECT json_agg(f ORDER BY f::text) FROM (SELECT category_id,month,sum(funded_amount) funded,max(target_amount) target FROM category_monthly_funding WHERE account_id=1 GROUP BY 1,2) f),
 'settings',(SELECT json_object_agg(key,value) FROM (SELECT DISTINCT ON (key) key,value FROM settings WHERE account_id=1 AND key<>'income_scenario_streams' ORDER BY key,updated_at DESC) s),
 'history',(SELECT json_agg(h ORDER BY h::text) FROM (SELECT id,category_id,old_balance,new_balance,created_at FROM category_balance_audit WHERE account_id=1) h))"""))
before=seen();assert [p[-1] for p in before['purchases'] if p[0]<3]==[True,True]
delete_login(helper);now=seen()
assert now==before, {part:(before[part],now[part]) for part in now if now[part]!=before[part]}
assert not [table for table,column,_ in names if sql(f"SELECT 1 FROM {table} WHERE {column}='{helper}' LIMIT 1")], 'nothing names them anymore'
assert sql("SELECT count(*)||' '||min(id)||' '||min(global_merchant_id) FROM merchant_groups WHERE display_name='Corner shop'")=='1 1 1', "the owner's merchant stays, and learns what the other one knew"
assert sql(f"SELECT string_agg(value,',') FROM settings WHERE key='income_scenario_streams'")=='tried by 1', "somebody's trial of different income doesn't become the owner's"
assert sql(f"SELECT string_agg(user_id||feedback_type,',' ORDER BY user_id,feedback_type) FROM recurring_user_feedback WHERE merchant_group_id=1")==f'{owner}confirmed,{friend}confirmed,{friend}dismissed', "the owner's answer stays the owner's, and the friend keeps theirs"
assert sql('SELECT count(*) FROM merchant_category_rules WHERE merchant_group_id=1')=='2'
assert sql("SELECT string_agg(frequency||' '||expected_amount||' '||tracking_status,',' ORDER BY frequency,expected_amount,tracking_status) FROM recurring_transactions WHERE merchant_group_id=1")=='monthly 5.00 confirmed,monthly 9.00 confirmed,yearly 30.00 confirmed,yearly 30.00 dismissed', 'the same bill is there once, and a different one stays'
# Any later change still counts as one, even right after in the same transaction.
assert sql(f"BEGIN; SELECT keep_shared_records('{friend}'); CREATE TEMP TABLE old AS SELECT c.revision,g.updated_at FROM categories c JOIN merchant_groups g USING(id) WHERE id=1; UPDATE categories SET name='Food' WHERE id=1; UPDATE merchant_groups SET display_name='Shop' WHERE id=1; SELECT (SELECT revision FROM categories WHERE id=1)<>revision AND (SELECT updated_at FROM merchant_groups WHERE id=1)<>updated_at FROM old; ROLLBACK").splitlines()[-1]=='t'

# Saving part of a retirement plan keeps the rest of it, for that person only.
plan=lambda person:json.loads(sql(f"SELECT settings FROM forecast_settings WHERE user_id='{person}'"))
version=lambda person:sql(f"SELECT revision FROM forecast_settings WHERE user_id='{person}'")
def save_plan(person,revision,settings):
 return json.loads(sql(f"SELECT set_config('test.who','{person}',false) \\g /dev/null\nSET ROLE authenticated; SELECT save_personal_preferences('forecast',{f"'{revision}'" if revision else 'NULL'},$p${json.dumps({'settings':settings})}$p$);"))
first={'retirement_age':65,'timeline_events':[{'id':'a','type':'windfall','year':2030,'amount':5}],'retirement_monthly_spending':4000,'retirement_monthly_saving':None}
for person in (owner,friend):assert save_plan(person,None,first)['status']=='saved' and plan(person)==first
opened=version(owner)
assert save_plan(owner,opened,{'retirement_age':62})['record']['settings']=={**first,'retirement_age':62}==plan(owner)
# A list is replaced and not added to, or an event could never be taken out.
save_plan(owner,version(owner),{'timeline_events':[],'retirement_monthly_spending':None});changed={**first,'retirement_age':62,'timeline_events':[],'retirement_monthly_spending':None}
assert plan(owner)==changed
# The new retirement page sends the whole plan.
save_plan(owner,version(owner),{**changed,'retirement_age':60});assert plan(owner)=={**changed,'retirement_age':60}
assert save_plan(owner,opened,{'retirement_age':50})['status']=='conflict' and plan(owner)['retirement_age']==60 and plan(friend)==first
print('PASS: saving part of a retirement plan keeps the rest, and saving all of it still works')
env=own;subprocess.run(['psql','-X','-q','-c','DROP DATABASE budget_release_test_everything'],check=True,env=env)
print('PASS: a name both people used becomes one, and every purchase, balance, rule, funded amount and setting looks the same as before')
