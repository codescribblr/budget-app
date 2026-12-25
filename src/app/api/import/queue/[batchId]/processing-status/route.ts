import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase-queries';
import { getActiveAccountId } from '@/lib/account-context';
import { checkWriteAccess } from '@/lib/api-helpers';
import { getIncompleteTasks, type ProcessingTasksStatus } from '@/lib/processing-tasks';
import { z } from 'zod';

/**
 * GET /api/import/queue/[batchId]/processing-status
 * Get processing tasks status for a batch
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ batchId: string }> }
) {
  try {
    const { supabase } = await getAuthenticatedUser();
    
    const accessCheck = await checkWriteAccess();
    if (accessCheck) return accessCheck;

    const accountId = await getActiveAccountId();
    if (!accountId) {
      return NextResponse.json({ error: 'No active account' }, { status: 400 });
    }

    const { batchId } = await params;

    // Get processing tasks from first transaction
    const { data: firstImport, error: fetchError } = await supabase
      .from('queued_imports')
      .select('processing_tasks, target_account_id, target_credit_card_id, is_historical, rows_to_fix:csv_analysis->rowsToFix')
      .eq('account_id', accountId)
      .eq('source_batch_id', batchId)
      .order('id', { ascending: true })
      .limit(1)
      .single();

    if (fetchError || !firstImport) {
      return NextResponse.json(
        { error: 'Batch not found' },
        { status: 404 }
      );
    }

    const processingTasks = (firstImport.processing_tasks as ProcessingTasksStatus) || null;
    const incompleteTasks = processingTasks ? getIncompleteTasks(processingTasks) : [];
    const needsProcessing = incompleteTasks.length > 0;

    return NextResponse.json({
      processingTasks,
      recheckSince: firstImport.processing_tasks?.recheck_since ?? null,
      incompleteTasks,
      needsProcessing,
      defaultAccountId: firstImport.target_account_id,
      defaultCreditCardId: firstImport.target_credit_card_id,
      isHistorical: firstImport.is_historical || false,
      // Read-only display: target account/card is set at queue time, not editable
      targetAccountId: firstImport.target_account_id,
      targetCreditCardId: firstImport.target_credit_card_id,
      // Rows an emailed statement had that nobody has been able to read yet
      rowsToFix: Number(firstImport.rows_to_fix) || 0,
    });
  } catch (error: any) {
    console.error('Error fetching processing status:', error);
    return NextResponse.json(
      { error: 'Failed to fetch processing status', message: error.message },
      { status: 500 }
    );
  }
}

/** Begin an explicit rerun. Subsequent attempts with the same ID resume its saved steps. */
export async function POST(request: Request, { params }: { params: Promise<{ batchId: string }> }) {
  try {
    const access = await checkWriteAccess();
    if (access) return access;
    const body = z.object({ budgetId: z.number().int().positive(), requestId: z.uuid(), onlyIfUnchecked: z.boolean().optional() }).safeParse(await request.json());
    if (!body.success) return NextResponse.json({ error: 'Invalid request to rerun checks.' }, { status: 400 });
    const accountId = await getActiveAccountId();
    if (accountId !== body.data.budgetId)
      return NextResponse.json({ error: 'The active budget changed. Reload this batch.' }, { status: 409 });
    const { supabase } = await getAuthenticatedUser();
    const { batchId } = await params;
    const { data: first, error } = await supabase.from('queued_imports')
      .select('id, revision, status, processing_tasks').eq('account_id', accountId)
      .eq('source_batch_id', batchId).order('id').limit(1).maybeSingle();
    if (error) throw error;
    if (!first) return NextResponse.json({ error: 'Batch not found.' }, { status: 404 });
    const tasks = first.processing_tasks || {};
    // Another tab may finish an unchecked job while it waits in a bulk run.
    if (body.data.onlyIfUnchecked && tasks.duplicate_detection === true && tasks.categorization === true)
      return NextResponse.json({ success: true });
    if (tasks.recheck_id === body.data.requestId || getIncompleteTasks(tasks).length)
      return NextResponse.json({ success: true });
    if (first.status !== 'pending' && first.status !== 'reviewing') {
      const remaining = await supabase.from('queued_imports').select('id').eq('account_id', accountId)
        .eq('source_batch_id', batchId).in('status', ['pending', 'reviewing']).limit(1).maybeSingle();
      if (remaining.error) throw remaining.error;
      if (!remaining.data) return NextResponse.json({ error: 'No transactions left to prepare.' }, { status: 409 });
    }

    const { data, error: saveError } = await supabase.from('queued_imports').update({
      processing_tasks: {
        ...tasks, duplicate_detection: false, categorization: false,
        recheck_id: body.data.requestId, recheck_since: new Date().toISOString(),
      },
    }).eq('account_id', accountId).eq('source_batch_id', batchId)
      .eq('id', first.id).eq('revision', first.revision).select('id').maybeSingle();
    if (saveError) throw saveError;
    if (!data) return NextResponse.json({ error: 'This batch changed. Retry to load its saved progress.' }, { status: 409 });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error starting import checks:', error);
    return NextResponse.json({ error: 'Could not start import checks. Please retry.' }, { status: 500 });
  }
}

