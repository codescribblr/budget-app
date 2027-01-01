-- Envelope and tag changes on several transactions, and settling every copy of one. Run against the migrated testing schema.
-- All fixture rows roll back.
BEGIN;
DO $$
DECLARE
  owner uuid := gen_random_uuid(); viewer uuid := gen_random_uuid(); stranger uuid := gen_random_uuid(); budget bigint; other bigint; bank bigint; card bigint;
  food bigint; fun bigint; buffer bigint; theirs bigint; t_trip bigint; t_kid bigint; t_theirs bigint;
  a bigint; b bigint; c bigint; d bigint; src bigint; src2 bigint; hist bigint; charge bigint; setup bigint; q bigint; shop bigint;
  op uuid; r jsonb; again jsonb; picked jsonb; decision jsonb; before_available numeric;
BEGIN
  CREATE FUNCTION pg_temp.tags_of(p bigint) RETURNS text LANGUAGE sql AS $f$
    SELECT coalesce(string_agg(says, ', ' ORDER BY says), '') FROM (
      SELECT coalesce(c.name || ' ' || s.amount::text, 'whole') || ': ' || string_agg(g.name, '+' ORDER BY g.name) AS says
      FROM public.transaction_tags t JOIN public.tags g ON g.id = t.tag_id
      LEFT JOIN public.transaction_splits s ON s.id = t.split_id LEFT JOIN public.categories c ON c.id = s.category_id
      WHERE t.transaction_id = p GROUP BY s.id, c.name, s.amount) x $f$;
  CREATE FUNCTION pg_temp.parts_of(p bigint) RETURNS text LANGUAGE sql AS $f$
    SELECT coalesce(string_agg(c.name||' '||s.amount, ', ' ORDER BY s.amount DESC, s.id), '') FROM public.transaction_splits s JOIN public.categories c ON c.id=s.category_id WHERE s.transaction_id=p $f$;
  CREATE FUNCTION pg_temp.money(budget bigint) RETURNS text LANGUAGE sql AS $f$
    SELECT string_agg(name||' '||current_balance, ', ' ORDER BY name) FROM public.categories WHERE account_id=budget AND NOT coalesce(is_buffer,false) AND NOT is_system $f$;
  CREATE FUNCTION pg_temp.expect(what text, got text, wanted text) RETURNS void LANGUAGE plpgsql AS $f$
    BEGIN IF got IS DISTINCT FROM wanted THEN RAISE EXCEPTION '%: wanted "%", got "%"', what, wanted, got; END IF; END $f$;
  CREATE FUNCTION pg_temp.records(VARIADIC ids bigint[]) RETURNS jsonb LANGUAGE sql AS $f$
    SELECT jsonb_agg(jsonb_build_object('id',id,'revision',revision) ORDER BY id) FROM public.transactions WHERE id=ANY(ids) $f$;
  CREATE FUNCTION pg_temp.add(budget bigint, patch jsonb) RETURNS bigint LANGUAGE sql AS $f$
    SELECT (public.save_transaction_command(budget,null,null,'{"date":"2026-11-25","description":"Blue Door Market"}'::jsonb||patch,false,gen_random_uuid())->'record'->>'id')::bigint $f$;
  CREATE FUNCTION pg_temp.part(category bigint, amount numeric, tag bigint DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS $f$
    SELECT jsonb_build_object('category_id',category,'amount',amount)||CASE WHEN tag IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('tag_ids',jsonb_build_array(tag)) END $f$;
  CREATE FUNCTION pg_temp.import(budget bigint, p bigint, file text, meta jsonb DEFAULT '{}') RETURNS bigint LANGUAGE plpgsql AS $f$
    DECLARE made bigint; BEGIN
      INSERT INTO public.imported_transactions(user_id,account_id,import_date,source_type,source_identifier,transaction_date,merchant,description,amount,hash,metadata)
        SELECT user_id,budget,now()::text,'CSV Import',file,date,description,description,total_amount,gen_random_uuid()::text,meta FROM public.transactions WHERE id=p RETURNING id INTO made;
      INSERT INTO public.imported_transaction_links(transaction_id,imported_transaction_id) VALUES(p,made); RETURN made; END $f$;

  INSERT INTO auth.users(id) VALUES(owner),(viewer),(stranger);
  INSERT INTO public.budget_accounts(owner_id,name) VALUES(owner,'Cleanup') RETURNING id INTO budget;
  INSERT INTO public.budget_accounts(owner_id,name) VALUES(stranger,'Somebody else') RETURNING id INTO other;
  INSERT INTO public.account_users(account_id,user_id,role,status) VALUES(budget,owner,'owner','active'),(budget,viewer,'viewer','active') ON CONFLICT DO NOTHING;
  PERFORM set_config('request.jwt.claim.sub',owner::text,true);
  INSERT INTO public.accounts(user_id,account_id,name,account_type,balance) VALUES(owner,budget,'Checking','checking',500) RETURNING id INTO bank;
  INSERT INTO public.credit_cards(user_id,account_id,name,credit_limit,available_credit,current_balance) VALUES(owner,budget,'Card',1000,900,100) RETURNING id INTO card;
  INSERT INTO public.categories(user_id,account_id,name,monthly_amount,current_balance) VALUES(owner,budget,'Food',0,1000) RETURNING id INTO food;
  INSERT INTO public.categories(user_id,account_id,name,monthly_amount,current_balance) VALUES(owner,budget,'Fun',0,1000) RETURNING id INTO fun;
  INSERT INTO public.categories(user_id,account_id,name,monthly_amount,current_balance,is_buffer) VALUES(owner,budget,'Buffer',0,0,true) RETURNING id INTO buffer;
  INSERT INTO public.categories(user_id,account_id,name,monthly_amount,current_balance) VALUES(stranger,other,'Theirs',0,0) RETURNING id INTO theirs;
  INSERT INTO public.tags(user_id,account_id,name) VALUES(owner,budget,'Trip') RETURNING id INTO t_trip;
  INSERT INTO public.tags(user_id,account_id,name) VALUES(owner,budget,'Kid') RETURNING id INTO t_kid;
  INSERT INTO public.tags(user_id,account_id,name) VALUES(stranger,other,'Theirs') RETURNING id INTO t_theirs;

  -- === Several at once ===
  a := pg_temp.add(budget,jsonb_build_object('account_id',bank,'total_amount',30,'splits',jsonb_build_array(pg_temp.part(food,20),pg_temp.part(fun,10))));
  b := pg_temp.add(budget,'{"total_amount":5}');
  c := pg_temp.add(budget,jsonb_build_object('total_amount',100,'transaction_type','income','splits',jsonb_build_array(pg_temp.part(food,60,t_trip),pg_temp.part(food,40))));
  d := pg_temp.add(budget,jsonb_build_object('total_amount',7,'is_historical',true,'splits',jsonb_build_array(pg_temp.part(food,7))));
  PERFORM pg_temp.expect('Start',pg_temp.money(budget),'Food 1080.00, Fun 990.00');

  op := gen_random_uuid(); picked := pg_temp.records(a,b,c,d);
  r := public.correct_transactions(budget,op,picked,jsonb_build_object('category_id',fun));
  PERFORM pg_temp.expect('Saved',r->>'status','saved');
  PERFORM pg_temp.expect('A split becomes one part',pg_temp.parts_of(a),'Fun 30.00');
  PERFORM pg_temp.expect('One without an envelope gets it',pg_temp.parts_of(b),'Fun 5.00');
  PERFORM pg_temp.expect('Tagged parts stay apart',pg_temp.parts_of(c),'Fun 60.00, Fun 40.00');
  PERFORM pg_temp.expect('Tagged parts keep their tag',pg_temp.tags_of(c),'Fun 60.00: Trip');
  PERFORM pg_temp.expect('Older spending moves no money',pg_temp.money(budget),'Food 1000.00, Fun 1065.00');
  PERFORM pg_temp.expect('New versions',(r->'records')::text,pg_temp.records(a,b,c,d)::text);
  again := public.correct_transactions(budget,op,picked,jsonb_build_object('category_id',fun));
  PERFORM pg_temp.expect('A retry changes nothing',again::text||pg_temp.money(budget),r::text||'Food 1000.00, Fun 1065.00');
  r := public.correct_transactions(budget,gen_random_uuid(),picked,jsonb_build_object('category_id',food));
  PERFORM pg_temp.expect('An old page is stopped',(r->>'status')||jsonb_array_length(r->'latest')||pg_temp.money(budget),'conflict4Food 1000.00, Fun 1065.00');
  IF r->'latest'->0->'splits'->0->>'category_name'<>'Fun' THEN RAISE EXCEPTION 'The newer version has no envelope names: %', r; END IF;

  -- Clearing the envelope gives its money back, keeps the total, and puts a part's tag on the whole.
  r := public.correct_transactions(budget,gen_random_uuid(),pg_temp.records(a,b,c,d),jsonb_build_object('category_id',null));
  PERFORM pg_temp.expect('Cleared',pg_temp.parts_of(a)||pg_temp.parts_of(b)||pg_temp.parts_of(c)||pg_temp.parts_of(d)||pg_temp.money(budget),'Food 1000.00, Fun 1000.00');
  PERFORM pg_temp.expect('Totals stay',(SELECT string_agg(total_amount::text,' ' ORDER BY id) FROM public.transactions WHERE id IN(a,b,c,d)),'30.00 5.00 100.00 7.00');
  PERFORM pg_temp.expect('The tag is on the whole',pg_temp.tags_of(c),'whole: Trip');

  -- Envelope, tags and a date in one save. A tag already on a part moves to the whole.
  PERFORM public.correct_transactions(budget,gen_random_uuid(),pg_temp.records(a),jsonb_build_object('category_id',food,'add_tag_ids',jsonb_build_array(t_kid,t_kid),'date','2026-11-27'));
  PERFORM pg_temp.expect('Together',pg_temp.parts_of(a)||' '||pg_temp.tags_of(a)||' '||(SELECT date FROM public.transactions WHERE id=a),'Food 30.00 whole: Kid 2026-11-27');
  PERFORM public.save_transaction_command(budget,c,(SELECT revision FROM public.transactions WHERE id=c),jsonb_build_object('tag_ids','[]'::jsonb,'splits',jsonb_build_array(pg_temp.part(food,60,t_trip),pg_temp.part(fun,40,t_kid))),false,null);
  r := public.correct_transactions(budget,gen_random_uuid(),pg_temp.records(a,c),jsonb_build_object('add_tag_ids',jsonb_build_array(t_trip)));
  PERFORM pg_temp.expect('Tags only',pg_temp.tags_of(a)||' | '||pg_temp.tags_of(c),'whole: Kid+Trip | Fun 40.00: Kid, whole: Trip');
  PERFORM pg_temp.expect('Parts unchanged',pg_temp.parts_of(c),'Food 60.00, Fun 40.00');
  PERFORM pg_temp.expect('Versions after tags',(r->'records')::text,pg_temp.records(a,c)::text);
  PERFORM public.correct_transactions(budget,gen_random_uuid(),pg_temp.records(c),jsonb_build_object('category_id',null,'add_tag_ids',jsonb_build_array(t_trip)));
  PERFORM pg_temp.expect('Cleared with a tag',pg_temp.tags_of(c)||' '||pg_temp.parts_of(c),'whole: Kid+Trip ');

  -- All of it or none of it: the second one can't be saved, so the first one isn't either.
  UPDATE public.transactions SET description='' WHERE id=b;
  BEGIN PERFORM public.correct_transactions(budget,gen_random_uuid(),pg_temp.records(a,b),jsonb_build_object('category_id',fun)); RAISE EXCEPTION 'Saved a record with no description';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  PERFORM pg_temp.expect('Nothing saved',pg_temp.parts_of(a)||' '||pg_temp.money(budget),'Food 30.00 Food 970.00, Fun 1000.00');
  UPDATE public.transactions SET description='Blue Door Market' WHERE id=b;
  FOREACH decision IN ARRAY ARRAY[jsonb_build_object('category_id',theirs),jsonb_build_object('category_id',buffer),jsonb_build_object('category_id',food::text),jsonb_build_object('add_tag_ids',jsonb_build_array(t_theirs)),
    jsonb_build_object('add_tag_ids','[]'::jsonb),jsonb_build_object('add_tag_ids',t_trip),'{"splits":[]}'::jsonb] LOOP
    BEGIN PERFORM public.correct_transactions(budget,gen_random_uuid(),pg_temp.records(a),decision); RAISE EXCEPTION 'Accepted %', decision;
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  END LOOP;
  PERFORM set_config('request.jwt.claim.sub',viewer::text,true);
  BEGIN PERFORM public.correct_transactions(budget,gen_random_uuid(),pg_temp.records(a),jsonb_build_object('category_id',fun)); RAISE EXCEPTION 'View-only access changed an envelope';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub',owner::text,true);

  -- === Three copies, one merge ===
  -- a: typed, no account, tagged. b: first import. c: second import two days later, already older spending. d: really separate.
  INSERT INTO public.global_merchants(display_name) VALUES('Harbor Cafe '||owner) RETURNING id INTO shop;
  a := pg_temp.add(budget,jsonb_build_object('description','lunch','total_amount',40,'splits',jsonb_build_array(pg_temp.part(food,40)),'tag_ids',jsonb_build_array(t_kid)));
  b := pg_temp.add(budget,jsonb_build_object('description','Harbor Cafe','total_amount',40,'credit_card_id',card,'splits',jsonb_build_array(pg_temp.part(food,40))));
  c := pg_temp.add(budget,jsonb_build_object('description','HARBOR CAFE 118','total_amount',40,'credit_card_id',card,'date','2026-11-27','is_historical',true,'splits',jsonb_build_array(pg_temp.part(food,25,t_trip),pg_temp.part(fun,15))));
  d := pg_temp.add(budget,jsonb_build_object('description','Harbor Cafe','total_amount',40,'credit_card_id',card,'date','2026-11-26','splits',jsonb_build_array(pg_temp.part(fun,40))));
  UPDATE public.transactions SET merchant_override_id=shop WHERE id=c;
  src := pg_temp.import(budget,b,'one.csv'); src2 := pg_temp.import(budget,c,'two.csv');
  INSERT INTO public.imported_transaction_links(transaction_id,imported_transaction_id) VALUES(a,src);
  INSERT INTO public.automatic_import_setups(user_id,account_id,source_type,source_identifier) VALUES(owner,budget,'manual','cleanup') RETURNING id INTO setup;
  INSERT INTO public.queued_imports(account_id,import_setup_id,source_batch_id,transaction_date,description,merchant,amount,transaction_type,hash,status,imported_transaction_id)
    VALUES(budget,setup,'cleanup','2026-11-27','Harbor Cafe','Harbor Cafe',40,'expense','cleanup-1','imported',c) RETURNING id INTO q;
  INSERT INTO public.duplicate_group_reviews(budget_account_id,transaction_ids,group_fingerprint,reviewed_by) VALUES(budget,ARRAY[1,b]::bigint[],'old',owner);
  PERFORM pg_temp.expect('Three copies',pg_temp.money(budget),'Food 890.00, Fun 960.00');
  before_available := public.budget_available_money(budget);

  decision := jsonb_build_object('action','merge','entries',pg_temp.records(a,b,c,d),'keep',a,'separate',jsonb_build_array(d),
    'details',jsonb_build_object('description','Harbor Cafe','date','2026-11-25','is_historical',false,'merchantEntry',c,'accountEntry',b,'splits',jsonb_build_array(pg_temp.part(food,25),pg_temp.part(fun,15))));
  -- Every refusal leaves all of them alone.
  FOREACH r IN ARRAY ARRAY[jsonb_set(decision,'{keep}',to_jsonb(d)),jsonb_set(decision,'{separate}',jsonb_build_array(b,c,d)),jsonb_set(decision,'{separate}','[1]'),jsonb_set(decision,'{details,accountEntry}',to_jsonb(d)),
    jsonb_set(decision,'{details,splits,0,amount}','24'),jsonb_set(decision,'{details,splits,0,category_id}',to_jsonb(theirs)),decision #- '{details,date}',jsonb_set(decision,'{details,total_amount}','4',true),
    jsonb_set(decision,'{entries}',pg_temp.records(a)),jsonb_set(decision,'{entries}',pg_temp.records(a)||pg_temp.records(a)),jsonb_set(decision,'{action}','"remove"')] LOOP
    BEGIN PERFORM public.resolve_duplicate_group(budget,gen_random_uuid(),r); RAISE EXCEPTION 'Accepted %', r;
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  END LOOP;
  PERFORM pg_temp.expect('Old version',public.resolve_duplicate_group(budget,gen_random_uuid(),jsonb_set(decision,'{entries,1,revision}',to_jsonb(gen_random_uuid())))->>'status','conflict');
  PERFORM pg_temp.expect('One is gone',public.resolve_duplicate_group(budget,gen_random_uuid(),jsonb_set(decision,'{entries}',pg_temp.records(a,b,c,d)||jsonb_build_array(jsonb_build_object('id',999999999,'revision',gen_random_uuid()))))->>'status','conflict');
  PERFORM pg_temp.expect('Still there',(SELECT count(*) FROM public.transactions WHERE id IN(a,b,c,d))||pg_temp.money(budget),'4Food 890.00, Fun 960.00');

  op := gen_random_uuid();
  r := public.resolve_duplicate_group(budget,op,decision);
  PERFORM pg_temp.expect('Merged',r::text,jsonb_build_object('status','saved','kept',a,'removed',2)::text);
  PERFORM pg_temp.expect('Two are gone',(SELECT string_agg(CASE id WHEN a THEN 'a' WHEN b THEN 'b' WHEN c THEN 'c' ELSE 'd' END,'' ORDER BY id) FROM public.transactions WHERE id IN(a,b,c,d)),'ad');
  PERFORM pg_temp.expect('Counted once',pg_temp.money(budget),'Food 945.00, Fun 945.00');
  PERFORM pg_temp.expect('The one that stays',(SELECT concat_ws(' ',description,date,is_historical,total_amount,account_id,credit_card_id=card,merchant_override_id=shop) FROM public.transactions WHERE id=a),'Harbor Cafe 2026-11-25 f 40.00 t t');
  PERFORM pg_temp.expect('Everybody''s tags',pg_temp.tags_of(a),'whole: Kid+Trip');
  PERFORM pg_temp.expect('Both imports point here',(SELECT count(*)::text FROM public.imported_transaction_links WHERE transaction_id=a AND imported_transaction_id IN(src,src2)),'2');
  PERFORM pg_temp.expect('The queued row too',(SELECT (imported_transaction_id=a)::text FROM public.queued_imports WHERE id=q),'true');
  PERFORM pg_temp.expect('Recorded balances',(SELECT balance||' '||(SELECT available_credit||' '||current_balance FROM public.credit_cards WHERE id=card) FROM public.accounts WHERE id=bank),'500.00 900.00 100.00');
  IF public.budget_available_money(budget)<>before_available-40 THEN RAISE EXCEPTION 'Available money is wrong: % %', before_available, public.budget_available_money(budget); END IF;
  IF NOT EXISTS(SELECT 1 FROM public.duplicate_group_reviews WHERE budget_account_id=budget AND transaction_ids=ARRAY[a,d])
    OR NOT EXISTS(SELECT 1 FROM public.duplicate_group_reviews WHERE budget_account_id=budget AND transaction_ids=ARRAY[1,a]) THEN RAISE EXCEPTION 'A separate one could be suggested again'; END IF;
  PERFORM pg_temp.expect('A retry',public.resolve_duplicate_group(budget,op,decision)::text||pg_temp.money(budget),r::text||'Food 945.00, Fun 945.00');
  BEGIN PERFORM public.resolve_duplicate_group(budget,op,jsonb_set(decision,'{details,description}','"Else"')); RAISE EXCEPTION 'One number for two decisions';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  PERFORM pg_temp.expect('Already settled',public.resolve_duplicate_group(budget,gen_random_uuid(),jsonb_build_object('action','keep','entries',pg_temp.records(a,d)))->>'status','conflict');

  -- === Separate ones, and what can't be one transaction ===
  b := pg_temp.add(budget,'{"total_amount":8}'); c := pg_temp.add(budget,'{"total_amount":8}'); d := pg_temp.add(budget,'{"total_amount":8}');
  op := gen_random_uuid(); decision := jsonb_build_object('action','keep','entries',pg_temp.records(b,c,d));
  PERFORM pg_temp.expect('Kept',public.resolve_duplicate_group(budget,op,decision)->>'status','saved');
  PERFORM pg_temp.expect('Kept again',public.resolve_duplicate_group(budget,op,decision)->>'status','saved');
  PERFORM pg_temp.expect('Remembered once',(SELECT count(*)::text FROM public.duplicate_group_reviews WHERE budget_account_id=budget AND transaction_ids=ARRAY[b,c,d]),'1');
  PERFORM pg_temp.expect('Any two of them',public.resolve_duplicate_group(budget,gen_random_uuid(),jsonb_set(decision,'{entries}',pg_temp.records(b,d)))->>'status','conflict');
  a := pg_temp.add(budget,'{"total_amount":9}');
  FOREACH picked IN ARRAY ARRAY['{"total_amount":9.01}'::jsonb,'{"total_amount":9,"transaction_type":"income"}'::jsonb,'{"total_amount":9,"date":"2026-12-01"}'::jsonb] LOOP
    b := pg_temp.add(budget,picked);
    BEGIN PERFORM public.resolve_duplicate_group(budget,gen_random_uuid(),jsonb_build_object('action','keep','entries',pg_temp.records(a,b))); RAISE EXCEPTION 'Accepted %', picked;
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  END LOOP;

  -- === Undoing a history import leaves an entry that somebody merged with their own ===
  a := pg_temp.add(budget,jsonb_build_object('total_amount',6,'is_historical',true)); b := pg_temp.add(budget,jsonb_build_object('total_amount',6,'is_historical',true));
  hist := pg_temp.import(budget,b,'history:cleanup','{"created":true}');
  INSERT INTO public.recurring_charges(budget_account_id,search_key,name,kind,status,rhythm,price,expected_cents,rule,because)
    VALUES(budget,'harbor','Harbor Cafe','subscription','active','monthly','fixed',600,'same-price','Test') RETURNING id INTO charge;
  INSERT INTO public.recurring_charge_transactions(transaction_id,charge_id) VALUES(b,charge);
  decision := jsonb_build_object('action','merge','entries',pg_temp.records(a,b),'keep',a,'details',jsonb_build_object('description','Mine','date','2026-11-25','is_historical',true,'merchantEntry',a,'accountEntry',a,'splits','[]'::jsonb));
  PERFORM pg_temp.expect('Merged with history',public.resolve_duplicate_group(budget,gen_random_uuid(),decision)->>'status','saved');
  PERFORM pg_temp.expect('Not the import''s anymore',(SELECT metadata->>'created' FROM public.imported_transactions WHERE id=hist),'false');
  PERFORM pg_temp.expect('Still the subscription''s',(SELECT count(*)::text FROM public.recurring_charge_transactions WHERE transaction_id=a AND charge_id=charge),'1');

  -- === Who may ===
  a := pg_temp.add(budget,'{"total_amount":3}'); b := pg_temp.add(budget,'{"total_amount":3}'); decision := jsonb_build_object('action','keep','entries',pg_temp.records(a,b));
  PERFORM set_config('request.jwt.claim.sub',viewer::text,true);
  BEGIN PERFORM public.resolve_duplicate_group(budget,gen_random_uuid(),decision); RAISE EXCEPTION 'View-only access settled a duplicate'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub',stranger::text,true);
  BEGIN PERFORM public.resolve_duplicate_group(budget,gen_random_uuid(),decision); RAISE EXCEPTION 'A stranger settled a duplicate'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  INSERT INTO public.account_users(account_id,user_id,role,status) VALUES(other,stranger,'owner','active') ON CONFLICT DO NOTHING;
  PERFORM pg_temp.expect('Entries of another budget',public.resolve_duplicate_group(other,gen_random_uuid(),decision)->>'status','conflict');
END $$;
ROLLBACK;
\echo Transaction cleanup is correct.
