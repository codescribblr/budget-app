-- =====================================================
-- PROPOSED, NOT APPROVED: Recurring charges (the "Subscriptions" pages)
-- =====================================================
-- Nothing runs files in this folder. When this is approved, move it up to
-- migrations/ with the next free number, in the same release as the pages.
--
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

-- Which system a budget uses. No row means the old one.
CREATE TABLE IF NOT EXISTS public.recurring_charge_budgets (
  budget_account_id bigint PRIMARY KEY REFERENCES public.budget_accounts(id) ON DELETE CASCADE,
  system text NOT NULL DEFAULT 'old' CHECK (system IN ('old', 'new')),
  switched_at timestamptz,
  switched_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  -- Empty until the first look, which learns without alerting anyone.
  first_checked_at timestamptz,
  last_checked_at timestamptz
);

CREATE TABLE IF NOT EXISTS public.recurring_charges (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  budget_account_id bigint NOT NULL REFERENCES public.budget_accounts(id) ON DELETE CASCADE,
  -- The same charge keeps the same key every time the search runs.
  charge_key text NOT NULL,
  merchant_group_id bigint REFERENCES public.merchant_groups(id) ON DELETE SET NULL,
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('subscription', 'bill')),
  -- 'no' is kept so that a merchant the AI ruled out is never asked about again.
  status text NOT NULL CHECK (status IN ('active', 'unsure', 'stopped', 'no')),
  rhythm text NOT NULL CHECK (rhythm IN ('weekly', 'every-2-weeks', 'monthly', 'every-2-months', 'quarterly', 'twice-a-year', 'yearly')),
  rhythm_sure boolean NOT NULL DEFAULT false,
  price text NOT NULL CHECK (price IN ('fixed', 'varies')),
  expected_cents bigint NOT NULL CHECK (expected_cents > 0),
  next_date date,
  -- Which rule decided, and the sentence people see.
  rule text NOT NULL,
  because text NOT NULL,
  ai_answer text CHECK (ai_answer IN ('yes', 'no', 'unsure')),
  ai_asked_at timestamptz,
  -- What a person said. It always wins, and the search never writes it.
  choice text CHECK (choice IN ('keep', 'hide')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (budget_account_id, charge_key)
);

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

-- What the AI (or an admin) said about a merchant in the shared directory. It holds
-- nothing about any budget, so one answer serves everyone and is paid for once.
CREATE TABLE IF NOT EXISTS public.merchant_billing_facts (
  global_merchant_id bigint PRIMARY KEY REFERENCES public.global_merchants(id) ON DELETE CASCADE,
  bills text NOT NULL CHECK (bills IN ('always', 'sometimes', 'never')),
  kind text CHECK (kind IN ('subscription', 'bill')),
  source text NOT NULL CHECK (source IN ('ai', 'admin')),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Access. Signed-in people get exactly what is listed here and nothing more.
ALTER TABLE public.recurring_charge_budgets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recurring_charges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recurring_charge_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recurring_charge_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recurring_charge_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recurring_charge_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_billing_facts ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.recurring_charge_budgets, public.recurring_charges, public.recurring_charge_transactions,
  public.recurring_charge_preferences, public.recurring_charge_messages, public.recurring_charge_alerts, public.merchant_billing_facts
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.recurring_charge_budgets, public.recurring_charges, public.recurring_charge_transactions,
  public.recurring_charge_messages, public.recurring_charge_alerts TO authenticated;
GRANT UPDATE (choice) ON public.recurring_charges TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.recurring_charge_preferences TO authenticated;
GRANT ALL ON public.recurring_charge_budgets, public.recurring_charges, public.recurring_charge_transactions,
  public.recurring_charge_preferences, public.recurring_charge_messages, public.recurring_charge_alerts, public.merchant_billing_facts TO service_role;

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

-- Saves a message with only what this person hasn't been told, and gives back its
-- number. Nothing comes back when it's all old news, or when they already got a
-- message today or a roundup this week. Then nothing is saved either.
CREATE OR REPLACE FUNCTION public.claim_recurring_message(p_user uuid, p_budget bigint, p_day date, p_week_of date, p_alerts jsonb)
RETURNS bigint LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  message bigint;
BEGIN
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
-- deleted. The first look reads the old choices and carries them over.
CREATE OR REPLACE FUNCTION public.set_recurring_system(p_budget bigint, p_system text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.user_has_account_write_access(p_budget) THEN
    RAISE EXCEPTION 'Only an owner or editor can change this' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.recurring_charge_budgets AS b (budget_account_id, system, switched_at, switched_by)
  VALUES (p_budget, p_system, now(), auth.uid())
  ON CONFLICT (budget_account_id) DO UPDATE
    -- Moving again starts with another silent look.
    SET system = excluded.system, switched_at = now(), switched_by = auth.uid(), first_checked_at = NULL
    WHERE b.system <> excluded.system;
  RETURN p_system;
END $$;
REVOKE ALL ON FUNCTION public.set_recurring_system(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_recurring_system(bigint, text) TO authenticated;

-- The last word on "never both systems for the same person". The jobs check this
-- first. This refuses the notification if a job ever gets it wrong, and the app
-- sends nothing when the notification can't be saved.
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
  -- Someone in two budgets keeps the old alerts until no budget sends them any.
  IF is_new AND EXISTS (
    SELECT 1 FROM public.recurring_transactions r
    LEFT JOIN public.recurring_charge_budgets b ON b.budget_account_id = r.budget_account_id
    WHERE r.user_id = NEW.user_id AND r.is_active AND coalesce(b.system, 'old') = 'old'
  ) THEN
    RAISE EXCEPTION 'This person still gets the old recurring alerts from another budget';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.one_recurring_alert_system() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS one_recurring_alert_system ON public.notifications;
CREATE TRIGGER one_recurring_alert_system BEFORE INSERT ON public.notifications
  FOR EACH ROW WHEN (NEW.notification_type_id LIKE 'recurring_%')
  EXECUTE FUNCTION public.one_recurring_alert_system();

INSERT INTO public.notification_types
  (id, name, description, category, default_enabled, default_email_enabled, default_in_app_enabled, default_push_enabled, requires_account_context)
VALUES
  ('recurring_charge_upcoming', 'Weekly roundup', 'Once a week, with the subscriptions and bills due in the next 7 days', 'recurring_charges', TRUE, TRUE, TRUE, TRUE, TRUE),
  ('recurring_charge_increased', 'Price went up', 'When a subscription or bill costs more than last time', 'recurring_charges', TRUE, TRUE, TRUE, TRUE, TRUE),
  ('recurring_charge_unusual', 'Much higher than usual', 'When a bill is far above its normal range', 'recurring_charges', TRUE, TRUE, TRUE, TRUE, TRUE)
ON CONFLICT (id) DO NOTHING;

-- So the cost of these questions shows up next to every other AI cost.
ALTER TABLE public.ai_usage_tracking DROP CONSTRAINT IF EXISTS ai_usage_tracking_feature_type_check;
ALTER TABLE public.ai_usage_tracking ADD CONSTRAINT ai_usage_tracking_feature_type_check
  CHECK (feature_type IN ('chat','categorization','insights','reports','prediction','dashboard_insights','setup','recurring_charges')) NOT VALID;

COMMIT;
