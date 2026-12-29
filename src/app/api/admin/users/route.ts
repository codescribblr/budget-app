import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/admin';
import { createClient, createServiceRoleClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export interface AdminUserListItem {
  id: string;
  email: string | null;
  createdAt: string;
  verified: boolean;
  lastSignInAt: string | null;
  lastActivityAt: string | null; // latest of settings/transactions/categories/accounts for this user
  isAdmin: boolean;
  wizardCompleted: boolean;
  isPremium: boolean;
  subscriptionStatus: string | null;
  trialEnd: string | null;
  subscriptionEnd: string | null;
  isTrialing: boolean;
  active: boolean; // recent activity (e.g. within 30 days)
}

const ACTIVE_DAYS = 30;

/**
 * GET /api/admin/users
 * List all users with status for admin
 */
export async function GET(request: NextRequest) {
  try {
    await requireAdmin();
    const { searchParams } = new URL(request.url);
    const page = Math.max(1, parseInt(searchParams.get('page') || '1'));
    const perPage = Math.min(100, Math.max(10, parseInt(searchParams.get('perPage') || '50')));
    const search = (searchParams.get('search') || '').trim().toLowerCase();

    const supabase = await createClient();
    const serviceSupabase = createServiceRoleClient();

    // 1. List auth users (paginated)
    const { data: authData, error: authError } = await serviceSupabase.auth.admin.listUsers({
      page,
      perPage: Math.min(perPage * 2, 1000), // fetch extra for filtering
    });

    if (authError) {
      throw authError;
    }

    let users = authData.users;
    if (search) {
      users = users.filter(
        (u) =>
          u.email?.toLowerCase().includes(search) ||
          u.id.toLowerCase().includes(search)
      );
    }
    users = users.slice(0, perPage);

    if (users.length === 0) {
      return NextResponse.json({
        users: [],
        total: authData.total ?? 0,
        page,
        perPage,
      });
    }

    const userIds = users.map((u) => u.id);

    // 2. User profiles (is_admin) - admin can view all with regular client
    const { data: profiles } = await supabase
      .from('user_profiles')
      .select('user_id, is_admin')
      .in('user_id', userIds);

    const profileMap = new Map<string, { is_admin: boolean }>();
    profiles?.forEach((p) => profileMap.set(p.user_id, { is_admin: p.is_admin }));

    // 3. Each person's plan
    const { data: plans } = await serviceSupabase
      .from('user_subscriptions')
      .select('user_id, status, tier, trial_end, current_period_end')
      .in('user_id', userIds);
    const userSubMap = new Map((plans ?? []).map((plan) => [plan.user_id as string, plan]));

    // 4. Wizard completed: settings where key = 'budget_wizard_completed'
    const { data: wizardSettings } = await serviceSupabase
      .from('settings')
      .select('user_id')
      .eq('key', 'budget_wizard_completed');

    const wizardUserIds = new Set((wizardSettings ?? []).map((s) => s.user_id));

    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - ACTIVE_DAYS);
    const cutoffIso = cutoff.toISOString();

    // Last activity from app usage (settings, transactions, categories, budget_accounts)
    let lastActivityByUser = new Map<string, string>();
    const { data: activityRows, error: activityError } = await serviceSupabase.rpc(
      'get_user_last_activity',
      { user_ids: userIds }
    );
    if (!activityError && activityRows?.length) {
      lastActivityByUser = new Map(
        activityRows.map((r: { user_id: string; last_activity: string }) => [r.user_id, r.last_activity])
      );
    }

    const list: AdminUserListItem[] = users.map((u) => {
      const profile = profileMap.get(u.id);
      const sub = userSubMap.get(u.id);
      const isPremium = !!(
        sub && ['active', 'trialing'].includes(sub.status) && sub.tier === 'premium'
      );
      const isTrialing = sub?.status === 'trialing' || false;
      const appActivityAt = lastActivityByUser.get(u.id) ?? null;
      const signInAt = u.last_sign_in_at ?? null;
      const lastActivityAt =
        appActivityAt && signInAt
          ? (appActivityAt >= signInAt ? appActivityAt : signInAt)
          : appActivityAt ?? signInAt;
      const activeAt = lastActivityAt ?? null;

      return {
        id: u.id,
        email: u.email ?? null,
        createdAt: u.created_at,
        verified: !!u.email_confirmed_at,
        lastSignInAt: u.last_sign_in_at ?? null,
        lastActivityAt,
        isAdmin: profile?.is_admin ?? false,
        wizardCompleted: wizardUserIds.has(u.id),
        isPremium,
        subscriptionStatus: sub?.status ?? null,
        trialEnd: sub?.trial_end ?? null,
        subscriptionEnd: sub?.current_period_end ?? null,
        isTrialing,
        active: !!(activeAt && activeAt >= cutoffIso),
      };
    });

    return NextResponse.json({
      users: list,
      total: authData.total ?? list.length,
      page,
      perPage,
    });
  } catch (error: unknown) {
    const err = error as Error;
    console.error('Error listing admin users:', err);
    if (err.message === 'Unauthorized: Admin access required') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    return NextResponse.json(
      { error: 'Failed to fetch users' },
      { status: 500 }
    );
  }
}
