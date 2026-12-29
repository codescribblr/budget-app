-- migration-phase: post-deploy
-- =====================================================
-- Migration: 191_premium_is_server_only.sql
-- Description: Only the server reads plans now. This policy let everybody who
--              shares a budget read its owner's Stripe details. It goes once the
--              release that still needed it has stopped.
-- =====================================================
DROP POLICY IF EXISTS "Users can view account subscriptions" ON public.user_subscriptions;
