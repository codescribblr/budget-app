-- =====================================================
-- Migration 184: Let a restore replace a person's notifications
-- =====================================================
-- Description: Restoring a backup deletes the person's notifications for that
--              budget before it adds the saved ones. Nobody was allowed to
--              delete notifications, so the old ones stayed and every restore
--              added the saved ones again. People can now delete their own.
--              Nobody can delete another person's.
-- Date: 2026-12-28
-- =====================================================
BEGIN;
SET LOCAL lock_timeout = '5s';

DROP POLICY IF EXISTS "Users can delete their own notifications" ON public.notifications;
CREATE POLICY "Users can delete their own notifications" ON public.notifications
  FOR DELETE TO authenticated USING (user_id = auth.uid());

COMMIT;
