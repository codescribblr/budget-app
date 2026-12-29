-- migration-phase: post-deploy
-- =====================================================
-- Migration 197: The same tag on two parts
-- =====================================================
-- Description: Drops the rule that a transaction has each tag only once. It held
--              until migration 196 let a tag go on one part. The unique index from
--              there allows each tag once per part, and once on the whole transaction.
--              Runs after the switch, because the release before this one adds tags to
--              several transactions with the old rule. Going back to it needs the rule back.
-- =====================================================
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE public.transaction_tags DROP CONSTRAINT IF EXISTS transaction_tags_transaction_id_tag_id_key;
COMMIT;
