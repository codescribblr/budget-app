-- =====================================================
-- Migration 180: The new home page
-- =====================================================
-- Description: Which envelopes a person pinned to the top of their home page.
--              A pin belongs to one person, so two people in a budget can each
--              keep their own. The design is in docs/HOME.md.
--
--              Also stops calling subscriptions "due" in the notification
--              settings. Most are on autopay, so nobody has to do anything.
-- =====================================================
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.envelope_pins (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  category_id bigint NOT NULL REFERENCES public.categories(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, category_id)
);
CREATE INDEX IF NOT EXISTS idx_envelope_pins_category ON public.envelope_pins(category_id);

-- Access. Signed-in people get exactly what is listed here and nothing more.
ALTER TABLE public.envelope_pins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.envelope_pins FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.envelope_pins TO authenticated;
GRANT ALL ON public.envelope_pins TO service_role;

-- Their own pins, on envelopes in a budget they belong to. Any member can pin, a viewer too.
DROP POLICY IF EXISTS "People manage their own pins" ON public.envelope_pins;
CREATE POLICY "People manage their own pins" ON public.envelope_pins FOR ALL TO authenticated
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (user_id = (SELECT auth.uid()) AND EXISTS (
    SELECT 1 FROM public.categories c
    WHERE c.id = category_id AND public.user_has_account_access(c.account_id)));

UPDATE public.notification_types
  SET description = 'Once a week, with the subscriptions and bills expected in the next 7 days'
  WHERE id = 'recurring_charge_upcoming';

COMMIT;
