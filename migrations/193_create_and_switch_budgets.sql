-- =====================================================
-- Migration: 193_create_and_switch_budgets.sql
-- Description: One login can own several budgets. Adds a color for each budget, one name
--              per owner, a default budget for each person, and the only two ways a budget
--              comes into being: create_budget, up to the plan's limit, and restore_budget.
-- =====================================================
BEGIN;

ALTER TABLE public.budget_accounts ADD COLUMN color text NOT NULL DEFAULT 'green'
  CONSTRAINT budget_accounts_color_check CHECK (color IN ('green','blue','purple','orange','teal','pink','red','gray'));

ALTER TABLE public.user_profiles ADD COLUMN default_budget_id bigint REFERENCES public.budget_accounts(id) ON DELETE SET NULL;

-- "Rentals", or "Rentals 2" when this person already has a Rentals.
CREATE FUNCTION public.free_budget_name(p_owner uuid, p_name text) RETURNS text
LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  wanted text := btrim(p_name);
  answer text := btrim(p_name);
  n int := 1;
BEGIN
  WHILE EXISTS (SELECT 1 FROM public.budget_accounts WHERE owner_id = p_owner AND deleted_at IS NULL AND lower(btrim(name)) = lower(answer)) LOOP
    n := n + 1;
    answer := wanted || ' ' || n;
  END LOOP;
  RETURN answer;
END $$;

DO $$
DECLARE b record;
BEGIN
  FOR b IN
    SELECT id, owner_id, name FROM (
      SELECT *, row_number() OVER (PARTITION BY owner_id, lower(btrim(name)) ORDER BY id) AS n FROM public.budget_accounts WHERE deleted_at IS NULL
    ) named WHERE n > 1 ORDER BY id
  LOOP
    UPDATE public.budget_accounts SET name = public.free_budget_name(b.owner_id, b.name) WHERE id = b.id;
  END LOOP;
END $$;

CREATE UNIQUE INDEX budget_accounts_owner_name_key ON public.budget_accounts (owner_id, lower(btrim(name))) WHERE deleted_at IS NULL;

CREATE FUNCTION public.budget_limit(p_owner uuid) RETURNS int
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM public.user_subscriptions WHERE user_id = p_owner AND tier = 'premium' AND status IN ('active','trialing')
  ) THEN 5 ELSE 1 END
$$;

-- Waits for anything else adding a budget for this person, then counts the ones they own.
CREATE FUNCTION public.count_owned_budgets(p_owner uuid) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('budgets:' || p_owner, 0));
  RETURN (SELECT count(*) FROM public.budget_accounts WHERE owner_id = p_owner AND deleted_at IS NULL);
END $$;

-- Tools, merchant names, tags, tag rules and CSV layouts. Anything that points at an envelope or
-- an account stays behind, because the new budget doesn't have it.
CREATE FUNCTION public.copy_budget_settings(p_from bigint, p_to bigint, p_owner uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.user_feature_flags(account_id, user_id, feature_name, enabled, enabled_at, disabled_at, requires_premium)
  SELECT p_to, p_owner, feature_name, enabled, CASE WHEN enabled THEN now() END, CASE WHEN NOT enabled THEN now() END, requires_premium
  FROM public.user_feature_flags WHERE account_id = p_from;

  -- People who share a budget can each have added the same merchant. The copy has one owner, so it keeps one.
  INSERT INTO public.merchant_groups(account_id, user_id, display_name, global_merchant_id)
  SELECT DISTINCT ON (display_name) p_to, p_owner, display_name, global_merchant_id
  FROM public.merchant_groups WHERE account_id = p_from ORDER BY display_name, id;

  INSERT INTO public.merchant_mappings(account_id, user_id, merchant_group_id, pattern, normalized_pattern, is_automatic, confidence_score)
  SELECT DISTINCT ON (m.pattern) p_to, p_owner, copied.id, m.pattern, m.normalized_pattern, m.is_automatic, m.confidence_score
  FROM public.merchant_mappings m
  JOIN public.merchant_groups original ON original.id = m.merchant_group_id
  JOIN public.merchant_groups copied ON copied.account_id = p_to AND copied.display_name = original.display_name
  WHERE m.account_id = p_from ORDER BY m.pattern, m.updated_at DESC NULLS LAST, m.id DESC;

  INSERT INTO public.tags(account_id, user_id, name, color, description)
  SELECT p_to, p_owner, name, color, description FROM public.tags WHERE account_id = p_from;

  INSERT INTO public.tag_rules(account_id, user_id, tag_id, rule_type, rule_value, priority, is_active)
  SELECT p_to, p_owner, copied.id, r.rule_type, r.rule_value, r.priority, r.is_active
  FROM public.tag_rules r
  JOIN public.tags original ON original.id = r.tag_id
  JOIN public.tags copied ON copied.account_id = p_to AND lower(copied.name) = lower(original.name)
  WHERE r.account_id = p_from AND r.rule_type <> 'category';

  INSERT INTO public.csv_import_templates(account_id, user_id, template_name, fingerprint, column_count, date_column, amount_column,
    description_column, debit_column, credit_column, date_format, has_headers, skip_rows, transaction_type_column, amount_sign_convention, status_column)
  SELECT DISTINCT ON (fingerprint) p_to, p_owner, template_name, fingerprint, column_count, date_column, amount_column,
    description_column, debit_column, credit_column, date_format, has_headers, skip_rows, transaction_type_column, amount_sign_convention, status_column
  FROM public.csv_import_templates WHERE account_id = p_from ORDER BY fingerprint, last_used DESC NULLS LAST, id DESC;
END $$;

-- Answers {"id": 7}, or {"problem": "limit" | "name" | "copy"} with nothing changed.
CREATE FUNCTION public.create_budget(p_owner uuid, p_name text, p_color text DEFAULT 'green', p_copy_from bigint DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE made bigint;
BEGIN
  IF public.count_owned_budgets(p_owner) >= public.budget_limit(p_owner) THEN RETURN '{"problem":"limit"}'; END IF;
  IF public.free_budget_name(p_owner, p_name) <> btrim(p_name) THEN RETURN '{"problem":"name"}'; END IF;
  IF p_copy_from IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.budget_accounts WHERE id = p_copy_from AND owner_id = p_owner AND deleted_at IS NULL)
    THEN RETURN '{"problem":"copy"}'; END IF;
  INSERT INTO public.budget_accounts(owner_id, name, color) VALUES (p_owner, btrim(p_name), p_color) RETURNING id INTO made;
  INSERT INTO public.account_users(account_id, user_id, role, status, accepted_at) VALUES (made, p_owner, 'owner', 'active', now());
  IF p_copy_from IS NOT NULL THEN PERFORM public.copy_budget_settings(p_copy_from, made, p_owner); END IF;
  RETURN jsonb_build_object('id', made);
END $$;

-- Brings back a budget deleted in the last 30 days, for its owner only. What stop_budget ended stays ended.
-- It was theirs already, so the plan doesn't matter: somebody whose Premium ended gets it back too. Five is the most anyone owns.
-- Answers {"id": 7, "name": "Rentals"}, or {"problem": "gone" | "full"} with nothing changed.
CREATE FUNCTION public.restore_budget(p_owner uuid, p_budget bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  owned int := public.count_owned_budgets(p_owner);
  back text;
BEGIN
  SELECT name INTO back FROM public.budget_accounts
  WHERE id = p_budget AND owner_id = p_owner AND deleted_at > now() - interval '30 days' FOR UPDATE;
  IF NOT FOUND THEN RETURN '{"problem":"gone"}'; END IF;
  IF owned >= 5 THEN RETURN '{"problem":"full"}'; END IF;
  back := public.free_budget_name(p_owner, back);
  UPDATE public.budget_accounts SET deleted_at = NULL, name = back, updated_at = now() WHERE id = p_budget;
  -- The people it was shared with are invited again, or not.
  DELETE FROM public.account_users WHERE account_id = p_budget AND user_id <> p_owner;
  INSERT INTO public.account_users(account_id, user_id, role, status, accepted_at) VALUES (p_budget, p_owner, 'owner', 'active', now())
  ON CONFLICT (account_id, user_id) DO UPDATE SET role = 'owner', status = 'active';
  RETURN jsonb_build_object('id', p_budget, 'name', back);
END $$;

REVOKE ALL ON FUNCTION public.free_budget_name(uuid, text), public.budget_limit(uuid), public.count_owned_budgets(uuid),
  public.copy_budget_settings(bigint, bigint, uuid), public.create_budget(uuid, text, text, bigint), public.restore_budget(uuid, bigint)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.budget_limit(uuid), public.create_budget(uuid, text, text, bigint), public.restore_budget(uuid, bigint) TO service_role;

COMMIT;
