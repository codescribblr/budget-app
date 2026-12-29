import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase-queries';
import { getActiveAccountId } from '@/lib/account-context';
import { getOrCreateManualImportSetup, queueTransactions } from '@/lib/automatic-imports/queue-manager';
import { parseCSVWithMapping } from '@/lib/csv-parser-helpers';
import { fetchAllPages } from '@/lib/supabase/fetch-all-pages';
import { resetTasksAfterRemap } from '@/lib/processing-tasks';
import type { ColumnMapping } from '@/lib/mapping-templates';
import { convertApiTransactionsToVirtualCSV } from '@/lib/automatic-imports/api-to-csv-converter';
import { analyzeCSV } from '@/lib/column-analyzer';
import { generateAutomaticMappingName } from '@/lib/mapping-name-generator';

/**
 * POST /api/import/queue/[batchId]/apply-remap
 * Apply re-mapping to a queued import batch
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ batchId: string }> }
) {
  try {
    const { supabase, user } = await getAuthenticatedUser();
    
    const { checkWriteAccess } = await import('@/lib/api-helpers');
    const accessCheck = await checkWriteAccess();
    if (accessCheck) return accessCheck;

    const accountId = await getActiveAccountId();
    if (!accountId) {
      return NextResponse.json({ error: 'No budget is open' }, { status: 400 });
    }

    const { batchId } = await params;
    const body = await request.json();
    const {
      mapping,
      saveAsTemplate = false,
      templateName: providedTemplateName,
      overwriteTemplateId,
      deleteOldTemplate = false,
      csvData: correctedData,
      acceptedRows,
    } = body as {
      mapping: ColumnMapping;
      saveAsTemplate?: boolean;
      templateName?: string;
      overwriteTemplateId?: number;
      deleteOldTemplate?: boolean;
      csvData?: string[][];
      acceptedRows?: number[];
    };
    const isTable = (value: unknown): value is string[][] => Array.isArray(value) && value.every(row => Array.isArray(row) && row.every(cell => typeof cell === 'string'));
    if (correctedData !== undefined && (!isTable(correctedData) || !Array.isArray(acceptedRows) || !acceptedRows.every(Number.isInteger))) {
      return NextResponse.json({ error: 'Those corrections could not be read. Reload and try again.' }, { status: 400 });
    }
    
    let templateName = providedTemplateName;

    // Get all queued imports from batch to check if this is API-based or CSV-based
    // Order by id to get the first transaction (which has CSV data) first
    const allQueuedImports = await fetchAllPages(async (from, to) => {
      const { data, error } = await supabase
        .from('queued_imports')
        .select('status, csv_data, csv_analysis, csv_file_name, csv_mapping_template_id, csv_fingerprint, csv_mapping_name, import_setup_id, target_account_id, target_credit_card_id, is_historical, processing_tasks, original_data, transaction_date, description, amount')
        .eq('account_id', accountId)
        .eq('source_batch_id', batchId)
        .order('id', { ascending: true })
        .range(from, to);
      if (error) throw error;
      return data || [];
    });

    if (allQueuedImports.length === 0) {
      return NextResponse.json(
        { error: 'Batch not found' },
        { status: 404 }
      );
    }

    if (allQueuedImports.some(row => row.import_setup_id !== allQueuedImports[0]?.import_setup_id)) {
      return NextResponse.json({ error: 'This batch combines several import sources. Change each source in Automatic Imports.' }, { status: 409 });
    }
    // Find the transaction with CSV data (should be the first one, but check all to be safe)
    const queuedImportWithCsv = allQueuedImports.find(qi => qi.csv_data) || allQueuedImports[0];
    const firstQueuedImport = queuedImportWithCsv;
    const { data: setup, error: setupError } = await supabase
      .from('automatic_import_setups')
      .select('source_type')
      .eq('account_id', accountId)
      .eq('id', firstQueuedImport.import_setup_id)
      .single();
    if (setupError) throw setupError;
    const sourceType = setup.source_type;
    if (sourceType === 'plaid') {
      return NextResponse.json({ error: 'Use the bank connection mapping to remap this account.' }, { status: 400 });
    }
    if (sourceType === 'archived' && (!body.expectedRevisions || !('expectedBudgetId' in body) ||
      allQueuedImports.some(row => row.status === 'imported' || row.status === 'rejected'))) {
      return NextResponse.json({ error: 'Only unreviewed archived imports can be remapped. Reload the batch to continue.' }, { status: 409 });
    }

    const oldTemplateId = firstQueuedImport.csv_mapping_template_id;
    let csvData = firstQueuedImport.csv_data as string[][] | null;
    if (!csvData && sourceType === 'archived') {
      csvData = convertApiTransactionsToVirtualCSV(allQueuedImports, sourceType).csvData;
    }
    if (!csvData) {
      return NextResponse.json({ error: 'Batch does not have CSV data available for remapping' }, { status: 404 });
    }
    // Rows fixed on the mapping page replace the stored table. Removing a row is allowed; adding one is not.
    if (correctedData) {
      if (correctedData.length > csvData.length) return NextResponse.json({ error: 'Those corrections could not be read. Reload and try again.' }, { status: 400 });
      csvData = correctedData;
    }
    const storedAnalysis = firstQueuedImport.csv_analysis || analyzeCSV(csvData);
    const accepted: number[] = acceptedRows ?? storedAnalysis.acceptedRows ?? [];
    const csvAnalysis = { ...storedAnalysis, acceptedRows: accepted, rowsToFix: 0 };
    const csvFileName = firstQueuedImport.csv_file_name ||
      (sourceType === 'archived' ? 'Archived Account Transactions' : 'unknown.csv');
    const transactions = await parseCSVWithMapping(csvData, mapping, csvFileName, { accepted });

    if (transactions.length === 0) {
      return NextResponse.json(
        { error: 'No transactions found with new mapping' },
        { status: 400 }
      );
    }

    if ("expectedBudgetId" in body) {
      if(body.expectedBudgetId!==accountId)return NextResponse.json({error:'The active budget changed. Reload this mapping.'},{status:409});
      if(!body.expectedRevisions || !body.operationId || !body.expectedSetupRevision)return NextResponse.json({error:'Reload this mapping before saving safely.'},{status:400});
      const uniqueTransactions=[...new Map(transactions.map(t=>[t.hash,t])).values()];
      const command={mapping,templateName:providedTemplateName,overwriteTemplateId:overwriteTemplateId??(!saveAsTemplate?oldTemplateId:null),deleteOldTemplate,
        templateRevisions:body.expectedTemplateRevisions,setupRevision:body.expectedSetupRevision,columnCount:csvData[0]?.length??0,csvData,csvAnalysis,csvFileName,
        tasks:resetTasksAfterRemap((firstQueuedImport.processing_tasks as any)||{}),
        transactions:uniqueTransactions.map(t=>({...t,originalData:typeof t.originalData==='string'?JSON.parse(t.originalData):t.originalData})),
        template:{date_column:mapping.dateColumn,amount_column:mapping.amountColumn,description_column:mapping.descriptionColumn,debit_column:mapping.debitColumn,credit_column:mapping.creditColumn,transaction_type_column:mapping.transactionTypeColumn,status_column:mapping.statusColumn,amount_sign_convention:mapping.amountSignConvention||'positive_is_expense',date_format:mapping.dateFormat,has_headers:mapping.hasHeaders,skip_rows:mapping.skipRows||0}};
      const {data:saved,error}=await supabase.rpc('remap_import_batch',{p_budget_id:accountId,p_batch_id:batchId,p_revisions:body.expectedRevisions,p_command:command,p_operation_id:body.operationId});
      if(error)return NextResponse.json({error:error.code==='23505'?'A mapping with these details already exists. Reload and choose its template.':'Could not save this mapping. The original batch is unchanged.'},{status:['22023','22P02','23505'].includes(error.code)?400:500});
      if(saved.status==='conflict')return NextResponse.json({error:'This batch, connection, or saved template changed elsewhere. Your mapping is retained. Reload to review the changes before replacing it.',code:'STALE_RECORD'},{status:409});
      return NextResponse.json(saved);
    }

    // Handle template save/update
    let newTemplateId: number | undefined;
    let mappingName: string | undefined;
    
    // For automatic imports, always update/create the template (even if saveAsTemplate is false)
    // This ensures the mapping persists for future webhook imports
    const isAutomaticImport = !!firstQueuedImport.import_setup_id;
    const shouldUpdateTemplate = saveAsTemplate || isAutomaticImport;
    
    if (shouldUpdateTemplate) {
      // If this is an automatic import with an existing template, update it first
      if (isAutomaticImport && oldTemplateId && !saveAsTemplate) {
        // Update existing template without creating a new one
        const { data: updated, error: updateError } = await supabase
          .from('csv_import_templates')
          .update({
            account_id: accountId, // Ensure account_id is set
            date_column: mapping.dateColumn,
            amount_column: mapping.amountColumn,
            description_column: mapping.descriptionColumn,
            debit_column: mapping.debitColumn,
            credit_column: mapping.creditColumn,
            transaction_type_column: mapping.transactionTypeColumn,
            status_column: mapping.statusColumn,
            amount_sign_convention: mapping.amountSignConvention || 'positive_is_expense',
            date_format: mapping.dateFormat,
            has_headers: mapping.hasHeaders,
            skip_rows: mapping.skipRows || 0,
            last_used: new Date().toISOString(),
          })
          .eq('id', oldTemplateId)
          .eq('account_id', accountId)
          .eq('user_id', user.id)
          .select('id, template_name')
          .single();

        if (updateError) {
          console.error('Error updating existing template:', updateError);
          // Fall through to create new template if update fails
        } else if (updated) {
          newTemplateId = updated.id;
          mappingName = updated.template_name || 'Saved Template';
          console.log('Updated existing template for automatic import:', { templateId: newTemplateId, templateName: mappingName });
        }
      }
      
      // For automatic imports without an existing template, we'll create one below
      // Set a default template name if not provided
      if (isAutomaticImport && !saveAsTemplate && !templateName && !oldTemplateId) {
        templateName = 'Automatic Import Template';
      }
      
      // If we don't have a template ID yet (either saveAsTemplate is true, or update failed), create/update as requested
      if (!newTemplateId) {
        if (overwriteTemplateId) {
        // Update existing template
        const { data: updated, error: updateError } = await supabase
          .from('csv_import_templates')
          .update({
            account_id: accountId, // Ensure account_id is set
            template_name: templateName || undefined,
            date_column: mapping.dateColumn,
            amount_column: mapping.amountColumn,
            description_column: mapping.descriptionColumn,
            debit_column: mapping.debitColumn,
            credit_column: mapping.creditColumn,
            transaction_type_column: mapping.transactionTypeColumn,
            status_column: mapping.statusColumn,
            amount_sign_convention: mapping.amountSignConvention || 'positive_is_expense',
            date_format: mapping.dateFormat,
            has_headers: mapping.hasHeaders,
            skip_rows: mapping.skipRows || 0,
            last_used: new Date().toISOString(),
          })
          .eq('id', overwriteTemplateId)
          .eq('account_id', accountId)
          .eq('user_id', user.id)
          .select('id, template_name')
          .single();

        if (updateError) {
          console.error('Error updating template:', updateError);
          throw new Error(`Failed to update template: ${updateError.message}`);
        }

        if (updated) {
          newTemplateId = updated.id;
          mappingName = updated.template_name || templateName || 'Saved Template';
          console.log('Template updated successfully:', { templateId: newTemplateId, templateName: mappingName });
        } else {
          throw new Error('Template update returned no data');
        }
      } else {
        // Create new template - use Supabase directly since we're server-side
        try {
          const fingerprint = csvAnalysis.fingerprint || firstQueuedImport.csv_fingerprint || '';
          const targetAccountIdVal = firstQueuedImport.target_account_id ?? null;
          const targetCreditCardIdVal = firstQueuedImport.target_credit_card_id ?? null;

          const { data: savedTemplate, error: insertError } = await supabase
            .from('csv_import_templates')
            .insert({
              account_id: accountId, // Required: account_id is NOT NULL
              user_id: user.id,
              template_name: templateName || undefined,
              fingerprint: fingerprint,
              column_count: csvData[0]?.length || 0,
              target_account_id: targetAccountIdVal,
              target_credit_card_id: targetCreditCardIdVal,
              date_column: mapping.dateColumn,
              amount_column: mapping.amountColumn,
              description_column: mapping.descriptionColumn,
              debit_column: mapping.debitColumn,
              credit_column: mapping.creditColumn,
              transaction_type_column: mapping.transactionTypeColumn,
              amount_sign_convention: mapping.amountSignConvention || 'positive_is_expense',
              date_format: mapping.dateFormat,
              has_headers: mapping.hasHeaders,
              skip_rows: mapping.skipRows || 0,
              usage_count: 0,
              last_used: new Date().toISOString(),
            })
            .select('id, template_name')
            .single();

          if (insertError) {
            // Handle unique constraint violation (template already exists)
            if (insertError.code === '23505') {
              // Update existing template instead (match by unique: account_id, fingerprint, targets)
              let conflictQuery = supabase
                .from('csv_import_templates')
                .update({
                  template_name: templateName,
                  date_column: mapping.dateColumn,
                  amount_column: mapping.amountColumn,
                  description_column: mapping.descriptionColumn,
                  debit_column: mapping.debitColumn,
                  credit_column: mapping.creditColumn,
                  transaction_type_column: mapping.transactionTypeColumn,
                  amount_sign_convention: mapping.amountSignConvention || 'positive_is_expense',
                  date_format: mapping.dateFormat,
                  has_headers: mapping.hasHeaders,
                  skip_rows: mapping.skipRows || 0,
                  last_used: new Date().toISOString(),
                })
                .eq('account_id', accountId)
                .eq('fingerprint', fingerprint);

              if (targetAccountIdVal != null) {
                conflictQuery = conflictQuery.eq('target_account_id', targetAccountIdVal).is('target_credit_card_id', null);
              } else if (targetCreditCardIdVal != null) {
                conflictQuery = conflictQuery.is('target_account_id', null).eq('target_credit_card_id', targetCreditCardIdVal);
              } else {
                conflictQuery = conflictQuery.is('target_account_id', null).is('target_credit_card_id', null);
              }

              const { data: updated, error: updateError } = await conflictQuery.select('id, template_name').single();

              if (updateError) {
                throw updateError;
              }
              
              if (updated) {
                newTemplateId = updated.id;
                mappingName = updated.template_name || templateName || 'Saved Template';
                console.log('Template updated (duplicate fingerprint):', { templateId: newTemplateId, templateName: mappingName });
              } else {
                throw new Error('Template update returned no data');
              }
            } else {
              throw insertError;
            }
          } else if (savedTemplate) {
            newTemplateId = savedTemplate.id;
            mappingName = savedTemplate.template_name || templateName || 'Saved Template';
            console.log('Template created successfully:', { templateId: newTemplateId, templateName: mappingName });
          } else {
            throw new Error('Template insert returned no data');
          }
        } catch (err) {
          console.error('Failed to save template:', err);
          throw new Error(`Failed to save template: ${err instanceof Error ? err.message : 'Unknown error'}`);
        }
      }

        // Delete old template if requested
        if (deleteOldTemplate && oldTemplateId && oldTemplateId !== newTemplateId) {
          await supabase
            .from('csv_import_templates')
            .delete()
            .eq('id', oldTemplateId)
            .eq('account_id', accountId)
            .eq('user_id', user.id);
        }

        // Verify template was saved successfully (only if saveAsTemplate was explicitly true)
        if (saveAsTemplate && !newTemplateId) {
          throw new Error('Template save was requested but template ID was not set');
        }
      }
    }
    
    // If no template was saved, generate automatic mapping name
    if (!mappingName) {
      mappingName = generateAutomaticMappingName(csvAnalysis, csvFileName);
    }

    // Get or create manual import setup (or use existing automatic import setup)
    let importSetupId: number;
    if (firstQueuedImport.import_setup_id) {
      // Use existing automatic import setup
      importSetupId = firstQueuedImport.import_setup_id;
    } else {
      // Create manual import setup
      importSetupId = await getOrCreateManualImportSetup(
        undefined,
        firstQueuedImport.target_account_id || null,
        firstQueuedImport.target_credit_card_id || null
      );
    }

    // Apply batch metadata to transactions
    const transactionsWithMetadata = transactions.map(txn => ({
      ...txn,
      account_id: firstQueuedImport.target_account_id || undefined,
      credit_card_id: firstQueuedImport.target_credit_card_id || undefined,
      is_historical: firstQueuedImport.is_historical || false,
    }));

    // Delete old queued imports for this batch BEFORE queueing new ones
    // This ensures queueTransactions doesn't see them as duplicates
    // First, get count of records to delete for logging
    const { count: countBeforeDelete } = await supabase
      .from('queued_imports')
      .select('*', { count: 'exact', head: true })
      .eq('account_id', accountId)
      .eq('source_batch_id', batchId);
    
    console.log(`About to delete ${countBeforeDelete || 0} old queued imports for batch ${batchId}`);
    
    // Delete all queued imports for this batch
    // DELETE policy allows editors to delete queued imports for their accounts
    const { error: deleteError, data: deletedData } = await supabase
      .from('queued_imports')
      .delete()
      .eq('account_id', accountId)
      .eq('source_batch_id', batchId)
      .select('id');

    if (deleteError) {
      console.error('Error deleting old queued imports:', deleteError);
      return NextResponse.json(
        { error: 'Failed to delete old queued imports', details: deleteError.message },
        { status: 500 }
      );
    }

    console.log(`Successfully deleted ${deletedData?.length || 0} old queued imports for batch ${batchId}`);

    // Verify deletion by checking count after delete
    const { count: countAfterDelete } = await supabase
      .from('queued_imports')
      .select('*', { count: 'exact', head: true })
      .eq('account_id', accountId)
      .eq('source_batch_id', batchId);
    
    if (countAfterDelete && countAfterDelete > 0) {
      console.error(`ERROR: ${countAfterDelete} records still exist for batch ${batchId} after delete`);
      return NextResponse.json(
        { error: `Failed to delete all old queued imports. ${countAfterDelete} records still exist.` },
        { status: 500 }
      );
    }

    // Small delay to ensure delete is committed before queueing
    // This prevents race conditions where queueTransactions might still see old records
    await new Promise(resolve => setTimeout(resolve, 200));

    // Reset processing tasks after re-mapping
    // Keep csv_mapping as true (since we just re-mapped), reset all others
    const currentTasks = (firstQueuedImport.processing_tasks as any) || {};
    const resetTasks = resetTasksAfterRemap(currentTasks);

    // Queue transactions with SAME batch ID (replacing the old ones)
    // Processing (deduplication, categorization) will happen on client side
    // Preserve is_historical from original batch
    // Pass supabase client to ensure we're using the same connection
    console.log('Queueing transactions with template info:', {
      saveAsTemplate,
      newTemplateId,
      mappingName,
      batchId,
      resetTasks,
    });
    
    const queuedCount = await queueTransactions({
      supabase, // Use same supabase client to ensure consistency
      importSetupId,
      transactions: transactionsWithMetadata,
      sourceBatchId: batchId, // Reuse existing batchId
      isHistorical: firstQueuedImport.is_historical || false,
      csvData,
      csvAnalysis,
      csvFingerprint: csvAnalysis.fingerprint || firstQueuedImport.csv_fingerprint || undefined,
      csvMappingTemplateId: newTemplateId,
      csvFileName,
      csvMappingName: mappingName,
      processingTasks: resetTasks,
    });

    if (newTemplateId && sourceType !== 'manual' && sourceType !== 'archived') {
      await supabase.from('automatic_import_setups')
        .update({ csv_mapping_template_id: newTemplateId })
        .eq('account_id', accountId)
        .eq('id', firstQueuedImport.import_setup_id);
    }

    return NextResponse.json({
      success: true,
      batchId: batchId, // Return same batchId
      queuedCount,
      templateId: newTemplateId,
    });
  } catch (error: any) {
    console.error('Error applying remap:', error);
    return NextResponse.json(
      { error: 'Failed to apply remap', message: error.message },
      { status: 500 }
    );
  }
}

