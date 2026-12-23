-- Empty disposable database only: psql -X -v ON_ERROR_STOP=1 -f scripts/test-account-category-history.sql
\set ON_ERROR_STOP on
CREATE SCHEMA auth;
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated; END IF;
END $$;
CREATE TABLE budget_accounts(id bigint PRIMARY KEY, owner_id uuid, deleted_at timestamptz);
CREATE TABLE account_users(account_id bigint, user_id uuid, status text, role text);
CREATE TABLE merchant_groups(id bigint PRIMARY KEY, account_id bigint, global_merchant_id bigint);
CREATE TABLE transactions(id bigint PRIMARY KEY, budget_account_id bigint, merchant_group_id bigint,
  merchant_override_id bigint, account_id bigint, credit_card_id bigint, date text,
  transaction_type text, total_amount numeric DEFAULT 60, description text DEFAULT 'Spectrum');
CREATE TABLE categories(id bigint PRIMARY KEY, account_id bigint, name text);
CREATE TABLE transaction_splits(id bigint PRIMARY KEY, transaction_id bigint, category_id bigint, amount numeric);
CREATE TABLE transaction_category_evidence(transaction_id bigint PRIMARY KEY, account_id bigint,
  source text, signature text, session_id text, corrected boolean, confirmed_at timestamptz);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT '00000000-0000-0000-0000-000000000001'::uuid $$;
-- Minimal stand-ins for the shared authorization and evidence checks.
CREATE FUNCTION lock_budget_write(bigint) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM public.budget_accounts WHERE id=$1 AND owner_id=auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
END $$;
CREATE FUNCTION transaction_category_signature(bigint) RETURNS text LANGUAGE sql AS $$ SELECT $1::text $$;
\ir ../migrations/169_account_category_history.sql

BEGIN;
INSERT INTO budget_accounts VALUES (1,auth.uid()), (2,gen_random_uuid());
INSERT INTO merchant_groups VALUES (10,1,7), (20,2,7);
INSERT INTO categories VALUES (1,1,'Internet'), (2,1,'Rental Utilities'), (3,2,'Unrelated');
-- A busy account fills the entire budget sample before the bank and card bills.
INSERT INTO transactions
  SELECT n,1,10,NULL,5,NULL,(current_date-105+n)::text,'expense' FROM generate_series(1,105) n;
INSERT INTO transactions VALUES
  (201,1,10,NULL,8,NULL,(current_date-110)::text,'expense'),
  (202,1,NULL,7,NULL,8,(current_date-111)::text,'expense'),
  (203,1,10,NULL,8,NULL,(current_date-112)::text,'income'),
  (204,1,10,9,8,NULL,current_date::text,'expense'),
  (205,1,10,NULL,8,NULL,(current_date-400)::text,'expense'),
  (206,1,10,NULL,8,NULL,(current_date+1)::text,'expense'),
  (207,2,20,NULL,12,NULL,current_date::text,'expense');
INSERT INTO transaction_splits
  SELECT id,id,CASE WHEN id=207 THEN 3 WHEN id=201 THEN 2 ELSE 1 END,60 FROM transactions;
INSERT INTO transaction_category_evidence VALUES
  (201,1,'reviewed',transaction_category_signature(201),'review',false,now()),
  (202,1,'manual','stale','edit',true,now());

DO $$
DECLARE
  base jsonb := '{"merchant_id":7,"transaction_type":"expense","account_id":null,"credit_card_id":null}';
  bank jsonb := base || '{"account_id":8}';
  card jsonb := base || '{"credit_card_id":8}';
  history jsonb;
BEGIN
  history := category_history_for_imports(1,jsonb_build_array(base))->'7';
  ASSERT jsonb_array_length(history)=100 AND history->0->>'id'='105' AND history->99->>'id'='6',
    'The budget sample must contain exactly the latest 100 matching expenses';

  -- A bank and a card may share a numeric ID. Request each independently.
  history := category_history_for_imports(1,jsonb_build_array(bank))->'7';
  ASSERT jsonb_array_length(history)=101 AND history->100 @>
    '{"id":201,"account_id":8,"credit_card_id":null,"confirmed":true,"splits":[{"categoryName":"Rental Utilities"}]}',
    'The older bank bill or its reviewed category was lost';
  history := category_history_for_imports(1,jsonb_build_array(card))->'7';
  ASSERT jsonb_array_length(history)=101 AND history->100 @>
    '{"id":202,"account_id":null,"credit_card_id":8,"confirmed":false}',
    'The card bill must use its merchant override and reject stale evidence';

  history := category_history_for_imports(1,jsonb_build_array(
    bank,bank,card,base || '{"account_id":5}',bank || '{"transaction_type":"income"}'))->'7';
  ASSERT jsonb_array_length(history)=103 AND history->102->>'id'='203'
    AND (SELECT count(DISTINCT h->>'id')=103 FROM jsonb_array_elements(history) h),
    'Overlapping samples must count each transaction once and preserve income separately';

  ASSERT NOT has_function_privilege('anon','category_history_for_imports(bigint,jsonb)','EXECUTE');
  ASSERT has_function_privilege('authenticated','category_history_for_imports(bigint,jsonb)','EXECUTE');
  BEGIN
    PERFORM category_history_for_imports(2,jsonb_build_array(base));
    RAISE EXCEPTION 'A different budget was accessible';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM category_history_for_imports(1,(SELECT jsonb_agg(bank) FROM generate_series(1,101)));
    RAISE EXCEPTION 'An oversized batch was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END $$;
ROLLBACK;
