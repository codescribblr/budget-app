import { APP_ICON, NOTIFICATION_BADGE } from "@/lib/branding";
import { createServiceRoleClient } from '../supabase/server';
import { sendEmail, renderEmailTemplate } from '../email-utils';
import { buildNotificationMessageHtml } from './email-message-formatter';
import { LOW_BALANCE } from './low-balance';
import { alertLink } from '../notification-utils';
import { alertTitle } from './budget';
import { isNotificationAction, NOTIFICATION_MARKER } from './delivery-link';
import type { NotificationData, NotificationPreferences, Notification } from './types';
import { sendPushNotificationToUser } from '../push-notification-sender';
import fs from 'fs';
import path from 'path';

const siteUrl = () => process.env.NEXT_PUBLIC_APP_URL || process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000';

/** The reader's browser knows which look they chose. Mark only the outbound copy. */
function deliveryLink(notification: Parameters<typeof alertLink>[0]) {
  const link = alertLink(notification);
  if (!link) return;
  try {
    const site = new URL(siteUrl());
    const url = new URL(link, site);
    if (url.origin !== site.origin) return notification.action_url ?? undefined;
    if (!isNotificationAction(url.pathname)) return link;
    url.searchParams.set(NOTIFICATION_MARKER, '1');
    return url.href;
  } catch {
    return link;
  }
}

/** `problem` is there only when something went wrong that's worth recording. */
interface PushResult { sent: boolean; problem?: string }

/** One email and one push for several alerts. */
export interface SharedMessage {
  title: string;
  /** Plain words, for a phone. */
  message: string;
  html: string;
  /** Where a tap on the push goes. */
  url: string;
  settingsUrl: string;
}

export class NotificationService {
  /**
   * Create and send a notification
   * Checks user preferences and sends via enabled channels
   */
  async createNotification(data: NotificationData): Promise<number> {
    const preferences = await this.getUserPreferences(data.userId, data.notificationTypeId);
    const notificationId = await this.saveNotification(data);

    // Send via enabled channels (if not scheduled)
    if (!data.scheduledFor || data.scheduledFor <= new Date()) {
      await this.sendNotification(notificationId, preferences);
    }

    return notificationId;
  }

  /**
   * Alerts for one person that go out together, one for each budget. Each gets its own line in the
   * bell, because it opens its own budget. They share one email and one push. All of them follow the
   * choices for the first one's kind.
   */
  async createTogether(alerts: NotificationData[], shared: SharedMessage): Promise<number[]> {
    const { userId, notificationTypeId } = alerts[0];
    const preferences = await this.getUserPreferences(userId, notificationTypeId);
    const ids: number[] = [];
    for (const alert of alerts) ids.push(await this.saveNotification(alert));

    let emailProblem: string | null = null;
    if (preferences.emailEnabled) {
      try {
        await this.mail(userId, 'notification-generic', {
          Title: shared.title, Message: shared.message, MessageHTML: shared.html, ActionURL: '', ActionLabel: '', UnsubscribeURL: shared.settingsUrl,
        });
      } catch (error: any) {
        console.error(`Error sending one email for notifications ${ids.join(', ')}:`, error);
        emailProblem = error.message;
      }
    }
    const push = preferences.inAppEnabled
      ? await this.push(userId, { title: shared.title, body: shared.message, tag: `notification-${ids[0]}`, url: shared.url, notificationId: ids[0] })
      : { sent: false };
    for (const id of ids) {
      await this.recordDelivery(id, { emailSent: preferences.emailEnabled && !emailProblem, emailProblem, push });
    }
    return ids;
  }

  private async saveNotification(data: NotificationData): Promise<number> {
    const { data: notification, error } = await createServiceRoleClient()
      .from('notifications')
      .insert({
        user_id: data.userId,
        budget_account_id: data.budgetAccountId || null,
        notification_type_id: data.notificationTypeId,
        title: data.title,
        message: data.message,
        action_url: data.actionUrl || null,
        action_label: data.actionLabel || null,
        metadata: data.metadata || {},
        scheduled_for: data.scheduledFor ? data.scheduledFor.toISOString() : null,
      })
      .select('id')
      .single();

    if (error || !notification) {
      throw new Error(`Failed to create notification: ${error?.message || 'Unknown error'}`);
    }
    return notification.id;
  }

  /**
   * Get user preferences for a notification type
   * Returns defaults from notification_types if user hasn't set preferences
   */
  async getUserPreferences(
    userId: string,
    notificationTypeId: string
  ): Promise<NotificationPreferences> {
    const supabase = createServiceRoleClient();

    // Check user preferences first
    const { data: userPrefs, error } = await supabase
      .from('user_notification_preferences')
      .select('email_enabled, in_app_enabled, push_enabled, settings, revision')
      .eq('user_id', userId)
      .eq('notification_type_id', notificationTypeId)
      .single();

    // An unavailable preferences store must not turn muted accounts back on.
    if (notificationTypeId === LOW_BALANCE && error && error.code !== 'PGRST116') throw error;
    if (userPrefs) {
      return {
        revision: userPrefs.revision,
        emailEnabled: userPrefs.email_enabled,
        inAppEnabled: userPrefs.in_app_enabled,
        pushEnabled: userPrefs.push_enabled ?? true,
        settings: userPrefs.settings || {},
      };
    }

    // Fall back to notification_types defaults
    const { data: notificationType } = await supabase
      .from('notification_types')
      .select('default_email_enabled, default_in_app_enabled, default_push_enabled')
      .eq('id', notificationTypeId)
      .single();

    if (!notificationType) {
      // Default to enabled if type not found
      return {
        emailEnabled: true,
        inAppEnabled: true,
        pushEnabled: true,
        settings: {},
      };
    }

    return {
      emailEnabled: notificationType.default_email_enabled,
      inAppEnabled: notificationType.default_in_app_enabled,
      pushEnabled: notificationType.default_push_enabled ?? true,
      settings: {},
    };
  }

  /**
   * Send scheduled notifications (called by cron job)
   */
  async sendScheduledNotifications(): Promise<void> {
    const supabase = createServiceRoleClient();
    const now = new Date().toISOString();

    // Query notifications where scheduled_for <= now AND sent_at IS NULL
    const { data: scheduledNotifications, error } = await supabase
      .from('notifications')
      .select('id, user_id, notification_type_id')
      .neq('notification_type_id','plaid_connection_attention')
      .not('scheduled_for', 'is', null)
      .lte('scheduled_for', now)
      .is('sent_at', null);

    if (error) {
      console.error('Error fetching scheduled notifications:', error);
      return;
    }

    if (!scheduledNotifications || scheduledNotifications.length === 0) {
      return;
    }

    // Send each notification
    for (const notification of scheduledNotifications) {
      try {
        const preferences = await this.getUserPreferences(
          notification.user_id,
          notification.notification_type_id
        );
        await this.sendNotification(notification.id, preferences);
      } catch (error: any) {
        console.error(`Error sending scheduled notification ${notification.id}:`, error);
      }
    }
  }

  async sendPlaidAlerts(): Promise<void> {
    const storage = createServiceRoleClient();
    const now = new Date().toISOString();
    const due = await storage.from('notifications').select('id,scheduled_for,plaid_attempts')
      .eq('notification_type_id','plaid_connection_attention').is('sent_at',null).lte('scheduled_for',now).limit(20);
    if (due.error) throw Error('Bank alert delivery unavailable');
    for (const row of due.data) {
      const delayMinutes = Math.min(360, 5 * 2 ** Math.min(row.plaid_attempts,7));
      const claimed = await storage.from('notifications').update({scheduled_for:new Date(Date.now()+delayMinutes*60_000).toISOString(),plaid_attempts:row.plaid_attempts+1})
        .eq('id',row.id).eq('scheduled_for',row.scheduled_for).is('sent_at',null).select('*').maybeSingle();
      if (claimed.error) throw Error('Bank alert delivery claim failed');
      const n = claimed.data;
      if (!n) continue;
      const prefs = await this.getUserPreferences(n.user_id,n.notification_type_id);
      let mailDone = !prefs.emailEnabled || n.email_sent;
      let pushDone = !prefs.inAppEnabled || !prefs.pushEnabled || n.plaid_push_done;
      if (!mailDone) {
        try {
          await this.sendEmailNotification(n);
          const result = await storage.from('notifications').update({email_sent:true,email_sent_at:now}).eq('id',n.id);
          if (result.error) throw Error();
          mailDone=true;
          await this.logDelivery(n.id,'email','sent');
        } catch { await this.logDelivery(n.id,'email','failed','Will retry email delivery'); }
      }
      if (!pushDone) {
        const subs = await storage.from('push_subscriptions').select('id').eq('user_id',n.user_id).limit(1);
        if (!subs.error && !subs.data.length) pushDone=true;
        else if (!subs.error) {
          try {
            const result = await sendPushNotificationToUser(n.user_id,{title:await alertTitle(n),body:n.message,tag:'notification-'+n.id,data:{url:deliveryLink(n),notificationId:n.id}});
            if (!result.sent) throw Error();
            const saved = await storage.from('notifications').update({plaid_push_done:true}).eq('id',n.id);
            if (saved.error) throw Error();
            pushDone=true;
            await this.logDelivery(n.id,'push','sent');
          } catch { await this.logDelivery(n.id,'push','failed','Will retry web notification'); }
        }
      }
      if (mailDone && pushDone) {
        const done=await storage.from('notifications').update({sent_at:now}).eq('id',n.id);
        if(done.error) throw Error('Bank alert delivery confirmation unavailable');
      }
    }
  }

  /**
   * Send notification via enabled channels
   */
  private async sendNotification(
    notificationId: number,
    preferences: NotificationPreferences
  ): Promise<void> {
    const { data: notification, error } = await createServiceRoleClient()
      .from('notifications')
      .select('*')
      .eq('id', notificationId)
      .single();

    if (error || !notification) {
      throw new Error(`Notification not found: ${notificationId}`);
    }

    let emailSent = notification.email_sent;
    let emailProblem: string | null = null;
    if (preferences.emailEnabled && !emailSent) {
      try {
        await this.sendEmailNotification(notification);
        emailSent = true;
      } catch (error: any) {
        console.error(`Error sending email for notification ${notificationId}:`, error);
        emailProblem = error.message;
        // Continue to try other channels even if email fails
      }
    }

    // The "in-app" choice for this kind of notification controls push. The bell can't be turned off.
    const push = preferences.inAppEnabled
      ? await this.push(notification.user_id, {
          title: await alertTitle(notification),
          body: notification.message,
          tag: `notification-${notificationId}`,
          url: deliveryLink(notification),
          notificationId,
        })
      : { sent: false };
    await this.recordDelivery(notificationId, { emailSent, emailProblem, push });
  }

  /** Sends to every phone and browser this person turned on. Nothing happens when there are none. */
  private async push(
    userId: string,
    { title, body, tag, url, notificationId }: { title: string; body: string; tag: string; url?: string; notificationId: number }
  ): Promise<PushResult> {
    const { data: subscriptions, error: unknown } = await createServiceRoleClient()
      .from('push_subscriptions')
      .select('id')
      .eq('user_id', userId)
      .limit(1);
    if (unknown) console.error(`Error checking push subscriptions for notification ${notificationId}:`, unknown);
    if (!subscriptions?.length) return { sent: false };
    try {
      const site = siteUrl();
      const { sent, failed } = await sendPushNotificationToUser(userId, {
        title,
        body,
        icon: `${site}${APP_ICON}`,
        badge: `${site}${NOTIFICATION_BADGE}`,
        tag,
        data: { url: url || `${site}/notifications`, notificationId },
      });
      // Expired subscriptions are handled silently by push-notification-sender
      return { sent: sent > 0, ...(failed > 0 && sent === 0 && { problem: 'No valid push subscriptions' }) };
    } catch (error: any) {
      // An expired subscription answers 410, which isn't worth recording
      if (error.message?.includes('410') || error.statusCode === 410) return { sent: false };
      console.error(`Error sending push notification ${notificationId}:`, error);
      return { sent: false, problem: error.message };
    }
  }

  /** Marks one notification as sent, and logs how each channel went. It's always in the bell. */
  private async recordDelivery(
    notificationId: number,
    { emailSent, emailProblem, push }: { emailSent: boolean; emailProblem: string | null; push: PushResult }
  ): Promise<void> {
    if (emailProblem) await this.logDelivery(notificationId, 'email', 'failed', emailProblem);
    if (push.problem) await this.logDelivery(notificationId, 'push', 'failed', push.problem);
    const now = new Date().toISOString();
    await createServiceRoleClient()
      .from('notifications')
      .update({
        email_sent: emailSent,
        email_sent_at: emailSent ? now : null,
        in_app_created: true,
        in_app_created_at: now,
        sent_at: now,
        updated_at: now,
      })
      .eq('id', notificationId);

    if (emailSent) await this.logDelivery(notificationId, 'email', 'sent');
    await this.logDelivery(notificationId, 'in_app', 'sent');
    if (push.sent) await this.logDelivery(notificationId, 'push', 'sent');
  }

  /**
   * Send email notification
   */
  private async sendEmailNotification(notification: any): Promise<void> {
    // Get notification type for template selection
    const { data: notificationType } = await createServiceRoleClient()
      .from('notification_types')
      .select('id, category')
      .eq('id', notification.notification_type_id)
      .single();

    await this.mail(notification.user_id, notificationType?.id.replace(/_/g, '-') || 'notification-generic', {
      Title: await alertTitle(notification),
      Message: notification.message,
      MessageHTML: buildNotificationMessageHtml(notification.notification_type_id, notification.message, notification.metadata),
      ActionURL: deliveryLink(notification) || '',
      ActionLabel: notification.action_label || 'View Details',
      UnsubscribeURL: notification.metadata?.settingsUrl || `${siteUrl()}/settings/notifications`,
    });
  }

  /** Emails one person. A template that doesn't exist falls back to the general one. */
  private async mail(userId: string, template: string, values: Record<string, string>): Promise<void> {
    const { data: { user }, error } = await createServiceRoleClient().auth.admin.getUserById(userId);
    if (error || !user?.email) {
      throw new Error(`User not found or no email: ${userId}`);
    }

    // Use data URI in development (localhost URLs don't work in emails)
    // Use hosted URL in production for better email client compatibility
    let logoUrl = `${siteUrl()}${APP_ICON}`;
    if (process.env.NODE_ENV === 'development' || logoUrl.includes('localhost')) {
      try {
        logoUrl = `data:image/png;base64,${fs.readFileSync(path.join(process.cwd(), 'public', APP_ICON)).toString('base64')}`;
      } catch (error) {
        console.error('Failed to load logo for email:', error);
        logoUrl = '';
      }
    }

    const variables = { ...values, LogoURL: logoUrl };
    let html: string;
    try {
      html = renderEmailTemplate(`notifications/${template}`, variables);
    } catch (error) {
      html = renderEmailTemplate('notifications/notification-generic', variables);
    }
    await sendEmail(user.email, values.Title, html);
  }

  /**
   * Log delivery attempt
   */
  private async logDelivery(
    notificationId: number,
    channel: 'email' | 'in_app' | 'push',
    status: 'pending' | 'sent' | 'failed' | 'skipped',
    errorMessage?: string
  ): Promise<void> {
    const supabase = createServiceRoleClient();

    await supabase.from('notification_delivery_log').insert({
      notification_id: notificationId,
      channel,
      status,
      error_message: errorMessage || null,
      delivered_at: status === 'sent' ? new Date().toISOString() : null,
    });
  }
}
