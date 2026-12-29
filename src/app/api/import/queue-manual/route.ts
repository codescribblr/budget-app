import { NextResponse } from 'next/server';
import { checkInBudget, checkWriteAccess } from '@/lib/api-helpers';
import { getOrCreateManualImportSetup, queueTransactions } from '@/lib/automatic-imports/queue-manager';
import { initializeProcessingTasks } from '@/lib/processing-tasks';
import type { ParsedTransaction } from '@/lib/import-types';

/**
 * POST /api/import/queue-manual
 * Save manually uploaded transactions to the import queue
 */
export async function POST(request: Request) {
  try {
    const accessCheck = await checkWriteAccess();
    if (accessCheck) return accessCheck;

    const body = await request.json();
    const { 
      transactions, 
      fileName, 
      targetAccountId, 
      targetCreditCardId,
      isHistorical = false,
      csvData,
      csvAnalysis,
      csvFingerprint,
      csvMappingTemplateId,
      csvMappingName,
    } = body;

    if (!Array.isArray(transactions) || transactions.length === 0) {
      return NextResponse.json(
        { error: 'transactions array is required' },
        { status: 400 }
      );
    }

    if (!fileName) {
      return NextResponse.json(
        { error: 'fileName is required' },
        { status: 400 }
      );
    }

    const elsewhere = await checkInBudget({
      accounts: [targetAccountId, ...transactions.map(({ account_id }) => account_id)],
      credit_cards: [targetCreditCardId, ...transactions.map(({ credit_card_id }) => credit_card_id)],
    });
    if (elsewhere) return elsewhere;

    // Get or create manual import setup
    const importSetupId = await getOrCreateManualImportSetup(
      undefined,
      targetAccountId || null,
      targetCreditCardId || null
    );

    // Generate batch ID from filename and timestamp
    const batchId = `manual-${Date.now()}-${fileName.replace(/[^a-zA-Z0-9]/g, '-')}`;

    // Add filename and target account to each transaction
    const transactionsWithMetadata = transactions.map(txn => ({
      ...txn,
      account_id: txn.account_id ?? targetAccountId ?? undefined,
      credit_card_id: txn.credit_card_id ?? targetCreditCardId ?? undefined,
      originalData: txn.originalData 
        ? (typeof txn.originalData === 'string' 
            ? JSON.stringify({ ...JSON.parse(txn.originalData), _uploadFileName: fileName })
            : JSON.stringify({ ...txn.originalData, _uploadFileName: fileName }))
        : JSON.stringify({ _uploadFileName: fileName }),
    }));

    // Validate template ID exists if provided
    let validatedTemplateId: number | undefined = undefined;
    if (csvMappingTemplateId) {
      try {
        const { createClient } = await import('@/lib/supabase/server');
        const supabase = await createClient();
        const { data: { user } } = await supabase.auth.getUser();
        const { getActiveAccountId } = await import('@/lib/account-context');
        const accountId = await getActiveAccountId();
        
        if (user && accountId) {
          const { data: template, error: templateError } = await supabase
            .from('csv_import_templates')
            .select('id')
            .eq('id', csvMappingTemplateId)
            .eq('account_id', accountId)
            .single();
          
          if (!templateError && template) {
            validatedTemplateId = csvMappingTemplateId;
          } else {
            console.warn('Template ID provided but not found or not accessible:', csvMappingTemplateId);
          }
        }
      } catch (err) {
        console.warn('Error validating template ID:', err);
        // Continue without template ID
      }
    }

    // Initialize processing tasks
    // For manual imports from mapping view, csv_mapping is already done
    // For other manual imports, check if CSV data exists
    const hasCsvData = !!csvData;
    const isPdf = body.isPdf === true || fileName.toLowerCase().endsWith('.pdf');
    const processingTasks = initializeProcessingTasks('manual', hasCsvData, isPdf);
    // PDF conversion has already produced these parsed rows before they reach the queue.
    if (isPdf) processingTasks.pdf_to_csv = true;

    // Queue transactions
    // Note: isHistorical is applied per-transaction if provided in transaction.is_historical
    // Otherwise, the batch-level isHistorical is used
    const queuedCount = await queueTransactions({
      importSetupId,
      transactions: transactionsWithMetadata as ParsedTransaction[],
      sourceBatchId: batchId,
      isHistorical,
      csvData,
      csvAnalysis,
      csvFingerprint,
      csvMappingTemplateId: validatedTemplateId, // Use validated template ID
      csvFileName: fileName,
      csvMappingName,
      processingTasks,
    });

    if (queuedCount === 0) {
      return NextResponse.json(
        { error: 'All transactions are duplicates or failed to queue' },
        { status: 400 }
      );
    }

    return NextResponse.json({
      success: true,
      batchId,
      queuedCount,
      importSetupId,
    });
  } catch (error: any) {
    console.error('Error in POST /api/import/queue-manual:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to queue manual import' },
      { status: 500 }
    );
  }
}

