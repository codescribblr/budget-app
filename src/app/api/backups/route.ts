import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase-queries';
import { exportAccountData } from '@/lib/backup-utils';
import { getActiveAccountId } from '@/lib/account-context';
import { checkWriteAccess } from '@/lib/api-helpers';
import { saveBackup } from '@/lib/backup-storage';
import { moveBackups } from '@/lib/move-accounts';
import { getUserSubscription, isPremiumUser } from '@/lib/subscription-utils';

/**
 * GET /api/backups
 * List all backups for the authenticated user
 */
export async function GET() {
  try {
    const { supabase } = await getAuthenticatedUser();
    const accountId = await getActiveAccountId();
    if (!accountId) {
      return NextResponse.json({ error: 'No budget is open' }, { status: 400 });
    }

    const { data: backups, error } = await supabase
      .from('user_backups')
      .select('id, created_at')
      .eq('account_id', accountId)
      .order('created_at', { ascending: false });

    if (error) throw error;

    // Get subscription to determine max backup limit
    const subscription = await getUserSubscription(accountId);
    const isPremium = isPremiumUser(subscription);
    const maxBackups = isPremium ? 10 : 3;

    // Ones made before a move are extra, so they don't use up the person's own.
    const moves = await moveBackups(accountId);

    return NextResponse.json({ 
      backups: (backups || []).map((backup) => ({ ...backup, move: moves.get(backup.id) })),
      maxBackups,
      isPremium,
    });
  } catch (error: any) {
    console.error('Error fetching backups:', error);
    if (error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    return NextResponse.json(
      { error: 'Failed to fetch backups' },
      { status: 500 }
    );
  }
}

/**
 * POST /api/backups
 * Create a new backup for the authenticated user
 * Account owners and editors can create backups
 */
export async function POST() {
  try {
    // Check if user has write access (owner or editor)
    const writeCheck = await checkWriteAccess();
    if (writeCheck) return writeCheck;

    const { supabase, user } = await getAuthenticatedUser();
    const accountId = await getActiveAccountId();
    if (!accountId) {
      return NextResponse.json({ error: 'No budget is open' }, { status: 400 });
    }

    // Check subscription for backup limit (free: 3, premium: 10)
    const subscription = await getUserSubscription(accountId);
    const isPremium = isPremiumUser(subscription);
    const backupLimit = isPremium ? 10 : 3;

    // Check if account already has max backups
    const { data: existingBackups, error: countError } = await supabase
      .from('user_backups')
      .select('id')
      .eq('account_id', accountId);

    if (countError) throw countError;

    const moves = await moveBackups(accountId);
    if (existingBackups && existingBackups.filter(({ id }) => !moves.has(id)).length >= backupLimit) {
      const limitMessage = isPremium 
        ? 'You can keep up to 10 backups with Premium.'
        : 'Maximum of 3 backups allowed. Upgrade to premium for up to 10 backups.';
      return NextResponse.json(
        { error: limitMessage },
        { status: 400 }
      );
    }

    // Export all account data
    const backupData = await exportAccountData();

    const backup = await saveBackup(supabase, accountId, user.id, backupData);

    return NextResponse.json({ backup });
  } catch (error: any) {
    console.error('Error creating backup:', error);
    
    // Check if this is a permission error
    if (error.message?.includes('Unauthorized') || error.message?.includes('permission') || error.message?.includes('read-only') || error.message?.includes('Viewers can only view')) {
      return NextResponse.json(
        { error: 'Unauthorized: Only budget owners and editors can create backups.' },
        { status: 403 }
      );
    }
    
    if (error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    
    return NextResponse.json(
      { error: error.message || 'Failed to create backup' },
      { status: 500 }
    );
  }
}
