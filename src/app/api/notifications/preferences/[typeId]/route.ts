import { getActiveAccountId } from "@/lib/account-context";
import { LOW_BALANCE, withBalanceChoice } from "@/lib/notifications/low-balance";
import { guardedPreferenceUpdate } from "@/lib/guarded-preference-route";
import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase-queries';
import { NotificationService } from '@/lib/notifications/notification-service';
import { createClient } from '@/lib/supabase/server';

const service = new NotificationService();

/**
 * GET /api/notifications/preferences/[typeId]
 * Get preferences for a specific notification type
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ typeId: string }> }
) {
  try {
    const { user } = await getAuthenticatedUser();
    const { typeId } = await params;

    const preferences = await service.getUserPreferences(user.id, typeId);

    if (typeId === LOW_BALANCE)
      return NextResponse.json({ preferences, userId: user.id, budgetId: await getActiveAccountId() });
    return NextResponse.json({ preferences });
  } catch (error: any) {
    console.error('Error fetching notification preference:', error);
    if (error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    return NextResponse.json(
      { error: 'Failed to fetch notification preference' },
      { status: 500 }
    );
  }
}

/**
 * PATCH /api/notifications/preferences/[typeId]
 * Update preferences for a specific notification type
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ typeId: string }> }
) {
  try {
    const { user } = await getAuthenticatedUser();
    const { typeId } = await params;
    const body = await request.json();
    if (typeId === LOW_BALANCE && body?.lowBalanceChoice !== undefined) {
      const choice = body.lowBalanceChoice;
      if (!choice || !["card", "account"].includes(choice.kind) ||
          !Number.isSafeInteger(choice.id) || choice.id <= 0 || typeof choice.enabled !== "boolean" ||
          !Number.isSafeInteger(choice.budgetId) || choice.budgetId <= 0)
        return NextResponse.json({ error: "Choose a valid account or card." }, { status: 400 });
      if (body.expectedUserId !== user.id || choice.budgetId !== await getActiveAccountId())
        return NextResponse.json({ error: "Your login or budget changed. Reload before saving." }, { status: 409 });

      // Members can change their own alerts, including when the budget is read-only.
      const client = await createClient();
      const { data, error } = await client.from(choice.kind === "card" ? "credit_cards" : "accounts")
        .select("id").eq("account_id", choice.budgetId).eq("id", choice.id).maybeSingle();
      if (error) throw error;
      if (!data)
        return NextResponse.json({ error: "This account or card is no longer available." }, { status: 404 });
      const current = await service.getUserPreferences(user.id, LOW_BALANCE);
      if ((current.revision ?? null) !== body.expectedRevision)
        return NextResponse.json({ error: "These alerts changed elsewhere. Reload and try again.", code: "STALE_RECORD" }, { status: 409 });
      const saved = await guardedPreferenceUpdate("notification", {
        expectedUserId: user.id, expectedRevision: body.expectedRevision,
        settings: withBalanceChoice(current.settings, choice),
      }, LOW_BALANCE);
      if (!saved) throw new Error("Missing preference guard");
      return saved;
    }
    const guarded = await guardedPreferenceUpdate("notification", body, typeId);
    if (guarded) return guarded;
    const { emailEnabled, inAppEnabled, settings } = body as {
      emailEnabled?: boolean;
      inAppEnabled?: boolean;
      settings?: Record<string, any>;
    };

    const supabase = await createClient();

    const updateData: any = {
      user_id: user.id,
      notification_type_id: typeId,
      updated_at: new Date().toISOString(),
    };

    if (emailEnabled !== undefined) {
      updateData.email_enabled = emailEnabled;
    }
    if (inAppEnabled !== undefined) {
      updateData.in_app_enabled = inAppEnabled;
    }
    if (settings !== undefined) {
      updateData.settings = settings;
    }

    // Use upsert to insert or update
    const { error } = await supabase
      .from('user_notification_preferences')
      .upsert(updateData, {
        onConflict: 'user_id,notification_type_id',
      });

    if (error) throw error;

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error('Error updating notification preference:', error);
    if (error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    return NextResponse.json(
      { error: 'Failed to update notification preference' },
      { status: 500 }
    );
  }
}




