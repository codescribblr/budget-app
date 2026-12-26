-- =====================================================
-- Migration 172: Bring over history from another budgeting app
-- =====================================================
-- Description: Adds past transactions, split purchases and tags from another
--              budgeting app in one guarded command per chunk. History never
--              changes an envelope or account balance. Old categories without an
--              envelope get an archived one, so nothing loses its category.
--              Sending the same rows again adds nothing, and a whole import can
--              be undone.
-- Date: 2026-12-25
-- =====================================================
BEGIN;
CREATE INDEX IF NOT EXISTS imported_transactions_history_source
  ON public.imported_transactions(account_id,source_identifier) WHERE source_identifier LIKE 'history:%';

-- p_rows: [{hash,date,description,type,amount,accountId?,cardId?,merchantGroupId?,tags:[name],
--   splits:[{amount, categoryId | archive | system:'income'|'transfer'}], original:{}}]
CREATE OR REPLACE FUNCTION public.import_budget_history(p_budget_id bigint,p_import_id uuid,p_app text,p_rows jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r jsonb; s jsonb; tag_name text; label text; source text; existing public.imported_transactions; imported_id bigint; txn bigint; category bigint; tag bigint; matched bigint;
  amount numeric; total numeric; added int:=0; already int:=0; joined int:=0; made text[]:='{}';
BEGIN
  PERFORM public.lock_budget_write(p_budget_id);
  IF p_import_id IS NULL OR coalesce(p_app,'') !~ '^[a-z]{2,20}$' OR jsonb_typeof(p_rows) IS DISTINCT FROM 'array' OR jsonb_array_length(p_rows) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'Send between 1 and 500 transactions at a time.' USING ERRCODE='22023'; END IF;
  source := 'history:'||p_app||':'||p_import_id;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_rows) e WHERE e->>'accountId' IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.accounts a WHERE a.id=(e->>'accountId')::bigint AND a.account_id=p_budget_id))
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_rows) e WHERE e->>'cardId' IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.credit_cards c WHERE c.id=(e->>'cardId')::bigint AND c.account_id=p_budget_id))
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_rows) e WHERE e->>'merchantGroupId' IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.merchant_groups g WHERE g.id=(e->>'merchantGroupId')::bigint AND g.account_id=p_budget_id))
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_rows) e, jsonb_array_elements(e->'splits') x WHERE x->>'categoryId' IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.categories c WHERE c.id=(x->>'categoryId')::bigint AND c.account_id=p_budget_id)) THEN
    RAISE EXCEPTION 'An account or envelope is no longer in this budget. Reload and try again.' USING ERRCODE='22023'; END IF;

  FOR r IN SELECT value FROM jsonb_array_elements(p_rows) LOOP
    amount := round((r->>'amount')::numeric,2);
    IF coalesce(r->>'hash','')='' OR (r->>'date') !~ '^\d{4}-\d{2}-\d{2}$' OR (r->>'date')::date IS NULL OR amount IS NULL OR amount<=0 OR amount>999999999 OR r->>'type' NOT IN ('income','expense') OR r->>'type' IS NULL OR trim(coalesce(r->>'description',''))=''
      OR jsonb_typeof(r->'splits') IS DISTINCT FROM 'array' OR jsonb_array_length(r->'splits') NOT BETWEEN 1 AND 60 THEN
      RAISE EXCEPTION 'A transaction is missing its date, description, amount or envelope.' USING ERRCODE='22023'; END IF;
    SELECT sum(round((x->>'amount')::numeric,2)) INTO total FROM jsonb_array_elements(r->'splits') x;
    IF total IS DISTINCT FROM amount OR EXISTS (SELECT 1 FROM jsonb_array_elements(r->'splits') x WHERE (x->>'amount')::numeric<=0) THEN
      RAISE EXCEPTION 'A split purchase does not add up to its total.' USING ERRCODE='22023'; END IF;

    SELECT * INTO existing FROM public.imported_transactions i WHERE i.account_id=p_budget_id AND i.hash=r->>'hash';
    IF FOUND AND EXISTS (SELECT 1 FROM public.imported_transaction_links l WHERE l.imported_transaction_id=existing.id) THEN already := already+1; CONTINUE; END IF;
    imported_id := existing.id;

    -- The same purchase may already be here from a bank import. Each one stands for one row only, so two real coffees both survive.
    SELECT t.id INTO matched FROM public.transactions t WHERE t.budget_account_id=p_budget_id AND t.date=r->>'date' AND t.total_amount=amount AND t.transaction_type=r->>'type'
      AND (t.account_id IS NOT DISTINCT FROM (r->>'accountId')::bigint AND t.credit_card_id IS NOT DISTINCT FROM (r->>'cardId')::bigint OR (r->>'accountId' IS NULL AND r->>'cardId' IS NULL) OR (t.account_id IS NULL AND t.credit_card_id IS NULL))
      AND NOT EXISTS (SELECT 1 FROM public.imported_transaction_links l JOIN public.imported_transactions i ON i.id=l.imported_transaction_id WHERE l.transaction_id=t.id AND i.source_identifier LIKE 'history:%')
      ORDER BY t.id LIMIT 1;
    IF imported_id IS NULL THEN
      INSERT INTO public.imported_transactions(user_id,account_id,import_date,source_type,source_identifier,transaction_date,merchant,description,amount,hash,metadata)
      VALUES(auth.uid(),p_budget_id,now(),'manual',source,r->>'date',left(r->>'description',200),left(r->>'description',500),amount,r->>'hash',
        jsonb_build_object('app',p_app,'created',matched IS NULL,'originalRow',coalesce(r->'original','{}'::jsonb))) RETURNING id INTO imported_id;
    ELSE UPDATE public.imported_transactions SET source_identifier=source,import_date=now(),metadata=jsonb_build_object('app',p_app,'created',matched IS NULL,'originalRow',coalesce(r->'original','{}'::jsonb)) WHERE id=imported_id;
    END IF;
    IF matched IS NOT NULL THEN
      INSERT INTO public.imported_transaction_links(imported_transaction_id,transaction_id) VALUES(imported_id,matched);
      joined := joined+1; CONTINUE;
    END IF;

    INSERT INTO public.transactions(user_id,budget_account_id,date,description,total_amount,transaction_type,is_historical,merchant_group_id,account_id,credit_card_id)
    VALUES(auth.uid(),p_budget_id,r->>'date',left(trim(r->>'description'),500),amount,r->>'type',true,(r->>'merchantGroupId')::integer,CASE WHEN r->>'cardId' IS NULL THEN (r->>'accountId')::bigint END,(r->>'cardId')::bigint) RETURNING id INTO txn;
    INSERT INTO public.imported_transaction_links(imported_transaction_id,transaction_id) VALUES(imported_id,txn);

    FOR s IN SELECT value FROM jsonb_array_elements(r->'splits') LOOP
      category := (s->>'categoryId')::bigint;
      IF category IS NULL AND s->>'system' IN ('income','transfer') THEN
        label := CASE s->>'system' WHEN 'income' THEN 'Paycheck' ELSE 'Transfers & card payments' END;
        SELECT c.id INTO category FROM public.categories c WHERE c.account_id=p_budget_id AND c.is_system AND lower(c.name)=lower(label) ORDER BY c.is_archived,c.id LIMIT 1;
        IF category IS NULL THEN
          INSERT INTO public.categories(user_id,account_id,name,monthly_amount,current_balance,sort_order,notes,is_system)
          VALUES(auth.uid(),p_budget_id,label,0,0,1000,'Used by the history you brought over. It never changes an envelope.',true) RETURNING id INTO category;
        END IF;
      ELSIF category IS NULL THEN
        label := left(trim(coalesce(s->>'archive','')),100);
        IF label='' THEN RAISE EXCEPTION 'A transaction is missing its envelope.' USING ERRCODE='22023'; END IF;
        SELECT c.id INTO category FROM public.categories c WHERE c.account_id=p_budget_id AND NOT c.is_system AND NOT coalesce(c.is_buffer,false) AND lower(c.name)=lower(label) ORDER BY c.is_archived DESC,c.id LIMIT 1;
        IF category IS NULL THEN
          INSERT INTO public.categories(user_id,account_id,name,monthly_amount,current_balance,sort_order,notes,is_system,is_archived,monthly_target)
          VALUES(auth.uid(),p_budget_id,label,0,0,2000,'Brought over with your history. Archived because your plan doesn’t use it.',false,true,0) RETURNING id INTO category;
          made := made||label;
        END IF;
      END IF;
      INSERT INTO public.transaction_splits(transaction_id,category_id,amount) VALUES(txn,category,round((s->>'amount')::numeric,2));
    END LOOP;

    FOR tag_name IN SELECT DISTINCT left(trim(value),60) FROM jsonb_array_elements_text(coalesce(r->'tags','[]'::jsonb)) WHERE trim(value)<>'' LIMIT 12 LOOP
      SELECT t.id INTO tag FROM public.tags t WHERE t.account_id=p_budget_id AND lower(t.name)=lower(tag_name) ORDER BY t.id LIMIT 1;
      IF tag IS NULL THEN INSERT INTO public.tags(user_id,account_id,name) VALUES(auth.uid(),p_budget_id,tag_name) RETURNING id INTO tag; END IF;
      INSERT INTO public.transaction_tags(transaction_id,tag_id) VALUES(txn,tag);
    END LOOP;
    added := added+1;
  END LOOP;
  RETURN jsonb_build_object('added',added,'already',already,'matched',joined,'archived',to_jsonb(made));
END $$;
REVOKE ALL ON FUNCTION public.import_budget_history(bigint,uuid,text,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.import_budget_history(bigint,uuid,text,jsonb) TO authenticated;

-- Removes what one import added. Anything someone has since made part of their live budget stays.
CREATE OR REPLACE FUNCTION public.undo_budget_history(p_budget_id bigint,p_import_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE rows bigint[]; envelopes bigint[]; removed int; kept int;
BEGIN
  PERFORM public.lock_budget_write(p_budget_id);
  SELECT coalesce(array_agg(DISTINCT t.id) FILTER (WHERE t.is_historical),'{}'),count(DISTINCT t.id) FILTER (WHERE NOT t.is_historical) INTO rows,kept
  FROM public.imported_transactions i JOIN public.imported_transaction_links l ON l.imported_transaction_id=i.id JOIN public.transactions t ON t.id=l.transaction_id AND t.budget_account_id=p_budget_id
  WHERE i.account_id=p_budget_id AND i.source_identifier LIKE 'history:%:'||p_import_id AND (i.metadata->>'created')::boolean;
  SELECT coalesce(array_agg(DISTINCT s.category_id),'{}') INTO envelopes FROM public.transaction_splits s WHERE s.transaction_id=ANY(rows);
  DELETE FROM public.transactions WHERE id=ANY(rows);
  GET DIAGNOSTICS removed = ROW_COUNT;
  DELETE FROM public.imported_transactions i WHERE i.account_id=p_budget_id AND i.source_identifier LIKE 'history:%:'||p_import_id
    AND (NOT coalesce((i.metadata->>'created')::boolean,false) OR NOT EXISTS (SELECT 1 FROM public.imported_transaction_links l WHERE l.imported_transaction_id=i.id));
  DELETE FROM public.categories c WHERE c.id=ANY(envelopes) AND c.account_id=p_budget_id AND c.is_archived AND NOT c.is_system AND c.current_balance=0
    AND c.notes LIKE 'Brought over with your history.%' AND NOT EXISTS (SELECT 1 FROM public.transaction_splits s WHERE s.category_id=c.id)
    AND NOT EXISTS (SELECT 1 FROM public.category_balance_audit a WHERE a.category_id=c.id);
  RETURN jsonb_build_object('removed',removed,'kept',kept);
END $$;
REVOKE ALL ON FUNCTION public.undo_budget_history(bigint,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.undo_budget_history(bigint,uuid) TO authenticated;

-- Earlier imports, so one can still be undone later. Row security decides who can see them.
-- import_date is text in supabase-schema.sql but timestamptz in 001_initial_schema.sql, so read it as a time either way.
CREATE OR REPLACE FUNCTION public.list_budget_history(p_budget_id bigint)
RETURNS TABLE(import_id text,app text,imported_at timestamptz,transactions bigint,first_date text,last_date text) LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
  SELECT split_part(i.source_identifier,':',3),split_part(i.source_identifier,':',2),max(i.import_date::timestamptz),count(*),min(i.transaction_date),max(i.transaction_date)
  FROM public.imported_transactions i
  WHERE i.account_id=p_budget_id AND i.source_identifier LIKE 'history:%' AND (i.metadata->>'created')::boolean
    AND EXISTS (SELECT 1 FROM public.imported_transaction_links l WHERE l.imported_transaction_id=i.id)
  GROUP BY i.source_identifier ORDER BY max(i.import_date::timestamptz) DESC LIMIT 20
$$;
REVOKE ALL ON FUNCTION public.list_budget_history(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_budget_history(bigint) TO authenticated;
COMMIT;
