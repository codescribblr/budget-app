import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase-queries';
import { getActiveAccountId } from '@/lib/account-context';
import { openBackup } from '@/lib/backup-storage';

/**
 * GET /api/backups/[id]/export
 * Export a specific backup as JSON for download
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { supabase } = await getAuthenticatedUser();
    const { id } = await params;
    const backupId = parseInt(id);

    if (isNaN(backupId)) {
      return NextResponse.json({ error: 'Invalid backup ID' }, { status: 400 });
    }

    const accountId = await getActiveAccountId();
    if (!accountId) {
      return NextResponse.json({ error: 'No budget is open' }, { status: 400 });
    }

    // The database only answers for budgets this person can read.
    const backupData = await openBackup(supabase, accountId, backupId);
    if (!backupData) {
      return NextResponse.json({ error: 'Backup not found' }, { status: 404 });
    }

    // Return the backup data as JSON
    return NextResponse.json(backupData);
  } catch (error: any) {
    console.error('Error exporting backup:', error);
    if (error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    return NextResponse.json(
      { error: 'Failed to export backup' },
      { status: 500 }
    );
  }
}
