-- Tags on one part of a split transaction. Run against the migrated testing schema. All fixture rows roll back.
BEGIN;
DO $$
DECLARE
  owner uuid := gen_random_uuid(); stranger uuid := gen_random_uuid(); budget bigint; other_budget bigint; bank bigint;
  repairs bigint; tools bigint; irene bigint; killarney bigint; vacation bigint; foreign_tag bigint;
  a bigint; b bigint; r jsonb; op uuid := gen_random_uuid(); base jsonb; pair jsonb; q public.queued_imports;
  setup bigint;
BEGIN
  CREATE FUNCTION pg_temp.tags_of(p bigint) RETURNS text LANGUAGE sql AS $f$
    SELECT coalesce(string_agg(says, ', ' ORDER BY says), '') FROM (
      SELECT coalesce(c.name || ' ' || s.amount::text, 'whole') || ': ' || string_agg(g.name, '+' ORDER BY g.name) AS says
      FROM public.transaction_tags t JOIN public.tags g ON g.id = t.tag_id
      LEFT JOIN public.transaction_splits s ON s.id = t.split_id LEFT JOIN public.categories c ON c.id = s.category_id
      WHERE t.transaction_id = p GROUP BY s.id, c.name, s.amount) x $f$;
  CREATE FUNCTION pg_temp.expect(what text, p bigint, wanted text) RETURNS void LANGUAGE plpgsql AS $f$
    BEGIN IF pg_temp.tags_of(p) IS DISTINCT FROM wanted THEN RAISE EXCEPTION '%: wanted "%", got "%"', what, wanted, pg_temp.tags_of(p); END IF; END $f$;
  CREATE FUNCTION pg_temp.edit(budget bigint, p bigint, patch jsonb) RETURNS jsonb LANGUAGE plpgsql AS $f$
    DECLARE r jsonb; BEGIN
      r := public.save_transaction_command(budget, p, (SELECT revision FROM public.transactions WHERE id = p), patch, false, gen_random_uuid());
      IF r->>'status' <> 'saved' THEN RAISE EXCEPTION 'Not saved: %', r; END IF; RETURN r->'record'; END $f$;

  INSERT INTO auth.users(id) VALUES(owner),(stranger);
  INSERT INTO public.budget_accounts(owner_id,name) VALUES(owner,'Split tags') RETURNING id INTO budget;
  INSERT INTO public.budget_accounts(owner_id,name) VALUES(stranger,'Somebody else') RETURNING id INTO other_budget;
  INSERT INTO public.account_users(account_id,user_id,role,status) VALUES(budget,owner,'owner','active') ON CONFLICT DO NOTHING;
  PERFORM set_config('request.jwt.claim.sub',owner::text,true);
  INSERT INTO public.accounts(user_id,account_id,name,account_type,balance) VALUES(owner,budget,'Checking','checking',500) RETURNING id INTO bank;
  INSERT INTO public.categories(user_id,account_id,name,monthly_amount,current_balance) VALUES(owner,budget,'Repairs',0,1000) RETURNING id INTO repairs;
  INSERT INTO public.categories(user_id,account_id,name,monthly_amount,current_balance) VALUES(owner,budget,'Tools',0,1000) RETURNING id INTO tools;
  INSERT INTO public.tags(user_id,account_id,name) VALUES(owner,budget,'Irene') RETURNING id INTO irene;
  INSERT INTO public.tags(user_id,account_id,name) VALUES(owner,budget,'Killarney') RETURNING id INTO killarney;
  INSERT INTO public.tags(user_id,account_id,name) VALUES(owner,budget,'Vacation') RETURNING id INTO vacation;
  INSERT INTO public.tags(user_id,account_id,name) VALUES(stranger,other_budget,'Not yours') RETURNING id INTO foreign_tag;
  base := jsonb_build_object('date','2026-11-25','account_id',bank,'description','Lowe''s');
  pair := jsonb_build_array(jsonb_build_object('category_id',repairs,'amount',60,'tag_ids',jsonb_build_array(irene)),
    jsonb_build_object('category_id',repairs,'amount',40,'tag_ids',jsonb_build_array(killarney)));

  -- The same envelope twice, each part with its own tag.
  r := public.save_transaction_command(budget,null,null,base||jsonb_build_object('splits',pair,'tag_ids',jsonb_build_array(vacation)),false,op);
  a := (r->'record'->>'id')::bigint;
  PERFORM pg_temp.expect('Created', a, 'Repairs 40.00: Killarney, Repairs 60.00: Irene, whole: Vacation');
  IF r->'record'->'splits'->0->'tags'->0->>'name' <> 'Irene' OR r->'record'->'splits'->1->'tags'->0->>'name' <> 'Killarney'
    OR jsonb_array_length(r->'record'->'tags') <> 1 THEN RAISE EXCEPTION 'Wrong reply: %', r; END IF;
  IF (SELECT current_balance FROM public.categories WHERE id=repairs) <> 900 THEN RAISE EXCEPTION 'Wrong balance'; END IF;
  IF EXISTS (SELECT 1 FROM public.category_balance_audit WHERE transaction_id=a AND metadata::text LIKE '%tag_ids%') THEN RAISE EXCEPTION 'Tags in the balance history'; END IF;
  IF public.save_transaction_command(budget,null,null,base||jsonb_build_object('splits',pair,'tag_ids',jsonb_build_array(vacation)),false,op) IS DISTINCT FROM r THEN RAISE EXCEPTION 'A retry made another one'; END IF;

  -- Changes that say nothing about tags keep them.
  PERFORM pg_temp.edit(budget,a,'{"description":"Lowe''s #2"}');
  PERFORM pg_temp.expect('Renamed', a, 'Repairs 40.00: Killarney, Repairs 60.00: Irene, whole: Vacation');
  PERFORM pg_temp.edit(budget,a,jsonb_build_object('splits',jsonb_build_array(jsonb_build_object('category_id',repairs,'amount',40),jsonb_build_object('category_id',repairs,'amount',60))));
  PERFORM pg_temp.expect('Same parts in another order', a, 'Repairs 40.00: Killarney, Repairs 60.00: Irene, whole: Vacation');
  PERFORM pg_temp.edit(budget,a,jsonb_build_object('splits',jsonb_build_array(jsonb_build_object('category_id',repairs,'amount',60),jsonb_build_object('category_id',tools,'amount',40))));
  PERFORM pg_temp.expect('One part moved to another envelope', a, 'Repairs 60.00: Irene, Tools 40.00: Killarney, whole: Vacation');
  PERFORM pg_temp.edit(budget,a,jsonb_build_object('splits',jsonb_build_array(jsonb_build_object('category_id',repairs,'amount',75),jsonb_build_object('category_id',tools,'amount',25))));
  PERFORM pg_temp.expect('New amount for an envelope''s only part', a, 'Repairs 75.00: Irene, Tools 25.00: Killarney, whole: Vacation');

  -- The whole transaction's tags and a part's tags are replaced separately.
  PERFORM pg_temp.edit(budget,a,'{"tag_ids":[]}');
  PERFORM pg_temp.expect('Cleared the whole', a, 'Repairs 75.00: Irene, Tools 25.00: Killarney');
  PERFORM pg_temp.edit(budget,a,jsonb_build_object('splits',jsonb_build_array(jsonb_build_object('category_id',repairs,'amount',75,'tag_ids','[]'::jsonb),jsonb_build_object('category_id',tools,'amount',25,'tag_ids',jsonb_build_array(killarney,irene)))));
  PERFORM pg_temp.expect('Replaced on the parts', a, 'Tools 25.00: Irene+Killarney');

  -- Down to one part: its tags go on the whole transaction.
  PERFORM pg_temp.edit(budget,a,jsonb_build_object('splits',jsonb_build_array(jsonb_build_object('category_id',tools,'amount',100)),'tag_ids',jsonb_build_array(vacation,irene)));
  PERFORM pg_temp.expect('One part left', a, 'whole: Irene+Killarney+Vacation');

  -- The same tag on both parts.
  PERFORM pg_temp.edit(budget,a,jsonb_build_object('tag_ids','[]'::jsonb,'splits',jsonb_build_array(jsonb_build_object('category_id',repairs,'amount',30,'tag_ids',jsonb_build_array(irene)),
    jsonb_build_object('category_id',repairs,'amount',30,'tag_ids',jsonb_build_array(irene,killarney)),jsonb_build_object('category_id',tools,'amount',40,'tag_ids','[]'::jsonb))));
  PERFORM pg_temp.expect('Same tag twice', a, 'Repairs 30.00: Irene, Repairs 30.00: Irene+Killarney');
  PERFORM pg_temp.edit(budget,a,jsonb_build_object('splits',jsonb_build_array(jsonb_build_object('category_id',repairs,'amount',80),jsonb_build_object('category_id',repairs,'amount',20))));
  PERFORM pg_temp.expect('Nothing left of the tagged part', a, 'whole: Irene+Killarney');
  PERFORM pg_temp.edit(budget,a,'{"tag_ids":[]}');

  -- Tags from another budget, and tags that aren't a list, are refused.
  BEGIN PERFORM pg_temp.edit(budget,a,jsonb_build_object('splits',jsonb_build_array(jsonb_build_object('category_id',repairs,'amount',100,'tag_ids',jsonb_build_array(foreign_tag)))));
    RAISE EXCEPTION 'Another budget''s tag was accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN PERFORM pg_temp.edit(budget,a,jsonb_build_object('splits',jsonb_build_array(jsonb_build_object('category_id',repairs,'amount',100,'tag_ids',irene))));
    RAISE EXCEPTION 'A bare tag was accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN INSERT INTO public.transaction_tags(transaction_id,tag_id,split_id) SELECT a,vacation,max(id)+1 FROM public.transaction_splits;
    RAISE EXCEPTION 'A part of another transaction was accepted'; EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  r := public.save_transaction_command(budget,a,gen_random_uuid(),'{"description":"Old page"}',false,gen_random_uuid());
  IF r->>'status' <> 'conflict' OR r->'latest'->'tag_ids' <> '[]' THEN RAISE EXCEPTION 'A part''s tag is listed on the whole: %', r; END IF;

  -- Rules only fill in tags when nobody chose any.
  INSERT INTO public.tag_rules(user_id,account_id,tag_id,rule_type,rule_value,is_active) VALUES(owner,budget,vacation,'description','lowe',true);
  r := public.save_transaction_command(budget,null,null,base||jsonb_build_object('splits',pair),false,gen_random_uuid());
  b := (r->'record'->>'id')::bigint;
  PERFORM pg_temp.expect('Rule skipped', b, 'Repairs 40.00: Killarney, Repairs 60.00: Irene');
  r := public.save_transaction_command(budget,null,null,base||jsonb_build_object('splits',jsonb_path_query_array(pair,'$[*]') #- '{0,tag_ids}' #- '{1,tag_ids}'),false,gen_random_uuid());
  a := (r->'record'->>'id')::bigint;
  PERFORM pg_temp.expect('Rule used', a, 'whole: Vacation');

  -- Removing a duplicate: its tags go to the same parts of the one that stays.
  r := public.resolve_duplicate_pair(budget,gen_random_uuid(),'remove',a,(SELECT revision FROM public.transactions WHERE id=a),b,(SELECT revision FROM public.transactions WHERE id=b));
  IF r->>'status' <> 'saved' THEN RAISE EXCEPTION 'Duplicate not removed: %', r; END IF;
  PERFORM pg_temp.expect('Duplicate removed', a, 'Repairs 40.00: Killarney, Repairs 60.00: Irene, whole: Vacation');
  r := public.save_transaction_command(budget,null,null,base||jsonb_build_object('splits',pair,'tag_ids',jsonb_build_array(irene,killarney)),false,gen_random_uuid());
  b := (r->'record'->>'id')::bigint;
  r := public.resolve_duplicate_pair(budget,gen_random_uuid(),'remove',a,(SELECT revision FROM public.transactions WHERE id=a),b,(SELECT revision FROM public.transactions WHERE id=b));
  PERFORM pg_temp.expect('A tag already on a part stays there', a, 'Repairs 40.00: Killarney, Repairs 60.00: Irene, whole: Vacation');

  r := public.save_transaction_command(budget,null,null,base||jsonb_build_object('splits',jsonb_build_array(jsonb_build_object('category_id',repairs,'amount',100)),'tag_ids',jsonb_build_array(vacation)),false,gen_random_uuid());
  b := (r->'record'->>'id')::bigint;
  -- One envelope stays instead of two: there is no part left to put the tags on.
  r := public.resolve_duplicate_pair(budget,gen_random_uuid(),'remove',b,(SELECT revision FROM public.transactions WHERE id=b),a,(SELECT revision FROM public.transactions WHERE id=a));
  PERFORM pg_temp.expect('No part to move to', b, 'whole: Irene+Killarney+Vacation');
  -- The same pair, choosing the two envelopes with their tags.
  r := public.save_transaction_command(budget,null,null,base||jsonb_build_object('splits',pair),false,gen_random_uuid());
  a := (r->'record'->>'id')::bigint;
  r := public.merge_duplicate_pair(budget,gen_random_uuid(),a,(SELECT revision FROM public.transactions WHERE id=a),b,(SELECT revision FROM public.transactions WHERE id=b),
    jsonb_build_object('description','Lowe''s','date','2026-11-25','merchantEntry',b,'is_historical',false,'splits',pair));
  IF r->>'status' <> 'saved' THEN RAISE EXCEPTION 'Not merged: %', r; END IF;
  PERFORM pg_temp.expect('Merged by hand', a, 'Repairs 40.00: Killarney, Repairs 60.00: Irene, whole: Vacation');

  -- The same, when the duplicate is still waiting in the imports.
  INSERT INTO public.automatic_import_setups(user_id,account_id,source_type,source_identifier) VALUES(owner,budget,'manual','split-tags') RETURNING id INTO setup;
  INSERT INTO public.queued_imports(account_id,import_setup_id,source_batch_id,transaction_date,description,merchant,amount,transaction_type,hash,target_account_id,status,tag_ids)
    VALUES(budget,setup,'split-tags','2026-11-25','Lowe''s','Lowe''s',100,'expense','split-tags-1',bank,'pending',ARRAY[irene]) RETURNING * INTO q;
  r := public.resolve_queued_duplicate(budget,'split-tags',gen_random_uuid(),'merge',q.id,q.revision,a,(SELECT revision FROM public.transactions WHERE id=a),
    jsonb_build_object('description','Lowe''s','date','2026-11-25','is_historical',false,'splits',pair));
  IF r->>'status' <> 'saved' THEN RAISE EXCEPTION 'Import not merged: %', r; END IF;
  PERFORM pg_temp.expect('Import merged', a, 'Repairs 40.00: Killarney, Repairs 60.00: Irene, whole: Vacation');

  -- An import keeps the tags chosen for each part, without any that are gone, and doesn't use rules.
  r := public.import_transactions(budget,'CSV Import','lowes.csv',jsonb_build_array(
    jsonb_build_object('hash','split-tags-2','merchant','Lowe''s','amount',100,'patch',base||jsonb_build_object('total_amount',100,'tag_ids','[]'::jsonb,'splits',jsonb_set(pair,'{1,tag_ids,1}','987654321'))),
    jsonb_build_object('hash','split-tags-3','merchant','Lowe''s','amount',100,'patch',base||jsonb_build_object('total_amount',100,'tag_ids','[]'::jsonb,'splits',pair #- '{0,tag_ids}' #- '{1,tag_ids}'))));
  IF (r->>'imported')::int <> 2 THEN RAISE EXCEPTION 'Not imported: %', r; END IF;
  SELECT l.transaction_id INTO b FROM public.imported_transaction_links l JOIN public.imported_transactions i ON i.id=l.imported_transaction_id WHERE i.hash='split-tags-2' AND i.account_id=budget;
  PERFORM pg_temp.expect('Imported', b, 'Repairs 40.00: Killarney, Repairs 60.00: Irene');
  SELECT l.transaction_id INTO b FROM public.imported_transaction_links l JOIN public.imported_transactions i ON i.id=l.imported_transaction_id WHERE i.hash='split-tags-3' AND i.account_id=budget;
  PERFORM pg_temp.expect('Imported without tags', b, '');

  -- A deleted tag leaves the parts, and a deleted transaction takes its tags along.
  DELETE FROM public.tags WHERE id=irene;
  PERFORM pg_temp.expect('Tag deleted', a, 'Repairs 40.00: Killarney, whole: Vacation');
  r := public.save_transaction_command(budget,a,(SELECT revision FROM public.transactions WHERE id=a),'{}',true,gen_random_uuid());
  IF r->>'status' <> 'saved' OR EXISTS (SELECT 1 FROM public.transaction_tags WHERE transaction_id=a) THEN RAISE EXCEPTION 'Tags left behind'; END IF;
END $$;
ROLLBACK;
\echo Split tags are correct.
