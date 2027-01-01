-- Needs migration 211. Makes its own login and budget, then rolls everything back:
--   psql -X -v ON_ERROR_STOP=1 -f scripts/test-loan-removal.sql
BEGIN;
DO $$
DECLARE owner uuid:=gen_random_uuid(); budget bigint; car public.non_cash_assets; l public.loans; other bigint; goal bigint; r jsonb; before_money numeric; first_revision uuid;
BEGIN
  INSERT INTO auth.users(id,email) VALUES(owner,owner||'@example.invalid');
  INSERT INTO public.budget_accounts(name,owner_id) VALUES('Rollback loan test',owner) RETURNING id INTO budget;
  INSERT INTO public.account_users(account_id,user_id,role,status) VALUES(budget,owner,'owner','active') ON CONFLICT DO NOTHING;
  PERFORM set_config('request.jwt.claim.sub',owner::text,true);
  SELECT public.budget_available_money(budget) INTO before_money;
  INSERT INTO public.non_cash_assets(account_id,name,asset_type,current_value) VALUES(budget,'Van','vehicle',21500) RETURNING * INTO car;
  INSERT INTO public.loans(user_id,account_id,name,balance,linked_non_cash_asset_id) VALUES(owner,budget,'Van loan',9000,car.id) RETURNING * INTO l;
  INSERT INTO public.loans(user_id,account_id,name,balance,linked_non_cash_asset_id) VALUES(owner,budget,'Tires',400,car.id) RETURNING id INTO other;
  INSERT INTO public.goals(user_id,account_id,name,target_amount,goal_type,purpose,linked_loan_id) VALUES(owner,budget,'Own the van',9000,'debt-paydown','debt',l.id) RETURNING id INTO goal;
  first_revision:=l.revision;

  BEGIN
    PERFORM public.save_guarded_record(budget,'loans',l.id,l.revision,'{}',true);
    RAISE EXCEPTION 'A loan used by a goal was removed';
  EXCEPTION WHEN invalid_parameter_value THEN
    IF SQLERRM NOT LIKE 'A goal still follows this loan.%' THEN RAISE; END IF;
  END;
  IF NOT EXISTS(SELECT 1 FROM public.goals WHERE id=goal) OR NOT EXISTS(SELECT 1 FROM public.loans WHERE id=l.id) THEN
    RAISE EXCEPTION 'A refused removal still deleted something'; END IF;

  r:=public.save_guarded_record(budget,'loans',l.id,l.revision,'{"balance":0}');
  IF r->>'status'<>'saved' OR NOT EXISTS(SELECT 1 FROM public.loan_balance_audit WHERE loan_id=l.id AND old_balance=9000 AND new_balance=0)
    OR NOT EXISTS(SELECT 1 FROM public.goals WHERE id=goal AND linked_loan_id=l.id) THEN
    RAISE EXCEPTION 'Paying off a loan lost its history or goal'; END IF;
  RAISE NOTICE 'PASS a goal blocks removal, paying off keeps the goal and history';

  SELECT * INTO l FROM public.loans WHERE id=l.id;
  DELETE FROM public.goals WHERE id=goal;
  IF public.save_guarded_record(budget,'loans',l.id,first_revision,'{}',true)->>'status'<>'conflict' THEN
    RAISE EXCEPTION 'A stale removal was accepted'; END IF;
  PERFORM set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
  BEGIN
    PERFORM public.save_guarded_record(budget,'loans',l.id,l.revision,'{}',true);
    RAISE EXCEPTION 'Somebody outside the budget removed a loan';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub',owner::text,true);
  r:=public.save_guarded_record(budget,'loans',l.id,l.revision,'{}',true);
  IF r->>'status'<>'saved' OR EXISTS(SELECT 1 FROM public.loans WHERE id=l.id) OR EXISTS(SELECT 1 FROM public.loan_balance_audit WHERE loan_id=l.id) THEN
    RAISE EXCEPTION 'The loan or its history was left behind'; END IF;
  IF (SELECT current_value FROM public.non_cash_assets WHERE id=car.id)<>21500
    OR NOT EXISTS(SELECT 1 FROM public.loans WHERE id=other AND balance=400 AND linked_non_cash_asset_id=car.id)
    OR public.budget_available_money(budget)<>before_money THEN
    RAISE EXCEPTION 'Removing a loan changed the vehicle, its other loan or spendable money'; END IF;
  RAISE NOTICE 'PASS stale and outside removals refused, linked vehicle and other loans kept, history cleaned up';

  r:=public.save_guarded_record(budget,'non_cash_assets',car.id,car.revision,'{"vin":"5YJSA1E27HF000337"}');
  IF r->'record'->>'vin' IS DISTINCT FROM '5YJSA1E27HF000337' THEN RAISE EXCEPTION 'The VIN was not saved'; END IF;
  SELECT * INTO car FROM public.non_cash_assets WHERE id=car.id;
  BEGIN
    PERFORM public.save_guarded_record(budget,'non_cash_assets',car.id,car.revision,'{"vin":"not a vin"}');
    RAISE EXCEPTION 'A malformed VIN was saved';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  r:=public.save_guarded_record(budget,'non_cash_assets',car.id,car.revision,'{"vin":null}');
  IF r->'record'->'vin'<>'null' THEN RAISE EXCEPTION 'The VIN was not cleared'; END IF;
  RAISE NOTICE 'PASS a VIN saves, clears and is checked';
END $$;
ROLLBACK;
