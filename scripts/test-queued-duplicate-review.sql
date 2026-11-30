-- Run on a migrated test database; the synthetic budget and all decisions roll back.
BEGIN;
DO $$
DECLARE owner uuid:=gen_random_uuid(); budget bigint; bank bigint; envelope bigint; setup bigint;
  t public.transactions; q public.queued_imports; op uuid; patch jsonb; result jsonb; action text;
BEGIN
 INSERT INTO auth.users(id) VALUES(owner);
 INSERT INTO public.budget_accounts(owner_id,name) VALUES(owner,'Queue duplicate proof') RETURNING id INTO budget;
 INSERT INTO public.account_users(account_id,user_id,role,status) VALUES(budget,owner,'owner','active') ON CONFLICT DO NOTHING;
 PERFORM set_config('request.jwt.claim.sub',owner::text,true);
 INSERT INTO public.accounts(user_id,account_id,name,account_type,balance) VALUES(owner,budget,'Checking','checking',500) RETURNING id INTO bank;
 INSERT INTO public.categories(user_id,account_id,name,monthly_amount,current_balance) VALUES(owner,budget,'Food',100,100) RETURNING id INTO envelope;
 INSERT INTO public.automatic_import_setups(account_id,user_id,source_type,source_identifier) VALUES(budget,owner,'manual','queue-match-test') RETURNING id INTO setup;
 patch:=jsonb_build_object('date','2026-11-25','description','Pending Harbor Market','is_historical',false,'splits',jsonb_build_array(jsonb_build_object('category_id',envelope,'amount',21)));
 result:=public.save_transaction_command(budget,null,null,patch||jsonb_build_object('account_id',bank),false,gen_random_uuid());
 SELECT * INTO STRICT t FROM public.transactions WHERE id=(result->'record'->>'id')::bigint;
 FOREACH action IN ARRAY ARRAY['separate','skip','merge'] LOOP
   INSERT INTO public.queued_imports(account_id,import_setup_id,source_batch_id,target_account_id,transaction_date,description,merchant,amount,transaction_type,hash)
     VALUES(budget,setup,'sample',bank,'2026-11-30','Harbor Market','Harbor Market',21,'expense',action) RETURNING * INTO q;
   op:=gen_random_uuid();
   result:=public.resolve_queued_duplicate(budget,'sample',op,action,q.id,gen_random_uuid(),t.id,t.revision,null);
   IF result->>'status' IS DISTINCT FROM 'conflict' THEN RAISE EXCEPTION 'Stale review accepted'; END IF;
   IF action='merge' THEN
     BEGIN
       PERFORM public.resolve_queued_duplicate(budget,'sample',op,action,q.id,q.revision,t.id,t.revision,jsonb_set(patch,'{splits,0,amount}','10'));
       RAISE EXCEPTION 'Invalid merge accepted';
     EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
     IF EXISTS(SELECT 1 FROM public.imported_transactions WHERE account_id=budget AND hash=action) THEN RAISE EXCEPTION 'Partial import link'; END IF;
   END IF;
   patch:=patch||jsonb_build_object('description','Harbor Market groceries','date','2026-11-30','is_historical',true);
   result:=public.resolve_queued_duplicate(budget,'sample',op,action,q.id,q.revision,t.id,t.revision,CASE WHEN action='merge' THEN patch END);
   IF result->>'status' IS DISTINCT FROM 'saved' THEN RAISE EXCEPTION 'Decision failed'; END IF;
   result:=public.resolve_queued_duplicate(budget,'sample',op,action,q.id,q.revision,t.id,t.revision,CASE WHEN action='merge' THEN patch END);
   IF result->>'status' IS DISTINCT FROM 'saved' THEN RAISE EXCEPTION 'Retry failed'; END IF;
   SELECT * INTO STRICT q FROM public.queued_imports WHERE id=q.id;
   IF action='separate' THEN
     IF q.status<>'pending' OR NOT(t.id=ANY(q.duplicate_review_exclusions)) THEN RAISE EXCEPTION 'Separate purchase lost'; END IF;
   ELSE
     IF q.status<>(CASE WHEN action='skip' THEN 'rejected' ELSE 'imported' END) OR q.imported_transaction_id IS DISTINCT FROM t.id THEN RAISE EXCEPTION 'Wrong queue outcome'; END IF;
     IF (SELECT count(*) FROM public.imported_transaction_links l JOIN public.imported_transactions i ON i.id=l.imported_transaction_id WHERE i.account_id=budget AND l.transaction_id=t.id AND i.hash=action)<>1 THEN RAISE EXCEPTION 'Source not linked exactly once'; END IF;
   END IF;
   IF (SELECT current_balance FROM public.categories WHERE id=envelope)<>(CASE WHEN action='merge' THEN 100 ELSE 79 END) OR (SELECT count(*) FROM public.transactions WHERE budget_account_id=budget)<>1 THEN RAISE EXCEPTION 'Incorrect ledger effect'; END IF;
 END LOOP;
 IF NOT EXISTS(SELECT 1 FROM public.transactions WHERE id=t.id AND description='Harbor Market groceries' AND date='2026-11-30' AND is_historical) THEN RAISE EXCEPTION 'Merged details missing'; END IF;
END $$;
ROLLBACK;
