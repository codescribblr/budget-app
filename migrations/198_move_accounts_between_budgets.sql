-- =====================================================
-- Migration 198: Move accounts between budgets
-- =====================================================
-- Description: Moves bank accounts, cards, loans, property, envelopes and their
--              history from one budget to another budget the same person owns.
--              The rules are in docs/MULTIPLE_BUDGETS_PLAN.md, phase 4.
--
--              A moved record keeps its own id and only changes which budget it's
--              in. A link that would then cross from one budget into the other is
--              pointed at a matching record, or cleared. Balances never change, so
--              the two budgets add up to the same amount before and after.
--
--              Everything happens in one step. If any check fails, nothing moves.
--              What changed is written down, so a move can be undone.
--
--              Only the server can call these. It passes who is asking, and every
--              command checks that they own both budgets.
-- =====================================================
BEGIN;
SET LOCAL lock_timeout = '5s';

-- One row per move. The page makes the id, so pressing the button twice can't move twice.
CREATE TABLE public.account_moves (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  from_budget bigint NOT NULL REFERENCES public.budget_accounts(id) ON DELETE CASCADE,
  -- Empty when that budget is gone for good. Its name stays in the result.
  to_budget bigint REFERENCES public.budget_accounts(id) ON DELETE SET NULL,
  picks jsonb NOT NULL,
  -- What the person was shown: both budgets before and after, and what moved.
  result jsonb NOT NULL DEFAULT '{}',
  moved_at timestamptz NOT NULL DEFAULT now(),
  undone_at timestamptz,
  from_backup integer REFERENCES public.user_backups(id) ON DELETE SET NULL,
  to_backup integer REFERENCES public.user_backups(id) ON DELETE SET NULL
);
CREATE INDEX account_moves_owner ON public.account_moves(owner_id, moved_at DESC);
CREATE INDEX account_moves_from ON public.account_moves(from_budget);
CREATE INDEX account_moves_to ON public.account_moves(to_budget);

-- What a move changed, so it can be put back.
CREATE TABLE public.account_move_rows (
  move_id uuid NOT NULL REFERENCES public.account_moves(id) ON DELETE CASCADE,
  table_name text NOT NULL,
  row_id text NOT NULL,
  -- 'moved' is in the other budget now. 'changed' only had a link fixed. 'made' is new.
  -- 'dropped' was taken out, and "before" holds all of it.
  how text NOT NULL CHECK (how IN ('moved', 'changed', 'made', 'dropped')),
  before jsonb NOT NULL DEFAULT '{}',
  after jsonb NOT NULL DEFAULT '{}',
  -- What a moved record was like when the move finished. Different now means somebody changed it since.
  version jsonb,
  PRIMARY KEY (move_id, table_name, row_id)
);

ALTER TABLE public.account_moves ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.account_move_rows ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.account_moves, public.account_move_rows FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.account_moves, public.account_move_rows TO service_role;

-- Moving a property isn't news about what it's worth, so its "updated" date stays as it was. Restoring a backup says itself what that was.
DROP TRIGGER IF EXISTS update_non_cash_assets_updated_at ON public.non_cash_assets;
CREATE TRIGGER update_non_cash_assets_updated_at BEFORE UPDATE ON public.non_cash_assets
  FOR EACH ROW WHEN (OLD.account_id = NEW.account_id AND OLD.updated_at IS NOT DISTINCT FROM NEW.updated_at) EXECUTE FUNCTION public.update_updated_at_column();

-- Whose record it is in this budget: the person who added it, or the owner when that person can't open this one.
CREATE FUNCTION public.person_in_budget(p_budget bigint, p_person uuid) RETURNS uuid
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT CASE WHEN EXISTS (SELECT 1 FROM public.account_users WHERE account_id = p_budget AND user_id = p_person AND status = 'active') THEN p_person ELSE owner_id END
  FROM public.budget_accounts WHERE id = p_budget
$$;

-- =====================================================
-- Adding up and checking
-- =====================================================

-- What a budget adds up to. The same sums as src/lib/budget-totals.ts and src/lib/net-worth.ts.
CREATE FUNCTION public.budget_sums(p_budget bigint) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT to_jsonb(s) || jsonb_build_object('netWorth', s.accounts + s.assets - s.cards - s.loans, 'available', public.budget_available_money(p_budget))
  FROM (SELECT
    coalesce((SELECT sum(balance) FROM public.accounts WHERE account_id = p_budget AND include_in_totals), 0) AS accounts,
    coalesce((SELECT sum(greatest(0, coalesce(current_balance, credit_limit - available_credit))) FROM public.credit_cards WHERE account_id = p_budget), 0) AS cards,
    coalesce((SELECT sum(balance) FROM public.loans WHERE account_id = p_budget AND include_in_net_worth), 0) AS loans,
    coalesce((SELECT sum(current_value) FROM public.non_cash_assets WHERE account_id = p_budget), 0) AS assets) s
$$;

-- The column that says which budget a record is in. Where both exist, account_id is a bank account.
CREATE FUNCTION public.budget_column(p_table regclass) RETURNS text
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT attname::text FROM pg_catalog.pg_attribute WHERE attrelid = p_table AND attname IN ('budget_account_id', 'account_id') AND NOT attisdropped ORDER BY attname DESC LIMIT 1
$$;

-- Links from a record in one of these budgets to a record in a different budget, counted by kind.
-- There should be none, and a move is refused when it would leave more than there were.
-- The links are read from the database itself, so a table that's added later is covered too.
CREATE FUNCTION public.budget_crossings(p_one bigint, p_other bigint) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE l record; v_count bigint; v_found jsonb := '{}';
BEGIN
  FOR l IN
    WITH links AS MATERIALIZED (
      SELECT c.conrelid::regclass::text AS child, a.attname AS link, c.confrelid::regclass::text AS parent, k.attname AS parent_key,
        public.budget_column(c.conrelid) AS child_budget, public.budget_column(c.confrelid) AS parent_budget
      FROM pg_catalog.pg_constraint c JOIN pg_catalog.pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1] JOIN pg_catalog.pg_attribute k ON k.attrelid = c.confrelid AND k.attnum = c.confkey[1]
      WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace AND cardinality(c.conkey) = 1 AND c.confrelid <> 'public.budget_accounts'::regclass)
    SELECT child || '.' || link AS name, format('SELECT count(*) FROM %1$s c JOIN %2$s p ON p.%3$I = c.%4$I WHERE c.%5$I IN ($1, $2) AND p.%6$I <> c.%5$I', child, parent, parent_key, link, child_budget, parent_budget) AS question
    -- A balance history can still name a purchase that's in the other budget now, and a bank check the work of the AI app that made it.
    -- That's fine, because those are only looked up in the open budget.
    FROM links WHERE child_budget IS NOT NULL AND parent_budget IS NOT NULL AND NOT (child LIKE '%\_audit' AND parent LIKE '%transactions') AND parent NOT LIKE '%agent\_actions'
    -- A record with no budget of its own, such as one split of a purchase, can't tie together two that are in different ones.
    -- An alert can: the bill it was about may move, and the message that was sent stays where it was read.
    UNION ALL SELECT o.child || '.' || o.link || '.' || x.link, format('SELECT count(*) FROM %1$s p JOIN %2$s c ON c.%3$I = p.%4$I JOIN %5$s q ON q.%6$I = c.%7$I WHERE p.%8$I IN ($1, $2) AND q.%9$I <> p.%8$I',
      o.parent, o.child, o.link, o.parent_key, x.parent, x.parent_key, x.link, o.parent_budget, x.parent_budget)
    FROM links o JOIN links x ON x.child = o.child AND x.link <> o.link WHERE o.child_budget IS NULL AND o.parent_budget IS NOT NULL AND x.parent_budget IS NOT NULL AND o.child NOT LIKE '%account\_moves' AND o.child NOT LIKE '%recurring\_charge\_alerts'
    -- A bank connection keeps its links in a list.
    UNION ALL SELECT 'plaid_items.mappings', 'SELECT count(*) FROM public.plaid_items i CROSS JOIN LATERAL jsonb_array_elements(i.mappings) m
      LEFT JOIN public.credit_cards c ON m->>''kind'' = ''credit_card'' AND c.id = (m->>''target'')::bigint LEFT JOIN public.accounts a ON m->>''kind'' <> ''credit_card'' AND a.id = (m->>''target'')::bigint
      WHERE i.account_id IN ($1, $2) AND i.lifecycle <> ''disconnected'' AND coalesce(a.account_id, c.account_id) <> i.account_id'
  LOOP
    EXECUTE l.question INTO v_count USING p_one, p_other;
    IF v_count > 0 THEN v_found := v_found || jsonb_build_object(replace(l.name, 'public.', ''), v_count); END IF;
  END LOOP;
  RETURN v_found;
END $$;

-- Stops everything unless two budgets still add up to what they did together, to the cent,
-- and nothing points from one to the other that didn't before.
CREATE FUNCTION public.check_moved(p_one bigint, p_other bigint, p_one_before jsonb, p_other_before jsonb, p_crossed_before jsonb) RETURNS void
LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE v_one jsonb := public.budget_sums(p_one); v_other jsonb := public.budget_sums(p_other); v_crossed jsonb := public.budget_crossings(p_one, p_other); v_sum text;
BEGIN
  FOR v_sum IN SELECT jsonb_object_keys(v_one) LOOP
    IF (v_one->>v_sum)::numeric + (v_other->>v_sum)::numeric <> (p_one_before->>v_sum)::numeric + (p_other_before->>v_sum)::numeric THEN
      RAISE EXCEPTION 'The total changed: %', v_sum USING ERRCODE = 'MV001';
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM jsonb_each_text(v_crossed) n WHERE n.value::bigint > coalesce((p_crossed_before->>n.key)::bigint, 0)) THEN
    RAISE EXCEPTION 'Links between the budgets: %', v_crossed USING ERRCODE = 'MV001', DETAIL = v_crossed;
  END IF;
END $$;

-- What a record is like, to tell whether somebody changed it. The app itself updates some columns, such as whether a goal is overdue,
-- so those don't count. Neither does who added it. A purchase comes with its parts and tags, and there are many, so those are kept short.
-- Saving a purchase makes its parts and tags again, so their ids say whether somebody did.
CREATE FUNCTION public.record_version(p_table text, p_row jsonb) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT CASE WHEN p_table = 'transactions' THEN jsonb_build_object('purchase', md5(jsonb_build_array(p_row->'date', p_row->'description', p_row->'total_amount', p_row->'transaction_type', p_row->'is_historical',
      p_row->'budget_account_id', p_row->'account_id', p_row->'credit_card_id', p_row->'merchant_group_id', p_row->'merchant_override_id',
      (SELECT jsonb_agg(jsonb_build_array(s.id, s.category_id, s.amount) ORDER BY s.id) FROM public.transaction_splits s WHERE s.transaction_id = (p_row->>'id')::bigint),
      (SELECT jsonb_agg(jsonb_build_array(x.id, x.tag_id, x.split_id) ORDER BY x.id) FROM public.transaction_tags x WHERE x.transaction_id = (p_row->>'id')::bigint))::text))
    ELSE p_row - ARRAY['revision', 'user_id', 'updated_at', 'sort_order', 'status', 'rentcast_last_sync_at', 'rentcast_last_error'] END
$$;

-- Whether a record is still what it was. A column that was added to the database since says nothing about that.
CREATE FUNCTION public.same_version(p_was jsonb, p_now jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT p_now IS NOT NULL AND NOT EXISTS (SELECT 1 FROM jsonb_each(p_was) w WHERE p_now ? w.key AND p_now->w.key <> w.value)
$$;

-- Keeps two budgets still until the caller is done, so no bank update, import or other move can change them halfway.
-- False when the person doesn't own both.
CREATE FUNCTION public.hold_own_budgets(p_owner uuid, p_one bigint, p_other bigint) RETURNS boolean
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF (SELECT count(*) FROM public.budget_accounts WHERE id IN (p_one, p_other) AND owner_id = p_owner AND deleted_at IS NULL) <> 2 THEN RETURN false; END IF;
  -- A bank update locks its connection first and the budget second, so this does too.
  PERFORM 1 FROM public.plaid_items WHERE account_id IN (p_one, p_other) ORDER BY id FOR UPDATE;
  PERFORM 1 FROM public.budget_accounts WHERE id IN (p_one, p_other) ORDER BY id FOR UPDATE;
  RETURN (SELECT count(*) FROM public.budget_accounts WHERE id IN (p_one, p_other) AND owner_id = p_owner AND deleted_at IS NULL) = 2;
END $$;

-- Today's net worth for these budgets, so the line for all of them together has no jump. The nightly job uses this too,
-- and waits for a move to finish instead of saving what a budget was worth halfway.
CREATE FUNCTION public.save_net_worth_today(p_budgets bigint[]) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM 1 FROM public.budget_accounts WHERE id = ANY (p_budgets) ORDER BY id FOR SHARE;
  INSERT INTO public.net_worth_snapshots(budget_account_id, snapshot_date, total_accounts, total_credit_cards, total_loans, total_assets, net_worth)
  SELECT b, (now() AT TIME ZONE 'UTC')::date, (s->>'accounts')::numeric, (s->>'cards')::numeric, (s->>'loans')::numeric, (s->>'assets')::numeric, (s->>'netWorth')::numeric
  FROM unnest(p_budgets) b CROSS JOIN LATERAL public.budget_sums(b) s
  ON CONFLICT (budget_account_id, snapshot_date) DO UPDATE SET total_accounts = excluded.total_accounts, total_credit_cards = excluded.total_credit_cards,
    total_loans = excluded.total_loans, total_assets = excluded.total_assets, net_worth = excluded.net_worth;
END $$;

-- =====================================================
-- The small steps a move is made of. Each one writes down what it changed.
-- =====================================================

CREATE FUNCTION public.move_ids(p_picks jsonb, p_kind text) RETURNS bigint[]
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT ARRAY(SELECT DISTINCT value::bigint FROM jsonb_array_elements_text(coalesce(p_picks->p_kind, '[]')) ORDER BY 1)
$$;

-- Puts these records in another budget. What somebody added who can't open that one becomes the owner's there: the app shows
-- some things, such as saved file layouts, only to whoever added them, and sends them the reminders about their bills.
CREATE FUNCTION public.move_rows(p_move uuid, p_table text, p_budget text, p_to bigint, p_ids bigint[]) RETURNS void
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  EXECUTE format($q$
    WITH chosen AS (SELECT t.id, t.%2$I AS was FROM unnest($1) m(id) JOIN public.%1$I t ON t.id = m.id),
    noted AS (INSERT INTO public.account_move_rows(move_id, table_name, row_id, how, before, after)
      SELECT $2, %1$L, id, 'moved', jsonb_build_object(%2$L, was), jsonb_build_object(%2$L, $3) FROM chosen
      ON CONFLICT (move_id, table_name, row_id) DO UPDATE SET how = 'moved', before = excluded.before || account_move_rows.before, after = account_move_rows.after || excluded.after)
    UPDATE public.%1$I t SET %2$I = $3 FROM chosen WHERE t.id = chosen.id $q$, p_table, p_budget) USING p_ids, p_move, p_to;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid = format('public.%I', p_table)::regclass AND attname = 'user_id' AND NOT attisdropped) THEN RETURN; END IF;
  EXECUTE format($q$
    WITH people AS MATERIALIZED (SELECT user_id AS was, public.person_in_budget($3, user_id) AS now_is FROM (SELECT DISTINCT t.user_id FROM unnest($1) m(id) JOIN public.%1$I t ON t.id = m.id) x),
    chosen AS (SELECT t.id, p.was, p.now_is FROM unnest($1) m(id) JOIN public.%1$I t ON t.id = m.id JOIN people p ON p.was = t.user_id AND p.now_is <> p.was),
    noted AS (UPDATE public.account_move_rows r SET before = r.before || jsonb_build_object('user_id', c.was), after = r.after || jsonb_build_object('user_id', c.now_is)
      FROM chosen c WHERE r.move_id = $2 AND r.table_name = %1$L AND r.row_id = c.id::text)
    UPDATE public.%1$I t SET user_id = chosen.now_is FROM chosen WHERE t.id = chosen.id $q$, p_table) USING p_ids, p_move, p_to;
END $$;

-- Points one link on these records somewhere else. The map goes from the old id to the new one, or to null to clear it.
CREATE FUNCTION public.move_links(p_move uuid, p_table text, p_link text, p_map jsonb, p_ids text[]) RETURNS void
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_id_type text;
BEGIN
  IF coalesce(cardinality(p_ids), 0) = 0 THEN RETURN; END IF;
  SELECT format_type(atttypid, NULL) INTO STRICT v_id_type FROM pg_catalog.pg_attribute WHERE attrelid = format('public.%I', p_table)::regclass AND attname = 'id';
  EXECUTE format($q$
    WITH chosen AS (SELECT t.id, t.%2$I AS old_link, x.value::bigint AS new_link FROM unnest($1::%3$s[]) m(id) JOIN public.%1$I t ON t.id = m.id JOIN jsonb_each_text($3) x ON x.key = t.%2$I::text),
    noted AS (INSERT INTO public.account_move_rows(move_id, table_name, row_id, how, before, after)
      SELECT $2, %1$L, id, 'changed', jsonb_build_object(%2$L, old_link), jsonb_build_object(%2$L, new_link) FROM chosen
      ON CONFLICT (move_id, table_name, row_id) DO UPDATE SET before = excluded.before || account_move_rows.before, after = account_move_rows.after || excluded.after)
    UPDATE public.%1$I t SET %2$I = chosen.new_link FROM chosen WHERE t.id = chosen.id $q$, p_table, p_link, v_id_type) USING p_ids, p_move, p_map;
END $$;

-- Fixes a link that now goes from one of these budgets into the other: to its stand-in from the map, or to nothing.
CREATE FUNCTION public.move_crossed(p_move uuid, p_table text, p_budget text, p_link text, p_parent text, p_one bigint, p_other bigint, p_map jsonb DEFAULT '{}', p_parent_budget text DEFAULT 'account_id') RETURNS void
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_ids text[]; v_map jsonb;
BEGIN
  EXECUTE format($q$SELECT array_agg(c.id::text), jsonb_object_agg(p.id, $3->p.id::text) FROM public.%1$I c JOIN public.%2$I p ON p.id = c.%3$I
    WHERE c.%4$I IN ($1, $2) AND p.%5$I IN ($1, $2) AND p.%5$I <> c.%4$I $q$, p_table, p_parent, p_link, p_budget, p_parent_budget)
    INTO v_ids, v_map USING p_one, p_other, p_map;
  PERFORM public.move_links(p_move, p_table, p_link, v_map, v_ids);
END $$;

-- Takes these records out, and keeps all of each one.
CREATE FUNCTION public.move_drop(p_move uuid, p_table text, p_key text, p_ids bigint[]) RETURNS void
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  EXECUTE format($q$WITH gone AS (DELETE FROM public.%1$I WHERE %2$I = ANY ($1) RETURNING *)
    INSERT INTO public.account_move_rows(move_id, table_name, row_id, how, before) SELECT $2, %1$L, %2$I, 'dropped', to_jsonb(gone) FROM gone $q$, p_table, p_key) USING p_ids, p_move;
END $$;

-- Copies one record with every column it has, except for what's in p_set.
CREATE FUNCTION public.move_copy(p_move uuid, p_table text, p_id bigint, p_set jsonb) RETURNS bigint
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_columns text; v_made bigint;
BEGIN
  SELECT string_agg(quote_ident(attname), ', ' ORDER BY attnum) INTO STRICT v_columns FROM pg_catalog.pg_attribute
    WHERE attrelid = format('public.%I', p_table)::regclass AND attnum > 0 AND NOT attisdropped AND attgenerated = '' AND attname <> 'id';
  EXECUTE format('INSERT INTO public.%1$I (%2$s) SELECT %2$s FROM jsonb_populate_record(NULL::public.%1$I, (SELECT to_jsonb(t) FROM public.%1$I t WHERE t.id = $1) || $2) RETURNING id', p_table, v_columns)
    INTO STRICT v_made USING p_id, p_set;
  INSERT INTO public.account_move_rows(move_id, table_name, row_id, how) VALUES (p_move, p_table, v_made, 'made');
  RETURN v_made;
END $$;

-- The envelope that stands in for this one in the other budget, for purchases that need it there:
-- one with the same name, or else a new one with nothing in it.
CREATE FUNCTION public.move_envelope(p_move uuid, p_id bigint, p_budget bigint, p_owner uuid, p_keep_open boolean) RETURNS bigint
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE o public.categories; v_twin bigint;
BEGIN
  SELECT * INTO STRICT o FROM public.categories WHERE id = p_id;
  IF o.is_buffer THEN o.is_system := false; END IF;
  SELECT id INTO v_twin FROM public.categories WHERE account_id = p_budget AND lower(btrim(name)) = lower(btrim(o.name)) AND (is_system = o.is_system OR is_buffer) ORDER BY is_archived, id LIMIT 1;
  IF FOUND THEN RETURN v_twin; END IF;
  RETURN public.move_copy(p_move, 'categories', p_id, jsonb_build_object('account_id', p_budget, 'user_id', p_owner, 'current_balance', 0, 'monthly_amount', 0,
    'monthly_target', NULL, 'annual_target', NULL, 'target_balance', NULL, 'is_goal', false, 'is_system', o.is_system, 'is_buffer', false, 'notes', NULL,
    -- A built-in one has to work there from now on. Any other is only for old purchases.
    'is_archived', o.is_archived OR NOT (o.is_system AND p_keep_open)));
END $$;

-- The same merchant in the other budget, matched the way an import matches it, or a new one.
CREATE FUNCTION public.move_merchant(p_move uuid, p_id bigint, p_budget bigint, p_owner uuid) RETURNS bigint
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE o public.merchant_groups; v_twin bigint;
BEGIN
  SELECT * INTO STRICT o FROM public.merchant_groups WHERE id = p_id;
  SELECT id INTO v_twin FROM public.merchant_groups
    WHERE account_id = p_budget AND user_id = p_owner AND (global_merchant_id = o.global_merchant_id OR lower(display_name) = lower(o.display_name))
    ORDER BY (global_merchant_id = o.global_merchant_id) DESC NULLS LAST, (display_name = o.display_name) DESC, id LIMIT 1;
  IF FOUND THEN RETURN v_twin; END IF;
  RETURN public.move_copy(p_move, 'merchant_groups', p_id, jsonb_build_object('account_id', p_budget, 'user_id', p_owner));
END $$;

-- The same tag in the other budget, or a new one with its rules. A rule about one envelope only works where that envelope is.
CREATE FUNCTION public.move_tag(p_move uuid, p_id bigint, p_budget bigint, p_owner uuid) RETURNS bigint
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_twin bigint;
BEGIN
  SELECT t.id INTO v_twin FROM public.tags t JOIN public.tags o ON o.id = p_id AND lower(o.name) = lower(t.name) WHERE t.account_id = p_budget;
  IF FOUND THEN RETURN v_twin; END IF;
  v_twin := public.move_copy(p_move, 'tags', p_id, jsonb_build_object('account_id', p_budget, 'user_id', p_owner));
  PERFORM public.move_copy(p_move, 'tag_rules', r.id, jsonb_build_object('account_id', p_budget, 'user_id', p_owner, 'tag_id', v_twin))
    FROM public.tag_rules r WHERE r.tag_id = p_id AND NOT (r.rule_type = 'category' AND r.rule_value ~ '^\d+$');
  RETURN v_twin;
END $$;

-- The same file layout in the other budget, or a new one.
CREATE FUNCTION public.move_layout(p_move uuid, p_id bigint, p_budget bigint, p_owner uuid) RETURNS bigint
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_twin bigint;
BEGIN
  SELECT t.id INTO v_twin FROM public.csv_import_templates t JOIN public.csv_import_templates o ON o.id = p_id AND o.fingerprint = t.fingerprint
    WHERE t.account_id = p_budget AND t.target_account_id IS NULL AND t.target_credit_card_id IS NULL ORDER BY t.id LIMIT 1;
  IF FOUND THEN RETURN v_twin; END IF;
  RETURN public.move_copy(p_move, 'csv_import_templates', p_id, jsonb_build_object('account_id', p_budget, 'user_id', p_owner, 'target_account_id', NULL, 'target_credit_card_id', NULL));
END $$;

-- Where finished imports say they came from, in the other budget. Uploaded files share one source per budget.
-- A bank connection or an address that stays behind leaves its history under a closed one.
CREATE FUNCTION public.move_import_source(p_move uuid, p_id bigint, p_budget bigint, p_owner uuid) RETURNS bigint
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE o public.automatic_import_setups; v_twin bigint; v_set jsonb;
BEGIN
  SELECT * INTO STRICT o FROM public.automatic_import_setups WHERE id = p_id;
  v_set := jsonb_build_object('account_id', p_budget, 'user_id', p_owner, 'created_by', p_owner, 'target_account_id', NULL, 'target_credit_card_id', NULL,
    'csv_mapping_template_id', NULL, 'source_config', '{}'::jsonb, 'last_error', NULL, 'error_count', 0);
  IF o.source_type = 'manual' THEN
    SELECT id INTO v_twin FROM public.automatic_import_setups WHERE account_id = p_budget AND source_type = 'manual' ORDER BY id LIMIT 1;
    v_set := v_set || jsonb_build_object('source_identifier', 'manual-' || p_budget, 'is_active', true);
  ELSE
    SELECT id INTO v_twin FROM public.automatic_import_setups WHERE account_id = p_budget AND source_type = 'archived' AND source_identifier = 'archived-' || p_id ORDER BY id LIMIT 1;
    v_set := v_set || jsonb_build_object('source_type', 'archived', 'source_identifier', 'archived-' || p_id, 'is_active', false,
      'integration_name', coalesce(o.bank_name, o.integration_name, 'Bank') || CASE WHEN o.source_type = 'archived' THEN '' ELSE ' import history' END,
      'account_numbers', NULL, 'estimated_monthly_cost', NULL, 'last_month_transaction_count', 0);
  END IF;
  RETURN coalesce(v_twin, public.move_copy(p_move, 'automatic_import_setups', p_id, v_set));
END $$;

-- Records that belong to one other record, such as an account's balance history, go wherever that record is.
CREATE FUNCTION public.move_followers(p_one bigint, p_other bigint) RETURNS void
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE l record;
BEGIN
  FOR l IN SELECT * FROM (VALUES
    ('account_balance_audit', 'budget_account_id', 'account_id', 'accounts', 'account_id'),
    ('credit_card_balance_audit', 'budget_account_id', 'credit_card_id', 'credit_cards', 'account_id'),
    ('loan_balance_audit', 'budget_account_id', 'loan_id', 'loans', 'account_id'),
    ('asset_value_audit', 'budget_account_id', 'asset_id', 'non_cash_assets', 'account_id'),
    ('rentcast_valuations', 'account_id', 'asset_id', 'non_cash_assets', 'account_id'),
    ('category_balance_audit', 'account_id', 'category_id', 'categories', 'account_id'),
    ('category_monthly_funding', 'account_id', 'category_id', 'categories', 'account_id'),
    ('transaction_category_evidence', 'account_id', 'transaction_id', 'transactions', 'budget_account_id'),
    ('merchant_recommendations', 'account_id', 'transaction_id', 'transactions', 'budget_account_id'),
    ('recurring_missed_occurrences', 'budget_account_id', 'recurring_transaction_id', 'recurring_transactions', 'budget_account_id')
  ) AS links(child, child_budget, link, parent, parent_budget) LOOP
    EXECUTE format('UPDATE public.%1$I c SET %2$I = p.%5$I FROM public.%4$I p WHERE p.id = c.%3$I AND c.%2$I IN ($1, $2) AND p.%5$I IN ($1, $2) AND p.%5$I <> c.%2$I',
      l.child, l.child_budget, l.link, l.parent, l.parent_budget) USING p_one, p_other;
  END LOOP;
  UPDATE public.account_checks c SET budget_account_id = p.budget
  FROM (SELECT 'bank_account' AS kind, id, account_id AS budget FROM public.accounts WHERE account_id IN (p_one, p_other)
    UNION ALL SELECT 'credit_card', id, account_id FROM public.credit_cards WHERE account_id IN (p_one, p_other)
    UNION ALL SELECT 'loan', id, account_id FROM public.loans WHERE account_id IN (p_one, p_other)
    UNION ALL SELECT 'other_asset', id, account_id FROM public.non_cash_assets WHERE account_id IN (p_one, p_other)) p
  WHERE c.kind = p.kind AND c.record_id = p.id AND c.budget_account_id IN (p_one, p_other) AND c.budget_account_id <> p.budget;
END $$;

-- =====================================================
-- The move
-- =====================================================

-- Moves everything picked and answers with what it did, or with {"problem": ...} and nothing done.
-- preview_account_move runs this too and then takes it all back, so a preview can't be wrong about the move.
CREATE FUNCTION public.run_account_move(p_move uuid, p_owner uuid, p_from bigint, p_to bigint, p_picks jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_accounts bigint[] := public.move_ids(p_picks, 'accounts');
  v_cards bigint[] := public.move_ids(p_picks, 'cards');
  v_loans bigint[] := public.move_ids(p_picks, 'loans');
  v_assets bigint[] := public.move_ids(p_picks, 'assets');
  v_envelopes bigint[] := public.move_ids(p_picks, 'envelopes');
  v_income bigint[] := public.move_ids(p_picks, 'income');
  v_checks bigint[] := public.move_ids(p_picks, 'checks');
  v_mixed bigint[] := public.move_ids(p_picks, 'transactions');
  v_transactions bigint[];
  v_goals bigint[];
  v_setups bigint[];
  v_queue bigint[];
  v_rules bigint[];
  v_items bigint[];
  v_charges bigint[];
  v_fresh bigint[];
  -- Each of these goes from an old id to the id that stands in for it.
  v_twins jsonb;
  v_back jsonb;
  v_merchants jsonb;
  v_tags jsonb;
  v_map jsonb;
  v_waiting jsonb;
  v_same jsonb;
  v_emails jsonb;
  v_banks jsonb;
  v_tools jsonb;
  v_from jsonb;
  v_to jsonb;
  v_from_after jsonb;
  v_to_after jsonb;
  v_crossed jsonb;
  v_result jsonb;
  v_already int;
  v_ids text[];
  v_link text;
  v_table text;
  v_row record;
BEGIN
  IF cardinality(v_accounts || v_cards || v_loans || v_assets || v_envelopes || v_income || v_checks) = 0 THEN RETURN '{"problem": "nothing"}'; END IF;
  -- Every pick still has to be in this budget. Its own envelopes for transfers and the income buffer always stay.
  IF (SELECT count(*) FROM public.accounts WHERE id = ANY (v_accounts) AND account_id = p_from) <> cardinality(v_accounts)
    OR (SELECT count(*) FROM public.credit_cards WHERE id = ANY (v_cards) AND account_id = p_from) <> cardinality(v_cards)
    OR (SELECT count(*) FROM public.loans WHERE id = ANY (v_loans) AND account_id = p_from) <> cardinality(v_loans)
    OR (SELECT count(*) FROM public.non_cash_assets WHERE id = ANY (v_assets) AND account_id = p_from) <> cardinality(v_assets)
    OR (SELECT count(*) FROM public.categories WHERE id = ANY (v_envelopes) AND account_id = p_from AND NOT coalesce(is_buffer, false) AND NOT (is_system AND name = 'Transfer')) <> cardinality(v_envelopes)
    OR (SELECT count(*) FROM public.income_streams WHERE id = ANY (v_income) AND account_id = p_from) <> cardinality(v_income)
    OR (SELECT count(*) FROM public.pending_checks WHERE id = ANY (v_checks) AND account_id = p_from) <> cardinality(v_checks)
    OR (SELECT count(*) FROM public.transactions WHERE id = ANY (v_mixed) AND budget_account_id = p_from AND account_id IS NULL AND credit_card_id IS NULL) <> cardinality(v_mixed)
  THEN RETURN '{"problem": "gone"}'; END IF;

  -- A purchase goes with its account or card. One with neither goes when all of its envelopes do, or when it was picked.
  SELECT coalesce(array_agg(t.id), '{}') INTO v_transactions FROM public.transactions t
  WHERE t.budget_account_id = p_from AND (t.account_id = ANY (v_accounts) OR t.credit_card_id = ANY (v_cards) OR (t.account_id IS NULL AND t.credit_card_id IS NULL AND (t.id = ANY (v_mixed)
    OR (EXISTS (SELECT 1 FROM public.transaction_splits s WHERE s.transaction_id = t.id) AND NOT EXISTS (SELECT 1 FROM public.transaction_splits s WHERE s.transaction_id = t.id AND NOT s.category_id = ANY (v_envelopes))))));

  -- A goal goes with what it tracks.
  v_goals := ARRAY(SELECT id FROM public.goals WHERE account_id = p_from AND (linked_account_id = ANY (v_accounts) OR linked_credit_card_id = ANY (v_cards)
    OR linked_loan_id = ANY (v_loans) OR linked_non_cash_asset_id = ANY (v_assets) OR linked_category_id = ANY (v_envelopes)));

  -- An address for emailed statements goes with the account it's for. One that isn't for any account goes when all it brought in did.
  v_setups := ARRAY(SELECT s.id FROM public.automatic_import_setups s WHERE s.account_id = p_from AND s.source_type NOT IN ('manual', 'plaid')
    AND (s.target_account_id = ANY (v_accounts) OR s.target_credit_card_id = ANY (v_cards) OR (s.target_account_id IS NULL AND s.target_credit_card_id IS NULL
      AND EXISTS (SELECT 1 FROM public.queued_imports q WHERE q.import_setup_id = s.id AND (q.target_account_id = ANY (v_accounts) OR q.target_credit_card_id = ANY (v_cards)))
      AND NOT EXISTS (SELECT 1 FROM public.queued_imports q WHERE q.import_setup_id = s.id
        AND ((q.target_account_id IS NOT NULL AND NOT q.target_account_id = ANY (v_accounts)) OR (q.target_credit_card_id IS NOT NULL AND NOT q.target_credit_card_id = ANY (v_cards)))))));

  -- What's waiting for review has envelopes and merchants still to be decided, so a person finishes that first.
  SELECT jsonb_agg(jsonb_build_object('name', name, 'count', n) ORDER BY name) INTO v_waiting FROM (
    SELECT coalesce(a.name, c.name, s.bank_name, s.integration_name, 'Imports') AS name, count(*) AS n
    FROM public.queued_imports q JOIN public.automatic_import_setups s ON s.id = q.import_setup_id
    LEFT JOIN public.accounts a ON a.id = q.target_account_id LEFT JOIN public.credit_cards c ON c.id = q.target_credit_card_id
    WHERE q.account_id = p_from AND q.status IN ('pending', 'reviewing') AND (q.target_account_id = ANY (v_accounts) OR q.target_credit_card_id = ANY (v_cards) OR q.import_setup_id = ANY (v_setups))
    GROUP BY 1) w;
  IF v_waiting IS NOT NULL THEN RETURN jsonb_build_object('problem', 'waiting', 'waiting', v_waiting); END IF;

  v_from := public.budget_sums(p_from);
  v_to := public.budget_sums(p_to);
  v_crossed := public.budget_crossings(p_from, p_to);
  -- Which purchases a person has confirmed the envelope of. New merchant and envelope ids mustn't make those look unconfirmed.
  v_fresh := ARRAY(SELECT e.transaction_id FROM public.transaction_category_evidence e WHERE e.account_id IN (p_from, p_to) AND e.signature = public.transaction_category_signature(e.transaction_id));
  SELECT jsonb_agg(c.name ORDER BY c.name) INTO v_same FROM public.categories c WHERE c.id = ANY (v_envelopes) AND EXISTS (
    SELECT 1 FROM public.categories o WHERE o.account_id = p_to AND NOT o.is_archived AND lower(btrim(o.name)) = lower(btrim(c.name)));
  SELECT jsonb_agg(jsonb_build_object('name', coalesce(s.bank_name, s.integration_name, 'Emailed statements'), 'moved', s.id = ANY (v_setups)) ORDER BY s.id) INTO v_emails FROM public.automatic_import_setups s
    WHERE s.account_id = p_from AND s.is_active AND s.source_type NOT IN ('manual', 'plaid', 'archived') AND (s.id = ANY (v_setups)
      OR EXISTS (SELECT 1 FROM public.queued_imports q WHERE q.import_setup_id = s.id AND (q.target_account_id = ANY (v_accounts) OR q.target_credit_card_id = ANY (v_cards))));

  PERFORM public.move_rows(p_move, 'accounts', 'account_id', p_to, v_accounts);
  PERFORM public.move_rows(p_move, 'credit_cards', 'account_id', p_to, v_cards);
  PERFORM public.move_rows(p_move, 'loans', 'account_id', p_to, v_loans);
  PERFORM public.move_rows(p_move, 'non_cash_assets', 'account_id', p_to, v_assets);
  PERFORM public.move_rows(p_move, 'categories', 'account_id', p_to, v_envelopes);
  PERFORM public.move_rows(p_move, 'income_streams', 'account_id', p_to, v_income);
  PERFORM public.move_rows(p_move, 'pending_checks', 'account_id', p_to, v_checks);
  PERFORM public.move_rows(p_move, 'goals', 'account_id', p_to, v_goals);
  PERFORM public.move_rows(p_move, 'transactions', 'budget_account_id', p_to, v_transactions);
  PERFORM public.move_crossed(p_move, 'goals', 'account_id', 'funding_category_id', 'categories', p_from, p_to);
  PERFORM public.move_crossed(p_move, 'accounts', 'account_id', 'linked_goal_id', 'goals', p_from, p_to);
  PERFORM public.move_crossed(p_move, 'loans', 'account_id', 'linked_non_cash_asset_id', 'non_cash_assets', p_from, p_to);
  PERFORM public.move_crossed(p_move, 'income_streams', 'account_id', 'linked_non_cash_asset_id', 'non_cash_assets', p_from, p_to);

  -- Purchases that moved, in an envelope that stayed.
  SELECT coalesce(jsonb_object_agg(id, public.move_envelope(p_move, id, p_to, p_owner, true)), '{}') INTO v_twins FROM (
    SELECT DISTINCT c.id FROM unnest(v_transactions) m(id) JOIN public.transaction_splits s ON s.transaction_id = m.id JOIN public.categories c ON c.id = s.category_id WHERE c.account_id = p_from ORDER BY 1) x;
  PERFORM public.move_links(p_move, 'transaction_splits', 'category_id', v_twins, ARRAY(SELECT s.id::text FROM unnest(v_transactions) m(id) JOIN public.transaction_splits s ON s.transaction_id = m.id));
  -- Purchases that stayed, in an envelope that moved.
  SELECT coalesce(jsonb_object_agg(id, public.move_envelope(p_move, id, p_from, p_owner, false)), '{}') INTO v_back FROM (
    SELECT DISTINCT s.category_id AS id FROM public.transaction_splits s JOIN public.transactions t ON t.id = s.transaction_id WHERE s.category_id = ANY (v_envelopes) AND t.budget_account_id = p_from ORDER BY 1) x;
  PERFORM public.move_links(p_move, 'transaction_splits', 'category_id', v_back, ARRAY(
    SELECT s.id::text FROM public.transaction_splits s JOIN public.transactions t ON t.id = s.transaction_id WHERE s.category_id = ANY (v_envelopes) AND t.budget_account_id = p_from));
  v_twins := v_twins || v_back;
  FOREACH v_link IN ARRAY ARRAY['suggested_category_id', 'user_chosen_category_id'] LOOP
    EXECUTE format('SELECT array_agg(h.id::text), jsonb_object_agg(c.id, $3->c.id::text) FROM public.ai_categorization_history h JOIN public.transactions t ON t.id = h.transaction_id JOIN public.categories c ON c.id = h.%I
      WHERE t.budget_account_id IN ($1, $2) AND c.account_id IN ($1, $2) AND c.account_id <> t.budget_account_id', v_link) INTO v_ids, v_map USING p_from, p_to, v_twins;
    PERFORM public.move_links(p_move, 'ai_categorization_history', v_link, v_map, v_ids);
  END LOOP;

  -- Recurring charges the older search found go with their account, or with their envelope when they have none.
  v_items := ARRAY(SELECT id FROM public.recurring_transactions WHERE budget_account_id = p_from AND (account_id = ANY (v_accounts) OR credit_card_id = ANY (v_cards)
    OR (account_id IS NULL AND credit_card_id IS NULL AND category_id = ANY (v_envelopes))));
  PERFORM public.move_rows(p_move, 'recurring_transactions', 'budget_account_id', p_to, v_items);
  PERFORM public.move_crossed(p_move, 'recurring_transactions', 'budget_account_id', 'category_id', 'categories', p_from, p_to, v_twins);
  PERFORM public.move_drop(p_move, 'recurring_transaction_matches', 'id', ARRAY(SELECT x.id FROM public.recurring_transaction_matches x JOIN public.recurring_transactions r ON r.id = x.recurring_transaction_id
    JOIN public.transactions t ON t.id = x.transaction_id WHERE r.budget_account_id IN (p_from, p_to) AND t.budget_account_id <> r.budget_account_id));
  -- One the newer search found moves when all its payments did. Each budget searches again after this and finds the rest.
  v_charges := ARRAY(SELECT r.id FROM public.recurring_charges r WHERE r.budget_account_id = p_from AND EXISTS (SELECT 1 FROM public.recurring_charge_transactions x WHERE x.charge_id = r.id)
    AND NOT EXISTS (SELECT 1 FROM public.recurring_charge_transactions x JOIN public.transactions t ON t.id = x.transaction_id WHERE x.charge_id = r.id AND t.budget_account_id = p_from));
  PERFORM public.move_rows(p_move, 'recurring_charges', 'budget_account_id', p_to, v_charges);
  PERFORM public.move_drop(p_move, 'recurring_charge_transactions', 'transaction_id', ARRAY(SELECT x.transaction_id FROM public.recurring_charge_transactions x JOIN public.recurring_charges r ON r.id = x.charge_id
    JOIN public.transactions t ON t.id = x.transaction_id WHERE r.budget_account_id IN (p_from, p_to) AND t.budget_account_id <> r.budget_account_id));
  IF cardinality(v_transactions || v_items) > 0 THEN
    -- Price changes from before this date never send an alert, so nobody hears about an old one twice.
    INSERT INTO public.recurring_charge_budgets(budget_account_id, system) SELECT p_to, 'new' FROM public.recurring_charge_budgets WHERE budget_account_id = p_from AND system = 'new'
    ON CONFLICT (budget_account_id) DO UPDATE SET switched_at = now() WHERE recurring_charge_budgets.system = 'new';
  END IF;

  -- Merchants, with the descriptions they're known by, and what the app learned about the envelopes that moved.
  v_rules := ARRAY(SELECT id FROM public.merchant_category_rules WHERE category_id = ANY (v_envelopes) AND account_id = p_from);
  SELECT coalesce(jsonb_object_agg(id, public.move_merchant(p_move, id, p_to, p_owner)), '{}') INTO v_merchants FROM (
    SELECT DISTINCT g.id FROM public.merchant_groups g JOIN (
      SELECT t.merchant_group_id AS id FROM unnest(v_transactions) m(id) JOIN public.transactions t ON t.id = m.id
      UNION SELECT r.merchant_group_id FROM public.merchant_category_rules r WHERE r.id = ANY (v_rules)
      UNION SELECT r.merchant_group_id FROM public.recurring_transactions r WHERE r.id = ANY (v_items)) used ON used.id = g.id
    WHERE g.account_id = p_from ORDER BY 1) x;
  WITH copied AS (
    INSERT INTO public.merchant_mappings(account_id, user_id, merchant_group_id, pattern, normalized_pattern, is_automatic, confidence_score)
    SELECT DISTINCT ON (m.pattern) p_to, p_owner, (v_merchants->>m.merchant_group_id::text)::bigint, m.pattern, m.normalized_pattern, m.is_automatic, m.confidence_score
    FROM public.merchant_mappings m WHERE m.account_id = p_from AND v_merchants ? m.merchant_group_id::text
      AND m.pattern IN (SELECT t.description FROM unnest(v_transactions) x(id) JOIN public.transactions t ON t.id = x.id)
    ORDER BY m.pattern, m.updated_at DESC NULLS LAST, m.id DESC
    ON CONFLICT DO NOTHING RETURNING id)
  INSERT INTO public.account_move_rows(move_id, table_name, row_id, how) SELECT p_move, 'merchant_mappings', id, 'made' FROM copied;
  PERFORM public.move_links(p_move, 'transactions', 'merchant_group_id', v_merchants, v_transactions::text[]);
  PERFORM public.move_links(p_move, 'recurring_transactions', 'merchant_group_id', v_merchants, v_items::text[]);
  -- Two merchants here can be one over there, and two people's rules one person's. The rule that was used more stays.
  PERFORM public.move_drop(p_move, 'merchant_category_rules', 'id', ARRAY(SELECT id FROM (
    SELECT r.id, row_number() OVER (PARTITION BY public.person_in_budget(p_to, r.user_id), r.category_id, v_merchants->>r.merchant_group_id::text, CASE WHEN r.merchant_group_id IS NULL THEN r.pattern END
      ORDER BY r.usage_count DESC NULLS LAST, r.id) AS place
    FROM public.merchant_category_rules r WHERE r.id = ANY (v_rules)) x WHERE place > 1));
  PERFORM public.move_rows(p_move, 'merchant_category_rules', 'account_id', p_to, v_rules);
  PERFORM public.move_links(p_move, 'merchant_category_rules', 'merchant_group_id', v_merchants, v_rules::text[]);

  -- Tags on what moved, and tag rules about an envelope that moved.
  v_rules := ARRAY(SELECT id FROM public.tag_rules WHERE account_id = p_from AND rule_type = 'category' AND rule_value = ANY (v_envelopes::text[]));
  SELECT coalesce(jsonb_object_agg(id, public.move_tag(p_move, id, p_to, p_owner)), '{}') INTO v_tags FROM (
    SELECT DISTINCT g.id FROM public.tags g JOIN (
      SELECT x.tag_id AS id FROM unnest(v_transactions) m(id) JOIN public.transaction_tags x ON x.transaction_id = m.id
      UNION SELECT r.tag_id FROM public.tag_rules r WHERE r.id = ANY (v_rules)) used ON used.id = g.id
    WHERE g.account_id = p_from ORDER BY 1) x;
  PERFORM public.move_links(p_move, 'transaction_tags', 'tag_id', v_tags, ARRAY(SELECT x.id::text FROM unnest(v_transactions) m(id) JOIN public.transaction_tags x ON x.transaction_id = m.id));
  PERFORM public.move_rows(p_move, 'tag_rules', 'account_id', p_to, v_rules);
  PERFORM public.move_links(p_move, 'tag_rules', 'tag_id', v_tags, v_rules::text[]);

  -- Finished imports go with the account they were for. A row the other budget has too isn't needed twice.
  v_queue := ARRAY(SELECT q.id FROM public.queued_imports q WHERE q.account_id = p_from AND (q.target_account_id = ANY (v_accounts) OR q.target_credit_card_id = ANY (v_cards)
    OR (q.import_setup_id = ANY (v_setups) AND q.target_account_id IS NULL AND q.target_credit_card_id IS NULL)));
  PERFORM public.move_drop(p_move, 'queued_imports', 'id', ARRAY(SELECT q.id FROM unnest(v_queue) m(id) JOIN public.queued_imports q ON q.id = m.id JOIN public.queued_imports o ON o.account_id = p_to AND o.hash = q.hash
    AND (q.hash ~ '^(bank|plaid):' OR coalesce(o.automatic_import_origin_batch, o.source_batch_id) = coalesce(q.automatic_import_origin_batch, q.source_batch_id))));
  PERFORM public.move_rows(p_move, 'queued_imports', 'account_id', p_to, v_queue);
  -- One whose purchase was given another account since then is on the other side from it.
  PERFORM public.move_crossed(p_move, 'queued_imports', 'account_id', 'imported_transaction_id', 'transactions', p_from, p_to, '{}', 'budget_account_id');

  -- The record of what was imported goes with its purchase, so the same file can't add it twice.
  -- First, records the other budget has too: the purchase uses that one, and this one stays.
  SELECT coalesce(jsonb_object_agg(mine.id, theirs.id), '{}'), count(*) INTO v_map, v_already FROM (
    SELECT DISTINCT l.imported_transaction_id AS id FROM unnest(v_transactions) m(id) JOIN public.imported_transaction_links l ON l.transaction_id = m.id) used
    JOIN public.imported_transactions mine ON mine.id = used.id AND mine.account_id = p_from JOIN public.imported_transactions theirs ON theirs.account_id = p_to AND theirs.hash = mine.hash;
  PERFORM public.move_links(p_move, 'imported_transaction_links', 'imported_transaction_id', v_map, ARRAY(SELECT l.id::text FROM unnest(v_transactions) m(id) JOIN public.imported_transaction_links l ON l.transaction_id = m.id));
  -- Then ones that something staying here needs as well: both budgets get their own.
  SELECT coalesce(jsonb_object_agg(id, public.move_copy(p_move, 'imported_transactions', id, jsonb_build_object('account_id', p_to))), '{}') INTO v_map FROM (
    SELECT i.id FROM public.imported_transactions i JOIN public.imported_transaction_links l ON l.imported_transaction_id = i.id JOIN public.transactions t ON t.id = l.transaction_id
    WHERE i.account_id = p_from GROUP BY i.id HAVING bool_or(t.budget_account_id = p_to)
      AND (bool_or(t.budget_account_id = p_from) OR EXISTS (SELECT 1 FROM public.queued_imports q WHERE q.account_id = p_from AND q.hash = i.hash)) ORDER BY 1) x;
  PERFORM public.move_links(p_move, 'imported_transaction_links', 'imported_transaction_id', v_map, ARRAY(SELECT l.id::text FROM unnest(v_transactions) m(id) JOIN public.imported_transaction_links l ON l.transaction_id = m.id));
  -- The rest just move.
  PERFORM public.move_rows(p_move, 'imported_transactions', 'account_id', p_to, ARRAY(SELECT DISTINCT i.id FROM unnest(v_transactions) m(id)
    JOIN public.imported_transaction_links l ON l.transaction_id = m.id JOIN public.imported_transactions i ON i.id = l.imported_transaction_id WHERE i.account_id = p_from));

  -- Where imports come from: addresses for emailed statements, and saved file layouts.
  PERFORM public.move_rows(p_move, 'automatic_import_setups', 'account_id', p_to, v_setups);
  PERFORM public.move_rows(p_move, 'csv_import_templates', 'account_id', p_to, ARRAY(SELECT id FROM public.csv_import_templates
    WHERE account_id = p_from AND (target_account_id = ANY (v_accounts) OR target_credit_card_id = ANY (v_cards))));
  SELECT coalesce(jsonb_object_agg(id, public.move_import_source(p_move, id, budget, p_owner)), '{}') INTO v_map FROM (
    SELECT DISTINCT s.id, q.account_id AS budget FROM public.queued_imports q JOIN public.automatic_import_setups s ON s.id = q.import_setup_id
    WHERE q.account_id IN (p_from, p_to) AND s.account_id IN (p_from, p_to) AND s.account_id <> q.account_id ORDER BY 1) x;
  PERFORM public.move_crossed(p_move, 'queued_imports', 'account_id', 'import_setup_id', 'automatic_import_setups', p_from, p_to, v_map);
  SELECT coalesce(jsonb_object_agg(id, public.move_layout(p_move, id, p_to, p_owner)), '{}') INTO v_map FROM (
    SELECT l.id FROM public.csv_import_templates l WHERE l.account_id = p_from AND (EXISTS (SELECT 1 FROM public.queued_imports q WHERE q.csv_mapping_template_id = l.id AND q.account_id = p_to)
      OR EXISTS (SELECT 1 FROM public.automatic_import_setups s WHERE s.csv_mapping_template_id = l.id AND s.account_id = p_to)) ORDER BY 1) x;
  PERFORM public.move_crossed(p_move, 'queued_imports', 'account_id', 'csv_mapping_template_id', 'csv_import_templates', p_from, p_to, v_map);
  PERFORM public.move_crossed(p_move, 'automatic_import_setups', 'account_id', 'csv_mapping_template_id', 'csv_import_templates', p_from, p_to, v_map);
  PERFORM public.move_crossed(p_move, 'queued_imports', 'account_id', 'suggested_category_id', 'categories', p_from, p_to);
  -- Somebody may have picked an envelope that just left for something that's still waiting here. They pick again.
  FOR v_row IN SELECT q.id, q.category_review, q.category_suggestion FROM public.queued_imports q WHERE q.account_id = p_from AND q.status IN ('pending', 'reviewing')
    AND (EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(q.category_review->'patch'->'splits', '[]')) s WHERE (s->>'category_id')::bigint = ANY (v_envelopes))
      OR (q.category_suggestion->>'categoryId')::bigint = ANY (v_envelopes)) LOOP
    INSERT INTO public.account_move_rows(move_id, table_name, row_id, how, before, after)
      VALUES (p_move, 'queued_imports', v_row.id, 'changed', jsonb_build_object('category_review', v_row.category_review, 'category_suggestion', v_row.category_suggestion), '{"category_review": null, "category_suggestion": null}')
      ON CONFLICT (move_id, table_name, row_id) DO UPDATE SET before = excluded.before || account_move_rows.before, after = account_move_rows.after || excluded.after;
    UPDATE public.queued_imports SET category_review = NULL, category_suggestion = NULL WHERE id = v_row.id;
  END LOOP;
  -- A finished import that moved needs its record there too, when the purchase stayed here or was deleted.
  PERFORM public.move_copy(p_move, 'imported_transactions', id, jsonb_build_object('account_id', p_to)) FROM (
    SELECT DISTINCT i.id FROM unnest(v_queue) m(id) JOIN public.queued_imports q ON q.id = m.id JOIN public.imported_transactions i ON i.account_id = p_from AND i.hash = q.hash
    WHERE NOT EXISTS (SELECT 1 FROM public.imported_transactions o WHERE o.account_id = p_to AND o.hash = i.hash)
      AND (EXISTS (SELECT 1 FROM public.imported_transaction_links l WHERE l.imported_transaction_id = i.id) OR EXISTS (SELECT 1 FROM public.queued_imports s WHERE s.account_id = p_from AND s.hash = i.hash)) ORDER BY 1) x;
  PERFORM public.move_rows(p_move, 'imported_transactions', 'account_id', p_to, ARRAY(
    SELECT DISTINCT i.id FROM unnest(v_queue) m(id) JOIN public.queued_imports q ON q.id = m.id JOIN public.imported_transactions i ON i.account_id = p_from AND i.hash = q.hash
    WHERE NOT EXISTS (SELECT 1 FROM public.imported_transactions o WHERE o.account_id = p_to AND o.hash = i.hash)));
  -- So does the record of something taken out before it was imported, when the rest of its file moved.
  PERFORM public.move_rows(p_move, 'imported_transactions', 'account_id', p_to, ARRAY(SELECT i.id FROM public.imported_transactions i
    WHERE i.account_id = p_from AND i.metadata @> '{"deletedFromQueue": true}' AND NOT EXISTS (SELECT 1 FROM public.imported_transaction_links l WHERE l.imported_transaction_id = i.id)
      AND NOT EXISTS (SELECT 1 FROM public.imported_transactions o WHERE o.account_id = p_to AND o.hash = i.hash)
      AND i.metadata->>'batchId' IN (SELECT q.source_batch_id FROM unnest(v_queue) m(id) JOIN public.queued_imports q ON q.id = m.id)
      AND NOT EXISTS (SELECT 1 FROM public.queued_imports q WHERE q.account_id = p_from AND q.source_batch_id = i.metadata->>'batchId')));
  -- Any of these can name both an account and a card. It went with one of them, so it forgets the other.
  FOR v_row IN SELECT * FROM (VALUES ('queued_imports', 'account_id', 'target_account_id', 'accounts'), ('queued_imports', 'account_id', 'target_credit_card_id', 'credit_cards'),
    ('automatic_import_setups', 'account_id', 'target_account_id', 'accounts'), ('automatic_import_setups', 'account_id', 'target_credit_card_id', 'credit_cards'),
    ('recurring_transactions', 'budget_account_id', 'account_id', 'accounts'), ('recurring_transactions', 'budget_account_id', 'credit_card_id', 'credit_cards')) AS x(kind, budget, link, parent) LOOP
    PERFORM public.move_crossed(p_move, v_row.kind, v_row.budget, v_row.link, v_row.parent, p_from, p_to);
  END LOOP;
  -- "These aren't duplicates", when all of them moved.
  PERFORM public.move_rows(p_move, 'duplicate_group_reviews', 'budget_account_id', p_to, ARRAY(SELECT id FROM public.duplicate_group_reviews WHERE budget_account_id = p_from AND transaction_ids <@ v_transactions));

  -- A bank connection can't move. The old one stops bringing in the accounts that left.
  SELECT jsonb_agg(jsonb_build_object('name', institution, 'accounts', names, 'left', stays) ORDER BY institution, id) INTO v_banks FROM (
    SELECT i.id, i.institution, jsonb_agg(coalesce(a.name, c.name) ORDER BY e.n) FILTER (WHERE e.leaving) AS names, count(*) FILTER (WHERE NOT e.leaving AND e.entry->>'target' IS NOT NULL) AS stays
    FROM public.plaid_items i
    CROSS JOIN LATERAL (SELECT x.entry, x.n, coalesce((x.entry->>'target')::bigint = ANY (CASE WHEN x.entry->>'kind' = 'credit_card' THEN v_cards ELSE v_accounts END), false) AS leaving
      FROM jsonb_array_elements(i.mappings) WITH ORDINALITY x(entry, n)) e
    LEFT JOIN public.credit_cards c ON e.entry->>'kind' = 'credit_card' AND c.id = (e.entry->>'target')::bigint
    LEFT JOIN public.accounts a ON e.entry->>'kind' <> 'credit_card' AND a.id = (e.entry->>'target')::bigint
    WHERE i.account_id = p_from AND i.lifecycle <> 'disconnected' GROUP BY i.id HAVING bool_or(e.leaving)) x;
  WITH entries AS (
    SELECT i.id, x.entry, x.n, coalesce((x.entry->>'target')::bigint = ANY (CASE WHEN x.entry->>'kind' = 'credit_card' THEN v_cards ELSE v_accounts END), false) AS leaving
    FROM public.plaid_items i CROSS JOIN LATERAL jsonb_array_elements(i.mappings) WITH ORDINALITY x(entry, n) WHERE i.account_id = p_from AND i.lifecycle <> 'disconnected'),
  noted AS (INSERT INTO public.account_move_rows(move_id, table_name, row_id, how, before) SELECT p_move, 'plaid_items', id || ' ' || (entry->>'remote'), 'changed', entry FROM entries WHERE leaving)
  UPDATE public.plaid_items i SET revision = gen_random_uuid(), mappings = (
    SELECT jsonb_agg(CASE WHEN e.leaving THEN e.entry || '{"target": null, "cursor": null, "excluded": true}' ELSE e.entry END ORDER BY e.n) FROM entries e WHERE e.id = i.id)
  WHERE i.id IN (SELECT id FROM entries WHERE leaving);

  -- Tools that were on here, and that what moved needs over there. They stay on if the move is undone, in case they're in use by then.
  -- Most of them can only be turned on with Premium.
  WITH turned_on AS (
    INSERT INTO public.user_feature_flags(account_id, user_id, feature_name, enabled, enabled_at, requires_premium)
    SELECT p_to, p_owner, f.feature_name, true, now(), f.requires_premium FROM public.user_feature_flags f
    WHERE f.account_id = p_from AND f.enabled AND NOT EXISTS (SELECT 1 FROM public.user_feature_flags t WHERE t.account_id = p_to AND t.feature_name = f.feature_name AND t.enabled)
      AND CASE f.feature_name
        WHEN 'non_cash_assets' THEN cardinality(v_assets) > 0
        WHEN 'loans' THEN cardinality(v_loans) > 0
        WHEN 'goals' THEN cardinality(v_goals) > 0
        WHEN 'tags' THEN v_tags <> '{}'
        WHEN 'recurring_transactions' THEN cardinality(v_items || v_charges) > 0
        WHEN 'category_types' THEN cardinality(v_envelopes) > 0
        WHEN 'priority_system' THEN cardinality(v_envelopes) > 0
        WHEN 'automatic_imports' THEN cardinality(v_setups) > 0 OR v_banks IS NOT NULL
        ELSE false END
      AND (f.feature_name IN ('tags', 'non_cash_assets') OR public.budget_has_premium(p_to))
    ON CONFLICT (account_id, feature_name) DO UPDATE SET enabled = true, enabled_at = now(), disabled_at = NULL
    RETURNING feature_name)
  SELECT jsonb_agg(feature_name ORDER BY feature_name) INTO v_tools FROM turned_on;

  PERFORM public.move_followers(p_from, p_to);
  UPDATE public.transaction_category_evidence SET signature = public.transaction_category_signature(transaction_id) WHERE transaction_id = ANY (v_fresh) AND signature <> public.transaction_category_signature(transaction_id);
  PERFORM public.save_net_worth_today(ARRAY[p_from, p_to]);
  PERFORM public.mark_budget_resource(b, r) FROM unnest(ARRAY[p_from, p_to]) b CROSS JOIN unnest(ARRAY['balances', 'envelopes', 'planning', 'transactions', 'imports', 'settings']) r;

  PERFORM public.check_moved(p_from, p_to, v_from, v_to, v_crossed);
  v_from_after := public.budget_sums(p_from);
  v_to_after := public.budget_sums(p_to);

  -- Last, because fixing a purchase's envelopes and tags gives it a new version too.
  FOREACH v_table IN ARRAY ARRAY['accounts', 'credit_cards', 'loans', 'non_cash_assets', 'categories', 'goals', 'income_streams', 'pending_checks', 'transactions'] LOOP
    EXECUTE format('UPDATE public.account_move_rows r SET version = public.record_version(%1$L, to_jsonb(t)) FROM public.%1$I t WHERE r.move_id = $1 AND r.table_name = %1$L AND r.how = ''moved'' AND t.id = r.row_id::bigint', v_table) USING p_move;
  END LOOP;

  v_result := jsonb_build_object(
    'from', jsonb_build_object('id', p_from, 'name', (SELECT name FROM public.budget_accounts WHERE id = p_from), 'before', v_from, 'after', v_from_after),
    'to', jsonb_build_object('id', p_to, 'name', (SELECT name FROM public.budget_accounts WHERE id = p_to), 'before', v_to, 'after', v_to_after),
    'moved', jsonb_build_object(
      'accounts', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'amount', balance) ORDER BY sort_order, id), '[]') FROM public.accounts WHERE id = ANY (v_accounts)),
      'cards', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'amount', coalesce(current_balance, credit_limit - available_credit)) ORDER BY sort_order, id), '[]') FROM public.credit_cards WHERE id = ANY (v_cards)),
      'loans', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'amount', balance) ORDER BY sort_order, id), '[]') FROM public.loans WHERE id = ANY (v_loans)),
      'assets', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'amount', current_value) ORDER BY sort_order, id), '[]') FROM public.non_cash_assets WHERE id = ANY (v_assets)),
      'envelopes', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'amount', current_balance) ORDER BY sort_order, id), '[]') FROM public.categories WHERE id = ANY (v_envelopes)),
      'income', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'amount', annual_income) ORDER BY sort_order, id), '[]') FROM public.income_streams WHERE id = ANY (v_income)),
      'checks', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', description, 'amount', CASE WHEN type = 'income' THEN amount ELSE -amount END) ORDER BY id), '[]') FROM public.pending_checks WHERE id = ANY (v_checks)),
      'goals', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name) ORDER BY sort_order, id), '[]') FROM public.goals WHERE id = ANY (v_goals))),
    'transactions', cardinality(v_transactions),
    'recurring', cardinality(v_items) + cardinality(v_charges),
    'already', v_already,
    'copies', (SELECT coalesce(jsonb_object_agg(side, names), '{}') FROM (SELECT CASE WHEN c.account_id = p_to THEN 'to' ELSE 'from' END AS side, jsonb_agg(c.name ORDER BY c.name, c.id) AS names
      FROM public.account_move_rows r JOIN public.categories c ON c.id = r.row_id::bigint WHERE r.move_id = p_move AND r.table_name = 'categories' AND r.how = 'made' AND NOT c.is_system GROUP BY 1) x),
    'sameNames', coalesce(v_same, '[]'),
    'emails', coalesce(v_emails, '[]'),
    'banks', coalesce(v_banks, '[]'),
    'tools', coalesce(v_tools, '[]'),
    'crossed', v_crossed);
  -- What the person says yes to. The move has to come out the same as the preview they saw.
  RETURN v_result || jsonb_build_object('check', md5(v_result::text));
END $$;

-- What crosses the line for these picks, with what "move it too" would add to them.
CREATE FUNCTION public.account_move_loose_ends(p_from bigint, p_picks jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  v_accounts bigint[] := public.move_ids(p_picks, 'accounts');
  v_cards bigint[] := public.move_ids(p_picks, 'cards');
  v_loans bigint[] := public.move_ids(p_picks, 'loans');
  v_assets bigint[] := public.move_ids(p_picks, 'assets');
  v_envelopes bigint[] := public.move_ids(p_picks, 'envelopes');
  v_income bigint[] := public.move_ids(p_picks, 'income');
  v_mixed bigint[] := public.move_ids(p_picks, 'transactions');
BEGIN
  RETURN (WITH used AS (
    SELECT s.category_id, t.id, t.date, t.account_id, t.credit_card_id, coalesce(t.account_id = ANY (v_accounts), false) OR coalesce(t.credit_card_id = ANY (v_cards), false) AS going
    FROM public.transactions t JOIN public.transaction_splits s ON s.transaction_id = t.id WHERE t.budget_account_id = p_from AND (t.account_id IS NOT NULL OR t.credit_card_id IS NOT NULL)
  ), ends AS (
    SELECT 'envelopes' AS kind, c.id, c.name, c.current_balance AS amount, jsonb_build_object('why', 'purchases', 'count', count(DISTINCT u.id) FILTER (WHERE u.going),
      'of', count(DISTINCT u.id), 'last', max(u.date) FILTER (WHERE u.going)) AS reason
    FROM used u JOIN public.categories c ON c.id = u.category_id WHERE NOT c.is_system AND NOT c.id = ANY (v_envelopes) GROUP BY c.id HAVING bool_or(u.going)
    UNION ALL SELECT 'accounts', a.id, a.name, a.balance, jsonb_build_object('why', 'envelopes', 'count', count(DISTINCT u.id), 'with', jsonb_agg(DISTINCT c.name), 'last', max(u.date))
    FROM used u JOIN public.categories c ON c.id = u.category_id JOIN public.accounts a ON a.id = u.account_id WHERE c.id = ANY (v_envelopes) AND NOT u.going GROUP BY a.id
    UNION ALL SELECT 'cards', d.id, d.name, coalesce(d.current_balance, d.credit_limit - d.available_credit), jsonb_build_object('why', 'envelopes', 'count', count(DISTINCT u.id), 'with', jsonb_agg(DISTINCT c.name), 'last', max(u.date))
    FROM used u JOIN public.categories c ON c.id = u.category_id JOIN public.credit_cards d ON d.id = u.credit_card_id WHERE c.id = ANY (v_envelopes) AND NOT u.going GROUP BY d.id
    -- Purchases with no account of their own, split between envelopes on both sides. One choice covers them all.
    UNION ALL SELECT 'transactions', NULL, NULL, NULL, jsonb_build_object('why', 'split', 'count', count(*), 'ids', jsonb_agg(t.id ORDER BY t.id), 'last', max(t.date))
    FROM public.transactions t WHERE t.budget_account_id = p_from AND t.account_id IS NULL AND t.credit_card_id IS NULL AND NOT t.id = ANY (v_mixed)
      AND EXISTS (SELECT 1 FROM public.transaction_splits s WHERE s.transaction_id = t.id AND s.category_id = ANY (v_envelopes))
      AND EXISTS (SELECT 1 FROM public.transaction_splits s WHERE s.transaction_id = t.id AND NOT s.category_id = ANY (v_envelopes)) HAVING count(*) > 0
    UNION ALL SELECT 'envelopes', c.id, c.name, c.current_balance, jsonb_build_object('why', 'goal', 'with', jsonb_build_array(g.name))
    FROM public.goals g JOIN public.categories c ON c.id = g.funding_category_id WHERE g.account_id = p_from AND NOT c.is_system AND NOT c.id = ANY (v_envelopes) AND (g.linked_credit_card_id = ANY (v_cards) OR g.linked_loan_id = ANY (v_loans))
    UNION ALL SELECT CASE WHEN g.linked_loan_id IS NULL THEN 'cards' ELSE 'loans' END, coalesce(l.id, d.id), coalesce(l.name, d.name), coalesce(l.balance, d.current_balance, d.credit_limit - d.available_credit),
      jsonb_build_object('why', 'funding', 'with', jsonb_build_array(g.name, c.name))
    FROM public.goals g JOIN public.categories c ON c.id = g.funding_category_id LEFT JOIN public.loans l ON l.id = g.linked_loan_id LEFT JOIN public.credit_cards d ON d.id = g.linked_credit_card_id
    WHERE g.account_id = p_from AND c.id = ANY (v_envelopes) AND NOT coalesce(g.linked_credit_card_id = ANY (v_cards), false) AND NOT coalesce(g.linked_loan_id = ANY (v_loans), false) AND coalesce(l.id, d.id) IS NOT NULL
    UNION ALL SELECT 'assets', a.id, a.name, a.current_value, jsonb_build_object('why', 'property', 'with', jsonb_agg(x.name ORDER BY x.name))
    FROM public.non_cash_assets a JOIN (SELECT name, linked_non_cash_asset_id AS asset FROM public.loans WHERE id = ANY (v_loans)
      UNION ALL SELECT name, linked_non_cash_asset_id FROM public.income_streams WHERE id = ANY (v_income)) x ON x.asset = a.id WHERE a.account_id = p_from AND NOT a.id = ANY (v_assets) GROUP BY a.id
    UNION ALL SELECT 'loans', l.id, l.name, l.balance, jsonb_build_object('why', 'property', 'with', jsonb_build_array(a.name))
    FROM public.loans l JOIN public.non_cash_assets a ON a.id = l.linked_non_cash_asset_id WHERE l.account_id = p_from AND a.id = ANY (v_assets) AND NOT l.id = ANY (v_loans)
    UNION ALL SELECT 'income', i.id, i.name, i.annual_income, jsonb_build_object('why', 'property', 'with', jsonb_build_array(a.name))
    FROM public.income_streams i JOIN public.non_cash_assets a ON a.id = i.linked_non_cash_asset_id WHERE i.account_id = p_from AND a.id = ANY (v_assets) AND NOT i.id = ANY (v_income)
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'id', id, 'name', name, 'amount', amount, 'reasons', reasons)
    ORDER BY array_position(ARRAY['accounts', 'cards', 'envelopes', 'loans', 'assets', 'income', 'transactions'], kind), name, id), '[]')
  FROM (SELECT kind, id, name, amount, jsonb_agg(reason) AS reasons FROM ends GROUP BY kind, id, name, amount) x);
END $$;

-- What a person can pick from, and how often each envelope was used with each account. The suggestions come from that.
CREATE FUNCTION public.account_move_options(p_owner uuid, p_from bigint) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.budget_accounts WHERE id = p_from AND owner_id = p_owner AND deleted_at IS NULL) THEN RETURN '{"problem": "budget"}'; END IF;
  RETURN jsonb_build_object(
    'accounts', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'amount', balance, 'counted', include_in_totals) ORDER BY sort_order, id), '[]') FROM public.accounts WHERE account_id = p_from),
    'cards', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'amount', coalesce(current_balance, credit_limit - available_credit), 'counted', include_in_totals) ORDER BY sort_order, id), '[]') FROM public.credit_cards WHERE account_id = p_from),
    'loans', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'amount', balance, 'asset', linked_non_cash_asset_id) ORDER BY sort_order, id), '[]') FROM public.loans WHERE account_id = p_from),
    'assets', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'amount', current_value) ORDER BY sort_order, id), '[]') FROM public.non_cash_assets WHERE account_id = p_from),
    'income', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'amount', annual_income, 'asset', linked_non_cash_asset_id) ORDER BY sort_order, id), '[]') FROM public.income_streams WHERE account_id = p_from),
    'checks', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', description, 'amount', CASE WHEN type = 'income' THEN amount ELSE -amount END) ORDER BY id), '[]') FROM public.pending_checks WHERE account_id = p_from),
    'envelopes', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'amount', c.current_balance, 'archived', c.is_archived, 'system', c.is_system,
        'goal', EXISTS (SELECT 1 FROM public.goals g WHERE g.linked_category_id = c.id AND g.account_id = p_from)) ORDER BY c.is_archived, c.sort_order, c.id), '[]')
      FROM public.categories c WHERE c.account_id = p_from AND NOT coalesce(c.is_buffer, false) AND NOT (c.is_system AND c.name = 'Transfer')),
    'usage', (SELECT coalesce(jsonb_agg(to_jsonb(u)), '[]') FROM (
      SELECT s.category_id AS envelope, t.account_id AS account, t.credit_card_id AS card, count(*) AS ever, count(*) FILTER (WHERE t.date::text >= to_char(now() - interval '1 year', 'YYYY-MM-DD')) AS recent
      FROM public.transactions t JOIN public.transaction_splits s ON s.transaction_id = t.id WHERE t.budget_account_id = p_from GROUP BY 1, 2, 3 ORDER BY 1, 2, 3) u));
END $$;

-- What a move would do, without doing it. Also answers with what crosses the line.
CREATE FUNCTION public.preview_account_move(p_owner uuid, p_from bigint, p_to bigint, p_picks jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' SET statement_timeout = '60s' AS $$
DECLARE v_move uuid := gen_random_uuid(); v_result jsonb;
BEGIN
  IF NOT public.hold_own_budgets(p_owner, p_from, p_to) THEN RETURN '{"problem": "budget"}'; END IF;
  BEGIN
    INSERT INTO public.account_moves(id, owner_id, from_budget, to_budget, picks) VALUES (v_move, p_owner, p_from, p_to, p_picks);
    v_result := public.run_account_move(v_move, p_owner, p_from, p_to, p_picks);
    RAISE EXCEPTION 'Only a preview' USING ERRCODE = 'MV002';
  EXCEPTION
    WHEN SQLSTATE 'MV002' THEN NULL;
    WHEN SQLSTATE 'MV001' THEN v_result := jsonb_build_object('problem', 'unsafe', 'why', SQLERRM);
  END;
  IF v_result ? 'problem' THEN RETURN v_result; END IF;
  RETURN v_result || jsonb_build_object('looseEnds', public.account_move_loose_ends(p_from, p_picks));
EXCEPTION WHEN lock_not_available OR deadlock_detected THEN RETURN '{"problem": "busy"}';
END $$;

-- Makes the move, if it comes out the way the person saw. Asking again with the same id answers with what already happened,
-- unless that was a different move.
CREATE FUNCTION public.move_accounts(p_owner uuid, p_id uuid, p_from bigint, p_to bigint, p_picks jsonb, p_check text, p_from_backup integer, p_to_backup integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' SET statement_timeout = '60s' AS $$
DECLARE v_result jsonb;
BEGIN
  IF NOT public.hold_own_budgets(p_owner, p_from, p_to) THEN RETURN '{"problem": "budget"}'; END IF;
  SELECT CASE WHEN from_budget = p_from AND to_budget = p_to AND picks = p_picks THEN result || '{"again": true}' ELSE '{"problem": "another"}' END INTO v_result
    FROM public.account_moves WHERE id = p_id AND owner_id = p_owner;
  IF FOUND THEN RETURN v_result; END IF;
  BEGIN
    INSERT INTO public.account_moves(id, owner_id, from_budget, to_budget, picks, from_backup, to_backup) VALUES (p_id, p_owner, p_from, p_to, p_picks, p_from_backup, p_to_backup);
    v_result := public.run_account_move(p_id, p_owner, p_from, p_to, p_picks);
    IF v_result ? 'problem' OR v_result->>'check' IS DISTINCT FROM p_check THEN RAISE EXCEPTION 'Not what the person saw' USING ERRCODE = 'MV002'; END IF;
    UPDATE public.account_moves SET result = v_result WHERE id = p_id;
    RETURN v_result;
  EXCEPTION
    WHEN SQLSTATE 'MV002' THEN NULL;
    WHEN SQLSTATE 'MV001' THEN v_result := jsonb_build_object('problem', 'unsafe', 'why', SQLERRM);
  END;
  RETURN CASE WHEN v_result ? 'problem' THEN v_result ELSE '{"problem": "changed"}' END;
EXCEPTION WHEN lock_not_available OR deadlock_detected THEN RETURN '{"problem": "busy"}';
END $$;

-- =====================================================
-- Undoing a move
-- =====================================================

-- Whether anything points at this record.
CREATE FUNCTION public.is_still_used(p_table text, p_id bigint) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE l record; v_used boolean;
BEGIN
  FOR l IN SELECT c.conrelid::regclass AS child, a.attname AS link FROM pg_catalog.pg_constraint c JOIN pg_catalog.pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    WHERE c.contype = 'f' AND c.confrelid = format('public.%I', p_table)::regclass
  LOOP
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM %s WHERE %I = $1)', l.child, l.link) INTO v_used USING p_id;
    IF v_used THEN RETURN true; END IF;
  END LOOP;
  RETURN false;
END $$;

-- Puts back everything a move changed. Records that moved have to be the way the move left them. Anything else it
-- fixed is put back when it's still the way the move left it, and otherwise stays the way somebody made it since.
CREATE FUNCTION public.run_account_move_undo(p_move public.account_moves) RETURNS jsonb
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_one bigint := p_move.from_budget;
  v_other bigint := p_move.to_budget;
  v_from jsonb;
  v_to jsonb;
  v_crossed jsonb;
  v_fresh bigint[];
  v_changed jsonb := '{}';
  v_what jsonb;
  v_id bigint;
  v_id_type text;
  v_table text;
  v_row record;
  v_gone record;
BEGIN
  FOR v_row IN SELECT * FROM (VALUES ('accounts', 'name'), ('credit_cards', 'name'), ('loans', 'name'), ('non_cash_assets', 'name'), ('categories', 'name'), ('goals', 'name'),
    ('income_streams', 'name'), ('pending_checks', 'description'), ('transactions', 'description')) AS x(kind, label) LOOP
    EXECUTE format('SELECT jsonb_object_agg(x.what, jsonb_build_object(''count'', x.n, ''names'', x.names)) FROM (
      SELECT CASE WHEN t.id IS NULL THEN ''deleted'' ELSE ''changed'' END AS what, count(*) AS n, (array_agg(coalesce(t.%2$I, r.version->>%2$L) ORDER BY r.row_id::bigint))[1:3] AS names
      FROM public.account_move_rows r LEFT JOIN public.%1$I t ON t.id = r.row_id::bigint
      WHERE r.move_id = $1 AND r.table_name = %1$L AND r.how = ''moved'' AND NOT public.same_version(r.version, public.record_version(%1$L, to_jsonb(t))) GROUP BY 1) x', v_row.kind, v_row.label) INTO v_what USING p_move.id;
    IF v_what IS NOT NULL THEN v_changed := v_changed || jsonb_build_object(v_row.kind, v_what); END IF;
  END LOOP;
  IF v_changed <> '{}' THEN RETURN jsonb_build_object('problem', 'edited', 'edited', v_changed); END IF;

  v_from := public.budget_sums(v_one);
  v_to := public.budget_sums(v_other);
  SELECT coalesce(jsonb_object_agg(key, n), '{}') INTO v_crossed FROM (SELECT key, max(value::bigint) AS n
    FROM (SELECT * FROM jsonb_each_text(public.budget_crossings(v_one, v_other)) UNION ALL SELECT * FROM jsonb_each_text(p_move.result->'crossed')) x GROUP BY key) y;
  v_fresh := ARRAY(SELECT e.transaction_id FROM public.transaction_category_evidence e WHERE e.account_id IN (v_one, v_other) AND e.signature = public.transaction_category_signature(e.transaction_id));

  -- What somebody added who isn't in the old budget anymore stays the owner's.
  UPDATE public.account_move_rows r SET before = r.before || jsonb_build_object('user_id', p_move.owner_id) WHERE r.move_id = p_move.id AND r.before ? 'user_id'
    AND public.person_in_budget(v_one, (r.before->>'user_id')::uuid) <> (r.before->>'user_id')::uuid;

  -- An old file may have been imported here again since. The purchases that come back use its records, and theirs stay behind.
  WITH again AS (SELECT gone.id AS was, here.id AS is_now FROM public.imported_transactions gone JOIN public.imported_transactions here ON here.account_id = v_one AND here.hash = gone.hash
      JOIN public.account_move_rows r ON r.move_id = p_move.id AND r.table_name = 'imported_transactions' AND r.row_id = gone.id::text AND r.how = 'moved' WHERE gone.account_id = v_other),
  left_there AS (DELETE FROM public.account_move_rows r USING again WHERE r.move_id = p_move.id AND r.table_name = 'imported_transactions' AND r.row_id = again.was::text)
  UPDATE public.imported_transaction_links l SET imported_transaction_id = again.is_now FROM again, public.account_move_rows r
    WHERE l.imported_transaction_id = again.was AND r.move_id = p_move.id AND r.table_name = 'transactions' AND r.how = 'moved' AND r.row_id = l.transaction_id::text;
  -- Something waiting here may be what's coming back, for example after restoring an old backup. What comes back is where that one ended up.
  DELETE FROM public.queued_imports again USING public.queued_imports q, public.account_move_rows r
    WHERE r.move_id = p_move.id AND r.table_name = 'queued_imports' AND r.how = 'moved' AND q.id = r.row_id::bigint AND q.account_id = v_other AND again.account_id = v_one AND again.hash = q.hash
      AND (q.hash ~ '^(bank|plaid):' OR coalesce(again.automatic_import_origin_batch, again.source_batch_id) = coalesce(q.automatic_import_origin_batch, q.source_batch_id));

  -- Something a record used before may be gone since, or in a third budget. A merchant, tag, envelope or import record comes
  -- back, because the purchases still need it. Any other link just goes, as when a record is deleted.
  FOR v_row IN WITH fixed AS MATERIALIZED (SELECT DISTINCT r.table_name AS kind, k AS link FROM public.account_move_rows r CROSS JOIN LATERAL jsonb_object_keys(r.before) k
      WHERE r.move_id = p_move.id AND r.how IN ('moved', 'changed') AND r.table_name <> 'plaid_items')
    SELECT f.kind, f.link, p.relname AS parent, format_type(i.atttypid, NULL) AS id_type, a.attnotnull AS needed
    FROM fixed f JOIN pg_catalog.pg_attribute a ON a.attrelid = format('public.%I', f.kind)::regclass AND a.attname = f.link JOIN pg_catalog.pg_attribute i ON i.attrelid = a.attrelid AND i.attname = 'id'
    JOIN pg_catalog.pg_constraint c ON c.conrelid = a.attrelid AND c.contype = 'f' AND c.conkey = ARRAY[a.attnum] JOIN pg_catalog.pg_class p ON p.oid = c.confrelid
    WHERE c.confrelid <> 'public.budget_accounts'::regclass AND f.link <> 'user_id' ORDER BY 1, 2 LOOP
    FOR v_gone IN EXECUTE format('SELECT DISTINCT r.before->>%2$L AS was, (r.after->>%2$L)::bigint AS twin FROM public.account_move_rows r JOIN public.%1$I t ON t.id = r.row_id::%4$s AND to_jsonb(t) @> r.after
      WHERE r.move_id = $1 AND r.table_name = %1$L AND r.how IN (''moved'', ''changed'') AND NOT EXISTS (SELECT 1 FROM public.%3$I p WHERE p.id = (r.before->>%2$L)::bigint AND %5$s) AND r.before->>%2$L IS NOT NULL ORDER BY 1',
      v_row.kind, v_row.link, v_row.parent, v_row.id_type, coalesce('p.' || public.budget_column(format('public.%I', v_row.parent)::regclass) || ' IN ($2, $3)', 'true')) USING p_move.id, v_one, v_other LOOP
      v_id := CASE WHEN v_gone.twin IS NULL THEN NULL WHEN v_row.parent = 'merchant_groups' THEN public.move_merchant(p_move.id, v_gone.twin, v_one, p_move.owner_id)
        WHEN v_row.needed AND v_row.parent = 'tags' THEN public.move_tag(p_move.id, v_gone.twin, v_one, p_move.owner_id)
        WHEN v_row.needed AND v_row.parent = 'categories' THEN public.move_envelope(p_move.id, v_gone.twin, v_one, p_move.owner_id, false)
        WHEN v_row.needed AND v_row.parent = 'automatic_import_setups' THEN public.move_import_source(p_move.id, v_gone.twin, v_one, p_move.owner_id)
        WHEN v_row.needed AND v_row.parent = 'imported_transactions' THEN coalesce((SELECT here.id FROM public.imported_transactions here JOIN public.imported_transactions there ON there.hash = here.hash
          WHERE there.id = v_gone.twin AND here.account_id = v_one), public.move_copy(p_move.id, 'imported_transactions', v_gone.twin, jsonb_build_object('account_id', v_one))) END;
      UPDATE public.account_move_rows SET before = before || jsonb_build_object(v_row.link, v_id) WHERE move_id = p_move.id AND table_name = v_row.kind AND how IN ('moved', 'changed') AND before->>v_row.link = v_gone.was;
    END LOOP;
  END LOOP;

  -- One that has moved on to a third budget since stays the way it is.
  FOR v_row IN SELECT r.table_name, string_agg(DISTINCT quote_ident(k), ', ' ORDER BY quote_ident(k)) AS columns, string_agg(DISTINCT 'p.' || quote_ident(k), ', ' ORDER BY 'p.' || quote_ident(k)) AS values
    FROM public.account_move_rows r CROSS JOIN LATERAL jsonb_object_keys(r.before) k WHERE r.move_id = p_move.id AND r.how IN ('moved', 'changed') AND r.table_name <> 'plaid_items' GROUP BY 1 ORDER BY 1 LOOP
    SELECT format_type(atttypid, NULL) INTO STRICT v_id_type FROM pg_catalog.pg_attribute WHERE attrelid = format('public.%I', v_row.table_name)::regclass AND attname = 'id';
    EXECUTE format('UPDATE public.%1$I t SET (%2$s) = (SELECT %3$s FROM jsonb_populate_record(t, r.before) p) FROM public.account_move_rows r
      WHERE r.move_id = $1 AND r.table_name = %1$L AND r.how IN (''moved'', ''changed'') AND t.id = r.row_id::%4$s AND to_jsonb(t) @> r.after AND %5$s', v_row.table_name, v_row.columns, v_row.values, v_id_type,
      coalesce('t.' || public.budget_column(format('public.%I', v_row.table_name)::regclass) || ' IN ($2, $3)', 'true')) USING p_move.id, v_one, v_other;
  END LOOP;
  PERFORM public.move_followers(v_one, v_other);

  -- Each budget looks for recurring charges again after this, so a link one of them made in between just goes.
  DELETE FROM public.recurring_charge_transactions x USING public.recurring_charges r, public.transactions t
    WHERE r.id = x.charge_id AND t.id = x.transaction_id AND r.budget_account_id IN (v_one, v_other) AND t.budget_account_id <> r.budget_account_id;
  DELETE FROM public.recurring_transaction_matches x USING public.recurring_transactions r, public.transactions t
    WHERE r.id = x.recurring_transaction_id AND t.id = x.transaction_id AND r.budget_account_id IN (v_one, v_other) AND t.budget_account_id <> r.budget_account_id;
  -- An import that's finished goes along with where it came from, and otherwise only says where it went, so that link goes. So does an envelope that was
  -- only suggested. One that still waits needs its account.
  DELETE FROM public.queued_imports q USING public.automatic_import_setups f, public.queued_imports here
    WHERE f.id = q.import_setup_id AND q.account_id = v_other AND f.account_id = v_one AND q.status IN ('imported', 'rejected') AND here.account_id = v_one AND here.hash = q.hash;
  UPDATE public.queued_imports q SET account_id = v_one FROM public.automatic_import_setups f
    WHERE f.id = q.import_setup_id AND q.account_id = v_other AND f.account_id = v_one AND q.status IN ('imported', 'rejected');
  FOR v_row IN SELECT * FROM (VALUES ('target_account_id', 'accounts', 'account_id'), ('target_credit_card_id', 'credit_cards', 'account_id'), ('imported_transaction_id', 'transactions', 'budget_account_id'),
    ('csv_mapping_template_id', 'csv_import_templates', 'account_id'), ('suggested_category_id', 'categories', 'account_id')) AS x(link, parent, budget) LOOP
    EXECUTE format('UPDATE public.queued_imports q SET %1$I = NULL FROM public.%2$I p WHERE p.id = q.%1$I AND q.account_id IN ($1, $2) AND p.%3$I <> q.account_id AND (q.status IN (''imported'', ''rejected'') OR %1$L = ''suggested_category_id'')',
      v_row.link, v_row.parent, v_row.budget) USING v_one, v_other;
  END LOOP;
  DELETE FROM public.imported_transaction_links l USING public.imported_transactions i, public.transactions t, public.account_move_rows r
    WHERE i.id = l.imported_transaction_id AND t.id = l.transaction_id AND i.account_id IN (v_one, v_other) AND t.budget_account_id <> i.account_id
      AND r.move_id = p_move.id AND r.table_name = 'transactions' AND r.how = 'moved' AND r.row_id = t.id::text;
  -- A column that was added to the database since gets its usual value.
  FOR v_row IN SELECT r.table_name, r.before, (SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY a.attnum) FROM pg_catalog.pg_attribute a WHERE a.attrelid = format('public.%I', r.table_name)::regclass
      AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = '' AND r.before ? a.attname) AS columns
    FROM public.account_move_rows r WHERE r.move_id = p_move.id AND r.how = 'dropped' ORDER BY r.table_name, r.row_id LOOP
    BEGIN
      EXECUTE format('INSERT INTO public.%1$I (%2$s) SELECT %2$s FROM jsonb_populate_record(NULL::public.%1$I, $1) ON CONFLICT DO NOTHING', v_row.table_name, v_row.columns) USING v_row.before;
    EXCEPTION WHEN foreign_key_violation THEN NULL; -- What it belonged to is gone, so it stays gone too.
    END;
  END LOOP;

  -- Somebody can have changed an old purchase since, and then it's still in the archived envelope that the move left behind for those. What's in that one
  -- belongs in the real one, with its money and history. When they use it as an envelope of its own by now, it stays. Restoring a backup here gives it
  -- a new id, and with two of the same name nobody can tell which one it is then.
  FOR v_row IN WITH left_behind AS (SELECT min(before->>'category_id')::bigint AS home, (after->>'category_id')::bigint AS made FROM public.account_move_rows
      WHERE move_id = p_move.id AND table_name = 'transaction_splits' AND how = 'changed' GROUP BY 2 HAVING count(DISTINCT before->>'category_id') = 1)
    SELECT home.id AS home, home.current_balance AS money, min(copy.id) AS copy, min(copy.current_balance) AS more FROM left_behind l
    JOIN public.account_move_rows m ON m.move_id = p_move.id AND m.table_name = 'categories' AND m.how = 'made' AND m.row_id = l.made::text
    JOIN public.account_move_rows h ON h.move_id = p_move.id AND h.table_name = 'categories' AND h.how = 'moved' AND h.row_id = l.home::text
    JOIN public.categories home ON home.id = l.home AND home.account_id = v_one
    JOIN public.categories copy ON copy.account_id = v_one AND copy.id <> home.id AND copy.is_archived
      AND (copy.id = l.made OR (lower(btrim(copy.name)) = lower(btrim(home.name)) AND NOT EXISTS (SELECT 1 FROM public.categories c WHERE c.id = l.made)))
    GROUP BY home.id HAVING count(*) = 1 LOOP
    UPDATE public.category_balance_audit SET category_id = v_row.home, old_balance = old_balance + v_row.money, new_balance = new_balance + v_row.money WHERE category_id = v_row.copy;
    UPDATE public.transaction_splits SET category_id = v_row.home WHERE category_id = v_row.copy;
    UPDATE public.recurring_transactions SET category_id = v_row.home WHERE category_id = v_row.copy;
    UPDATE public.queued_imports SET suggested_category_id = v_row.home WHERE suggested_category_id = v_row.copy;
    UPDATE public.ai_categorization_history SET suggested_category_id = CASE suggested_category_id WHEN v_row.copy THEN v_row.home ELSE suggested_category_id END,
      user_chosen_category_id = CASE user_chosen_category_id WHEN v_row.copy THEN v_row.home ELSE user_chosen_category_id END WHERE v_row.copy IN (suggested_category_id, user_chosen_category_id);
    UPDATE public.categories SET current_balance = current_balance + v_row.more WHERE id = v_row.home AND v_row.more <> 0;
    UPDATE public.categories SET current_balance = 0 WHERE id = v_row.copy AND v_row.more <> 0;
    -- What the app learned from those purchases it can learn again.
    DELETE FROM public.merchant_category_rules WHERE category_id = v_row.copy;
    IF NOT public.is_still_used('categories', v_row.copy) THEN DELETE FROM public.categories WHERE id = v_row.copy; END IF;
  END LOOP;

  -- What the move made goes, unless something uses it by now, or somebody took an envelope out of the archive.
  FOREACH v_table IN ARRAY ARRAY['merchant_mappings', 'merchant_groups', 'tag_rules', 'tags', 'categories', 'imported_transactions', 'automatic_import_setups', 'csv_import_templates'] LOOP
    FOR v_id IN SELECT row_id::bigint FROM public.account_move_rows WHERE move_id = p_move.id AND table_name = v_table AND how = 'made' LOOP
      CONTINUE WHEN public.is_still_used(v_table, v_id) OR (v_table = 'categories' AND EXISTS (SELECT 1 FROM public.categories WHERE id = v_id AND (current_balance <> 0 OR NOT (is_archived OR is_system))));
      EXECUTE format('DELETE FROM public.%I WHERE id = $1', v_table) USING v_id;
    END LOOP;
  END LOOP;

  -- The old bank connection picks up where it stopped, unless somebody has set it up differently since.
  UPDATE public.plaid_items i SET revision = gen_random_uuid(), mappings = (
    SELECT jsonb_agg(CASE WHEN r.before IS NOT NULL AND m.entry->>'target' IS NULL AND (m.entry->>'excluded')::boolean THEN r.before ELSE m.entry END ORDER BY m.n)
    FROM jsonb_array_elements(i.mappings) WITH ORDINALITY m(entry, n) LEFT JOIN public.account_move_rows r ON r.move_id = p_move.id AND r.table_name = 'plaid_items' AND r.row_id = i.id || ' ' || (m.entry->>'remote'))
  WHERE i.account_id = v_one AND i.lifecycle <> 'disconnected' AND EXISTS (SELECT 1 FROM public.account_move_rows r WHERE r.move_id = p_move.id AND r.table_name = 'plaid_items' AND starts_with(r.row_id, i.id::text));

  UPDATE public.transaction_category_evidence SET signature = public.transaction_category_signature(transaction_id) WHERE transaction_id = ANY (v_fresh) AND signature <> public.transaction_category_signature(transaction_id);

  -- Nothing that moved has changed, so every day in between was off by the same amounts.
  UPDATE public.net_worth_snapshots s SET total_accounts = s.total_accounts + d.accounts * d.side, total_credit_cards = s.total_credit_cards + d.cards * d.side,
    total_loans = s.total_loans + d.loans * d.side, total_assets = s.total_assets + d.assets * d.side, net_worth = s.net_worth + d.net_worth * d.side
  FROM (SELECT b.budget, b.side, (m->'before'->>'accounts')::numeric - (m->'after'->>'accounts')::numeric AS accounts, (m->'before'->>'cards')::numeric - (m->'after'->>'cards')::numeric AS cards,
      (m->'before'->>'loans')::numeric - (m->'after'->>'loans')::numeric AS loans, (m->'before'->>'assets')::numeric - (m->'after'->>'assets')::numeric AS assets,
      (m->'before'->>'netWorth')::numeric - (m->'after'->>'netWorth')::numeric AS net_worth
    FROM (VALUES (v_one, 1), (v_other, -1)) AS b(budget, side) CROSS JOIN (SELECT p_move.result->'from' AS m) x) d
  WHERE s.budget_account_id = d.budget AND s.snapshot_date >= (p_move.moved_at AT TIME ZONE 'UTC')::date AND s.snapshot_date < (now() AT TIME ZONE 'UTC')::date;
  PERFORM public.save_net_worth_today(ARRAY[v_one, v_other]);
  PERFORM public.mark_budget_resource(b, r) FROM unnest(ARRAY[v_one, v_other]) b CROSS JOIN unnest(ARRAY['balances', 'envelopes', 'planning', 'transactions', 'imports', 'settings']) r;
  PERFORM public.check_moved(v_one, v_other, v_from, v_to, v_crossed);
  RETURN '{"undone": true}';
END $$;

-- Undoes a move and says so. When something is in the way it changes nothing and says what, and with p_try it never changes anything.
CREATE FUNCTION public.try_account_move_undo(p_move public.account_moves, p_try boolean) RETURNS jsonb
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_result jsonb; v_links text;
BEGIN
  v_result := public.run_account_move_undo(p_move);
  IF p_try OR v_result ? 'problem' THEN RAISE EXCEPTION 'Only a try' USING ERRCODE = 'MV002'; END IF;
  UPDATE public.account_moves SET undone_at = now() WHERE id = p_move.id;
  DELETE FROM public.account_move_rows WHERE move_id = p_move.id;
  RETURN v_result;
EXCEPTION
  WHEN SQLSTATE 'MV002' THEN RETURN v_result;
  WHEN SQLSTATE 'MV001' OR integrity_constraint_violation THEN
    GET STACKED DIAGNOSTICS v_links = PG_EXCEPTION_DETAIL;
    RETURN jsonb_build_object('problem', 'used', 'why', SQLERRM, 'links', CASE WHEN SQLSTATE = 'MV001' AND v_links <> '' THEN v_links::jsonb ELSE '{}' END);
END $$;

-- Undoes a move, or with p_try only says whether it could.
CREATE FUNCTION public.undo_account_move(p_owner uuid, p_id uuid, p_try boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' SET statement_timeout = '60s' AS $$
DECLARE v_move public.account_moves; v_later public.account_moves; v_result jsonb;
BEGIN
  SELECT * INTO v_move FROM public.account_moves WHERE id = p_id AND owner_id = p_owner;
  IF NOT FOUND THEN RETURN '{"problem": "gone"}'; END IF;
  IF NOT public.hold_own_budgets(p_owner, v_move.from_budget, v_move.to_budget) THEN RETURN '{"problem": "budget"}'; END IF;
  -- Somebody else may have undone it while this waited.
  SELECT * INTO v_move FROM public.account_moves WHERE id = p_id;
  IF v_move.undone_at IS NOT NULL THEN RETURN '{"undone": true}'; END IF;
  v_result := public.try_account_move_undo(v_move, p_try);
  IF v_result ? 'undone' THEN RETURN v_result; END IF;

  -- Later moves may be all that's in the way. This finds out by undoing those first, and then takes everything back.
  BEGIN
    FOR v_later IN SELECT * FROM public.account_moves WHERE owner_id = p_owner AND undone_at IS NULL AND moved_at > v_move.moved_at ORDER BY moved_at DESC LOOP
      IF public.hold_own_budgets(p_owner, v_later.from_budget, v_later.to_budget) THEN PERFORM public.try_account_move_undo(v_later, false); END IF;
    END LOOP;
    IF FOUND AND public.try_account_move_undo(v_move, true) ? 'undone' THEN v_result := '{"problem": "later"}'; END IF;
    RAISE EXCEPTION 'Only a try' USING ERRCODE = 'MV002';
  EXCEPTION WHEN SQLSTATE 'MV002' THEN RETURN v_result;
  END;
EXCEPTION WHEN lock_not_available OR deadlock_detected THEN RETURN '{"problem": "busy"}';
END $$;

REVOKE ALL ON FUNCTION public.person_in_budget(bigint, uuid), public.budget_column(regclass), public.record_version(text, jsonb), public.same_version(jsonb, jsonb), public.budget_sums(bigint), public.budget_crossings(bigint, bigint), public.check_moved(bigint, bigint, jsonb, jsonb, jsonb), public.hold_own_budgets(uuid, bigint, bigint),
  public.save_net_worth_today(bigint[]), public.move_ids(jsonb, text), public.move_rows(uuid, text, text, bigint, bigint[]), public.move_links(uuid, text, text, jsonb, text[]),
  public.move_crossed(uuid, text, text, text, text, bigint, bigint, jsonb, text), public.move_drop(uuid, text, text, bigint[]), public.move_copy(uuid, text, bigint, jsonb),
  public.move_envelope(uuid, bigint, bigint, uuid, boolean), public.move_merchant(uuid, bigint, bigint, uuid), public.move_tag(uuid, bigint, bigint, uuid), public.move_layout(uuid, bigint, bigint, uuid),
  public.move_import_source(uuid, bigint, bigint, uuid), public.move_followers(bigint, bigint), public.run_account_move(uuid, uuid, bigint, bigint, jsonb), public.account_move_loose_ends(bigint, jsonb),
  public.account_move_options(uuid, bigint), public.preview_account_move(uuid, bigint, bigint, jsonb), public.move_accounts(uuid, uuid, bigint, bigint, jsonb, text, integer, integer),
  public.is_still_used(text, bigint), public.run_account_move_undo(public.account_moves), public.try_account_move_undo(public.account_moves, boolean), public.undo_account_move(uuid, uuid, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_net_worth_today(bigint[]), public.account_move_options(uuid, bigint), public.preview_account_move(uuid, bigint, bigint, jsonb),
  public.move_accounts(uuid, uuid, bigint, bigint, jsonb, text, integer, integer), public.undo_account_move(uuid, uuid, boolean) TO service_role;

COMMIT;
