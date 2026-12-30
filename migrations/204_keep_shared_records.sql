-- =====================================================
-- Migration 204: Keep shared records when a login is deleted
-- =====================================================
-- Description: Nearly every record names the person who added it, and deleting
--              a login deletes every record that names it. So when somebody who
--              added things to another person's budget deleted their login, those
--              things disappeared from that budget.
--
--              keep_shared_records runs right before a login is deleted. In
--              budgets that somebody else owns, it hands what the person added to
--              the budget's owner. All of it happens, or none of it does. What's
--              really about the person isn't touched, and goes with the login.
--
--              Balances, dates, revisions and history stay as they were. History
--              shows a name, so there the name is cleared, not replaced with the
--              owner's.
--
--              Only the server can call this.
-- =====================================================
BEGIN;
SET LOCAL lock_timeout = '5s';

-- History keeps what changed after the person who changed it is gone.
ALTER TABLE public.category_balance_audit ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE public.account_balance_audit ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE public.credit_card_balance_audit ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE public.loan_balance_audit ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE public.asset_value_audit ALTER COLUMN user_id DROP NOT NULL;

-- Every column that names a person on a record that stays with its budget. It's read from the
-- database itself, so a table that's added later stays too, unless it's listed here as personal.
-- Left out: tables that aren't in a budget, and names that already clear themselves.
CREATE FUNCTION public.shared_record_columns() RETURNS TABLE(record_table regclass, person text, budget text, required boolean)
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT DISTINCT c.conrelid::regclass, p.attname::text, b.attname::text, p.attnotnull
  FROM pg_catalog.pg_constraint c
  JOIN pg_catalog.pg_class t ON t.oid = c.conrelid
  JOIN pg_catalog.pg_attribute p ON p.attrelid = c.conrelid AND p.attnum = c.conkey[1]
  -- Where both exist, account_id is a bank account.
  CROSS JOIN LATERAL (SELECT a.attname FROM pg_catalog.pg_attribute a WHERE a.attrelid = c.conrelid
    AND a.attname IN ('budget_account_id', 'account_id') AND NOT a.attisdropped ORDER BY a.attname DESC LIMIT 1) b
  WHERE c.contype = 'f' AND c.confrelid = 'auth.users'::regclass AND c.connamespace = 'public'::regnamespace AND c.confdeltype <> 'n'
    AND t.relname || '.' || p.attname <> ALL (ARRAY[
      -- Being in the budget, and paying for it.
      'account_users.user_id', 'user_subscriptions.user_id',
      -- Their keys and sign-ins for other apps.
      'api_keys.created_by', 'agent_codes.user_id',
      -- What they asked the assistant, and what it made for them.
      'ai_conversations.user_id', 'ai_insights_cache.user_id', 'ai_usage_tracking.user_id',
      -- What they were told, did, answered and chose.
      'notifications.user_id', 'admin_notification_recipients.user_id', 'recurring_charge_messages.user_id',
      'usage_events.user_id', 'interface_feedback.user_id', 'budget_checkins.user_id', 'budget_counting.user_id'])
$$;

-- Changing whose name is on a record isn't a change to the record, so its revision and "updated" date stay.
-- Only keep_shared_records sets budget.only_the_name, and only until it's done.
CREATE OR REPLACE FUNCTION public.replace_financial_revision() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND current_setting('budget.only_the_name', true) = 'on' THEN
    NEW.revision := OLD.revision;
    RETURN NEW;
  END IF;
  -- Every writer gets a new opaque token; clients cannot choose or restore it.
  NEW.revision := gen_random_uuid();
  RETURN NEW;
END $$;

DO $functions$
DECLARE v_name text;
BEGIN
  FOREACH v_name IN ARRAY ARRAY['update_updated_at_column', 'update_merchant_updated_at', 'update_merchant_category_rules_updated_at',
    'update_automatic_import_setups_updated_at', 'update_queued_imports_updated_at'] LOOP
    EXECUTE format($f$
      CREATE OR REPLACE FUNCTION public.%I() RETURNS trigger
      LANGUAGE plpgsql SET search_path = '' AS $$
      BEGIN
        IF current_setting('budget.only_the_name', true) = 'on' THEN
          NEW.updated_at := OLD.updated_at;
        ELSE
          NEW.updated_at := now();
        END IF;
        RETURN NEW;
      END $$ $f$, v_name);
  END LOOP;
END $functions$;

CREATE FUNCTION public.keep_shared_records(p_user uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET statement_timeout = '60s' AS $$
DECLARE l record; t record; v_found bigint[]; v_budgets bigint[] := '{}'; v_confirmed bigint[];
BEGIN
  -- Hold every budget this touches, so nothing in them changes halfway. A deleted one counts too, because it can come back.
  FOR l IN SELECT * FROM public.shared_record_columns() LOOP
    EXECUTE format('SELECT array_agg(DISTINCT %I) FROM %s WHERE %I = $1', l.budget, l.record_table, l.person) INTO v_found USING p_user;
    v_budgets := v_budgets || v_found;
  END LOOP;
  PERFORM 1 FROM public.budget_accounts WHERE id = ANY (v_budgets) AND owner_id <> p_user ORDER BY id FOR UPDATE;

  -- A budget has one of each of these per person. When the owner already has the same one, theirs stays
  -- as it is, and the steps below say what happens to the other one.

  -- Merchants: everything that used the other one uses the owner's. That's a real change to a purchase, so it gets
  -- a new revision, and a page that's still open can't save the merchant that's gone.
  FOR l IN
    SELECT g.id AS gone, o.id AS stays, g.global_merchant_id
    FROM public.merchant_groups g JOIN public.budget_accounts b ON b.id = g.account_id AND b.owner_id <> p_user
    JOIN public.merchant_groups o ON o.account_id = g.account_id AND o.user_id = b.owner_id AND o.display_name = g.display_name
    WHERE g.user_id = p_user
  LOOP
    UPDATE public.merchant_groups SET global_merchant_id = l.global_merchant_id
      WHERE id = l.stays AND global_merchant_id IS NULL AND l.global_merchant_id IS NOT NULL;
    -- Somebody who has the same rule or answer for both merchants keeps one.
    DELETE FROM public.merchant_category_rules r USING public.merchant_category_rules s
      WHERE r.merchant_group_id = l.gone AND s.merchant_group_id = l.stays AND s.user_id = r.user_id AND s.category_id = r.category_id;
    DELETE FROM public.recurring_user_feedback r USING public.recurring_user_feedback s
      WHERE r.merchant_group_id = l.gone AND s.merchant_group_id = l.stays AND s.user_id = r.user_id AND s.budget_account_id = r.budget_account_id
        AND s.amount_bucket IS NOT DISTINCT FROM r.amount_bucket AND s.frequency = r.frequency AND s.feedback_type = r.feedback_type;
    -- A purchase's envelopes count as checked only while it looks the way it did then, and its merchant is part of that.
    v_confirmed := ARRAY(SELECT x.id FROM public.transactions x JOIN public.transaction_category_evidence e ON e.transaction_id = x.id
      WHERE x.merchant_group_id = l.gone AND e.signature = public.transaction_category_signature(x.id));
    FOR t IN SELECT c.conrelid::regclass AS link_table, a.attname AS link FROM pg_catalog.pg_constraint c
      JOIN pg_catalog.pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
      WHERE c.contype = 'f' AND c.confrelid = 'public.merchant_groups'::regclass
    LOOP
      EXECUTE format('UPDATE %1$s SET %2$I = $1 WHERE %2$I = $2', t.link_table, t.link) USING l.stays, l.gone;
    END LOOP;
    UPDATE public.merchant_recommendations SET original_merchant_group_id = l.stays WHERE original_merchant_group_id = l.gone;
    UPDATE public.transaction_category_evidence SET signature = public.transaction_category_signature(transaction_id) WHERE transaction_id = ANY (v_confirmed);
    DELETE FROM public.merchant_groups WHERE id = l.gone;
  END LOOP;

  -- How a bank's wording maps to a merchant, which envelope a merchant goes in, and answers about recurring charges: the owner's stays.
  DELETE FROM public.merchant_mappings r USING public.budget_accounts b, public.merchant_mappings o
    WHERE r.user_id = p_user AND b.id = r.account_id AND b.owner_id <> p_user
      AND o.account_id = r.account_id AND o.user_id = b.owner_id AND o.pattern = r.pattern;
  DELETE FROM public.merchant_category_rules r USING public.budget_accounts b, public.merchant_category_rules o
    WHERE r.user_id = p_user AND b.id = r.account_id AND b.owner_id <> p_user
      AND o.user_id = b.owner_id AND o.category_id = r.category_id AND (o.merchant_group_id = r.merchant_group_id OR o.pattern = r.pattern);
  DELETE FROM public.recurring_user_feedback r USING public.budget_accounts b, public.recurring_user_feedback o
    WHERE r.user_id = p_user AND b.id = r.budget_account_id AND b.owner_id <> p_user
      AND o.user_id = b.owner_id AND o.budget_account_id = r.budget_account_id AND o.merchant_group_id = r.merchant_group_id
      AND o.amount_bucket IS NOT DISTINCT FROM r.amount_bucket AND o.frequency = r.frequency;

  -- The older list of bills was kept for each person, so the same bill can be on both. The owner's stays. One that differs in
  -- price or timing is another bill, and one the owner dismissed or paused doesn't take the place of one that's on.
  DELETE FROM public.recurring_transactions r USING public.budget_accounts b, public.recurring_transactions o
    WHERE r.user_id = p_user AND b.id = r.budget_account_id AND b.owner_id <> p_user
      AND o.user_id = b.owner_id AND o.budget_account_id = r.budget_account_id AND o.merchant_group_id = r.merchant_group_id
      AND o.transaction_type = r.transaction_type AND o.frequency = r.frequency AND o.interval IS NOT DISTINCT FROM r.interval
      AND o.expected_amount IS NOT DISTINCT FROM r.expected_amount AND o.tracking_status <> 'dismissed' AND (o.is_active OR NOT r.is_active);

  -- What each person put in an envelope in a month is added up when it's shown, so the two become one with the same total.
  UPDATE public.category_monthly_funding o
    SET funded_amount = coalesce(o.funded_amount, 0) + coalesce(r.funded_amount, 0), target_amount = coalesce(o.target_amount, r.target_amount),
      updated_at = greatest(o.updated_at, r.updated_at)
    FROM public.category_monthly_funding r JOIN public.budget_accounts b ON b.id = r.account_id AND b.owner_id <> p_user
    WHERE r.user_id = p_user AND o.user_id = b.owner_id AND o.category_id = r.category_id AND o.month = r.month;
  DELETE FROM public.category_monthly_funding r USING public.budget_accounts b, public.category_monthly_funding o
    WHERE r.user_id = p_user AND b.id = r.account_id AND b.owner_id <> p_user
      AND o.user_id = b.owner_id AND o.category_id = r.category_id AND o.month = r.month;

  -- A trial of different income is only shown to the person who made it, so it doesn't become the owner's.
  DELETE FROM public.settings r USING public.budget_accounts b
    WHERE r.user_id = p_user AND b.id = r.account_id AND b.owner_id <> p_user AND r.key = 'income_scenario_streams';
  -- Any other setting is for the whole budget, so the one that was saved last stays.
  DELETE FROM public.settings older USING public.budget_accounts b, public.settings newer
    WHERE b.id = older.account_id AND b.owner_id <> p_user AND newer.account_id = older.account_id AND newer.key = older.key
      AND ((older.user_id = p_user AND newer.user_id = b.owner_id AND older.updated_at <= newer.updated_at)
        OR (older.user_id = b.owner_id AND newer.user_id = p_user AND older.updated_at < newer.updated_at));

  -- Everything else only changes its name: to the owner's where there has to be one, or to nobody's.
  PERFORM set_config('budget.only_the_name', 'on', true);
  FOR l IN SELECT * FROM public.shared_record_columns() LOOP
    EXECUTE format('UPDATE %1$s r SET %2$I = %3$s FROM public.budget_accounts b WHERE r.%2$I = $1 AND b.id = r.%4$I AND b.owner_id <> $1',
      l.record_table, l.person, CASE WHEN l.required THEN 'b.owner_id' ELSE 'NULL' END, l.budget) USING p_user;
  END LOOP;
  PERFORM set_config('budget.only_the_name', '', true);
END $$;

REVOKE ALL ON FUNCTION public.shared_record_columns(), public.keep_shared_records(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.keep_shared_records(uuid) TO service_role;

COMMIT;
