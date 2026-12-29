import { APP_ICON, NOTIFICATION_BADGE } from "@/lib/branding";
import { createServiceRoleClient } from '../supabase/server';
import { sendEmail, renderEmailTemplate } from '../email-utils';
import { buildNotificationMessageHtml } from './email-message-formatter';
import { alertLink } from '../notification-utils';
import { alertTitle } from './budget';
import type { NotificationData, NotificationPreferences, Notification } from './types';
import { sendPushNotificationToUser } from '../push-notification-sender';
import fs from 'fs';
import path from 'path';

export class NotificationService {
  /**
   * Create and send a notification
   * Checks user preferences and sends via enabled channels
   */
  async createNotification(data: NotificationData): Promise<number> {
    const supabase = createServiceRoleClient();

    // 1. Get user preferences for this notification type
    const preferences = await this.getUserPreferences(data.userId, data.notificationTypeId);

    // 2. Create notification record
    const notificationData: any = {
      user_id: data.userId,
      budget_account_id: data.budgetAccountId || null,
      notification_type_id: data.notificationTypeId,
      title: data.title,
      message: data.message,
      action_url: data.actionUrl || null,
      action_label: data.actionLabel || null,
      metadata: data.metadata || {},
      scheduled_for: data.scheduledFor ? data.scheduledFor.toISOString() : null,
    };

    const { data: notification, error: insertError } = await supabase
      .from('notifications')
      .insert(notificationData)
      .select('id')
      .single();

    if (insertError || !notification) {
      throw new Error(`Failed to create notification: ${insertError?.message || 'Unknown error'}`);
    }

    const notificationId = notification.id;

    // 3. Send via enabled channels (if not scheduled)
    if (!data.scheduledFor || data.scheduledFor <= new Date()) {
      await this.sendNotification(notificationId, preferences);
    }

    return notificationId;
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
    const { data: userPrefs } = await supabase
      .from('user_notification_preferences')
      .select('email_enabled, in_app_enabled, push_enabled, settings')
      .eq('user_id', userId)
      .eq('notification_type_id', notificationTypeId)
      .single();

    if (userPrefs) {
      return {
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
            const result = await sendPushNotificationToUser(n.user_id,{title:await alertTitle(n),body:n.message,tag:'notification-'+n.id,data:{url:alertLink(n),notificationId:n.id}});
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
    const supabase = createServiceRoleClient();

    // Load notification
    const { data: notification, error } = await supabase
      .from('notifications')
      .select('*')
      .eq('id', notificationId)
      .single();

    if (error || !notification) {
      throw new Error(`Notification not found: ${notificationId}`);
    }

    const now = new Date().toISOString();
    let emailSent = notification.email_sent;
    let inAppCreated = notification.in_app_created;
    let pushSent = false;

    // Send email if enabled
    if (preferences.emailEnabled && !emailSent) {
      try {
        await this.sendEmailNotification(notification);
        emailSent = true;
      } catch (error: any) {
        console.error(`Error sending email for notification ${notificationId}:`, error);
        await this.logDelivery(notificationId, 'email', 'failed', error.message);
        // Continue to try other channels even if email fails
      }
    }

    // ALWAYS create in-app notification (bell icon) - this cannot be disabled
    // The in-app notification is the core notification system
    if (!inAppCreated) {
      inAppCreated = true;
    }

    // Send push notification if:
    // 1. User has "in-app" enabled for this notification type (this setting controls push)
    // 2. User has push notifications enabled (has subscribed)
    if (preferences.inAppEnabled) {
      // Check if user has push subscriptions
      const { data: pushSubscriptions, error: pushSubError } = await supabase
        .from('push_subscriptions')
        .select('id')
        .eq('user_id', notification.user_id)
        .limit(1);

      if (pushSubError) {
        console.error(`Error checking push subscriptions for notification ${notificationId}:`, pushSubError);
      }

      const hasPushSubscription = pushSubscriptions && pushSubscriptions.length > 0;

      if (hasPushSubscription) {
        try {
          const baseUrl = process.env.NEXT_PUBLIC_APP_URL || process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000';
          const actionUrl = alertLink(notification) || `${baseUrl}/notifications`;
          
          const { sent, failed } = await sendPushNotificationToUser(notification.user_id, {
            title: await alertTitle(notification),
            body: notification.message,
            icon: `${baseUrl}${APP_ICON}`,
            badge: `${baseUrl}${NOTIFICATION_BADGE}`,
            tag: `notification-${notificationId}`,
            data: {
              url: actionUrl,
              notificationId: notificationId,
            },
          });

          if (sent > 0) {
            pushSent = true;
          }
          
          // Log failed push notifications only if there were failures and no successes
          // (expired subscriptions are handled silently by push-notification-sender)
          if (failed > 0 && sent === 0) {
            await this.logDelivery(notificationId, 'push', 'failed', 'No valid push subscriptions');
          }
        } catch (error: any) {
          // Only log unexpected errors (not 410 expired subscription errors)
          if (!error.message?.includes('410') && error.statusCode !== 410) {
            console.error(`Error sending push notification ${notificationId}:`, error);
            await this.logDelivery(notificationId, 'push', 'failed', error.message);
          }
        }
      }
    }

    // Update notification status
    await supabase
      .from('notifications')
      .update({
        email_sent: emailSent,
        email_sent_at: emailSent ? now : null,
        in_app_created: inAppCreated,
        in_app_created_at: inAppCreated ? now : null,
        sent_at: (emailSent || inAppCreated || pushSent) ? now : null,
        updated_at: now,
      })
      .eq('id', notificationId);

    // Log successful deliveries
    if (emailSent) {
      await this.logDelivery(notificationId, 'email', 'sent');
    }
    if (inAppCreated) {
      await this.logDelivery(notificationId, 'in_app', 'sent');
    }
    if (pushSent) {
      await this.logDelivery(notificationId, 'push', 'sent');
    }
  }

  /**
   * Send email notification
   */
  private async sendEmailNotification(notification: any): Promise<void> {
    // Use service role client to get user email
    const adminSupabase = createServiceRoleClient();

    // Get user email
    const { data: { user }, error: userError } = await adminSupabase.auth.admin.getUserById(
      notification.user_id
    );

    if (userError || !user?.email) {
      throw new Error(`User not found or no email: ${notification.user_id}`);
    }

    // Get notification type for template selection
    const { data: notificationType } = await adminSupabase
      .from('notification_types')
      .select('id, category')
      .eq('id', notification.notification_type_id)
      .single();

    // Try to render type-specific template, fall back to generic
    const baseUrl = process.env.NEXT_PUBLIC_APP_URL || process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000';
    
    // Use data URI in development (localhost URLs don't work in emails)
    // Use hosted URL in production for better email client compatibility
    let logoUrl: string;
    if (process.env.NODE_ENV === 'development' || baseUrl.includes('localhost')) {
      // In development, embed as base64 data URI since localhost URLs won't work
      try {
        const logoPath = path.join(process.cwd(), 'public', APP_ICON);
        const logoBuffer = fs.readFileSync(logoPath);
        const logoBase64 = logoBuffer.toString('base64');
        logoUrl = `data:image/png;base64,${logoBase64}`;
      } catch (error) {
        console.error('Failed to load logo for email:', error);
        // Fallback: use a placeholder or empty string
        logoUrl = '';
      }
    } else {
      // In production, use hosted URL
      logoUrl = `${baseUrl}${APP_ICON}`;
    }
    
    let html: string;
    const messageHtml = buildNotificationMessageHtml(
      notification.notification_type_id,
      notification.message,
      notification.metadata
    );
    const title = await alertTitle(notification);
    const templateVariables = {
      Title: title,
      Message: notification.message,
      MessageHTML: messageHtml,
      ActionURL: alertLink(notification) || '',
      ActionLabel: notification.action_label || 'View Details',
      UnsubscribeURL: notification.metadata?.settingsUrl || `${baseUrl}/settings/notifications`,
      LogoURL: logoUrl,
    };
    try {
      const templateName = notificationType?.id.replace(/_/g, '-') || 'notification-generic';
      html = renderEmailTemplate(`notifications/${templateName}`, templateVariables);
    } catch (error) {
      // Fall back to generic template
      html = renderEmailTemplate('notifications/notification-generic', templateVariables);
    }

    await sendEmail(user.email, title, html);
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
