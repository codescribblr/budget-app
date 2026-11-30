BEGIN;

CREATE FUNCTION public.resolve_duplicate_pair(p_budget_id bigint, p_operation_id uuid, p_action text,
  p_keep bigint, p_keep_revision uuid, p_other bigint, p_other_revision uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  keep_tx public.transactions;
  other_tx public.transactions;
  prior public.budget_operations;
  command jsonb;
  outcome jsonb;
  pair bigint[] := ARRAY[least(p_keep,p_other),greatest(p_keep,p_other)];
BEGIN
  PERFORM public.lock_budget_write(p_budget_id);
  IF p_keep=p_other OR p_operation_id IS NULL OR p_action IS NULL OR p_action NOT IN ('both','remove') THEN
    RAISE EXCEPTION 'Invalid review decision.' USING ERRCODE='22023';
  END IF;
  command := jsonb_build_object('kind','duplicate_review','action',p_action,'keep',p_keep,
    'other',p_other,'keepRevision',p_keep_revision,'otherRevision',p_other_revision);
  SELECT * INTO prior FROM public.budget_operations WHERE account_id=p_budget_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF prior.user_id<>auth.uid() OR prior.command<>command THEN
      RAISE EXCEPTION 'Operation ID already used.' USING ERRCODE='22023';
    END IF;
    RETURN prior.result;
  END IF;
  SELECT * INTO keep_tx FROM public.transactions WHERE budget_account_id=p_budget_id AND id=p_keep FOR UPDATE;
  SELECT * INTO other_tx FROM public.transactions WHERE budget_account_id=p_budget_id AND id=p_other FOR UPDATE;
  IF keep_tx.id IS NULL OR other_tx.id IS NULL OR keep_tx.revision IS DISTINCT FROM p_keep_revision
    OR other_tx.revision IS DISTINCT FROM p_other_revision OR EXISTS (
      SELECT 1 FROM public.duplicate_group_reviews WHERE budget_account_id=p_budget_id AND transaction_ids @> pair
    ) THEN RETURN jsonb_build_object('status','conflict'); END IF;
  IF num_nonnulls(keep_tx.account_id,keep_tx.credit_card_id)<>1
    OR keep_tx.account_id IS DISTINCT FROM other_tx.account_id OR keep_tx.credit_card_id IS DISTINCT FROM other_tx.credit_card_id
    OR keep_tx.transaction_type IS DISTINCT FROM other_tx.transaction_type OR keep_tx.total_amount IS DISTINCT FROM other_tx.total_amount
    OR abs(keep_tx.date::date-other_tx.date::date)>5 THEN
    RAISE EXCEPTION 'These entries do not match.' USING ERRCODE='22023';
  END IF;
  IF p_action='both' THEN
    INSERT INTO public.duplicate_group_reviews(budget_account_id,transaction_ids,group_fingerprint,reviewed_by)
    VALUES(p_budget_id,pair,array_to_string(pair,','),auth.uid());
  ELSE
    -- Preserve future import deduplication, queue history and recurring matches.
    UPDATE public.imported_transaction_links l SET transaction_id=p_keep
      WHERE l.transaction_id=p_other AND NOT EXISTS (SELECT 1 FROM public.imported_transaction_links k
        WHERE k.transaction_id=p_keep AND k.imported_transaction_id=l.imported_transaction_id);
    UPDATE public.queued_imports SET imported_transaction_id=p_keep
      WHERE account_id=p_budget_id AND imported_transaction_id=p_other;
    UPDATE public.recurring_transaction_matches m SET transaction_id=p_keep
      WHERE m.transaction_id=p_other AND NOT EXISTS (SELECT 1 FROM public.recurring_transaction_matches k
        WHERE k.transaction_id=p_keep AND k.recurring_transaction_id=m.recurring_transaction_id);
    INSERT INTO public.transaction_tags(transaction_id,tag_id)
      SELECT p_keep,tag_id FROM public.transaction_tags WHERE transaction_id=p_other
      ON CONFLICT(transaction_id,tag_id) DO NOTHING;
    outcome := public.save_transaction_command(p_budget_id,p_other,p_other_revision,'{}',true,null);
    IF outcome->>'status' IS DISTINCT FROM 'saved' THEN
      RAISE EXCEPTION 'Entries changed during review.' USING ERRCODE='40001';
    END IF;
  END IF;
  outcome := jsonb_build_object('status','saved');
  INSERT INTO public.budget_operations(account_id,operation_id,user_id,command,result)
    VALUES(p_budget_id,p_operation_id,auth.uid(),command,outcome);
  RETURN outcome;
END $$;
REVOKE ALL ON FUNCTION public.resolve_duplicate_pair(bigint,uuid,text,bigint,uuid,bigint,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.resolve_duplicate_pair(bigint,uuid,text,bigint,uuid,bigint,uuid) TO authenticated;
COMMIT;
