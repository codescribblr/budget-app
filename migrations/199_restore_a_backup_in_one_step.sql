-- =====================================================
-- Migration 199: Restore a backup in one step
-- =====================================================
-- Description: The app used to restore a backup by deleting everything and then
--              adding it back, one request at a time. When one of them failed, the
--              budget was left empty, or with some things in it twice.
--
--              restore_backup does all of it in one step. If anything goes wrong,
--              nothing changes. The server sends the backup's records first, in
--              parts, because a big budget doesn't fit in one request.
--
--              A record that's still here is changed back and keeps its id, so a
--              link, an address for emailed statements or the undo of a move still
--              works after a restore. Only what isn't in the backup is removed.
--
--              When somebody picks only some kinds of records, those are put back
--              and nothing else changes. What was added since the backup stays.
--
--              Only the server can call this. It passes who is asking, and the
--              restore checks that they can edit the budget.
-- =====================================================
BEGIN;
SET LOCAL lock_timeout = '5s';

-- What the server is about to restore. It's empty again as soon as that's done.
CREATE TABLE public.restore_parts (
  restore_id uuid NOT NULL,
  budget_account_id bigint NOT NULL REFERENCES public.budget_accounts(id) ON DELETE CASCADE,
  kind text NOT NULL,
  part integer NOT NULL,
  rows jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (restore_id, kind, part)
);
CREATE INDEX restore_parts_budget ON public.restore_parts(budget_account_id);
ALTER TABLE public.restore_parts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.restore_parts FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.restore_parts TO service_role;

-- Removing a purchase looks for what points at it, and there was no quick way to find these.
CREATE INDEX queued_imports_transaction ON public.queued_imports(imported_transaction_id) WHERE imported_transaction_id IS NOT NULL;
CREATE INDEX account_balance_audit_transaction ON public.account_balance_audit(transaction_id) WHERE transaction_id IS NOT NULL;
CREATE INDEX credit_card_balance_audit_transaction ON public.credit_card_balance_audit(transaction_id) WHERE transaction_id IS NOT NULL;
CREATE INDEX loan_balance_audit_transaction ON public.loan_balance_audit(transaction_id) WHERE transaction_id IS NOT NULL;
CREATE INDEX merchant_recommendations_transaction ON public.merchant_recommendations(transaction_id) WHERE transaction_id IS NOT NULL;

-- Each new purchase counts how often a store's name was seen. Bringing an old one back isn't seeing it again.
CREATE OR REPLACE TRIGGER trigger_transaction_created_global_merchant AFTER INSERT ON public.transactions
  FOR EACH ROW WHEN (current_setting('budget.restoring', true) IS DISTINCT FROM 'on') EXECUTE FUNCTION public.on_transaction_created_global_merchant();

-- The tables a backup holds. What a record links to comes before the record.
CREATE FUNCTION public.backup_tables() RETURNS TABLE(place bigint, kind text, budget text, id_type text, within text, linked boolean, unique_name text, same text, alike text)
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT x.place, x.kind, public.budget_column(i.attrelid), format_type(i.atttypid, NULL),
    -- Which of its records (t) are in budget $1. Chats and notifications are personal, so for those it's only $2's.
    coalesce('t.' || quote_ident(public.budget_column(i.attrelid)) || ' = $1', 'EXISTS (SELECT 1 FROM public.transactions p WHERE p.id = t.transaction_id AND p.budget_account_id = $1)')
      || CASE WHEN x.kind IN ('ai_conversations', 'notifications') THEN ' AND t.user_id = $2' ELSE '' END,
    -- Other records point at these, so they're changed in place. A goal can't be, because it has to go before what it follows does.
    x.kind <> 'goals' AND EXISTS (SELECT 1 FROM pg_catalog.pg_constraint c WHERE c.contype = 'f' AND c.confrelid = i.attrelid),
    -- Two of these can't have the same one, not even for a moment while they swap.
    CASE x.kind WHEN 'tags' THEN 'name' WHEN 'merchant_groups' THEN 'display_name' WHEN 'csv_import_templates' THEN 'fingerprint'
      WHEN 'automatic_import_setups' THEN 'source_identifier' WHEN 'imported_transactions' THEN 'hash' WHEN 'goals' THEN 'funding_category_id' END,
    -- What two of these (t) have in common when they're the same record with another id. Kinds without one have something that's unique.
    CASE WHEN x.kind IN ('categories', 'accounts', 'credit_cards', 'loans', 'non_cash_assets', 'income_streams', 'goals') THEN 'lower(btrim(t.name))'
      WHEN x.kind = 'recurring_transactions' THEN 'lower(btrim(t.merchant_name)), t.transaction_type, t.frequency'
      WHEN x.kind = 'csv_import_templates' THEN 't.fingerprint, t.target_account_id, t.target_credit_card_id'
      WHEN x.kind = 'automatic_import_setups' THEN 't.source_type, t.source_identifier, t.target_account_id, t.target_credit_card_id'
      WHEN x.kind = 'transactions' THEN 't.date, t.description, t.total_amount, t.transaction_type, t.account_id, t.credit_card_id'
      WHEN x.kind = 'transaction_splits' THEN 't.transaction_id, t.category_id, t.amount'
      WHEN x.kind = 'imported_transaction_links' THEN 't.imported_transaction_id, t.transaction_id'
      WHEN x.kind = 'tag_rules' THEN 't.tag_id, t.rule_type, t.rule_value'
      WHEN x.kind = 'pending_checks' THEN 't.description, t.amount, t.type'
      WHEN x.kind = 'ai_conversations' THEN 't.title'
      WHEN x.kind = 'notifications' THEN 't.title, t.message'
      WHEN x.kind LIKE '%\_audit' THEN 'to_jsonb(t) - ''{id,user_id,made_by,transaction_id}''::text[]' END,
    -- That's enough when there's "one" on each side, and so is being made at the same time, because somebody can rename these. It's enough for "any" of them
    -- when it doesn't matter which is which. Others also have to be "dated" the same.
    CASE WHEN x.kind IN ('transactions', 'transaction_splits', 'imported_transaction_links', 'tag_rules') THEN 'any'
      WHEN x.kind IN ('categories', 'non_cash_assets', 'merchant_groups', 'tags', 'accounts', 'credit_cards', 'loans', 'csv_import_templates', 'income_streams',
        'automatic_import_setups', 'goals', 'recurring_transactions') THEN 'one' ELSE 'dated' END
  FROM unnest(ARRAY['categories', 'non_cash_assets', 'merchant_groups', 'tags', 'accounts', 'credit_cards', 'loans', 'csv_import_templates', 'income_streams',
    'pending_checks', 'settings', 'user_feature_flags', 'category_monthly_funding', 'merchant_mappings', 'merchant_category_rules', 'tag_rules', 'net_worth_snapshots',
    'ai_conversations', 'automatic_import_setups', 'transactions', 'goals', 'recurring_transactions', 'transaction_splits', 'transaction_tags', 'imported_transactions',
    'imported_transaction_links', 'recurring_transaction_matches', 'queued_imports', 'duplicate_group_reviews', 'category_balance_audit', 'account_balance_audit',
    'credit_card_balance_audit', 'loan_balance_audit', 'asset_value_audit', 'notifications']) WITH ORDINALITY x(kind, place)
  JOIN pg_catalog.pg_attribute i ON i.attrelid = format('public.%I', x.kind)::regclass AND i.attname = 'id'
$$;

-- What has to be unique among a table's records besides their id, and for which of them.
CREATE FUNCTION public.unique_keys(p_table regclass) RETURNS TABLE(columns text, about text)
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT c.columns, coalesce(pg_get_expr(i.indpred, i.indrelid), 'true') || CASE WHEN i.indnullsnotdistinct THEN '' ELSE format(' AND num_nulls(%s) = 0', c.columns) END
  FROM pg_catalog.pg_index i CROSS JOIN LATERAL (SELECT string_agg(pg_get_indexdef(i.indexrelid, n, true), ', ' ORDER BY n) AS columns FROM generate_series(1, i.indnkeyatts) n) c
  WHERE i.indrelid = p_table AND i.indisunique AND NOT i.indisprimary
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid = p_table AND a.attname = 'id' AND a.attnum = ANY (i.indkey))
$$;

-- The ids these records have here. One that isn't here is left out.
CREATE FUNCTION public.restored_ids(p_saved jsonb, p_ids jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT coalesce(jsonb_agg(p_ids->x.was ORDER BY x.o), '[]') FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(p_saved) = 'array' THEN p_saved ELSE '[]' END) WITH ORDINALITY x(was, o) WHERE p_ids ? x.was
$$;

-- What somebody decided about an import, with the envelopes, account and tags they chose. When one of those envelopes or the account
-- isn't here, it's empty and they decide again. Anybody can edit a file, so what the computer suggested isn't taken from one (see migration 151).
CREATE FUNCTION public.restored_review(p_saved jsonb, p_ids jsonb, p_person uuid) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT jsonb_build_object('state', p_saved->'state', 'merchant', p_saved->'merchant', 'forceImport', coalesce(p_saved->'forceImport' = 'true', false), 'actor', p_person, 'savedAt', p_saved->'savedAt', 'suggestion', NULL,
    'patch', c.patch || jsonb_build_object('account_id', c.account, 'credit_card_id', c.card, 'tag_ids', public.restored_ids(c.patch->'tag_ids', p_ids->'tags'), 'splits', s.here))
  FROM (SELECT p AS patch, p_ids->'accounts'->(p->>'account_id') AS account, p_ids->'credit_cards'->(p->>'credit_card_id') AS card FROM (SELECT p_saved->'patch') x(p)) c
  CROSS JOIN LATERAL (SELECT count(*) AS chosen, coalesce(jsonb_agg(x.part || jsonb_build_object('category_id', p_ids->'categories'->(x.part->>'category_id'))
      || CASE WHEN x.part ? 'tag_ids' THEN jsonb_build_object('tag_ids', public.restored_ids(x.part->'tag_ids', p_ids->'tags')) ELSE '{}' END ORDER BY x.o) FILTER (WHERE p_ids->'categories' ? (x.part->>'category_id')), '[]') AS here
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(c.patch->'splits') = 'array' THEN c.patch->'splits' ELSE '[]' END) WITH ORDINALITY x(part, o)) s
  WHERE jsonb_typeof(c.patch->'splits') = 'array' AND (p_saved->>'state' = 'skipped' OR (p_saved->>'state' = 'reviewed' AND jsonb_array_length(s.here) = s.chosen
    AND (c.patch->>'account_id' IS NULL OR c.account IS NOT NULL) AND (c.patch->>'credit_card_id' IS NULL OR c.card IS NOT NULL)))
$$;

-- Puts back the kinds of records in p_kinds, and answers with the id each account and card has now, or with {"problem": "busy"}.
-- p_mode says what happens to the rest. With "whole", the budget goes back to how it was. With "most" it does too, except for the kinds that aren't
-- in p_kinds, which stay. With "some", only p_kinds are put back, and what was added since stays. For those two, the server also sends the kinds that
-- p_kinds link to. They only say which record a link was to, and don't change.
-- p_rows is how many records were sent. p_file says which budget the backup is from ("id" and "created_at") and who made it ("created_by").
-- p_paid names the tools that need Premium.
-- With p_keep_from, the budget keeps its own net worth history from that day on.
CREATE FUNCTION public.restore_backup(p_restore uuid, p_budget bigint, p_person uuid, p_kinds text[], p_mode text, p_rows bigint, p_file jsonb, p_paid text[], p_keep_from date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' SET statement_timeout = '60s' AS $$
DECLARE
  v_owner uuid;
  -- Whether the backup is from this budget, so its ids mean something here.
  v_same boolean;
  v_crossed jsonb;
  v_goals jsonb;
  v_charges jsonb;
  v_charge_ids bigint[];
  v_ids jsonb;
  v_required text[];
  -- The kinds in p_kinds, and the ones they link to.
  v_sent text[];
  v_columns text;
  v_values text;
  v_usual text;
  v_defaults jsonb;
  v_differs text;
  v_changed bigint;
  k record;
  l record;
BEGIN
  -- Nothing else changes this budget until this is done. A bank update locks its connection first and the budget second, so this does too.
  PERFORM 1 FROM public.plaid_items WHERE account_id = p_budget ORDER BY id FOR UPDATE;
  SELECT owner_id, coalesce(id = (p_file->>'id')::bigint AND created_at = (p_file->>'created_at')::timestamptz, false) INTO v_owner, v_same
    FROM public.budget_accounts WHERE id = p_budget AND deleted_at IS NULL FOR UPDATE;
  IF v_owner IS NULL OR NOT (v_owner = p_person OR EXISTS (SELECT 1 FROM public.account_users WHERE account_id = p_budget AND user_id = p_person AND status = 'active' AND role IN ('owner', 'editor'))) THEN
    RAISE EXCEPTION 'Only somebody who can edit this budget can restore it' USING ERRCODE = '42501';
  END IF;
  PERFORM set_config('budget.restoring', 'on', true);
  v_crossed := public.budget_crossings(p_budget, p_budget);

  -- "was" is a record's id in the backup, and "id" is the one it gets here. One without data doesn't change, and only says which one it is.
  -- "here" is for "most" and "some": this budget has the record now.
  CREATE TEMP TABLE IF NOT EXISTS restoring (
    n bigint GENERATED ALWAYS AS IDENTITY, kind text, was text, id text, data jsonb, handed_over boolean NOT NULL DEFAULT false, here boolean NOT NULL DEFAULT false, PRIMARY KEY (kind, was)) ON COMMIT DROP;
  -- Right after a budget is filled, the database can still think it's empty and compare every record with every other one. This keeps that quick.
  CREATE INDEX IF NOT EXISTS restoring_id ON pg_temp.restoring(kind, id);
  DELETE FROM pg_temp.restoring;
  IF (SELECT coalesce(sum(jsonb_array_length(rows)), 0) FROM public.restore_parts WHERE restore_id = p_restore AND budget_account_id = p_budget) <> p_rows THEN
    RAISE EXCEPTION 'Part of the backup is missing' USING ERRCODE = 'RB001';
  END IF;
  INSERT INTO pg_temp.restoring(kind, was, data)
    SELECT p.kind, coalesce(x.r->>'id', 'new ' || p.part || ' ' || x.o), x.r - 'id' - 'revision' FROM public.restore_parts p CROSS JOIN LATERAL jsonb_array_elements(p.rows) WITH ORDINALITY x(r, o)
    WHERE p.restore_id = p_restore AND p.budget_account_id = p_budget ORDER BY p.kind, p.part, x.o
    -- Some older backups have a record in them twice.
    ON CONFLICT DO NOTHING;
  DELETE FROM public.restore_parts WHERE restore_id = p_restore OR created_at < now() - interval '1 day';
  DELETE FROM pg_temp.restoring WHERE kind = 'net_worth_snapshots' AND (data->>'snapshot_date')::date >= p_keep_from;
  -- Chats, notifications and which alerts somebody wants are personal. When another member made this backup, this person's stay as they are.
  IF v_same AND (p_file->>'created_by')::uuid <> p_person THEN
    p_kinds := array_remove(array_remove(p_kinds, 'ai_conversations'), 'notifications');
    UPDATE pg_temp.restoring SET data = data - 'own' WHERE kind = 'recurring_charges';
  END IF;
  DELETE FROM pg_temp.restoring WHERE kind IN ('ai_conversations', 'notifications') AND (NOT kind = ANY (p_kinds) OR (v_same AND data->>'user_id' IS DISTINCT FROM p_person::text));
  v_sent := p_kinds || ARRAY(SELECT DISTINCT kind FROM pg_temp.restoring);
  ANALYZE pg_temp.restoring;

  -- =====================================================
  -- Getting the records ready
  -- =====================================================

  -- A record gets its own id back, unless another budget has that record now. Everything in another budget's backup gets a new one.
  -- Emailed statements find their way by an id alone, and anybody can edit a file. So where imports come from only keeps an id that's in this budget now.
  FOR k IN SELECT t.*, pg_get_serial_sequence('public.' || t.kind, 'id')::regclass AS ids FROM public.backup_tables() t WHERE t.kind = ANY (v_sent) ORDER BY t.place LOOP
    IF v_same THEN
      EXECUTE format('UPDATE pg_temp.restoring r SET id = r.was WHERE r.kind = %1$L AND CASE WHEN r.was ~ %2$L THEN %3$s AND coalesce((SELECT coalesce(%4$s, false) FROM public.%1$I t WHERE t.id = r.was::%5$s), %6$L) END',
        k.kind, CASE WHEN k.ids IS NULL THEN '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' ELSE '^\d{1,18}$' END,
        CASE WHEN k.ids IS NULL THEN 'true' ELSE format('r.was::bigint <= %s', coalesce(pg_sequence_last_value(k.ids), 0)) END,
        CASE WHEN k.budget IS NULL THEN '(SELECT p.budget_account_id FROM public.transactions p WHERE p.id = t.transaction_id) = $1' ELSE k.within END, k.id_type, k.kind <> 'automatic_import_setups') USING p_budget, p_person;
      IF p_mode <> 'whole' THEN
        EXECUTE format('UPDATE pg_temp.restoring r SET here = true WHERE r.kind = %1$L AND EXISTS (SELECT 1 FROM public.%1$I t WHERE t.id = r.id::%2$s)', k.kind, k.id_type);
      END IF;
    END IF;
    IF NOT k.kind = ANY (p_kinds) THEN
      UPDATE pg_temp.restoring SET id = 'not here ' || n WHERE kind = k.kind AND NOT here;
      CONTINUE;
    END IF;
    UPDATE pg_temp.restoring r SET id = x.id FROM (SELECT o.n, CASE WHEN k.ids IS NULL THEN gen_random_uuid()::text ELSE nextval(k.ids)::text END AS id
      FROM (SELECT n FROM pg_temp.restoring WHERE kind = k.kind AND id IS NULL ORDER BY n) o) x WHERE r.n = x.n;
  END LOOP;
  ANALYZE pg_temp.restoring (kind, was, id, here);

  FOR k IN SELECT t.*, t.kind = ANY (p_kinds) AS picked, EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid = format('public.%I', t.kind)::regclass AND attname = 'created_at') AS dated
    FROM public.backup_tables() t WHERE t.kind = ANY (v_sent) ORDER BY t.place LOOP
    IF k.budget IS NOT NULL THEN
      UPDATE pg_temp.restoring SET data = data || jsonb_build_object(k.budget, p_budget) WHERE kind = k.kind AND data->>k.budget IS DISTINCT FROM p_budget::text;
    END IF;

    -- Whose it is. What somebody added who can't open this budget anymore is the owner's. History names nobody then, if it can.
    -- Anybody can edit a file. So when it isn't the owner who restores this, somebody else's name only stays on what has that name here now.
    FOR l IN SELECT DISTINCT a.attname::text AS link, a.attnotnull AS needed FROM pg_catalog.pg_constraint c JOIN pg_catalog.pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
      WHERE c.contype = 'f' AND c.conrelid = format('public.%I', k.kind)::regclass AND c.confrelid = 'auth.users'::regclass LOOP
      IF p_person <> v_owner AND k.picked THEN
        EXECUTE format('UPDATE pg_temp.restoring r SET data = r.data || jsonb_build_object(%1$L, $1), handed_over = true WHERE r.kind = %2$L AND r.data->>%1$L IS DISTINCT FROM $1::text
          AND NOT EXISTS (SELECT 1 FROM public.%2$I t WHERE t.id = r.id::%3$s AND t.%1$I::text = r.data->>%1$L)', l.link, k.kind, k.id_type) USING CASE WHEN l.needed THEN p_person END;
      END IF;
      UPDATE pg_temp.restoring r SET data = r.data || jsonb_build_object(l.link, p.now_is), handed_over = r.handed_over OR p.was IS NOT NULL
      FROM (SELECT x.was, CASE WHEN k.kind IN ('ai_conversations', 'notifications') THEN p_person
          WHEN x.was IS NULL THEN CASE WHEN l.needed THEN v_owner END
          WHEN public.person_in_budget(p_budget, x.was::uuid) = x.was::uuid THEN x.was::uuid
          WHEN NOT l.needed AND (l.link = 'reviewed_by' OR k.kind LIKE '%\_audit') THEN NULL
          ELSE v_owner END AS now_is
        FROM (SELECT DISTINCT data->>l.link AS was FROM pg_temp.restoring WHERE kind = k.kind) x) p
      WHERE r.kind = k.kind AND r.data->>l.link IS NOT DISTINCT FROM p.was AND p.now_is::text IS DISTINCT FROM p.was;
    END LOOP;

    -- A tag on one part of a purchase stays out when that part does. Otherwise it would be on the whole purchase.
    IF k.kind = 'transaction_tags' AND 'transaction_splits' = ANY (p_kinds) THEN
      DELETE FROM pg_temp.restoring r WHERE r.kind = k.kind AND r.data->>'split_id' IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM pg_temp.restoring p WHERE p.kind = 'transaction_splits' AND p.was = r.data->>'split_id');
    END IF;

    -- What it links to: a record that's restored too, or else one that's in this budget now. Without a link it needs, it can't come back.
    -- When that isn't here anymore and isn't restored, a record that is here keeps the link it has now. An account's goal waits until the end.
    FOR l IN SELECT a.attname::text AS link, a.attnotnull AS needed, p.relname::text AS parent, format_type(i.atttypid, NULL) AS parent_id, public.budget_column(p.oid::regclass) AS parent_budget,
        p.relname IN (SELECT o.kind FROM public.backup_tables() o) AS in_backups
      FROM pg_catalog.pg_constraint c JOIN pg_catalog.pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1] JOIN pg_catalog.pg_class p ON p.oid = c.confrelid
      JOIN pg_catalog.pg_attribute i ON i.attrelid = c.confrelid AND i.attnum = c.confkey[1]
      WHERE c.contype = 'f' AND c.conrelid = format('public.%I', k.kind)::regclass AND c.confrelid NOT IN ('auth.users'::regclass, 'public.budget_accounts'::regclass) AND a.attname <> 'linked_goal_id' ORDER BY a.attname = 'category_id', a.attnum LOOP
      -- It's either on an account or on a card, so those two go together.
      EXECUTE format('UPDATE pg_temp.restoring r SET data = CASE WHEN %4$L AND x.now_is IS NULL THEN r.data - ARRAY[%1$L, %5$L] ELSE r.data || jsonb_build_object(%1$L, x.now_is) END
        FROM (SELECT d.was, (%2$s) AS now_is FROM (SELECT DISTINCT data->>%1$L AS was FROM pg_temp.restoring WHERE kind = %3$L) d WHERE d.was IS NOT NULL) x
        WHERE r.kind = %3$L AND r.data->>%1$L = x.was AND x.now_is IS DISTINCT FROM x.was', l.link,
        CASE WHEN l.parent = ANY (v_sent) THEN format('SELECT p.id FROM pg_temp.restoring p WHERE p.kind = %L AND p.was = d.was', l.parent)
          WHEN NOT v_same AND (l.in_backups OR l.parent_budget IS NOT NULL) THEN 'NULL::text'
          ELSE format('SELECT p.id::text FROM public.%I p WHERE p.id = d.was::%s', l.parent, l.parent_id) || CASE WHEN l.parent_budget IS NULL THEN '' ELSE format(' AND p.%I = $1', l.parent_budget) END END,
        k.kind, NOT l.parent = ANY (p_kinds) AND p_mode <> 'whole', CASE WHEN l.link LIKE '%credit\_card\_id' THEN replace(l.link, 'credit_card_id', 'account_id') ELSE replace(l.link, 'account_id', 'credit_card_id') END) USING p_budget;
      -- A purchase that had an envelope that's gone can't go back to how it was. When it's still here, it stays as it is now.
      IF k.kind = 'transaction_splits' AND l.link = 'category_id' AND p_mode = 'some' AND k.picked THEN
        UPDATE pg_temp.restoring p SET data = NULL FROM pg_temp.restoring r WHERE p.kind = 'transactions' AND p.here AND r.kind = k.kind AND r.data->>l.link IS NULL AND r.data->>'transaction_id' = p.id;
      END IF;
      IF l.needed THEN UPDATE pg_temp.restoring SET data = NULL WHERE kind = k.kind AND data->>l.link IS NULL; END IF;
    END LOOP;
    IF k.kind IN ('transaction_splits', 'transaction_tags') AND 'transactions' = ANY (p_kinds) THEN
      DELETE FROM pg_temp.restoring r WHERE r.kind = k.kind AND (SELECT p.data IS NULL FROM pg_temp.restoring p WHERE p.kind = 'transactions' AND p.id = r.data->>'transaction_id' LIMIT 1);
    END IF;

    CASE (CASE WHEN k.picked THEN k.kind END)
      -- These two need what they're about.
      WHEN 'goals' THEN
        UPDATE pg_temp.restoring SET data = NULL WHERE kind = k.kind AND coalesce(data->>'linked_category_id', data->>'linked_account_id', data->>'linked_credit_card_id', data->>'linked_loan_id', data->>'linked_non_cash_asset_id') IS NULL;
      WHEN 'merchant_category_rules' THEN
        UPDATE pg_temp.restoring SET data = NULL WHERE kind = k.kind AND coalesce(data->>'merchant_group_id', data->>'pattern') IS NULL;
      -- The part it was on is gone, so it's on the whole purchase. When the purchase has that tag by now, that's enough.
      WHEN 'transaction_tags' THEN
        UPDATE pg_temp.restoring r SET data = NULL WHERE r.kind = k.kind AND NOT r.data ? 'split_id'
          AND EXISTS (SELECT 1 FROM public.transaction_tags t WHERE t.transaction_id = (r.data->>'transaction_id')::bigint AND t.tag_id = (r.data->>'tag_id')::bigint);
      -- In these, the database doesn't know that a number is a link.
      WHEN 'tag_rules' THEN
        UPDATE pg_temp.restoring r SET data = r.data || jsonb_build_object('rule_value', CASE WHEN 'categories' = ANY (v_sent)
          THEN (SELECT c.id FROM pg_temp.restoring c WHERE c.kind = 'categories' AND c.was = r.data->>'rule_value') WHEN v_same THEN r.data->>'rule_value' END)
          WHERE r.kind = k.kind AND r.data->>'rule_type' = 'category' AND r.data->>'rule_value' ~ '^\d+$';
        UPDATE pg_temp.restoring SET data = NULL WHERE kind = k.kind AND data->>'rule_type' = 'category' AND data->>'rule_value' IS NULL;
      WHEN 'duplicate_group_reviews' THEN
        UPDATE pg_temp.restoring r SET data = r.data || jsonb_build_object('transaction_ids', (SELECT coalesce(jsonb_agg(t.id::bigint ORDER BY t.id::bigint), '[]')
          FROM jsonb_array_elements_text(r.data->'transaction_ids') x(was) JOIN pg_temp.restoring t ON t.kind = 'transactions' AND t.was = x.was AND t.id IS NOT NULL)) WHERE r.kind = k.kind AND ('transactions' = ANY (v_sent) OR NOT v_same);
        UPDATE pg_temp.restoring SET data = NULL WHERE kind = k.kind AND jsonb_array_length(data->'transaction_ids') = 0;
      WHEN 'queued_imports' THEN
        UPDATE pg_temp.restoring r SET data = r.data || jsonb_build_object('duplicate_review_exclusions', (SELECT coalesce(jsonb_agg(t.id::bigint ORDER BY x.o), '[]')
          FROM jsonb_array_elements_text(r.data->'duplicate_review_exclusions') WITH ORDINALITY x(was, o) JOIN pg_temp.restoring t ON t.kind = 'transactions' AND t.was = x.was AND t.id IS NOT NULL))
          WHERE r.kind = k.kind AND jsonb_typeof(r.data->'duplicate_review_exclusions') = 'array' AND ('transactions' = ANY (v_sent) OR NOT v_same);
        -- The id each of these has here, by the one it had in the backup.
        SELECT coalesce(jsonb_object_agg(x.kind, x.ids), '{}') INTO v_ids FROM (
          SELECT r.kind, jsonb_object_agg(r.was, r.id::bigint) AS ids FROM pg_temp.restoring r WHERE r.kind IN ('categories', 'accounts', 'credit_cards', 'tags') AND r.id IS NOT NULL GROUP BY 1
          UNION ALL SELECT o.kind, jsonb_object_agg(o.id, o.id) FROM (SELECT 'categories' AS kind, id FROM public.categories WHERE account_id = p_budget UNION ALL SELECT 'accounts', id FROM public.accounts WHERE account_id = p_budget
            UNION ALL SELECT 'credit_cards', id FROM public.credit_cards WHERE account_id = p_budget UNION ALL SELECT 'tags', id FROM public.tags WHERE account_id = p_budget) o WHERE v_same AND NOT o.kind = ANY (v_sent) GROUP BY 1) x;
        -- The review shows the latest suggestion over the first one, so that's the envelope to keep.
        UPDATE pg_temp.restoring r SET data = r.data || jsonb_build_object('tag_ids', CASE WHEN jsonb_typeof(r.data->'tag_ids') = 'array' THEN public.restored_ids(r.data->'tag_ids', v_ids->'tags') END,
              'category_review', CASE WHEN jsonb_typeof(r.data->'category_review') = 'object' THEN public.restored_review(r.data->'category_review', v_ids, p_person) END, 'category_suggestion', NULL)
            || CASE WHEN jsonb_typeof(r.data->'category_suggestion') = 'object' THEN jsonb_build_object('suggested_category_id', v_ids->'categories'->(r.data->'category_suggestion'->>'categoryId')) ELSE '{}' END
          WHERE r.kind = k.kind;
      WHEN 'user_feature_flags' THEN
        -- A tool is on for the budget, not for a person.
        UPDATE pg_temp.restoring SET data = data - 'user_id' WHERE kind = k.kind AND data ? 'user_id';
        IF NOT public.budget_has_premium(p_budget) THEN
          UPDATE pg_temp.restoring SET data = data || '{"enabled": false}' WHERE kind = k.kind AND data->>'feature_name' = ANY (p_paid);
        END IF;
      -- An alert that wasn't sent yet when the backup was made is old news by now.
      WHEN 'notifications' THEN
        DELETE FROM pg_temp.restoring r WHERE r.kind = k.kind AND r.data->>'sent_at' IS NULL AND NOT EXISTS (SELECT 1 FROM public.notifications t WHERE t.id = r.id::bigint);
      -- What two people put in an envelope in a month is added up when it's shown. As one person's, it's one amount.
      WHEN 'category_monthly_funding' THEN
        UPDATE pg_temp.restoring r SET data = r.data || jsonb_build_object('funded_amount', s.total) FROM (SELECT (array_agg(n ORDER BY handed_over, n))[1] AS n, sum((data->>'funded_amount')::numeric) AS total
          FROM pg_temp.restoring WHERE kind = k.kind GROUP BY data->>'user_id', data->>'category_id', data->>'month' HAVING count(*) > 1) s WHERE r.n = s.n;
      -- A trial of different income was only for the person who made it.
      WHEN 'settings' THEN
        DELETE FROM pg_temp.restoring WHERE kind = k.kind AND handed_over AND data->>'key' = 'income_scenario_streams';
      ELSE NULL;
    END CASE;
    -- Without what it needs, one can't go back to how it was. When it's still here it stays as it is, and otherwise it stays out.
    DELETE FROM pg_temp.restoring WHERE kind = k.kind AND data IS NULL AND NOT here;

    -- Two people's can be one person's now, such as the same store. The owner's own stays, and what used the other one uses that.
    -- A setting is for the whole budget, so there it's the one that was saved last.
    FOR l IN SELECT string_agg(format('data->>%L', a.attname), ', ' ORDER BY a.attnum) AS columns, CASE WHEN i.indnullsnotdistinct THEN 'true' ELSE string_agg(format('data->>%L IS NOT NULL', a.attname), ' AND ') END AS filled
      FROM pg_catalog.pg_index i JOIN pg_catalog.pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)
      WHERE i.indrelid = format('public.%I', k.kind)::regclass AND i.indisunique AND NOT i.indisprimary AND i.indpred IS NULL AND i.indexprs IS NULL GROUP BY i.indexrelid, i.indnullsnotdistinct LOOP
      EXECUTE format('UPDATE pg_temp.restoring r SET id = x.stays, here = x.stays_here, data = NULL FROM (SELECT n, first_value(n) OVER same AS first, first_value(id) OVER same AS stays, first_value(here) OVER same AS stays_here
        FROM pg_temp.restoring WHERE kind = %L AND data IS NOT NULL AND %s WINDOW same AS (PARTITION BY %s ORDER BY CASE kind WHEN ''settings'' THEN data->>''updated_at'' END DESC NULLS LAST, here DESC, handed_over, n)) x WHERE r.n = x.n AND x.n <> x.first', k.kind, l.filled, l.columns);
    END LOOP;

    -- A record can be here with another id: somebody made it again, or a restore used to give everything a new one. The surest signs go first.
    IF p_mode <> 'whole' THEN
      FOR l IN SELECT x.* FROM (SELECT 1 AS turn, u.columns, u.about, true AS any FROM public.unique_keys(format('public.%I', k.kind)::regclass) u WHERE u.columns <> 'funding_category_id'
          UNION ALL SELECT 2, 't.created_at, ' || k.same, 't.created_at IS NOT NULL', true WHERE k.dated
          UNION ALL SELECT 3, k.same, 'true', k.alike = 'any' WHERE k.alike <> 'dated'
          UNION ALL SELECT 4, 't.created_at', 't.created_at IS NOT NULL', false WHERE k.dated AND k.alike = 'one') x WHERE x.columns IS NOT NULL ORDER BY x.turn LOOP
        EXIT WHEN NOT EXISTS (SELECT 1 FROM pg_temp.restoring WHERE kind = k.kind AND data IS NOT NULL AND NOT here);
        EXECUTE format('WITH both_sides AS (SELECT true AS saved, r.saved_n AS n, r.saved_id AS id, ROW(%2$s)::text AS key
              FROM (SELECT n AS saved_n, id AS saved_id, data AS saved_data FROM pg_temp.restoring WHERE kind = %1$L AND data IS NOT NULL AND NOT here) r CROSS JOIN LATERAL jsonb_populate_record(NULL::public.%1$I, r.saved_data) t WHERE %3$s
            UNION ALL SELECT false, 0, t.id::text, ROW(%2$s)::text FROM public.%1$I t WHERE %4$s AND %3$s AND NOT EXISTS (SELECT 1 FROM pg_temp.restoring r WHERE r.kind = %1$L AND r.here AND r.id = t.id::text)),
            placed AS (SELECT saved, id, key, row_number() OVER (PARTITION BY key, saved ORDER BY n, length(id), id) AS place, count(*) FILTER (WHERE saved) OVER (PARTITION BY key) AS were, count(*) FILTER (WHERE NOT saved) OVER (PARTITION BY key) AS are FROM both_sides),
            pairs AS (SELECT max(id) FILTER (WHERE saved) AS was, max(id) FILTER (WHERE NOT saved) AS now_is FROM placed WHERE %5$L OR (were = 1 AND are = 1) GROUP BY key, place HAVING count(*) = 2)
          UPDATE pg_temp.restoring r SET id = pairs.now_is, here = true FROM pairs WHERE r.kind = %1$L AND r.id = pairs.was', k.kind, l.columns, l.about, k.within, l.any) USING p_budget, p_person;
      END LOOP;
    END IF;
    -- These were only sent to find them here.
    IF NOT k.picked THEN
      UPDATE pg_temp.restoring SET id = CASE WHEN here THEN id END, data = NULL WHERE kind = k.kind;
      CONTINUE;
    END IF;
    -- For the same reason, only the owner can change history that's here. For somebody else it only gets its purchase back when that was gone.
    IF p_person <> v_owner AND k.kind LIKE '%\_audit' THEN
      EXECUTE format('UPDATE pg_temp.restoring r SET here = true, data = CASE WHEN r.data->>''transaction_id'' IS NOT NULL AND to_jsonb(t)->''transaction_id'' = ''null''
          THEN to_jsonb(t) - ''id'' || jsonb_build_object(''transaction_id'', r.data->''transaction_id'') END
        FROM public.%1$I t WHERE r.kind = %1$L AND t.id = r.id::%2$s', k.kind, k.id_type);
    END IF;

    IF p_mode = 'some' THEN
      -- What was still waiting for review and is still here has moved on. What somebody imported since doesn't wait again.
      IF k.kind = 'queued_imports' THEN
        DELETE FROM pg_temp.restoring r WHERE r.kind = k.kind AND (r.here OR EXISTS (SELECT 1 FROM public.imported_transactions i WHERE i.account_id = p_budget AND i.hash = r.data->>'hash'));
      END IF;
      -- One that's here to stay can have what only one of them can have. A rule or a setting makes way for the backup's. A store or a tag that somebody
      -- renamed since keeps its new name when another one has the old one now, and one that's gone is that other one. A goal goes without its envelope for payments.
      FOR l IN SELECT * FROM public.unique_keys(format('public.%I', k.kind)::regclass) LOOP
        LOOP
          EXECUTE format('WITH pairs AS (SELECT max(saved) AS saved, max(stays) AS stays FROM (SELECT r.saved_id AS saved, NULL AS stays, ROW(%2$s)::text AS key
                FROM (SELECT id AS saved_id, data AS saved_data FROM pg_temp.restoring WHERE kind = %1$L AND data IS NOT NULL) r CROSS JOIN LATERAL jsonb_populate_record(NULL::public.%1$I, r.saved_data) t WHERE %3$s
              UNION ALL SELECT NULL, t.id::text, ROW(%2$s)::text FROM public.%1$I t WHERE %4$s AND %3$s AND NOT EXISTS (SELECT 1 FROM pg_temp.restoring r WHERE r.kind = %1$L AND r.id = t.id::text AND r.data IS NOT NULL AND (%5$L IS NULL OR r.data ? %5$L))) x
              GROUP BY key HAVING count(saved) > 0 AND count(stays) > 0)'
            || CASE WHEN k.unique_name IS NULL THEN 'DELETE FROM public.%1$I t USING pairs WHERE t.id = pairs.stays::%6$s'
              WHEN k.linked THEN 'UPDATE pg_temp.restoring r SET id = CASE WHEN r.here THEN r.id ELSE pairs.stays END, data = CASE WHEN r.here THEN r.data - %5$L END, here = true
                FROM pairs WHERE r.kind = %1$L AND r.id = pairs.saved AND pairs.saved <> pairs.stays'
              ELSE 'UPDATE pg_temp.restoring r SET data = r.data - %5$L FROM pairs WHERE r.kind = %1$L AND r.id = pairs.saved AND r.data ? %5$L AND pairs.saved <> pairs.stays' END,
            k.kind, l.columns, l.about, k.within, k.unique_name, k.id_type) USING p_budget, p_person;
          GET DIAGNOSTICS v_changed = ROW_COUNT;
          EXIT WHEN k.unique_name IS NULL OR v_changed = 0;
        END LOOP;
      END LOOP;
    END IF;

    -- An address for emailed statements has the record's id in it. With a new id, the old address would go to another budget.
    IF k.kind = 'automatic_import_setups' THEN
      UPDATE pg_temp.restoring r SET data = r.data || jsonb_build_object('source_identifier', a.address)
          || CASE WHEN r.data->'source_config' ? 'email_address' THEN jsonb_build_object('source_config', r.data->'source_config' || jsonb_build_object('email_address', a.address)) ELSE '{}' END
        FROM (SELECT n, regexp_replace(data->>'source_identifier', '^setup[_-]\d+@', 'setup-' || id || '@', 'i') AS address FROM pg_temp.restoring WHERE kind = k.kind AND id <> was AND data->>'source_type' = 'email') a WHERE a.n = r.n;
    END IF;

    -- Something an older backup leaves empty may need a value by now.
    SELECT array_agg(attname::text) INTO v_required FROM pg_catalog.pg_attribute WHERE attrelid = format('public.%I', k.kind)::regclass AND attnum > 0 AND NOT attisdropped AND attnotnull AND atthasdef;
    UPDATE pg_temp.restoring r SET data = r.data - ARRAY(SELECT c FROM unnest(v_required) c WHERE r.data->c = 'null') WHERE r.kind = k.kind AND EXISTS (SELECT 1 FROM unnest(v_required) c WHERE r.data->c = 'null');
  END LOOP;

  -- An account can name the goal that's about it. Goals come after accounts, so that waits until the end. Unless the whole budget goes back,
  -- an account that had none in the backup keeps the one it has now, and one that has none now gets the goal that's put back.
  SELECT coalesce(jsonb_object_agg(id, linked_goal_id), '{}') INTO v_goals FROM public.accounts WHERE account_id = p_budget AND linked_goal_id IS NOT NULL;
  IF p_mode <> 'whole' THEN
    SELECT coalesce(jsonb_object_agg(data->>'linked_account_id', id), '{}') || v_goals INTO v_goals FROM pg_temp.restoring WHERE kind = 'goals' AND data->>'linked_account_id' IS NOT NULL;
  END IF;
  SELECT v_goals || coalesce(jsonb_object_agg(x.id, x.goal) FILTER (WHERE x.goal IS NOT NULL OR p_mode = 'whole'), '{}') INTO v_goals FROM (SELECT a.id, CASE WHEN 'goals' = ANY (v_sent) THEN
      (SELECT g.id FROM pg_temp.restoring g WHERE g.kind = 'goals' AND g.was = a.data->>'linked_goal_id') WHEN v_same THEN a.data->>'linked_goal_id' END AS goal FROM pg_temp.restoring a WHERE a.kind = 'accounts' AND a.data ? 'linked_goal_id') x;
  UPDATE pg_temp.restoring SET data = data - 'linked_goal_id' WHERE kind = 'accounts';
  ANALYZE pg_temp.restoring;

  -- =====================================================
  -- Taking out what isn't in the backup. With "some", that's only what a purchase that's put back has by now: its parts and tags
  -- =====================================================

  -- A bank only sends what's new since the last time. What it sent since the backup goes too, so it starts over, and the app skips what's still here.
  -- A connection that's in the backup gets its place from then once this is done.
  IF p_mode <> 'some' THEN
    DELETE FROM public.queued_imports q WHERE q.account_id = p_budget AND q.imported_transaction_id IS NOT NULL AND 'transactions' = ANY (p_kinds) AND NOT 'queued_imports' = ANY (p_kinds)
      AND NOT EXISTS (SELECT 1 FROM pg_temp.restoring r WHERE r.kind = 'transactions' AND r.id = q.imported_transaction_id::text);
    UPDATE public.plaid_items SET mappings = (SELECT coalesce(jsonb_agg(m || '{"cursor": null}' ORDER BY o), '[]') FROM jsonb_array_elements(mappings) WITH ORDINALITY x(m, o)),
      last_success = NULL, next_check = now(), revision = gen_random_uuid() WHERE account_id = p_budget;
  END IF;

  -- An envelope can't go while something that isn't in a backup names it, like the assistant's history. A goal can't stay without what it follows.
  FOR l IN SELECT c.conrelid = 'public.goals'::regclass AS is_goal, c.conrelid::regclass AS child, a.attname AS link, t.* FROM public.backup_tables() t
    JOIN pg_catalog.pg_constraint c ON c.contype = 'f' AND c.confrelid = format('public.%I', t.kind)::regclass JOIN pg_catalog.pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    WHERE t.kind = ANY (p_kinds) AND p_mode <> 'some' AND CASE WHEN c.conrelid = 'public.goals'::regclass THEN a.attname LIKE 'linked\_%'
      ELSE c.confdeltype IN ('a', 'r') AND NOT EXISTS (SELECT 1 FROM public.backup_tables() o WHERE format('public.%I', o.kind)::regclass = c.conrelid) END LOOP
    EXECUTE format(CASE WHEN l.is_goal THEN 'DELETE FROM %1$s WHERE %2$I' ELSE 'UPDATE %1$s SET %2$I = NULL WHERE %2$I' END
      || ' IN (SELECT t.id FROM public.%3$I t WHERE %4$s AND NOT EXISTS (SELECT 1 FROM pg_temp.restoring r WHERE r.kind = %3$L AND r.id = t.id::text))', l.child, l.link, l.kind, l.within) USING p_budget, p_person;
  END LOOP;
  -- When tags stay as they are, one that's only on parts that go is on the whole purchase from now on.
  IF 'transaction_splits' = ANY (p_kinds) AND NOT 'transaction_tags' = ANY (p_kinds) THEN
    INSERT INTO public.transaction_tags(transaction_id, tag_id) SELECT x.transaction_id, x.tag_id FROM public.transaction_tags x JOIN public.transactions p ON p.id = x.transaction_id WHERE p.budget_account_id = p_budget
      AND (p_mode <> 'some' OR EXISTS (SELECT 1 FROM pg_temp.restoring r WHERE r.kind = 'transactions' AND r.data IS NOT NULL AND r.id = x.transaction_id::text))
      GROUP BY 1, 2 HAVING bool_and(x.split_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_temp.restoring r WHERE r.kind = 'transaction_splits' AND r.id = x.split_id::text));
  END IF;
  FOR k IN SELECT * FROM public.backup_tables() t WHERE t.kind = ANY (p_kinds) AND (p_mode <> 'some' OR t.kind IN ('transaction_splits', 'transaction_tags')) ORDER BY t.place DESC LOOP
    EXECUTE format('DELETE FROM public.%1$I t WHERE %2$s AND NOT EXISTS (SELECT 1 FROM pg_temp.restoring r WHERE r.kind = %1$L AND r.id = t.id::text)', k.kind, k.within)
      || CASE WHEN k.kind = 'net_worth_snapshots' THEN ' AND (t.snapshot_date >= $3) IS NOT TRUE' ELSE '' END
      || CASE WHEN p_mode = 'some' THEN ' AND EXISTS (SELECT 1 FROM pg_temp.restoring r WHERE r.kind = ''transactions'' AND r.data IS NOT NULL AND r.id = t.transaction_id::text)' ELSE '' END USING p_budget, p_person, p_keep_from;
  END LOOP;

  -- =====================================================
  -- Putting the records back
  -- =====================================================

  FOR k IN SELECT * FROM public.backup_tables() t WHERE t.kind = ANY (p_kinds) ORDER BY t.place LOOP
    -- What the backup says about these. The rest stays as it is, or gets its usual value in a record that's new here.
    IF p_mode <> 'whole' AND NOT k.linked THEN
      EXECUTE format('UPDATE pg_temp.restoring r SET data = to_jsonb(t) - ''{id,revision}''::text[] || r.data FROM public.%1$I t WHERE r.kind = %1$L AND r.here AND r.data IS NOT NULL AND t.id = r.id::%2$s', k.kind, k.id_type);
    END IF;
    WITH given AS MATERIALIZED (SELECT DISTINCT jsonb_object_keys(data) AS name FROM pg_temp.restoring WHERE kind = k.kind)
    SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY a.attnum), string_agg('p.' || quote_ident(a.attname), ', ' ORDER BY a.attnum),
      string_agg(format('%L, %s', a.attname, pg_get_expr(d.adbin, d.adrelid)), ', ') FILTER (WHERE d.adbin IS NOT NULL) INTO v_columns, v_values, v_usual
      FROM given JOIN pg_catalog.pg_attribute a ON a.attname = given.name LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
      WHERE a.attrelid = format('public.%I', k.kind)::regclass AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = '';
    CONTINUE WHEN v_columns IS NULL;
    EXECUTE format('SELECT jsonb_build_object(%s)', v_usual) INTO v_defaults;
    v_differs := format('r.kind = %1$L AND r.data IS NOT NULL AND t.id = r.id::%2$s AND r.id = t.id::text AND to_jsonb(jsonb_populate_record(t, r.data)) - ''{revision,updated_at}''::text[] <> to_jsonb(t) - ''{revision,updated_at}''::text[]', k.kind, k.id_type);
    IF k.linked THEN
      IF k.unique_name IS NOT NULL THEN
        EXECUTE format('UPDATE public.%1$I t SET %2$I = ''restoring '' || t.id FROM pg_temp.restoring r WHERE %3$s AND r.data ? %2$L', k.kind, k.unique_name, v_differs);
      END IF;
      -- A notification that's still here has moved on, for example by being sent, so it stays as it is.
      IF k.kind <> 'notifications' THEN
        EXECUTE format('UPDATE public.%1$I t SET (%2$s) = (SELECT %3$s FROM jsonb_populate_record(t, r.data) p) FROM pg_temp.restoring r WHERE %4$s', k.kind, v_columns, v_values, v_differs);
      END IF;
    ELSE
      EXECUTE format('DELETE FROM public.%I t USING pg_temp.restoring r WHERE %s', k.kind, v_differs);
    END IF;
    EXECUTE format('INSERT INTO public.%1$I (id, %2$s) SELECT r.id::%3$s, %4$s FROM pg_temp.restoring r CROSS JOIN LATERAL jsonb_populate_record(NULL::public.%1$I, $1 || r.data) p
      WHERE r.kind = %1$L AND r.data IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.%1$I t WHERE t.id = r.id::%3$s) ORDER BY r.n', k.kind, v_columns, k.id_type, v_values) USING v_defaults;
  END LOOP;

  IF p_kinds && ARRAY['accounts', 'goals'] THEN
    UPDATE public.accounts a SET linked_goal_id = w.goal FROM (SELECT o.id, (SELECT g.id FROM public.goals g WHERE g.id = (v_goals->>o.id::text)::bigint AND g.account_id = p_budget AND (p_mode = 'whole' OR coalesce(g.linked_account_id, o.id) = o.id)) AS goal
      FROM public.accounts o WHERE o.account_id = p_budget) w WHERE a.id = w.id AND a.linked_goal_id IS DISTINCT FROM w.goal;
  END IF;

  -- Subscriptions and bills the app found. One that's still here keeps its id, and with it the record of which alerts were sent.
  IF EXISTS (SELECT 1 FROM pg_temp.restoring WHERE kind = 'recurring_charges') THEN
    INSERT INTO public.recurring_charge_budgets(budget_account_id, system) VALUES (p_budget, 'new') ON CONFLICT (budget_account_id) DO UPDATE SET system = 'new';
    SELECT jsonb_agg(s.data || jsonb_build_object('id', h.id, 'payments', (SELECT coalesce(jsonb_agg(coalesce(t.id, x.was)::bigint), '[]') FROM jsonb_array_elements_text(s.data->'payments') x(was)
        LEFT JOIN pg_temp.restoring t ON t.kind = 'transactions' AND t.was = x.was WHERE t.id IS NOT NULL OR (v_same AND NOT 'transactions' = ANY (v_sent)))) ORDER BY s.n) INTO v_charges
    FROM (SELECT n, data, row_number() OVER (PARTITION BY data->>'search_key' ORDER BY n) AS place FROM pg_temp.restoring WHERE kind = 'recurring_charges') s
    LEFT JOIN (SELECT id, search_key, row_number() OVER (PARTITION BY search_key ORDER BY id) AS place FROM public.recurring_charges WHERE budget_account_id = p_budget) h ON h.search_key = s.data->>'search_key' AND h.place = s.place;
    -- The ones that were found since stay as they are.
    IF p_mode = 'some' THEN
      SELECT v_charges || coalesce(jsonb_agg(to_jsonb(c) || jsonb_build_object('payments', (SELECT coalesce(jsonb_agg(p.transaction_id), '[]') FROM public.recurring_charge_transactions p WHERE p.charge_id = c.id))), '[]') INTO v_charges
      FROM public.recurring_charges c WHERE c.budget_account_id = p_budget AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_charges) x WHERE x->>'id' = c.id::text);
    END IF;
    -- With no day or revision, the next look at the page searches again.
    v_charge_ids := public.save_recurring_charges(p_budget, (SELECT checked_at FROM public.recurring_charge_budgets WHERE budget_account_id = p_budget), NULL, NULL, v_charges);
    DELETE FROM public.recurring_charges WHERE budget_account_id = p_budget AND NOT id = ANY (v_charge_ids);
    UPDATE public.recurring_charges c SET choice = x.item->>'choice' FROM jsonb_array_elements(v_charges) WITH ORDINALITY x(item, o) WHERE c.id = v_charge_ids[x.o] AND c.choice IS DISTINCT FROM x.item->>'choice';
    DELETE FROM public.recurring_charge_preferences USING jsonb_array_elements(v_charges) WITH ORDINALITY x(item, o) WHERE user_id = p_person AND charge_id = v_charge_ids[x.o] AND x.item ? 'own';
    INSERT INTO public.recurring_charge_preferences(charge_id, user_id, upcoming, increased, unusual)
      SELECT v_charge_ids[x.o], p_person, p.upcoming, p.increased, p.unusual FROM jsonb_array_elements(v_charges) WITH ORDINALITY x(item, o)
      CROSS JOIN LATERAL jsonb_populate_record(NULL::public.recurring_charge_preferences, x.item->'own') p WHERE jsonb_typeof(x.item->'own') = 'object';
  END IF;

  -- A name the app has never seen, as in a backup from somewhere else.
  PERFORM public.upsert_global_merchant_pattern(x.name) FROM (SELECT DISTINCT data->>'description' AS name FROM pg_temp.restoring WHERE kind = 'transactions') x
    WHERE x.name IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.global_merchant_patterns g WHERE g.pattern = x.name);
  PERFORM public.save_net_worth_today(ARRAY[p_budget]);
  PERFORM public.mark_budget_resource(p_budget, r) FROM unnest(ARRAY['balances', 'envelopes', 'planning', 'transactions', 'imports', 'settings']) r;
  IF EXISTS (SELECT 1 FROM jsonb_each_text(public.budget_crossings(p_budget, p_budget)) x WHERE x.value::bigint > coalesce((v_crossed->>x.key)::bigint, 0)) THEN
    RAISE EXCEPTION 'Something restored would point at another budget' USING ERRCODE = 'RB002';
  END IF;
  PERFORM set_config('budget.restoring', '', true);
  RETURN (SELECT jsonb_build_object('accounts', coalesce(jsonb_object_agg(was, id::bigint) FILTER (WHERE kind = 'accounts'), '{}'), 'cards', coalesce(jsonb_object_agg(was, id::bigint) FILTER (WHERE kind = 'credit_cards'), '{}'))
    FROM pg_temp.restoring WHERE kind IN ('accounts', 'credit_cards') AND id IS NOT NULL);
EXCEPTION WHEN lock_not_available OR deadlock_detected THEN RETURN '{"problem": "busy"}';
END $$;

REVOKE ALL ON FUNCTION public.backup_tables(), public.unique_keys(regclass), public.restored_ids(jsonb, jsonb), public.restored_review(jsonb, jsonb, uuid),
  public.restore_backup(uuid, bigint, uuid, text[], text, bigint, jsonb, text[], date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.restore_backup(uuid, bigint, uuid, text[], text, bigint, jsonb, text[], date) TO service_role;

-- A restore needs to know where new ids come from. If it can't tell, this stops here and nothing changes.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.backup_tables() WHERE id_type <> 'uuid' AND pg_get_serial_sequence('public.' || kind, 'id') IS NULL) THEN RAISE EXCEPTION 'A table in backups has ids without a sequence'; END IF;
END $$;

-- Backup files hold everything in a budget, so only its owner can get at them directly, the same as the list of backups.
DO $$ BEGIN
  IF to_regclass('storage.objects') IS NULL THEN RETURN; END IF;
  DROP POLICY IF EXISTS "Users can upload backups for their accounts" ON storage.objects;
  DROP POLICY IF EXISTS "Users can download backups for their accounts" ON storage.objects;
  DROP POLICY IF EXISTS "Users can delete backups for their accounts" ON storage.objects;
  DROP POLICY IF EXISTS "Owners can use their budgets' backup files" ON storage.objects;
  CREATE POLICY "Owners can use their budgets' backup files" ON storage.objects FOR ALL TO authenticated
    USING (bucket_id = 'backups' AND (storage.foldername(name))[1] IN (SELECT id::text FROM public.budget_accounts WHERE owner_id = auth.uid()))
    WITH CHECK (bucket_id = 'backups' AND (storage.foldername(name))[1] IN (SELECT id::text FROM public.budget_accounts WHERE owner_id = auth.uid()));
END $$;

COMMIT;
