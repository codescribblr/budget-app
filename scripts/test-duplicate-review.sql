-- Run against the migrated testing schema. All fixture rows roll back.
BEGIN;
DO $$
DECLARE
  owner uuid := gen_random_uuid(); budget bigint; bank bigint; env_id bigint;
  gifts bigint; audit_rows jsonb;
  a public.transactions; b public.transactions; amount_before numeric; source_id bigint; tag bigint;
  details jsonb; custom_op uuid:=gen_random_uuid(); op uuid := gen_random_uuid(); r jsonb; patch jsonb;
BEGIN
  INSERT INTO auth.users(id) VALUES(owner);
  INSERT INTO public.budget_accounts(owner_id,name) VALUES(owner,'Duplicate review regression') RETURNING id INTO budget;
  INSERT INTO public.account_users(account_id,user_id,role,status) VALUES(budget,owner,'owner','active') ON CONFLICT DO NOTHING;
  PERFORM set_config('request.jwt.claim.sub',owner::text,true);
  INSERT INTO public.accounts(user_id,account_id,name,account_type,balance) VALUES(owner,budget,'Checking','checking',500) RETURNING id INTO bank;
  INSERT INTO public.categories(user_id,account_id,name,monthly_amount,current_balance) VALUES(owner,budget,'Books',100,100) RETURNING id INTO env_id;
  patch:=jsonb_build_object('date','2026-11-25','account_id',bank,'description','North Pier Books','splits',jsonb_build_array(jsonb_build_object('category_id',env_id,'amount',21)));
  r:=public.save_transaction_command(budget,null,null,patch,false,gen_random_uuid());
  SELECT * INTO STRICT a FROM public.transactions WHERE id=(r->'record'->>'id')::bigint;
  r:=public.save_transaction_command(budget,null,null,patch||'{"date":"2026-11-30"}',false,gen_random_uuid());
  SELECT * INTO STRICT b FROM public.transactions WHERE id=(r->'record'->>'id')::bigint;
  INSERT INTO public.tags(user_id,account_id,name) VALUES(owner,budget,'Gift') RETURNING id INTO tag;
  INSERT INTO public.transaction_tags(transaction_id,tag_id) VALUES(b.id,tag);
  SELECT * INTO STRICT b FROM public.transactions WHERE id=b.id;
  INSERT INTO public.imported_transactions(user_id,account_id,import_date,source_type,source_identifier,transaction_date,merchant,description,amount,hash)
    VALUES(owner,budget,now()::text,'CSV Import','books.csv',b.date,b.description,b.description,21,'fixture-books') RETURNING id INTO source_id;
  INSERT INTO public.imported_transaction_links(transaction_id,imported_transaction_id) VALUES(b.id,source_id);
  SELECT current_balance INTO amount_before FROM public.categories WHERE id=env_id;
  details:=jsonb_build_object('description','Edited book purchase','date',b.date,'merchantEntry',b.id,'is_historical',true,'splits',patch->'splits');
  BEGIN
    PERFORM public.merge_duplicate_pair(budget,custom_op,a.id,a.revision,b.id,b.revision,jsonb_set(details,'{splits,0,amount}','12'));
    RAISE EXCEPTION 'Invalid split total accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  IF NOT EXISTS(SELECT 1 FROM public.transactions WHERE id=b.id) THEN RAISE EXCEPTION 'Partial removal'; END IF;
  BEGIN
    r:=public.merge_duplicate_pair(budget,custom_op,a.id,a.revision,b.id,b.revision,details);
    IF r->>'status'<>'saved' OR NOT EXISTS(SELECT 1 FROM public.transactions WHERE id=a.id AND date=b.date AND description='Edited book purchase' AND is_historical)
      OR EXISTS(SELECT 1 FROM public.transactions WHERE id=b.id) OR (SELECT current_balance FROM public.categories WHERE id=env_id)<>amount_before+42
      OR NOT EXISTS(SELECT 1 FROM public.transaction_tags WHERE transaction_id=a.id AND tag_id=tag)
      OR NOT EXISTS(SELECT 1 FROM public.imported_transaction_links WHERE transaction_id=a.id AND imported_transaction_id=source_id) THEN RAISE EXCEPTION 'Custom merge incorrect'; END IF;
    r:=public.merge_duplicate_pair(budget,custom_op,a.id,a.revision,b.id,b.revision,details);
    IF r->>'status'<>'saved' THEN RAISE EXCEPTION 'Replay failed'; END IF;
    -- Restore these fixtures for the ordinary removal tests below.
    RAISE EXCEPTION USING ERRCODE='Z1001';
  EXCEPTION WHEN SQLSTATE 'Z1001' THEN NULL;
  END;
  -- Moving the survivor to another envelope records each balance change once, even on retry.
  BEGIN
    INSERT INTO public.categories(user_id,account_id,name,monthly_amount,current_balance)
      VALUES(owner,budget,'Gifts',100,100) RETURNING id INTO gifts;
    details:=details||jsonb_build_object('is_historical',false,'splits',
      jsonb_build_array(jsonb_build_object('category_id',gifts,'amount',21)));
    PERFORM public.merge_duplicate_pair(budget,custom_op,a.id,a.revision,b.id,b.revision,details);
    PERFORM public.merge_duplicate_pair(budget,custom_op,a.id,a.revision,b.id,b.revision,details);
    SELECT jsonb_agg(jsonb_build_array(category_id,change_type,old_balance,new_balance) ORDER BY id)
      INTO audit_rows FROM public.category_balance_audit WHERE account_id=budget
      AND change_type IN ('transaction_delete','transaction_update');
    IF audit_rows IS DISTINCT FROM jsonb_build_array(
        jsonb_build_array(env_id,'transaction_delete',58,79),
        jsonb_build_array(env_id,'transaction_update',79,100),
        jsonb_build_array(gifts,'transaction_update',100,79))
      OR (SELECT current_balance FROM public.categories WHERE id=env_id)<>100
      OR (SELECT current_balance FROM public.categories WHERE id=gifts)<>79 THEN
      RAISE EXCEPTION 'Incorrect envelope balances or audit trail after merge and retry';
    END IF;
    RAISE EXCEPTION USING ERRCODE='Z1001';
  EXCEPTION WHEN SQLSTATE 'Z1001' THEN NULL;
  END;
  r:=public.resolve_duplicate_pair(budget,gen_random_uuid(),'remove',a.id,gen_random_uuid(),b.id,b.revision);
  IF r->>'status'<>'conflict' OR NOT EXISTS(SELECT 1 FROM public.transactions WHERE id=b.id) THEN RAISE EXCEPTION 'Stale decision applied'; END IF;
  r:=public.resolve_duplicate_pair(budget,op,'remove',a.id,a.revision,b.id,b.revision);
  IF r->>'status'<>'saved' OR EXISTS(SELECT 1 FROM public.transactions WHERE id=b.id)
    OR (SELECT current_balance FROM public.categories WHERE id=env_id)<>amount_before+21
    OR (SELECT balance FROM public.accounts WHERE id=bank)<>500
    OR NOT EXISTS(SELECT 1 FROM public.imported_transaction_links WHERE transaction_id=a.id AND imported_transaction_id=source_id)
    OR NOT EXISTS(SELECT 1 FROM public.transaction_tags WHERE transaction_id=a.id AND tag_id=tag)
    THEN RAISE EXCEPTION 'Wrong resolution effect'; END IF;
  r:=public.resolve_duplicate_pair(budget,op,'remove',a.id,a.revision,b.id,b.revision);
  IF r->>'status'<>'saved' OR (SELECT current_balance FROM public.categories WHERE id=env_id)<>amount_before+21 THEN RAISE EXCEPTION 'Replay applied twice'; END IF;
  r:=public.save_transaction_command(budget,null,null,patch||'{"is_historical":true}',false,gen_random_uuid());
  SELECT * INTO STRICT b FROM public.transactions WHERE id=(r->'record'->>'id')::bigint;
  SELECT * INTO STRICT a FROM public.transactions WHERE id=a.id;
  r:=public.resolve_duplicate_pair(budget,gen_random_uuid(),'both',b.id,b.revision,a.id,a.revision);
  IF r->>'status'<>'saved' OR NOT EXISTS(SELECT 1 FROM public.duplicate_group_reviews WHERE budget_account_id=budget AND transaction_ids=ARRAY[a.id,b.id]) THEN RAISE EXCEPTION 'Keep both was not remembered'; END IF;
  r:=public.resolve_duplicate_pair(budget,gen_random_uuid(),'remove',a.id,a.revision,b.id,b.revision);
  IF r->>'status'<>'conflict' THEN RAISE EXCEPTION 'Resolved pair removed by later request'; END IF;
  PERFORM set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
  BEGIN
    PERFORM public.resolve_duplicate_pair(budget,gen_random_uuid(),'both',a.id,a.revision,b.id,b.revision);
    RAISE EXCEPTION 'Other user allowed to resolve';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RAISE NOTICE 'PASS guarded deletion, preserved bank balance, corrected envelope, import and tags, retry, stale and dismissed pair, access';
END $$;
ROLLBACK;
