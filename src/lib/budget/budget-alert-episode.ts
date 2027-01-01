import { createServiceRoleClient } from '@/lib/supabase/server';

function monthKeyFromDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

/** Minimum days between alerts when an issue persists across calendar months. */
export const MIN_DAYS_BETWEEN_PERSISTENT_ALERTS = 5;

export interface BudgetAlertEpisode {
  active: boolean;
  lastNotifiedAt?: string;
  lastNotifiedMonth?: string;
}

type EpisodeMap = Record<string, BudgetAlertEpisode>;

function scopedEpisodeKey(budgetAccountId: number, entityKey: string): string {
  return `${budgetAccountId}:${entityKey}`;
}

function daysBetweenDates(from: Date, to: Date): number {
  return Math.round((to.getTime() - from.getTime()) / (1000 * 60 * 60 * 24));
}

/**
 * Whether we should send an alert for an entity that is currently in the "bad" state.
 * - New episode or cleared episode → send
 * - Active episode, same calendar month → do not send
 * - Active episode, new month → send only if at least MIN_DAYS since last alert
 */
export function shouldSendBudgetAlert(
  episode: BudgetAlertEpisode | undefined,
  now: Date = new Date()
): boolean {
  if (!episode?.active) {
    return true;
  }

  const currentMonth = monthKeyFromDate(now);
  if (episode.lastNotifiedMonth === currentMonth) {
    return false;
  }

  if (!episode.lastNotifiedAt) {
    return true;
  }

  const daysSince = daysBetweenDates(new Date(episode.lastNotifiedAt), now);
  return daysSince >= MIN_DAYS_BETWEEN_PERSISTENT_ALERTS;
}

export function getEpisodeFromSettings(
  settings: Record<string, unknown> | undefined,
  budgetAccountId: number,
  entityKey: string
): BudgetAlertEpisode | undefined {
  const episodes = settings?.episodes as EpisodeMap | undefined;
  if (!episodes) return undefined;
  return episodes[scopedEpisodeKey(budgetAccountId, entityKey)];
}

const MAX_WRITE_ATTEMPTS = 5;

/** A preference edit or another alert can change the same JSON between reading and writing. */
async function persistEpisodeSettings(
  userId: string,
  notificationTypeId: string,
  key: string,
  sentAt: Date | null
): Promise<void> {
  const supabase = createServiceRoleClient();
  const observedAt = sentAt ?? new Date();

  for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt++) {
    const { data: existing, error } = await supabase
      .from('user_notification_preferences')
      .select('id, revision, settings')
      .eq('user_id', userId)
      .eq('notification_type_id', notificationTypeId)
      .maybeSingle();
    if (error) throw error;

    const settings = existing?.settings ?? {};
    const episodes: EpisodeMap = settings.episodes ?? {};
    const previous = episodes[key];
    if (!sentAt && !previous?.active) return;
    if (previous?.lastNotifiedAt && Date.parse(previous.lastNotifiedAt) > observedAt.getTime()) return;

    const episode = sentAt
      ? { active: true, lastNotifiedAt: sentAt.toISOString(), lastNotifiedMonth: monthKeyFromDate(sentAt) }
      : { ...previous, active: false };
    const nextSettings = { ...settings, episodes: { ...episodes, [key]: episode } };

    if (existing) {
      const updated = await supabase
        .from('user_notification_preferences')
        .update({ settings: nextSettings, updated_at: new Date().toISOString() })
        .eq('id', existing.id)
        .eq('revision', existing.revision)
        .select('id');
      if (updated.error) throw updated.error;
      if (updated.data?.length) return;
      // Another writer won. Read its settings and reapply just this episode.
      continue;
    }

    const defaults = await supabase
      .from('notification_types')
      .select('default_email_enabled, default_in_app_enabled, default_push_enabled')
      .eq('id', notificationTypeId)
      .single();
    if (defaults.error) throw defaults.error;

    const inserted = await supabase.from('user_notification_preferences').insert({
      user_id: userId,
      notification_type_id: notificationTypeId,
      email_enabled: defaults.data.default_email_enabled ?? true,
      in_app_enabled: defaults.data.default_in_app_enabled ?? true,
      push_enabled: defaults.data.default_push_enabled ?? true,
      settings: nextSettings,
    });
    if (!inserted.error) return;
    if (inserted.error.code !== '23505') throw inserted.error;
  }

  throw new Error('Notification preferences kept changing while saving a budget alert.');
}

/**
 * Mark an alert episode as cleared (e.g. balance recovered or spending back under budget).
 */
export async function clearBudgetAlertEpisode(
  userId: string,
  notificationTypeId: string,
  budgetAccountId: number,
  entityKey: string
): Promise<void> {
  await persistEpisodeSettings(userId, notificationTypeId, scopedEpisodeKey(budgetAccountId, entityKey), null);
}

/**
 * Record that we sent an alert for this entity (starts or continues an active episode).
 */
export async function recordBudgetAlertSent(
  userId: string,
  notificationTypeId: string,
  budgetAccountId: number,
  entityKey: string,
  now: Date = new Date()
): Promise<void> {
  await persistEpisodeSettings(userId, notificationTypeId, scopedEpisodeKey(budgetAccountId, entityKey), now);
}

export function categoryEntityKey(categoryId: number): string {
  return `category:${categoryId}`;
}
