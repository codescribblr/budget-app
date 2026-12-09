import { NextResponse } from 'next/server';
import { getQueuedImports, getQueuedImportBatches } from '@/lib/automatic-imports/queue-manager';
import { getActiveAccountId } from '@/lib/account-context';
import { checkWriteAccess } from '@/lib/api-helpers';

/**
 * GET /api/automatic-imports/queue
 * Get queued imports
 */
export async function GET(request: Request) {
  try {
    const accessCheck = await checkWriteAccess();
    if (accessCheck) return accessCheck;

    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status') as 'pending' | 'reviewing' | 'approved' | 'rejected' | 'imported' | undefined;
    const importSetupId = searchParams.get('importSetupId') ? parseInt(searchParams.get('importSetupId')!) : undefined;
    const batchId = searchParams.get('batchId') || undefined;
    const batches = searchParams.get('batches') === 'true';
    const csvFieldsOnly = searchParams.get('csvFields') === 'true';
    const forReview = searchParams.get('forReview') === 'true';
    const limit = searchParams.get('limit') ? parseInt(searchParams.get('limit')!) : undefined;
    const offset = searchParams.get('offset') ? parseInt(searchParams.get('offset')!) : undefined;

    if (batches) {
      // Return batches
      const batchList = await getQueuedImportBatches();
      return NextResponse.json({ batches: batchList });
    } else if (csvFieldsOnly && batchId) {
      // Special endpoint to fetch CSV fields directly (workaround for PostgREST schema cache issues)
      const { createClient } = await import('@/lib/supabase/server');
      const supabase = await createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
      }
      
      const { getActiveAccountId } = await import('@/lib/account-context');
      const accountId = await getActiveAccountId();
      if (!accountId) {
        return NextResponse.json({ error: 'No active account' }, { status: 400 });
      }
      
      // Query first record by batch ID to get CSV fields
      const { data: csvRecord, error: csvError } = await supabase
        .from('queued_imports')
        .select('csv_data, csv_analysis, csv_file_name, csv_mapping_name, csv_mapping_template_id, csv_fingerprint')
        .eq('account_id', accountId)
        .eq('source_batch_id', batchId)
        .not('csv_data', 'is', null)
        .limit(1)
        .single();
      
      if (csvError || !csvRecord) {
        return NextResponse.json({ csvFields: null });
      }
      
      return NextResponse.json({ csvFields: csvRecord });
    } else {
      // Return individual imports
      const imports = await getQueuedImports({
        status,
        importSetupId,
        batchId,
        limit,
        offset,
        forReview,
      });
      return NextResponse.json({ imports });
    }
  } catch (error: any) {
    console.error('Error in GET /api/automatic-imports/queue:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to fetch queued imports' },
      { status: 500 }
    );
  }
}


/** Open the current queue or start reviewing a batch before reading its rows. */
export async function POST(request: Request) {
  try {
    const access = await checkWriteAccess();
    if (access) return access;
    const params = new URL(request.url).searchParams;
    if (params.get('batches') === 'true') {
      return NextResponse.json({ batches: await getQueuedImportBatches(true) });
    }
    const batchId = params.get('batchId');
    if (batchId && params.get('forReview') === 'true') {
      // Next's Node adapter can provide an empty stream for a bodyless POST.
      const body = await request.text();
      if (body.length > 0) {
        let options;
        try {
          options = JSON.parse(body);
        } catch {
          return NextResponse.json({ error: 'Invalid review request.' }, { status: 400 });
        }
        if (!options || typeof options !== 'object' || Array.isArray(options)) {
          return NextResponse.json({ error: 'Invalid review request.' }, { status: 400 });
        }
        const { expectedBudgetId } = options;
        if (expectedBudgetId !== undefined && expectedBudgetId !== await getActiveAccountId()) {
          return NextResponse.json({ error: 'The active budget changed. Reload this batch.' }, { status: 409 });
        }
      }
      return NextResponse.json({ imports: await getQueuedImports({ batchId, forReview: true, startReview: true }) });
    }
    return NextResponse.json({ error: 'Choose the queue or a batch to review.' }, { status: 400 });
  } catch (error) {
    console.error('Could not open the import queue:', error);
    return NextResponse.json({ error: 'Could not open the import queue. Please retry.' }, { status: 500 });
  }
}
