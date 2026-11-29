-- Run against a new, disposable database.
CREATE TABLE public.automatic_import_setups (
 id bigint PRIMARY KEY, source_type text NOT NULL CHECK (source_type IN ('manual','email','plaid','teller')),
 source_identifier text NOT NULL, source_config jsonb, is_active boolean NOT NULL,
 bank_name text, integration_name text, account_numbers text[], last_error text, error_count int,
 estimated_monthly_cost numeric, last_month_transaction_count int, csv_mapping_template_id bigint
);
CREATE TABLE public.queued_imports (
 id bigint PRIMARY KEY, import_setup_id bigint NOT NULL REFERENCES public.automatic_import_setups ON DELETE CASCADE,
 status text, target_account_id bigint, amount numeric, csv_file_name text
);
CREATE TABLE public.csv_import_templates (id bigint);
CREATE TABLE public.budget_operations (id bigint);
DO $$ BEGIN
 IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon; END IF;
 IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated; END IF;
END $$;
CREATE FUNCTION public.save_teller_mapping(bigint,bigint,uuid,jsonb) RETURNS void LANGUAGE sql AS 'SELECT';
INSERT INTO public.automatic_import_setups (id,source_type,source_identifier,source_config,is_active,bank_name) VALUES
 (1,'teller','old','{"access_token":"synthetic"}',true,'Example Bank'),
 (2,'plaid','live','{"keep":true}',true,'Other Bank'),(3,'email','mail','{}',true,NULL),(4,'manual','manual','{}',false,NULL);
INSERT INTO public.queued_imports VALUES
 (11,1,'imported',7,10,'Teller Account Transactions'),(12,1,'rejected',8,20,NULL),(13,1,'pending',9,30,'original.csv'),
 (14,2,'pending',7,40,'Teller Account Transactions');
\ir ../migrations/161_retire_teller.sql
DO $$ BEGIN
 ASSERT (SELECT count(*)=4 FROM public.queued_imports);
 ASSERT (SELECT array_agg((id,status,target_account_id,amount)::text ORDER BY id)=
   ARRAY['(11,imported,7,10)','(12,rejected,8,20)','(13,pending,9,30)'] FROM public.queued_imports WHERE import_setup_id=1);
 ASSERT (SELECT csv_file_name='Archived Account Transactions' FROM public.queued_imports WHERE id=11);
 ASSERT (SELECT csv_file_name='original.csv' FROM public.queued_imports WHERE id=13);
 ASSERT (SELECT csv_file_name='Teller Account Transactions' FROM public.queued_imports WHERE id=14);
 ASSERT (SELECT source_type='archived' AND NOT is_active AND source_config='{}' AND source_identifier='archived-1' FROM public.automatic_import_setups WHERE id=1);
 ASSERT (SELECT source_config='{"keep":true}' AND is_active FROM public.automatic_import_setups WHERE id=2);
 ASSERT to_regprocedure('public.save_teller_mapping(bigint,bigint,uuid,jsonb)') IS NULL;
 BEGIN
   UPDATE public.automatic_import_setups SET is_active=true WHERE id=1;
   RAISE EXCEPTION 'Archived source can be reactivated';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
   UPDATE public.automatic_import_setups SET source_config='{"token":"bad"}' WHERE id=1;
   RAISE EXCEPTION 'Archived source can store credentials';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
   UPDATE public.automatic_import_setups SET source_type='teller' WHERE id=1;
   RAISE EXCEPTION 'Retired provider can be reintroduced';
 EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
