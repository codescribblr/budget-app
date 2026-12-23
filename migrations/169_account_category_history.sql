BEGIN;

-- Keep the original category_history available to older clients during rollout.
-- Rank before reading splits so a busy account cannot crowd a quieter one out
-- of the sample. A transaction in both samples is still one observation.
CREATE FUNCTION public.category_history_for_imports(p_budget_id bigint, p_targets jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb;
BEGIN
  PERFORM public.lock_budget_write(p_budget_id);
  IF jsonb_typeof(p_targets) IS DISTINCT FROM 'array' OR jsonb_array_length(p_targets) > 100 THEN
    RAISE EXCEPTION 'Choose up to 100 transactions.' USING ERRCODE = '22023';
  END IF;

  WITH targets AS (
    SELECT DISTINCT merchant_id, transaction_type, account_id, credit_card_id
    FROM jsonb_to_recordset(p_targets) AS r(
      merchant_id bigint, transaction_type text, account_id bigint, credit_card_id bigint
    )
  ), ranked AS (
    SELECT t.id, m.merchant_id, t.transaction_type, t.account_id, t.credit_card_id,
      row_number() OVER (
        PARTITION BY m.merchant_id, t.transaction_type ORDER BY t.date DESC, t.id DESC
      ) AS budget_rank,
      row_number() OVER (
        PARTITION BY m.merchant_id, t.transaction_type, t.account_id, t.credit_card_id
        ORDER BY t.date DESC, t.id DESC
      ) AS account_rank
    FROM public.transactions t
    LEFT JOIN public.merchant_groups mg ON mg.id = t.merchant_group_id AND mg.account_id = p_budget_id
    JOIN (SELECT DISTINCT merchant_id, transaction_type FROM targets) m
      ON m.merchant_id = coalesce(t.merchant_override_id, mg.global_merchant_id)
      AND m.transaction_type = t.transaction_type
    WHERE t.budget_account_id = p_budget_id
      AND t.date::date BETWEEN current_date - interval '1 year' AND current_date
  ), sample AS (
    SELECT r.id, r.merchant_id FROM ranked r
    WHERE r.budget_rank <= 100 OR (r.account_rank <= 100 AND EXISTS (
      SELECT 1 FROM targets a
      WHERE a.merchant_id = r.merchant_id AND a.transaction_type = r.transaction_type
        AND (a.account_id = r.account_id OR a.credit_card_id = r.credit_card_id)
    ))
  ), observations AS (
    SELECT m.merchant_id, t.id, t.date, t.description, t.total_amount AS amount,
      t.transaction_type, t.account_id, t.credit_card_id,
      coalesce(e.source IN ('reviewed', 'manual')
        AND e.signature = public.transaction_category_signature(t.id), false) AS confirmed,
      coalesce(e.session_id, 'legacy') AS session, coalesce(e.corrected, false) AS corrected,
      e.confirmed_at AS "confirmedAt",
      (SELECT coalesce(jsonb_agg(jsonb_build_object(
        'categoryId', s.category_id, 'categoryName', c.name, 'amount', s.amount
      ) ORDER BY s.id), '[]')
       FROM public.transaction_splits s
       JOIN public.categories c ON c.id = s.category_id AND c.account_id = p_budget_id
       WHERE s.transaction_id = t.id) AS splits
    FROM sample m
    JOIN public.transactions t ON t.id = m.id
    LEFT JOIN public.transaction_category_evidence e
      ON e.transaction_id = t.id AND e.account_id = p_budget_id
  )
  SELECT coalesce(jsonb_object_agg(merchant_id::text, history), '{}') INTO result
  FROM (
    SELECT o.merchant_id, jsonb_agg(to_jsonb(o) - 'merchant_id' ORDER BY o.date DESC, o.id DESC) AS history
    FROM observations o GROUP BY o.merchant_id
  ) grouped;
  RETURN result;
END $$;

REVOKE ALL ON FUNCTION public.category_history_for_imports(bigint,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.category_history_for_imports(bigint,jsonb) TO authenticated;
COMMIT;
