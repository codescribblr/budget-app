-- Run only in an empty disposable database: psql -X -v ON_ERROR_STOP=1 -f scripts/test-plaid-sync.sql
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid primary key);
DO $$ BEGIN
 IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon; END IF;
 IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated; END IF;
 IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role BYPASSRLS; END IF;
END $$;
CREATE TABLE budget_accounts(id bigint primary key,owner_id uuid);
CREATE TABLE user_subscriptions(account_id bigint,tier text,status text);
CREATE TABLE automatic_import_setups(id bigserial primary key,account_id bigint,user_id uuid,source_type text,source_identifier text,integration_name text,
 bank_name text,is_active boolean,last_fetch_at timestamptz,last_error text,last_successful_fetch_at timestamptz);
CREATE TABLE accounts(id bigint primary key,account_id bigint,account_type text,balance numeric,updated_at timestamptz);
CREATE TABLE credit_cards(id bigint primary key,account_id bigint,current_balance numeric,available_credit numeric,credit_limit numeric,updated_at timestamptz);
CREATE TABLE queued_imports(id bigserial primary key,account_id bigint,import_setup_id bigint,transaction_date text,description text,merchant text,amount numeric,
 transaction_type text,hash text,target_account_id bigint,target_credit_card_id bigint,status text,source_batch_id text,original_data jsonb,updated_at timestamptz);
CREATE TABLE account_balance_audit(account_id bigint,budget_account_id bigint,user_id uuid,old_balance numeric,new_balance numeric,change_amount numeric,change_type text,description text);
CREATE TABLE credit_card_balance_audit(credit_card_id bigint,budget_account_id bigint,user_id uuid,old_available_credit numeric,new_available_credit numeric,
 change_amount numeric,change_type text,description text,metadata jsonb);
CREATE TABLE notification_types(id text primary key,name text,description text,category text,default_email_enabled boolean,default_in_app_enabled boolean,default_push_enabled boolean,requires_account_context boolean);
CREATE TABLE notification_delivery_log(channel text);
CREATE TABLE notifications(user_id uuid,budget_account_id bigint,notification_type_id text,title text,message text,action_url text,action_label text,
 scheduled_for timestamptz,sent_at timestamptz,in_app_created boolean,in_app_created_at timestamptz,metadata jsonb);
\ir ../migrations/159_plaid_connector.sql
DO $$
DECLARE owner uuid:=gen_random_uuid(); i plaid_items; m jsonb:='[{"remote":"remote","kind":"checking","target":12,"cursor":null}]'; delta jsonb:='[{"remote":"remote","current":11,"removed":[],"posted":[{"day":"2026-11-28","description":"Bill","merchant":"Bill","amount":-5,"hash":"plaid:tx"}]}]';
BEGIN
 INSERT INTO auth.users VALUES(owner);
 INSERT INTO budget_accounts VALUES(1,owner),(2,owner);
 INSERT INTO user_subscriptions VALUES(1,'premium','active');
 INSERT INTO accounts VALUES(12,1,'checking',4,'2000-01-01'),(13,2,'checking',100,'2000-01-01');
 INSERT INTO plaid_pilots VALUES(1,owner,'sealed');
 INSERT INTO plaid_items(account_id,item_id,access_secret,client_user_id,institution,institution_id,mappings)
 VALUES(1,'provider','sealed','client','Bank','ins',m) RETURNING * INTO i;
 ASSERT apply_plaid_sync(i.id,i.revision,delta,m,clock_timestamp(),'connected',null,'https://example.test/settings');
 ASSERT NOT apply_plaid_sync(i.id,i.revision,delta,m,clock_timestamp(),'connected',null,'https://example.test/settings');
 ASSERT (SELECT balance=11 FROM accounts WHERE id=12);
 ASSERT (SELECT count(*)=1 FROM account_balance_audit);
 ASSERT (SELECT count(*)=1 AND bool_and(status='pending' AND transaction_type='income' AND target_account_id=12) FROM queued_imports);
 SELECT * INTO STRICT i FROM plaid_items;
 ASSERT apply_plaid_sync(i.id,i.revision,delta,m,clock_timestamp(),'connected',null,'https://example.test/settings');
 ASSERT (SELECT count(*)=1 FROM queued_imports);
 UPDATE queued_imports SET status='imported';
 SELECT * INTO STRICT i FROM plaid_items;
 ASSERT apply_plaid_sync(i.id,i.revision,'[{"remote":"remote","posted":[],"removed":["plaid:tx"]}]',m,now(),'connected',null,'https://example.test/settings');
 ASSERT (SELECT count(*)=1 FROM queued_imports WHERE status='imported');
 UPDATE queued_imports SET status='pending';
 SELECT * INTO STRICT i FROM plaid_items;
 ASSERT apply_plaid_sync(i.id,i.revision,'[{"remote":"remote","posted":[],"removed":["plaid:tx"]}]',m,now(),'reconnect','ITEM_LOGIN_REQUIRED','https://example.test/settings');
 ASSERT NOT EXISTS (SELECT FROM queued_imports);
 SELECT * INTO STRICT i FROM plaid_items;
 ASSERT apply_plaid_sync(i.id,i.revision,'[]',m,now(),'reconnect','ITEM_LOGIN_REQUIRED','https://example.test/settings');
 ASSERT (SELECT count(*)=1 AND bool_and(in_app_created AND action_url LIKE '%?connection=%') FROM notifications);
 UPDATE plaid_items SET mappings='[{"remote":"remote","kind":"checking","target":13}]' RETURNING * INTO i;
 BEGIN
   PERFORM apply_plaid_sync(i.id,i.revision,delta,m,now(),'connected',null,'https://example.test/settings');
   RAISE EXCEPTION 'Cross-budget mapping accepted';
 EXCEPTION WHEN NO_DATA_FOUND THEN NULL; END;
 ASSERT (SELECT balance=100 FROM accounts WHERE id=13);
 ASSERT NOT has_table_privilege('authenticated','plaid_items','SELECT');
 ASSERT NOT has_function_privilege('anon','apply_plaid_sync(uuid,uuid,jsonb,jsonb,timestamptz,text,text,text)','EXECUTE');
END $$;
