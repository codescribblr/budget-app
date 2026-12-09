-- Included by test-plaid-sync.sql in its disposable database.
BEGIN;
DO $$
DECLARE
  item plaid_items;
  mappings jsonb := '[{"remote":"bank","kind":"checking","target":12},{"remote":"card","kind":"credit_card","target":12}]';
  delta jsonb;
  day integer;
  checking text;
  card text;
  manual bigint;
  setup bigint;
  before_count bigint;
BEGIN
  INSERT INTO credit_cards VALUES (12,1,0,100,100,'2000-01-01');
  INSERT INTO plaid_items(account_id,item_id,access_secret,client_user_id,institution,institution_id,mappings)
    VALUES(1,'merge-test','sealed','merge-client','Bank','merge-ins',mappings) RETURNING * INTO item;
  FOR day IN 1..2 LOOP
    SELECT jsonb_agg(jsonb_build_object('remote',feed,'removed','[]'::jsonb,'posted',(
      SELECT jsonb_agg(jsonb_build_object('hash','plaid:'||feed||day||n,'day','2026-12-0'||day,
        'description','Example','merchant','Example','amount',1))
      FROM generate_series(1,CASE WHEN feed='bank' THEN 4-day ELSE day END) n)))
    INTO delta FROM unnest(ARRAY['bank','card']) feed;
    ASSERT apply_plaid_sync(item.id,item.revision,delta,mappings,('2026-12-0'||day)::date,'connected',null,'https://example.test');
    SELECT * INTO item FROM plaid_items WHERE id=item.id;
  END LOOP;
  SELECT id INTO setup FROM automatic_import_setups WHERE source_identifier=item.id::text;
  SELECT min(source_batch_id) INTO checking FROM queued_imports WHERE hash='plaid:bank11';
  SELECT min(source_batch_id) INTO card FROM queued_imports WHERE hash='plaid:card11';
  ASSERT checking <> card;
  ASSERT (SELECT count(*)=5 AND bool_and(target_account_id=12) FROM queued_imports WHERE source_batch_id=checking);
  ASSERT (SELECT count(*)=3 AND bool_and(target_credit_card_id=12) FROM queued_imports WHERE source_batch_id=card);
  ASSERT merge_waiting_automatic_imports(1)=0;

  -- Even when incoming Plaid rows had no checkpoint metadata, a merge
  -- explicitly schedules both checks on the retained job.
  ASSERT (SELECT processing_tasks @> '{"duplicate_detection":false,"categorization":false}'
    FROM queued_imports WHERE source_batch_id=checking ORDER BY id LIMIT 1) IS TRUE;

  -- Completed checks only describe the original credit-card transactions.
  UPDATE queued_imports SET processing_tasks='{"duplicate_detection":true,"categorization":true}'
    WHERE id=(SELECT min(id) FROM queued_imports WHERE source_batch_id=card);
  INSERT INTO queued_imports(account_id,import_setup_id,source_batch_id,hash,target_credit_card_id,status)
    VALUES (1,setup,'later-card-1','card-later-1',12,'pending'),(1,setup,'later-card-2','card-later-2',12,'pending');
  ASSERT merge_waiting_automatic_imports(1)=1;
  ASSERT (SELECT count(*)=3 FROM queued_imports WHERE source_batch_id=card);
  ASSERT (SELECT processing_tasks @> '{"duplicate_detection":true,"categorization":true}'
    FROM queued_imports WHERE source_batch_id=card ORDER BY id LIMIT 1) IS TRUE;
  ASSERT (SELECT count(*)=2 FROM queued_imports WHERE source_batch_id='later-card-1');
  ASSERT (SELECT processing_tasks @> '{"duplicate_detection":false,"categorization":false}'
    FROM queued_imports WHERE source_batch_id='later-card-1' ORDER BY id LIMIT 1) IS TRUE;

  PERFORM start_automatic_import_review(1,checking);
  ASSERT (SELECT bool_and(status='reviewing' AND reviewed_at IS NOT NULL) FROM queued_imports WHERE source_batch_id=checking);
  delta := '[{"remote":"bank","posted":[{"hash":"plaid:later","day":"2026-12-02","description":"Later","merchant":"Later","amount":9}],"removed":[]}]';
  ASSERT apply_plaid_sync(item.id,item.revision,delta,mappings,'2026-12-02','connected',null,'https://example.test');
  ASSERT (SELECT source_batch_id<>checking AND status='pending' FROM queued_imports WHERE hash='plaid:later');
  ASSERT (SELECT count(*)=5 FROM queued_imports WHERE source_batch_id=checking);

  -- A pending sibling in a partially reviewed or processed batch stays in place.
  INSERT INTO queued_imports(account_id,import_setup_id,source_batch_id,hash,target_credit_card_id,status,processing_tasks)
    VALUES (1,setup,'partial','partial-1',12,'pending','{}'),(1,setup,'partial','partial-2',12,'imported','{}'),
           (1,setup,'checks','checked',12,'pending','{"duplicate_detection":true}'),
           (1,setup,'started','started',12,'pending','{"recheck_id":"saved"}'),
           (1,setup,'unmapped','unmapped',null,'pending','{}'),
           (1,setup,'mixed','mixed-1',12,'pending','{}'),(1,setup,'mixed','mixed-2',13,'pending','{}');
  INSERT INTO queued_imports(account_id,import_setup_id,source_batch_id,hash,target_credit_card_id,status)
    VALUES (1,setup,'part-deleted','last-after-delete',12,'pending');
  INSERT INTO imported_transactions(account_id,metadata) VALUES(1,'{"deletedFromQueue":true,"batchId":"part-deleted"}');
  INSERT INTO automatic_import_setups(account_id,source_type,source_identifier) VALUES (1,'manual','manual-1') RETURNING id INTO manual;
  INSERT INTO queued_imports(account_id,import_setup_id,source_batch_id,hash,target_credit_card_id,status)
    VALUES (1,manual,'manual-first','upload-1',12,'pending'),(1,manual,'manual-second','upload-2',12,'pending');
  ASSERT merge_waiting_automatic_imports(1)=0;
  PERFORM start_automatic_import_review(1,'manual-first');
  ASSERT (SELECT status='pending' FROM queued_imports WHERE hash='upload-1');

  -- The separate bank-check importer uses a manual setup but marks each downloaded row.
  FOR day IN 1..3 LOOP
    INSERT INTO queued_imports(account_id,import_setup_id,source_batch_id,hash,target_account_id,status,original_data,csv_data,processing_tasks)
      VALUES(1,manual,'bank-activity-test-'||day,'download'||day,99,'pending',
        jsonb_build_object('bank_activity_source','Example Bank','Bank reference','download'||day),
        jsonb_build_array('["Date","Description","Signed amount","Bank reference"]'::jsonb,jsonb_build_array('2026-12-01','Example','1','download'||day)),
        '{"csv_mapping":true,"duplicate_detection":false,"categorization":false,"import_defaults_assignment":true}');
    PERFORM merge_waiting_automatic_imports(1);
  END LOOP;
  ASSERT (SELECT count(*)=3 AND count(csv_data)=1 AND max(jsonb_array_length(csv_data))=4 FROM queued_imports WHERE source_batch_id='bank-activity-test-1');
  INSERT INTO queued_imports(account_id,import_setup_id,source_batch_id,hash,target_account_id,status)
    VALUES(1,setup,'cross-source','cross-source-tx',99,'pending');
  INSERT INTO automatic_import_setups(account_id,source_type,source_identifier) VALUES(2,'email','another-budget') RETURNING id INTO setup;
  INSERT INTO queued_imports(account_id,import_setup_id,source_batch_id,hash,target_account_id,status)
    VALUES(2,setup,'cross-source','another-budget',99,'pending');
  SELECT count(*) INTO before_count FROM queued_imports;
  ASSERT merge_waiting_automatic_imports(1)=1;
  ASSERT (SELECT count(*)=4 FROM queued_imports WHERE account_id=1 AND source_batch_id='bank-activity-test-1');
  ASSERT (SELECT source_batch_id='cross-source' FROM queued_imports WHERE account_id=2);
  ASSERT (SELECT count(*)=before_count FROM queued_imports);
  -- Preserve both rows with matching hashes from different feeds, and still
  -- reject a replay of the original fetch after it has been merged.
  INSERT INTO queued_imports(account_id,import_setup_id,source_batch_id,hash,target_account_id,status)
    VALUES (2,setup,'same-hash-next','another-budget',99,'pending');
  ASSERT merge_waiting_automatic_imports(2)=1;
  ASSERT (SELECT count(*)=2 FROM queued_imports WHERE account_id=2 AND source_batch_id='cross-source' AND hash='another-budget');
  BEGIN
    INSERT INTO queued_imports(account_id,import_setup_id,source_batch_id,hash,target_account_id,status)
      VALUES (2,setup,'same-hash-next','another-budget',99,'pending');
    RAISE EXCEPTION 'Original fetch accepted a duplicate after merging';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  ASSERT NOT has_function_privilege('anon','merge_waiting_automatic_imports(bigint)','EXECUTE');
END $$;
ROLLBACK;
