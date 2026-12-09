BEGIN;

CREATE OR REPLACE FUNCTION public.merge_waiting_automatic_imports(p_budget_id bigint)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  destination record;
  keeper text;
  tasks jsonb;
  combined_csv jsonb;
  merged integer := 0;
BEGIN
  IF current_user IN ('service_role','postgres','supabase_admin') THEN
    PERFORM 1 FROM public.budget_accounts WHERE id = p_budget_id FOR NO KEY UPDATE;
  ELSE
    PERFORM public.lock_budget_write(p_budget_id);
  END IF;

  FOR destination IN
    WITH open_ids AS (
      SELECT DISTINCT q.source_batch_id
      FROM public.queued_imports q JOIN public.automatic_import_setups s ON s.id = q.import_setup_id
      WHERE q.account_id = p_budget_id AND q.status = 'pending' AND q.source_batch_id IS NOT NULL
        AND public.is_automatic_import_row(s.source_type,coalesce(q.automatic_import_origin_batch,q.source_batch_id),q.original_data,q.hash)
    ), locked_rows AS MATERIALIZED (
      -- Include closed siblings. One reviewed row disqualifies the entire batch.
      SELECT q.id, q.source_batch_id, q.automatic_import_origin_batch, q.original_data, q.hash, q.status,
        q.reviewed_at, q.reviewed_by, q.review_notes, q.imported_at, q.imported_transaction_id,
        q.category_review, q.category_suggestion, q.duplicate_review_exclusions, q.suggested_category_id,
        q.processing_tasks, q.target_account_id, q.target_credit_card_id, q.csv_data IS NOT NULL AS has_file,
        s.source_type FROM open_ids b
      JOIN public.queued_imports q ON q.account_id = p_budget_id AND q.source_batch_id = b.source_batch_id
      LEFT JOIN public.automatic_import_setups s ON s.id = q.import_setup_id AND s.account_id = q.account_id
      ORDER BY q.id FOR UPDATE OF q
    ), eligible AS (
      SELECT source_batch_id, min(target_account_id) AS bank, min(target_credit_card_id) AS card
      FROM locked_rows
      GROUP BY source_batch_id
      HAVING bool_and(
        public.is_automatic_import_row(source_type,coalesce(automatic_import_origin_batch,source_batch_id),original_data,hash)
        AND status = 'pending' AND reviewed_at IS NULL AND reviewed_by IS NULL AND review_notes IS NULL
        AND imported_at IS NULL AND imported_transaction_id IS NULL
        AND category_review IS NULL AND category_suggestion IS NULL AND cardinality(duplicate_review_exclusions) = 0
        AND suggested_category_id IS NULL AND coalesce(original_data->>'isDuplicate','false') <> 'true'
        AND coalesce(original_data->>'duplicateType','') = ''
        -- Connected feeds acquire a CSV block when the user re-maps them.
        -- The bank-check helper supplies its CSV and account default on arrival.
        AND (source_type = 'manual' OR (NOT has_file AND NOT (
          coalesce(processing_tasks,'{}') @> '{"import_defaults_assignment":true}')))

        -- Mapping and default-account flags can already be set by the producer.
        AND (coalesce(processing_tasks,'{}') - ARRAY['csv_mapping','import_defaults_assignment',
            'duplicate_detection','categorization','ai_categorization']) = '{}'
        AND NOT (coalesce(processing_tasks,'{}') @> '{"duplicate_detection":true}'
              OR coalesce(processing_tasks,'{}') @> '{"categorization":true}'
              OR coalesce(processing_tasks,'{}') @> '{"ai_categorization":true}')
        AND num_nonnulls(target_account_id,target_credit_card_id) = 1
      ) AND count(DISTINCT (target_account_id,target_credit_card_id)) = 1
    )
    SELECT array_agg(q.id) AS members, min(q.id) AS header, count(DISTINCT e.source_batch_id) AS batches
    FROM eligible e JOIN locked_rows q USING (source_batch_id)
    WHERE NOT EXISTS (SELECT FROM public.imported_transactions t WHERE t.account_id = p_budget_id
      AND t.metadata->>'batchId' = e.source_batch_id AND t.metadata @> '{"deletedFromQueue":true}')
    GROUP BY e.bank,e.card HAVING count(DISTINCT e.source_batch_id) > 1
  LOOP
    -- Only move rows examined under lock, even if an older producer appends
    -- another attachment using the same source ID while this task runs.
    SELECT source_batch_id INTO keeper FROM public.queued_imports WHERE id = destination.header;

    -- A check still needed by any fetch is also needed by the combined batch.
    SELECT coalesce(q.processing_tasks,'{}') || coalesce((
      SELECT jsonb_object_agg(flag.key,false)
      FROM public.queued_imports member CROSS JOIN LATERAL jsonb_each(member.processing_tasks) flag
      WHERE member.account_id = p_budget_id AND member.id = ANY(destination.members)
        AND flag.value = 'false'::jsonb
    ),'{}') INTO tasks FROM public.queued_imports q WHERE q.id = destination.header;

    -- Duplicate and category checks cover the complete set of rows in a job.
    -- A merge changes that set, including for older jobs without checkpoints.
    tasks := tasks || '{"duplicate_detection":false,"categorization":false}'::jsonb;

    -- Bank downloads all use the same four-column export. Keep the full file
    -- available for re-mapping with exactly one header, even after several merges.
    combined_csv := NULL;
    IF NOT EXISTS (SELECT FROM public.queued_imports q JOIN public.automatic_import_setups s ON s.id=q.import_setup_id
      WHERE q.account_id=p_budget_id AND q.id = ANY(destination.members) AND s.source_type <> 'manual') THEN
      SELECT jsonb_build_array('["Date","Description","Signed amount","Bank reference"]'::jsonb)
        || jsonb_agg(line.value ORDER BY q.id,line.n) INTO combined_csv
      FROM public.queued_imports q CROSS JOIN LATERAL jsonb_array_elements(q.csv_data) WITH ORDINALITY line(value,n)
      WHERE q.account_id=p_budget_id AND q.id = ANY(destination.members) AND line.n>1;
    END IF;

    UPDATE public.queued_imports q SET
      automatic_import_origin_batch = coalesce(q.automatic_import_origin_batch,q.source_batch_id),
      source_batch_id = keeper,
      processing_tasks = CASE WHEN q.id = destination.header THEN tasks ELSE q.processing_tasks END,
      csv_file_name = CASE WHEN combined_csv IS NULL THEN q.csv_file_name WHEN q.id = destination.header THEN 'Bank activity.csv' END,
      csv_data = CASE WHEN combined_csv IS NULL THEN q.csv_data WHEN q.id = destination.header THEN combined_csv END
    WHERE q.account_id = p_budget_id AND q.id = ANY(destination.members)
      AND (q.source_batch_id <> keeper OR q.id = destination.header);
    merged := merged + destination.batches - 1;
  END LOOP;
  RETURN merged;
END $$;

COMMIT;
