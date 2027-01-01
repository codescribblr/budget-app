import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/admin';
import { USER_LIMITS } from '@/lib/ai/constants';
import { createServiceRoleClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export interface AdminUserDetail {
  id: string;
  email: string | null;
  createdAt: string;
  emailConfirmedAt: string | null;
  lastSignInAt: string | null;
  isAdmin: boolean;
  birthYear: number | null;
  wizardCompleted: boolean;
  accounts: Array<{
    id: number;
    name: string;
    isOwner: boolean;
    subscription: {
      status: string;
      tier: string;
      trialStart: string | null;
      trialEnd: string | null;
      currentPeriodEnd: string | null;
    } | null;
  }>;
  aiUsage: {
    today: Record<string, { used: number; limit?: number }>;
    allTime: Record<string, number>;
    totalRequests: number;
  };
}

/**
 * GET /api/admin/users/[id]
 * Get detailed user info for admin
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireAdmin();
  } catch {
    return NextResponse.json({ error: 'Admin access required' }, { status: 403 });
  }
  try {
    const { id: userId } = await params;
    if (!userId) {
      return NextResponse.json({ error: 'User ID required' }, { status: 400 });
    }

    const serviceSupabase = createServiceRoleClient();

    // 1. Auth user
    const { data: authUser, error: authError } =
      await serviceSupabase.auth.admin.getUserById(userId);

    if (authError && authError.status !== 404) throw authError;
    if (!authUser.user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    const u = authUser.user;

    // 2. User profile
    const { data: profile, error: profileError } = await serviceSupabase
      .from('user_profiles')
      .select('is_admin, birth_year')
      .eq('user_id', userId)
      .maybeSingle();
    if (profileError) throw profileError;

    // 3. Guided and classic setup, plus totals without the database's response row limit.
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const { data: summary, error: summaryError } = await serviceSupabase.rpc('admin_user_summary', {
      p_user: userId, p_since: today.toISOString(),
    });
    if (summaryError || !summary) throw summaryError;
    const { wizardCompleted, today: todayCounts, allTime: allTimeCounts, totalRequests } = summary;

    // 4. Accounts (budget_accounts where owner or account_users member)
    const { data: ownedAccounts, error: ownedError } = await serviceSupabase
      .from('budget_accounts')
      .select('id, name, owner_id')
      .eq('owner_id', userId)
      .is('deleted_at', null);

    const { data: memberRows, error: memberError } = await serviceSupabase
      .from('account_users')
      .select('account_id')
      .eq('user_id', userId)
      .eq('status', 'active');
    if (ownedError || memberError) throw ownedError ?? memberError;

    const memberAccountIds = new Set((memberRows ?? []).map((r) => r.account_id));
    const allAccountIds = new Set<number>();
    (ownedAccounts ?? []).forEach((a) => allAccountIds.add(a.id));
    memberAccountIds.forEach((id) => allAccountIds.add(id));

    const accountIdList = Array.from(allAccountIds);
    const { data: allAccounts, error: accountError } =
      accountIdList.length > 0
        ? await serviceSupabase
            .from('budget_accounts')
            .select('id, name, owner_id')
            .in('id', accountIdList)
            .is('deleted_at', null)
        : { data: [], error: null };
    if (accountError) throw accountError;

    // A budget has its owner's plan.
    const { data: subs, error: subscriptionError } = allAccounts?.length
      ? await serviceSupabase
          .from('user_subscriptions')
          .select('user_id, status, tier, trial_start, trial_end, current_period_end')
          .in('user_id', allAccounts.map((account) => account.owner_id))
      : { data: [], error: null };
    if (subscriptionError) throw subscriptionError;

    const subByOwner = new Map((subs ?? []).map((s) => [s.user_id, s]));

    const accounts = (allAccounts ?? []).map((acc) => ({
      id: acc.id,
      name: acc.name ?? 'Unnamed',
      isOwner: acc.owner_id === userId,
      subscription: (() => {
        const sub = subByOwner.get(acc.owner_id);
        if (!sub) return null;
        return {
          status: sub.status,
          tier: sub.tier,
          trialStart: sub.trial_start ?? null,
          trialEnd: sub.trial_end ?? null,
          currentPeriodEnd: sub.current_period_end ?? null,
        };
      })(),
    }));

    const detail: AdminUserDetail = {
      id: u.id,
      email: u.email ?? null,
      createdAt: u.created_at,
      emailConfirmedAt: u.email_confirmed_at ?? null,
      lastSignInAt: u.last_sign_in_at ?? null,
      isAdmin: profile?.is_admin ?? false,
      birthYear: profile?.birth_year ?? null,
      wizardCompleted,
      accounts,
      aiUsage: {
        today: {
          chat: { used: todayCounts.chat ?? 0, limit: USER_LIMITS.daily.chat },
          categorization: { used: todayCounts.categorization ?? 0, limit: USER_LIMITS.daily.categorization },
          dashboard_insights: { used: todayCounts.dashboard_insights ?? 0, limit: USER_LIMITS.daily.dashboard_insights },
          setup: { used: todayCounts.setup ?? 0, limit: USER_LIMITS.daily.setup },
          insights: { used: todayCounts.insights ?? 0 },
          reports: { used: todayCounts.reports ?? 0 },
          prediction: { used: todayCounts.prediction ?? 0 },
        },
        allTime: allTimeCounts,
        totalRequests,
      },
    };

    return NextResponse.json(detail, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ error: 'Failed to fetch user details' }, { status: 500 });
  }
}
