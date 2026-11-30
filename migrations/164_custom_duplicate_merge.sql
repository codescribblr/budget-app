BEGIN;
-- Resolve the original pair with its reviewed versions, then edit the survivor
-- under the same budget lock and transaction. Any invalid edit rolls back both.
CREATE FUNCTION public.merge_duplicate_pair(p_budget_id bigint,p_operation_id uuid,p_keep bigint,p_keep_revision uuid,
 p_other bigint,p_other_revision uuid,p_details jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  cmd jsonb; receipt public.budget_operations; result jsonb; patch jsonb;
  merchant public.transactions; survivor public.transactions;
BEGIN
  PERFORM public.lock_budget_write(p_budget_id);
  cmd:=jsonb_build_object('kind','custom_duplicate_merge','keep',p_keep,'other',p_other,
    'keepRevision',p_keep_revision,'otherRevision',p_other_revision,'details',p_details);
  SELECT * INTO receipt FROM public.budget_operations WHERE account_id=p_budget_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF receipt.command IS DISTINCT FROM cmd OR receipt.user_id IS DISTINCT FROM auth.uid() THEN
      RAISE EXCEPTION 'Operation ID already used.' USING ERRCODE='22023'; END IF;
    RETURN receipt.result;
  END IF;
  IF jsonb_typeof(p_details) IS DISTINCT FROM 'object' OR NOT (p_details ?& ARRAY['description','date','merchantEntry','splits','is_historical'])
    OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_details) k WHERE k<>ALL(ARRAY['description','date','merchantEntry','splits','is_historical']))
    OR (p_details->>'merchantEntry')::bigint NOT IN (p_keep,p_other) OR p_details->>'merchantEntry' IS NULL
    OR to_char((p_details->>'date')::date,'YYYY-MM-DD') IS DISTINCT FROM p_details->>'date' THEN
    RAISE EXCEPTION 'Invalid merge details.' USING ERRCODE='22023'; END IF;
  SELECT * INTO merchant FROM public.transactions WHERE budget_account_id=p_budget_id AND id=(p_details->>'merchantEntry')::bigint FOR UPDATE;
  result:=public.resolve_duplicate_pair(p_budget_id,p_operation_id,'remove',p_keep,p_keep_revision,p_other,p_other_revision);
  IF result->>'status'<>'saved' THEN RETURN result; END IF;
  SELECT * INTO STRICT survivor FROM public.transactions WHERE id=p_keep AND budget_account_id=p_budget_id FOR UPDATE;
  patch:=(p_details-'merchantEntry')||jsonb_build_object('merchant_group_id',merchant.merchant_group_id,
    'merchant_override_id',merchant.merchant_override_id,'total_amount',survivor.total_amount);
  result:=public.save_transaction_command(p_budget_id,p_keep,survivor.revision,patch,false,null);
  IF result->>'status'<>'saved' THEN RAISE EXCEPTION 'Changed during merge.' USING ERRCODE='40001'; END IF;
  result:=jsonb_build_object('status','saved');
  UPDATE public.budget_operations SET command=cmd
    WHERE account_id=p_budget_id AND operation_id=p_operation_id;
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.merge_duplicate_pair(bigint,uuid,bigint,uuid,bigint,uuid,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.merge_duplicate_pair(bigint,uuid,bigint,uuid,bigint,uuid,jsonb) TO authenticated;
COMMIT;
