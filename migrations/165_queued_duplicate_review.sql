BEGIN;
ALTER TABLE public.queued_imports ADD COLUMN duplicate_review_exclusions bigint[] NOT NULL DEFAULT '{}';

CREATE FUNCTION public.resolve_queued_duplicate(p_budget_id bigint,p_batch text,p_operation_id uuid,p_action text,
  p_queue bigint,p_queue_revision uuid,p_posted bigint,p_posted_revision uuid,p_patch jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 q public.queued_imports; t public.transactions; receipt public.budget_operations; cmd jsonb;
 result jsonb; imported_id bigint; existing_tags jsonb;
BEGIN
 PERFORM public.lock_budget_write(p_budget_id);
 IF p_operation_id IS NULL OR p_action IS NULL OR p_action NOT IN ('skip','merge','separate') THEN
   RAISE EXCEPTION 'Invalid duplicate decision.' USING ERRCODE='22023';
 END IF;
 cmd:=jsonb_build_object('kind','queued_duplicate','action',p_action,'batch',p_batch,'queue',p_queue,'posted',p_posted,
   'queueRevision',p_queue_revision,'postedRevision',p_posted_revision,'patch',p_patch);
 SELECT * INTO receipt FROM public.budget_operations WHERE account_id=p_budget_id AND operation_id=p_operation_id;
 IF FOUND THEN
   IF receipt.command IS DISTINCT FROM cmd OR receipt.user_id IS DISTINCT FROM auth.uid() THEN
     RAISE EXCEPTION 'Operation ID already used.' USING ERRCODE='22023'; END IF;
   RETURN receipt.result;
 END IF;
 SELECT * INTO q FROM public.queued_imports WHERE id=p_queue AND account_id=p_budget_id AND source_batch_id=p_batch FOR UPDATE;
 SELECT * INTO t FROM public.transactions WHERE id=p_posted AND budget_account_id=p_budget_id FOR UPDATE;
 IF t.id IS NULL OR q.id IS NULL OR q.status NOT IN ('pending','reviewing','approved') OR q.revision IS DISTINCT FROM p_queue_revision
    OR t.revision IS DISTINCT FROM p_posted_revision OR p_posted=ANY(q.duplicate_review_exclusions)
    OR num_nonnulls(t.account_id,t.credit_card_id)<>1 OR t.account_id IS DISTINCT FROM q.target_account_id
    OR t.credit_card_id IS DISTINCT FROM q.target_credit_card_id OR t.transaction_type IS DISTINCT FROM q.transaction_type
    OR t.total_amount IS DISTINCT FROM q.amount OR abs(t.date::date-q.transaction_date::date)>5 THEN
   RETURN jsonb_build_object('status','conflict');
 END IF;
 IF p_action='separate' THEN
   UPDATE public.queued_imports SET duplicate_review_exclusions=array_append(duplicate_review_exclusions,p_posted) WHERE id=q.id;
 ELSE
   -- Remember this source identity for future imports without posting another financial transaction.
   INSERT INTO public.imported_transactions(user_id,account_id,import_date,source_type,source_identifier,transaction_date,merchant,description,amount,hash,metadata)
     VALUES(auth.uid(),p_budget_id,now()::text,'CSV Import','Automatic Import - Batch '||p_batch,q.transaction_date,coalesce(q.merchant,q.description),q.description,q.amount,q.hash,
     jsonb_build_object('originalRow',q.original_data,'duplicateDecision',p_action))
     ON CONFLICT(account_id,hash) DO NOTHING RETURNING id INTO imported_id;
   IF imported_id IS NULL THEN
     SELECT id INTO STRICT imported_id FROM public.imported_transactions WHERE account_id=p_budget_id AND hash=q.hash;
     IF NOT EXISTS(SELECT 1 FROM public.imported_transaction_links WHERE imported_transaction_id=imported_id AND transaction_id=t.id)
       OR EXISTS(SELECT 1 FROM public.imported_transaction_links WHERE imported_transaction_id=imported_id AND transaction_id<>t.id) THEN
       RETURN jsonb_build_object('status','conflict'); END IF;
   ELSE
     INSERT INTO public.imported_transaction_links(imported_transaction_id,transaction_id) VALUES(imported_id,t.id);
   END IF;
   IF p_action='merge' THEN
     IF jsonb_typeof(p_patch) IS DISTINCT FROM 'object' OR NOT (p_patch ?& ARRAY['description','date','splits','is_historical'])
       OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_patch) k WHERE k<>ALL(ARRAY['description','date','splits','is_historical']))
       OR to_char((p_patch->>'date')::date,'YYYY-MM-DD') IS DISTINCT FROM p_patch->>'date' THEN
       RAISE EXCEPTION 'Invalid merged details.' USING ERRCODE='22023'; END IF;
     SELECT coalesce(jsonb_agg(DISTINCT tag_id),'[]') INTO existing_tags FROM (
       SELECT tag_id FROM public.transaction_tags WHERE transaction_id=t.id UNION ALL SELECT unnest(q.tag_ids)
     ) all_tags;
     result:=public.save_transaction_command(p_budget_id,t.id,t.revision,p_patch||jsonb_build_object('total_amount',t.total_amount,'tag_ids',existing_tags),false,null);
     IF result->>'status' IS DISTINCT FROM 'saved' THEN RAISE EXCEPTION 'Transaction changed during review.' USING ERRCODE='40001'; END IF;
   END IF;
   UPDATE public.queued_imports SET status=CASE WHEN p_action='skip' THEN 'rejected' ELSE 'imported' END,
     imported_transaction_id=t.id,imported_at=CASE WHEN p_action='merge' THEN now() ELSE NULL END,
     reviewed_at=now(),reviewed_by=auth.uid(),updated_at=now(),
     review_notes=concat_ws(E'\n',nullif(q.review_notes,''),CASE WHEN p_action='skip' THEN 'Skipped as duplicate of saved transaction ' ELSE 'Merged into saved transaction ' END||t.id::text) WHERE id=q.id;
 END IF;
 result:=jsonb_build_object('status','saved','action',p_action);
 INSERT INTO public.budget_operations(account_id,operation_id,user_id,command,result) VALUES(p_budget_id,p_operation_id,auth.uid(),cmd,result);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.resolve_queued_duplicate(bigint,text,uuid,text,bigint,uuid,bigint,uuid,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.resolve_queued_duplicate(bigint,text,uuid,text,bigint,uuid,bigint,uuid,jsonb) TO authenticated;
COMMIT;
