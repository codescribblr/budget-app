-- =====================================================
-- Migration 175: Recurring charges (the "Subscriptions & bills" pages)
-- =====================================================
-- Description: Subscriptions and bills found in a budget's transactions, each
--              person's alert choices for them, and which system (old or new)
--              a budget uses. The design is in docs/SUBSCRIPTIONS.md.
--
--              A budget's people decide access: any member can read, an owner
--              or editor can change. The server finds the charges, so people
--              can only write their own choices.
-- =====================================================
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Which system a budget uses. A budget gets a row when it moves over, or on its
-- first look if it has nothing in the old one. Until then it's on the old one.
CREATE TABLE IF NOT EXISTS public.recurring_charge_budgets (
  budget_account_id bigint PRIMARY KEY REFERENCES public.budget_accounts(id) ON DELETE CASCADE,
  system text NOT NULL CHECK (system IN ('old', 'new')),
  -- Price changes from before this are old news, so nobody is alerted about them.
  switched_at timestamptz NOT NULL DEFAULT now(),
  switched_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  -- The last search: when it was saved, the day it counted as today, and which
  -- version of the budget's transactions it read (budget_resource_versions).
  checked_at timestamptz,
  checked_day date,
  checked_revision uuid
);

CREATE TABLE IF NOT EXISTS public.recurring_charges (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  budget_account_id bigint NOT NULL REFERENCES public.budget_accounts(id) ON DELETE CASCADE,
  -- The search's own name for it. It can change, so results are matched to these
  -- rows by the payments they share. This only helps when none are left.
  search_key text NOT NULL,
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('subscription', 'bill')),
  -- 'no' means the last search didn't find it. The row stays for its choice and alerts.
  status text NOT NULL CHECK (status IN ('active', 'unsure', 'stopped', 'no')),
  rhythm text NOT NULL CHECK (rhythm IN ('weekly', 'every-2-weeks', 'monthly', 'every-2-months', 'quarterly', 'twice-a-year', 'yearly')),
  rhythm_sure boolean NOT NULL DEFAULT false,
  price text NOT NULL CHECK (price IN ('fixed', 'varies')),
  expected_cents bigint NOT NULL CHECK (expected_cents > 0),
  next_date date,
  -- Which rule decided, and the sentence people see.
  rule text NOT NULL,
  because text NOT NULL,
  -- What a person said, here or in the old system. It always wins, and a new
  -- search never changes it.
  choice text CHECK (choice IN ('keep', 'hide')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_recurring_charges_budget ON public.recurring_charges(budget_account_id);

-- A payment belongs to one charge at most, so it can't be counted twice.
CREATE TABLE IF NOT EXISTS public.recurring_charge_transactions (
  transaction_id bigint PRIMARY KEY REFERENCES public.transactions(id) ON DELETE CASCADE,
  charge_id bigint NOT NULL REFERENCES public.recurring_charges(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_recurring_charge_transactions_charge ON public.recurring_charge_transactions(charge_id);

-- One person's alert choices for one charge. Empty means "same as my usual settings",
-- which stay in user_notification_preferences.
CREATE TABLE IF NOT EXISTS public.recurring_charge_preferences (
  charge_id bigint NOT NULL REFERENCES public.recurring_charges(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  upcoming boolean,
  increased boolean,
  unusual boolean,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (charge_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_recurring_charge_preferences_user ON public.recurring_charge_preferences(user_id);

-- Every message a person was sent. One a day at most, and one roundup a week.
CREATE TABLE IF NOT EXISTS public.recurring_charge_messages (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  budget_account_id bigint NOT NULL REFERENCES public.budget_accounts(id) ON DELETE CASCADE,
  day date NOT NULL,
  -- The first day of the week it rounds up. Empty when it only has price changes.
  week_of date,
  -- Empty when it was claimed but never went out.
  notification_id bigint REFERENCES public.notifications(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, budget_account_id, day),
  UNIQUE (user_id, budget_account_id, week_of)
);
CREATE INDEX IF NOT EXISTS idx_recurring_charge_messages_budget ON public.recurring_charge_messages(budget_account_id);

-- What each message said. The key refuses a second alert for the same thing. The
-- page behind an email's "Don't want this?" link lists these with a switch for each.
CREATE TABLE IF NOT EXISTS public.recurring_charge_alerts (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  charge_id bigint NOT NULL REFERENCES public.recurring_charges(id) ON DELETE CASCADE,
  type text NOT NULL CHECK (type IN ('upcoming', 'increased', 'unusual')),
  occasion text NOT NULL,
  message_id bigint NOT NULL REFERENCES public.recurring_charge_messages(id) ON DELETE CASCADE,
  -- The day and amount it gave.
  date date NOT NULL,
  cents bigint NOT NULL,
  PRIMARY KEY (user_id, charge_id, type, occasion)
);
CREATE INDEX IF NOT EXISTS idx_recurring_charge_alerts_charge ON public.recurring_charge_alerts(charge_id);
CREATE INDEX IF NOT EXISTS idx_recurring_charge_alerts_message ON public.recurring_charge_alerts(message_id);

-- Access. Signed-in people get exactly what is listed here and nothing more.
ALTER TABLE public.recurring_charge_budgets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recurring_charges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recurring_charge_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recurring_charge_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recurring_charge_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recurring_charge_alerts ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.recurring_charge_budgets, public.recurring_charges, public.recurring_charge_transactions,
  public.recurring_charge_preferences, public.recurring_charge_messages, public.recurring_charge_alerts
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.recurring_charge_budgets, public.recurring_charges, public.recurring_charge_transactions,
  public.recurring_charge_messages, public.recurring_charge_alerts TO authenticated;
GRANT UPDATE (choice) ON public.recurring_charges TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.recurring_charge_preferences TO authenticated;
GRANT ALL ON public.recurring_charge_budgets, public.recurring_charges, public.recurring_charge_transactions,
  public.recurring_charge_preferences, public.recurring_charge_messages, public.recurring_charge_alerts TO service_role;

DROP POLICY IF EXISTS "Members can see which system" ON public.recurring_charge_budgets;
CREATE POLICY "Members can see which system" ON public.recurring_charge_budgets
  FOR SELECT TO authenticated USING (public.user_has_account_access(budget_account_id));

DROP POLICY IF EXISTS "Members can see charges" ON public.recurring_charges;
CREATE POLICY "Members can see charges" ON public.recurring_charges
  FOR SELECT TO authenticated USING (public.user_has_account_access(budget_account_id));
DROP POLICY IF EXISTS "Editors can keep or hide charges" ON public.recurring_charges;
CREATE POLICY "Editors can keep or hide charges" ON public.recurring_charges
  FOR UPDATE TO authenticated
  USING (public.user_has_account_write_access(budget_account_id))
  WITH CHECK (public.user_has_account_write_access(budget_account_id));

-- The lookup below runs as the person asking, so the rule above applies to it.
DROP POLICY IF EXISTS "Members can see a charge's payments" ON public.recurring_charge_transactions;
CREATE POLICY "Members can see a charge's payments" ON public.recurring_charge_transactions
  FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM public.recurring_charges c WHERE c.id = charge_id));

-- Viewers can set their own alerts too. That changes nothing for anyone else.
DROP POLICY IF EXISTS "People manage their own alert choices" ON public.recurring_charge_preferences;
CREATE POLICY "People manage their own alert choices" ON public.recurring_charge_preferences
  FOR ALL TO authenticated
  USING (user_id = (SELECT auth.uid()) AND EXISTS (SELECT 1 FROM public.recurring_charges c WHERE c.id = charge_id))
  WITH CHECK (user_id = (SELECT auth.uid()) AND EXISTS (SELECT 1 FROM public.recurring_charges c WHERE c.id = charge_id));

DROP POLICY IF EXISTS "People see their own messages" ON public.recurring_charge_messages;
CREATE POLICY "People see their own messages" ON public.recurring_charge_messages
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) AND public.user_has_account_access(budget_account_id));

DROP POLICY IF EXISTS "People see their own alerts" ON public.recurring_charge_alerts;
CREATE POLICY "People see their own alerts" ON public.recurring_charge_alerts
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) AND EXISTS (SELECT 1 FROM public.recurring_charges c WHERE c.id = charge_id));

-- Someone in two budgets keeps the old alerts until no budget sends them any.
CREATE OR REPLACE FUNCTION public.gets_old_recurring_alerts(p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.recurring_transactions r
    LEFT JOIN public.recurring_charge_budgets b ON b.budget_account_id = r.budget_account_id
    WHERE r.user_id = p_user AND r.is_active AND coalesce(b.system, 'old') = 'old')
$$;
REVOKE ALL ON FUNCTION public.gets_old_recurring_alerts(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gets_old_recurring_alerts(uuid) TO service_role;

-- Saves one search. It writes nothing and returns nothing if another search was
-- saved since this one read the budget (p_seen), so two at once can't add
-- everything twice. Otherwise it returns each item's row, in the order given.
CREATE OR REPLACE FUNCTION public.save_recurring_charges(
  p_budget bigint, p_seen timestamptz, p_revision uuid, p_day date, p_charges jsonb)
RETURNS bigint[] LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  item jsonb;
  charge bigint;
  saved bigint[] := '{}';
BEGIN
  UPDATE public.recurring_charge_budgets
  SET checked_at = clock_timestamp(), checked_day = p_day, checked_revision = p_revision
  WHERE budget_account_id = p_budget AND system = 'new' AND checked_at IS NOT DISTINCT FROM p_seen;
  IF NOT FOUND THEN RETURN NULL; END IF;

  FOR item IN SELECT value FROM jsonb_array_elements(p_charges) WITH ORDINALITY ORDER BY ordinality LOOP
    charge := NULL;
    IF item->>'id' IS NOT NULL THEN
      -- The choice isn't here. Someone may have changed it while the search ran.
      UPDATE public.recurring_charges SET
        search_key = item->>'search_key', name = item->>'name', kind = item->>'kind', status = item->>'status',
        rhythm = item->>'rhythm', rhythm_sure = (item->>'rhythm_sure')::boolean, price = item->>'price',
        expected_cents = (item->>'expected_cents')::bigint, next_date = (item->>'next_date')::date,
        rule = item->>'rule', because = item->>'because', updated_at = now()
      WHERE id = (item->>'id')::bigint AND budget_account_id = p_budget
      RETURNING id INTO charge;
    END IF;
    IF charge IS NULL THEN
      INSERT INTO public.recurring_charges (budget_account_id, search_key, name, kind, status, rhythm, rhythm_sure,
        price, expected_cents, next_date, rule, because, choice)
      VALUES (p_budget, item->>'search_key', item->>'name', item->>'kind', item->>'status', item->>'rhythm',
        (item->>'rhythm_sure')::boolean, item->>'price', (item->>'expected_cents')::bigint, (item->>'next_date')::date,
        item->>'rule', item->>'because', item->>'choice')
      RETURNING id INTO charge;
    END IF;
    saved := saved || charge;
  END LOOP;

  UPDATE public.recurring_charges SET status = 'no', next_date = NULL, updated_at = now()
  WHERE budget_account_id = p_budget AND status <> 'no' AND NOT id = ANY (saved);

  -- An item the search didn't find keeps its payments, so its choice can find it again.
  WITH found AS (
    SELECT t.id AS transaction_id, saved[c.ordinality] AS charge_id
    FROM jsonb_array_elements(p_charges) WITH ORDINALITY AS c
    CROSS JOIN LATERAL jsonb_array_elements_text(c.value->'payments') AS p(id)
    JOIN public.transactions t ON t.id = p.id::bigint AND t.budget_account_id = p_budget
  ), gone AS (
    DELETE FROM public.recurring_charge_transactions l
    WHERE l.charge_id = ANY (saved) AND NOT EXISTS (SELECT 1 FROM found f WHERE f.transaction_id = l.transaction_id)
  )
  INSERT INTO public.recurring_charge_transactions AS l (transaction_id, charge_id)
  SELECT f.transaction_id, f.charge_id FROM found f
  ON CONFLICT (transaction_id) DO UPDATE SET charge_id = excluded.charge_id WHERE l.charge_id <> excluded.charge_id;
  RETURN saved;
END $$;
REVOKE ALL ON FUNCTION public.save_recurring_charges(bigint, timestamptz, uuid, date, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_recurring_charges(bigint, timestamptz, uuid, date, jsonb) TO service_role;

-- Saves a message with only what this person hasn't been told, and gives back its
-- number. Nothing comes back when it's all old news, when they already got a
-- message today or a roundup this week, or when they still get the old alerts.
-- Then nothing is saved either.
CREATE OR REPLACE FUNCTION public.claim_recurring_message(p_user uuid, p_budget bigint, p_day date, p_week_of date, p_alerts jsonb)
RETURNS bigint LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  message bigint;
BEGIN
  IF public.gets_old_recurring_alerts(p_user) THEN RETURN NULL; END IF;
  INSERT INTO public.recurring_charge_messages (user_id, budget_account_id, day, week_of)
  VALUES (p_user, p_budget, p_day, p_week_of) ON CONFLICT DO NOTHING RETURNING id INTO message;
  IF message IS NULL THEN RETURN NULL; END IF;
  INSERT INTO public.recurring_charge_alerts (user_id, charge_id, type, occasion, message_id, date, cents)
  SELECT p_user, c.id, a.type, a.occasion, message, a.date, a.cents
  FROM jsonb_to_recordset(p_alerts) AS a(charge_id bigint, type text, occasion text, date date, cents bigint)
  -- A charge from another budget is left out, whatever the job asked for.
  JOIN public.recurring_charges c ON c.id = a.charge_id AND c.budget_account_id = p_budget
  ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN
    DELETE FROM public.recurring_charge_messages WHERE id = message;
    RETURN NULL;
  END IF;
  RETURN message;
END $$;
REVOKE ALL ON FUNCTION public.claim_recurring_message(uuid, bigint, date, date, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_recurring_message(uuid, bigint, date, date, jsonb) TO service_role;

-- The one-time move, and the way back. Nothing in the old tables is changed or
-- deleted. The first search carries over what people chose there.
CREATE OR REPLACE FUNCTION public.set_recurring_system(p_budget bigint, p_system text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.user_has_account_write_access(p_budget) THEN
    RAISE EXCEPTION 'Only an owner or editor can change this' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.recurring_charge_budgets AS b (budget_account_id, system, switched_at, switched_by)
  VALUES (p_budget, p_system, now(), auth.uid())
  ON CONFLICT (budget_account_id) DO UPDATE
    SET system = excluded.system, switched_at = now(), switched_by = auth.uid()
    WHERE b.system <> excluded.system;
  RETURN p_system;
END $$;
REVOKE ALL ON FUNCTION public.set_recurring_system(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_recurring_system(bigint, text) TO authenticated;

-- The last word on "never both systems for the same person". The jobs check this
-- first. This refuses the notification if a job ever gets it wrong, and the app
-- sends nothing when the notification can't be saved. A backup being restored
-- brings back notifications that were already sent, so those are let through.
CREATE OR REPLACE FUNCTION public.one_recurring_alert_system()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  is_new boolean := NEW.notification_type_id LIKE 'recurring_charge_%';
  budget_system text := coalesce(
    (SELECT system FROM public.recurring_charge_budgets WHERE budget_account_id = NEW.budget_account_id), 'old');
BEGIN
  IF is_new <> (budget_system = 'new') THEN
    RAISE EXCEPTION 'This budget uses the % recurring alerts', budget_system;
  END IF;
  IF is_new AND public.gets_old_recurring_alerts(NEW.user_id) THEN
    RAISE EXCEPTION 'This person still gets the old recurring alerts from another budget';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.one_recurring_alert_system() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS one_recurring_alert_system ON public.notifications;
CREATE TRIGGER one_recurring_alert_system BEFORE INSERT ON public.notifications
  FOR EACH ROW WHEN (NEW.notification_type_id LIKE 'recurring_%' AND NEW.sent_at IS NULL)
  EXECUTE FUNCTION public.one_recurring_alert_system();

INSERT INTO public.notification_types
  (id, name, description, category, default_enabled, default_email_enabled, default_in_app_enabled, default_push_enabled, requires_account_context)
VALUES
  ('recurring_charge_upcoming', 'Weekly roundup', 'Once a week, with the subscriptions and bills due in the next 7 days', 'recurring_charges', TRUE, TRUE, TRUE, TRUE, TRUE),
  ('recurring_charge_increased', 'Price went up', 'When a subscription or bill costs more than last time', 'recurring_charges', TRUE, TRUE, TRUE, TRUE, TRUE),
  ('recurring_charge_unusual', 'Much higher than usual', 'When a bill is far above its normal range', 'recurring_charges', TRUE, TRUE, TRUE, TRUE, TRUE)
ON CONFLICT (id) DO NOTHING;

COMMIT;
