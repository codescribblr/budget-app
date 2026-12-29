-- Logins aren't in a backup. Somebody who deleted theirs after it was made is missing, and the records that
-- name them can't go back without one, so they get a stand-in that nobody can sign in with. Then what went
-- with their login goes again: the budgets they owned, and what's about them. What they added to somebody
-- else's budget stays as it was in the backup.
-- Runs once the app's rows are back. login_links has every link from those to a login, and they're made here.
CREATE TEMP TABLE gone_logins(id uuid PRIMARY KEY, stays boolean NOT NULL DEFAULT false);
DO $$ DECLARE l record; BEGIN
  FOR l IN SELECT * FROM pg_temp.login_links LOOP
    EXECUTE format('INSERT INTO pg_temp.gone_logins SELECT DISTINCT %2$s FROM %1$s WHERE %2$s NOT IN (SELECT id FROM auth.users) ON CONFLICT DO NOTHING', l.records, l.person);
  END LOOP;
  INSERT INTO auth.users(id) SELECT id FROM pg_temp.gone_logins;
  FOR l IN SELECT * FROM pg_temp.login_links LOOP
    EXECUTE format('ALTER TABLE ONLY %s %s', l.records, l.link);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_temp.gone_logins) THEN RETURN; END IF;

  -- The app stays paused.
  PERFORM set_config('budget_ops.operator_bypass', 'on', true);
  -- A goal holds on to the asset it's about, so it goes first.
  DELETE FROM public.goals WHERE account_id IN (SELECT id FROM public.budget_accounts WHERE owner_id IN (SELECT id FROM pg_temp.gone_logins));
  DELETE FROM public.budget_accounts WHERE owner_id IN (SELECT id FROM pg_temp.gone_logins);
  FOR l IN SELECT * FROM pg_temp.login_links WHERE link !~ 'ON DELETE SET NULL' LOOP
    -- What isn't in a budget is about the person. In a budget, that's these: being in it and paying for it, keys and
    -- sign-ins, what they asked the assistant, and what they were told, did and chose.
    IF l.records || '.' || l.person = ANY (ARRAY['public.account_users.user_id', 'public.account_invitations.invited_by', 'public.user_subscriptions.user_id', 'public.api_keys.created_by', 'public.agent_codes.user_id',
        'public.ai_conversations.user_id', 'public.ai_insights_cache.user_id', 'public.ai_usage_tracking.user_id', 'public.notifications.user_id', 'public.admin_notification_recipients.user_id',
        'public.recurring_charge_messages.user_id', 'public.usage_events.user_id', 'public.interface_feedback.user_id', 'public.budget_checkins.user_id', 'public.budget_counting.user_id'])
      OR (l.link ~ 'ON DELETE (CASCADE|RESTRICT)' AND NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = l.records::regclass AND attname IN ('account_id', 'budget_account_id') AND NOT attisdropped)) THEN
      EXECUTE format('DELETE FROM %s WHERE %s IN (SELECT id FROM pg_temp.gone_logins)', l.records, l.person);
    END IF;
  END LOOP;
  -- Only once all of that is gone, because one thing can go with another.
  FOR l IN SELECT * FROM pg_temp.login_links WHERE link !~ 'ON DELETE SET NULL' LOOP
    EXECUTE format('UPDATE pg_temp.gone_logins SET stays = true WHERE id IN (SELECT %s FROM %s)', l.person, l.records);
  END LOOP;
  DELETE FROM auth.users WHERE id IN (SELECT id FROM pg_temp.gone_logins WHERE NOT stays);
  PERFORM set_config('budget_ops.operator_bypass', '', true);
END $$;
SELECT format('NOTE: Logins that were deleted after this backup was made: %s. The budgets they owned are gone again', count(*)) FROM pg_temp.gone_logins HAVING count(*) > 0;
SELECT format('NOTE: Of those, %s added something to a budget that somebody else owns. It''s back, and a login without an email that nobody can use stays for it', count(*)) FROM pg_temp.gone_logins WHERE stays HAVING count(*) > 0;
