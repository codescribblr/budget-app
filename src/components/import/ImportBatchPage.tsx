'use client';
import { freshFetch as fetch } from "@/lib/view-freshness";
import { useResourceVersion } from '@/components/new-look/use-resource-version';
import { useImportPaths } from './use-import-paths';

import { useState, useEffect, useRef } from 'react';
import { useParams, useRouter, usePathname } from 'next/navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { useAccountPermissions } from '@/hooks/use-account-permissions';
import { hydrateCategoryReview } from '@/lib/import/categorization';
import { requestClassicCategorySuggestions } from '@/lib/csv-parser-helpers';
import TransactionPreview from '@/components/import/TransactionPreview';
import QueuedImportProcessingDialog from '@/components/import/QueuedImportProcessingDialog';
import { LoadingSpinner } from '@/components/ui/loading-spinner';
import { ArrowLeft, Wallet, CreditCard, Clock, Trash2, RefreshCw, Search, Tag, MoreVertical } from 'lucide-react';
import type { ParsedTransaction } from '@/lib/import-types';
import { getIncompleteTasks, type ProcessingTask } from '@/lib/processing-tasks';
import type { CheckRequest, QueuedProcessingStatus } from '@/lib/import/queued-import-processing';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { toast } from 'sonner';

export default function BatchReviewPage() {
  const resourceVersion = useResourceVersion("imports");
  const params = useParams();
  const router = useRouter();
  const modern = usePathname().startsWith('/new/');
  const { importPath } = useImportPaths();
  const batchId = params.batchId as string;
  const { isEditor, isLoading: permissionsLoading } = useAccountPermissions();
  const [loading, setLoading] = useState(true);
  const [transactions, setTransactions] = useState<ParsedTransaction[]>([]);
  const [batchInfo, setBatchInfo] = useState<{
    setup_name: string;
    source_type: string;
    target_account_name: string | null;
    is_credit_card: boolean;
    is_historical: boolean | 'mixed';
  } | null>(null);
  const [hasCsvData, setHasCsvData] = useState<boolean>(false);
  const [rowsToFix, setRowsToFix] = useState(0);
  const [mappingName, setMappingName] = useState<string | null>(null);
  const [mappingTemplateId, setMappingTemplateId] = useState<number | null>(null);
  const [mappingTemplateName, setMappingTemplateName] = useState<string | null>(null);
  const [importFileName, setImportFileName] = useState<string | null>(null);
  const [duplicateCounts, setDuplicateCounts] = useState<{
    database: number;
    withinFile: number;
  }>({ database: 0, withinFile: 0 });
  const [error, setError] = useState<string | null>(null);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [showProcessingDialog, setShowProcessingDialog] = useState(false);
  const [restart, setRestart] = useState<CheckRequest>();
  const [isRerunningDuplicates, setIsRerunningDuplicates] = useState(false);
  const [isRerunningCategorization, setIsRerunningCategorization] = useState(false);
  const [selectedTransactionIds, setSelectedTransactionIds] = useState<Set<string>>(new Set());

  const [pendingTasks, setPendingTasks] = useState<ProcessingTask[]>([]);
  const loadId = useRef(0);
  const reviewStarted=useRef(false);
  const preparationStarted = useRef<string | null>(null);

  useEffect(() => {
    reviewStarted.current = false;
    preparationStarted.current = null;
    setTransactions([]);
    setPendingTasks([]);
    setLoading(true);
    setShowProcessingDialog(false);
    setRestart(undefined);
  }, [batchId]);

  useEffect(() => {
    if (permissionsLoading || !isEditor || !batchId) return;
    sessionStorage.setItem('queuedBatchId', batchId);
    // The persisted queue is authoritative. Old handoff caches could belong to another batch.
    sessionStorage.removeItem('queuedProcessedTransactions');
    sessionStorage.removeItem('queuedBatchInfo');
  }, [batchId, permissionsLoading, isEditor]);

  useEffect(() => {
    if (permissionsLoading || !isEditor || !batchId || showProcessingDialog) return;
    void loadFromDatabase();
    return () => { loadId.current++; };
  }, [permissionsLoading, isEditor, batchId, resourceVersion, showProcessingDialog]);

  const loadFromDatabase = async (requirePrepared = false) => {
    const requestId = ++loadId.current;
    const isCurrentRequest = () => {
      if (requestId === loadId.current) return true;
      if (requirePrepared) throw new Error('The batch changed while opening review. Retry to load its latest progress.');
      return false;
    };
    try {
      setLoading(transactions.length === 0);
      setError(null);

      // Fetch queued imports (lean payload — no heavy csv_data blobs)
      const response = await fetch(
        `/api/automatic-imports/queue?batchId=${encodeURIComponent(batchId)}&forReview=true`, { method: 'POST' }
      );
      if (!response.ok) {
        throw new Error('Failed to fetch batch transactions');
      }

      const data = await response.json();
      if (!isCurrentRequest()) return;
      // Rejected rows are closed and the revision-checked review command cannot edit them.
      const batchRows = data.imports || [];
      const queuedImports = modern
        ? batchRows.filter((row: { status: string }) => row.status !== 'rejected')
        : batchRows;

      if (queuedImports.length === 0) {
        if (requirePrepared) throw new Error('This batch is no longer queued separately. Open Imports to see the current batches.');
        setTransactions([]);setPendingTasks([]);
        setError('This batch is no longer queued separately. Open Imports to see the current batches.');
        setLoading(false);
        return;
      }

      const firstImport = batchRows[0];
      const firstActive = queuedImports[0];

      // Fetch metadata in parallel (categories, setup, template, account name)
      const [
        categories,
        setupResult,
        templateResult,
        accountResult,
        processingStatus,
      ] = await Promise.all([
        fetch('/api/categories?excludeGoals=false&includeArchived=all')
          .then((r) => (r.ok ? r.json() : []))
          .catch(() => []),
        firstImport.import_setup_id
          ? fetch(`/api/automatic-imports/setups/${firstImport.import_setup_id}`)
              .then((r) => (r.ok ? r.json() : null))
              .catch(() => null)
          : Promise.resolve(null),
        firstImport.csv_mapping_template_id
          ? fetch(`/api/import/templates/${firstImport.csv_mapping_template_id}`)
              .then((r) => (r.ok ? r.json() : null))
              .catch(() => null)
          : Promise.resolve(null),
        firstActive.target_account_id
          ? fetch(`/api/accounts/${firstActive.target_account_id}`)
              .then((r) => (r.ok ? r.json() : null))
              .catch(() => null)
          : firstActive.target_credit_card_id
          ? fetch(`/api/credit-cards/${firstActive.target_credit_card_id}`)
              .then((r) => (r.ok ? r.json() : null))
              .catch(() => null)
          : Promise.resolve(null),
        // A partially imported batch may keep its checkpoints on a row outside the review list.
        fetch(`/api/import/queue/${encodeURIComponent(batchId)}/processing-status`, { cache: 'no-store' })
          .then(async r => {
            if (!r.ok) throw new Error('Could not load saved import progress.');
            return await r.json() as QueuedProcessingStatus;
          }),
      ]);

      if (!isCurrentRequest()) return;
      const setupInfo = setupResult?.setup ?? null;
      const categoryById = new Map<number, { id: number; name: string }>(
        categories.map((c: { id: number; name: string }) => [c.id, c])
      );

      // Convert queued imports to ParsedTransaction format
      const initialTransactions: ParsedTransaction[] = queuedImports.map((qi: any) => {
        const category = qi.suggested_category_id
          ? categoryById.get(qi.suggested_category_id)
          : null;

        // Extract duplicate information from original_data
        let isDuplicate = false;
        let duplicateType: 'database' | 'within-file' | null = null;
        if (qi.original_data) {
          try {
            const originalData = typeof qi.original_data === 'string'
              ? JSON.parse(qi.original_data)
              : qi.original_data;
            isDuplicate = originalData.isDuplicate === true;
            duplicateType = originalData.duplicateType || null;
          } catch {
            // ignore parse errors
          }
        }

        const hasCategory = !!qi.suggested_category_id;
        let transactionStatus: 'pending' | 'confirmed' | 'excluded' = 'pending';
        if (isDuplicate) {
          transactionStatus = 'excluded';
        } else if (!hasCategory) {
          transactionStatus = 'excluded';
        } else if (qi.status === 'reviewing' || qi.status === 'pending') {
          transactionStatus = 'pending';
        } else if (qi.status === 'approved') {
          transactionStatus = 'confirmed';
        } else if (qi.status === 'rejected') {
          transactionStatus = 'excluded';
        }

        const transaction: ParsedTransaction = {
          id: `queued-${qi.id}`,
          revision: qi.revision,
          budgetId: qi.account_id,
          date: qi.transaction_date,
          description: qi.description,
          amount: qi.amount,
          transaction_type: qi.transaction_type,
          merchant: qi.merchant || qi.description,
          suggestedCategory: qi.suggested_category_id || undefined,
          account_id: qi.target_account_id || undefined,
          credit_card_id: qi.target_credit_card_id || undefined,
          is_historical: qi.is_historical || false,
          tag_ids: qi.tag_ids || [],
          splits: qi.suggested_category_id ? [{
            categoryId: qi.suggested_category_id,
            categoryName: category?.name || '',
            amount: qi.amount,
          }] : [],
          status: transactionStatus,
          isDuplicate,
          duplicateType,
          originalData: typeof qi.original_data === 'string'
            ? qi.original_data
            : JSON.stringify(qi.original_data || {}),
          hash: qi.hash || '',
        };
        return modern || qi.category_review ? hydrateCategoryReview(transaction, qi, categories) : transaction;
      });

      // Check if processing is needed
      const incompleteTasks = getIncompleteTasks(processingStatus.processingTasks);
      if (requirePrepared && incompleteTasks.length) {
        throw new Error('This import still needs preparation. Retry to continue from your saved progress.');
      }
      setPendingTasks(incompleteTasks);
      if(!incompleteTasks.length)reviewStarted.current=true;
      if (incompleteTasks.length && preparationStarted.current !== batchId) {
        preparationStarted.current = batchId;
        if (incompleteTasks.includes('csv_mapping')) {
          router.replace(importPath(`/map-columns?remap=true&batchId=${encodeURIComponent(batchId)}`));
          return;
        }
        setShowProcessingDialog(true);
      }

      const processedTransactions = initialTransactions;


      const multipleSources = batchRows.some((row: { import_setup_id: number }) => row.import_setup_id !== firstImport.import_setup_id);
      let batchInfo = {
        setup_name: multipleSources ? 'Automatic imports' : setupInfo?.integration_name || 'Unknown',
        source_type: multipleSources ? 'Multiple sources' : setupInfo?.source_type || 'unknown',
        target_account_name: modern && queuedImports.some((row: any) =>
          row.target_account_id !== firstActive.target_account_id || row.target_credit_card_id !== firstActive.target_credit_card_id)
          ? 'Multiple accounts'
          : (accountResult?.name as string | null) ?? null,
        is_credit_card: !!firstActive.target_credit_card_id,
        is_historical: (queuedImports.every((qi: any) => qi.is_historical === true)
          ? true
          : queuedImports.some((qi: any) => qi.is_historical === true)
          ? 'mixed'
          : false) as boolean | 'mixed',
      };

      // CSV remap availability — metadata only (full csv_data loaded on remap page)
      const csvDataExists = !!(
        firstImport.csv_file_name ||
        firstImport.csv_fingerprint ||
        firstImport.csv_mapping_template_id
      );
      setHasCsvData(!multipleSources && (csvDataExists || setupInfo?.source_type === 'plaid' || setupInfo?.source_type === 'archived'));
      setRowsToFix(processingStatus.rowsToFix ?? 0);
      setMappingTemplateId(firstImport.csv_mapping_template_id || null);
      setImportFileName(firstImport.csv_file_name || null);

      let mappingNameValue = firstImport.csv_mapping_name || null;
      if (!mappingNameValue) {
        mappingNameValue = firstImport.csv_mapping_template_id ? 'Template Mapping' : 'Automatic Mapping';
      }
      setMappingName(mappingNameValue);
      setMappingTemplateName(templateResult?.template_name || null);

      // Sort transactions by date descending (newest first)
      const sortedTransactions = [...processedTransactions].sort((a, b) => {
        const dateComparison = b.date.localeCompare(a.date);
        if (dateComparison === 0) {
          const idA = typeof a.id === 'string' && a.id.startsWith('queued-')
            ? parseInt(a.id.replace('queued-', '')) || 0
            : 0;
          const idB = typeof b.id === 'string' && b.id.startsWith('queued-')
            ? parseInt(b.id.replace('queued-', '')) || 0
            : 0;
          return idB - idA;
        }
        return dateComparison;
      });

      setTransactions(sortedTransactions);
      setBatchInfo(batchInfo);

      const databaseDups = sortedTransactions.filter(t => t.isDuplicate && t.duplicateType === 'database').length;
      const withinFileDups = sortedTransactions.filter(t => t.isDuplicate && t.duplicateType === 'within-file').length;
      setDuplicateCounts({ database: databaseDups, withinFile: withinFileDups });

      if (requirePrepared) setShowProcessingDialog(false);
      setLoading(false);
    } catch (err: any) {
      // Keep the processing dialog open with its retry action if review could
      // not load. A successful checkpoint must not reveal stale, unfinished rows.
      if (requirePrepared) throw err;
      if (requestId !== loadId.current) return;
      console.error('Error loading from database:', err);
      setError(err.message || 'Failed to load batch transactions');
      setLoading(false);
    }
  };

  const handleImportComplete = () => {
    // Navigate back to queue list after import completes
    // TransactionPreview will handle the import using the approve-batch endpoint
    // (it detects queued imports by the 'queued-' prefix in transaction IDs and batchId from sessionStorage)
    router.push(importPath());
  };

  const handleDeleteBatch = async () => {
    setIsDeleting(true);
    try {
      // Determine which transactions to delete
      const transactionsToDelete = selectedTransactionIds.size > 0
        ? Array.from(selectedTransactionIds)
        : transactions.map(t => t.id);

      console.log('[Delete] Preparing to delete:', {
        selectedCount: selectedTransactionIds.size,
        totalCount: transactions.length,
        transactionIds: transactionsToDelete,
      });

      const response = await fetch(`/api/automatic-imports/queue/batch/${batchId}/delete`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transactionIds: transactionsToDelete,
          ...(modern ? { expectedBudgetId: transactions[0]?.budgetId, expectedRevisions: Object.fromEntries(transactions.filter(t => transactionsToDelete.includes(t.id)).map(t => [Number(t.id.slice(7)), t.revision ?? null])) } : {}),
        }),
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || 'Failed to delete transactions');
      }

      const result = await response.json();
      const deletedCount = result.deleted || 0;

      if (deletedCount === 0) {
        toast.error('No transactions were deleted. They may have already been deleted or imported.');
      } else {
        toast.success(`Deleted ${deletedCount} transaction${deletedCount !== 1 ? 's' : ''} from queue`);
      }

      setDeleteDialogOpen(false);
      setSelectedTransactionIds(new Set()); // Clear selection

      // If all transactions were deleted, navigate back to queue list
      // Otherwise, reload the page to show remaining transactions
      if (deletedCount > 0) {
        if (deletedCount >= transactions.length) {
          router.push(importPath());
        } else {
          // Reload the page to refresh the transaction list
          window.location.reload();
        }
      }
    } catch (error: any) {
      console.error('Error deleting transactions:', error);
      toast.error(error.message || 'Failed to delete transactions');
    } finally {
      setIsDeleting(false);
    }
  };

  if (permissionsLoading || (isEditor && loading)) {
    return <LoadingSpinner />;
  }

  if (!isEditor) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Review Import Batch</CardTitle>
          <CardDescription>
            You don't have permission to review imports. Only editors and owners can review and approve imports.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  if (error && !reviewStarted.current) {
    return (
      <div className="space-y-6">
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="icon" onClick={() => router.push(importPath())}>
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <h1 className="text-3xl font-bold">Review Import Batch</h1>
        </div>
        <Card>
          <CardHeader>
            <CardTitle>Error</CardTitle>
            <CardDescription>{error}</CardDescription>
          </CardHeader>
          <CardContent className="flex gap-2">
            <Button onClick={() => void loadFromDatabase()}>Retry loading</Button>
            <Button onClick={() => router.push(importPath())}>Back to imports</Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (!reviewStarted.current && transactions.length === 0) {
    return (
      <div className="space-y-6">
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="icon" onClick={() => router.push(importPath())}>
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <h1 className="text-3xl font-bold">Review Import Batch</h1>
        </div>
        <Card>
          <CardHeader>
            <CardTitle>No Transactions</CardTitle>
            <CardDescription>No transactions found in this batch.</CardDescription>
          </CardHeader>
          <CardContent>
            <Button onClick={() => router.push(importPath())}>Back to imports</Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const handleProcessingComplete = async () => {
    // Load the saved results before revealing review; do not flash stale rows.
    await loadFromDatabase(true);
  };

  const canRerunChecks = !pendingTasks.length && !!transactions[0]?.budgetId &&
    !isRerunningDuplicates && !isRerunningCategorization && !showProcessingDialog;
  const rerunChecks = () => {
    const budgetId = transactions[0]?.budgetId;
    if (!canRerunChecks || !budgetId) return;
    preparationStarted.current = batchId;
    setRestart({ budgetId, requestId: crypto.randomUUID() });
    setShowProcessingDialog(true);
  };

  const handleRerunDuplicateCheck = async () => {
    if (!batchId || transactions.length === 0) return;

    setIsRerunningDuplicates(true);
    try {
      // Check for duplicates
      const response = await fetch('/api/import/check-duplicates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hashes: transactions.map(t => t.hash),
          transactions: transactions.map(t => ({
            hash: t.hash,
            date: t.date,
            description: t.description,
            amount: t.amount,
            merchant: t.merchant,
            originalData: t.originalData,
          })),
          batchId,
        }),
      });

      if (!response.ok) {
        throw new Error('Failed to check duplicates');
      }

      const { duplicates } = await response.json();
      const databaseDuplicateSet = new Set(duplicates);

      // Check for within-file duplicates
      // Use date+description+amount as key (not hash, since hash includes originalData)
      const seenKeys = new Map<string, number>();
      const withinFileDuplicates = new Set<number>();
      transactions.forEach((txn, index) => {
        // Normalize for comparison
        const normalizedDate = txn.date.trim();
        const normalizedDesc = txn.description.trim().replace(/\s+/g, ' ');
        const normalizedAmount = Math.abs(txn.amount);
        const key = `${normalizedDate}|${normalizedDesc.toLowerCase()}|${normalizedAmount}`;

        if (seenKeys.has(key)) {
          withinFileDuplicates.add(index);
        } else {
          seenKeys.set(key, index);
        }
      });

      // Update transactions with duplicate information
      const updatedTransactions = transactions.map((txn, index) => {
        const isDatabaseDuplicate = databaseDuplicateSet.has(txn.hash);
        const isWithinFileDuplicate = withinFileDuplicates.has(index);
        const isDuplicate = isDatabaseDuplicate || isWithinFileDuplicate;

        const duplicateType = isDatabaseDuplicate
          ? 'database' as const
          : isWithinFileDuplicate
          ? 'within-file' as const
          : null;

        const hasCategory = !!txn.suggestedCategory;
        // Duplicates take precedence: if duplicate, always excluded
        // Otherwise, exclude if uncategorized
        const status = (isDuplicate ? 'excluded' : (!hasCategory ? 'excluded' : 'pending')) as 'pending' | 'confirmed' | 'excluded';

        // Update original_data with duplicate info
        let originalData: any = {};
        try {
          originalData = typeof txn.originalData === 'string'
            ? JSON.parse(txn.originalData)
            : txn.originalData || {};
        } catch (err) {
          originalData = {};
        }

        const updatedOriginalData = {
          ...originalData,
          isDuplicate,
          duplicateType,
        };

        return {
          ...txn,
          isDuplicate,
          duplicateType,
          status,
          originalData: JSON.stringify(updatedOriginalData),
        };
      });

      // Update database with duplicate information
      if (!modern) await fetch('/api/automatic-imports/queue/update-categorization', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transactions: updatedTransactions }),
      });

      // Update state
      setTransactions(updatedTransactions);

      // Update duplicate counts
      const databaseDups = updatedTransactions.filter(t => t.duplicateType === 'database').length;
      const withinFileDups = updatedTransactions.filter(t => t.duplicateType === 'within-file').length;
      setDuplicateCounts({ database: databaseDups, withinFile: withinFileDups });

      toast.success('Duplicate check completed');
    } catch (error: any) {
      toast.error(error.message || 'Failed to check duplicates');
    } finally {
      setIsRerunningDuplicates(false);
    }
  };

  const handleRerunCategorization = async () => {
    if (modern) { toast.info('Use Suggest from history in the review tools below. Reviewed choices are preserved.'); return; }
    if (!batchId || transactions.length === 0) return;

    setIsRerunningCategorization(true);
    try {
      const nonDuplicateIndices = transactions.reduce<number[]>((indices, txn, index) => {
        if (!txn.isDuplicate) indices.push(index);
        return indices;
      }, []);

      if (nonDuplicateIndices.length === 0) {
        toast.info('No non-duplicate transactions to categorize');
        return;
      }

      const suggestions = await requestClassicCategorySuggestions(transactions, nonDuplicateIndices, batchId);

      // Fetch categories to get names
      const categoriesResponse = await fetch('/api/categories?excludeGoals=false&includeArchived=all');
      const categories = categoriesResponse.ok ? await categoriesResponse.json() : [];

      // Update transactions with categorization (skip duplicates)
      const updatedTransactions = transactions.map((txn, index) => {
        const isDuplicate = txn.isDuplicate || false;
        const duplicateType = txn.duplicateType || null;

        if (isDuplicate) {
          return {
            ...txn,
            status: 'excluded' as const,
          };
        }

        const suggestedCategory = suggestions[index]?.categoryId;
        const hasCategory = !!suggestedCategory;
        const status = (!hasCategory ? 'excluded' : 'pending') as 'pending' | 'confirmed' | 'excluded';

        return {
          ...txn,
          suggestedCategory,
          splits: suggestedCategory
            ? [{
                categoryId: suggestedCategory,
                categoryName: categories.find((c: any) => c.id === suggestedCategory)?.name || '',
                amount: txn.amount,
              }]
            : [],
          status,
          duplicateType,
        };
      });

      // Update database with categorization
      if (!modern) await fetch('/api/automatic-imports/queue/update-categorization', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transactions: updatedTransactions }),
      });

      // Update state
      setTransactions(updatedTransactions);

      toast.success('Categorization completed');
    } catch (error: any) {
      toast.error(error.message || 'Failed to categorize transactions');
    } finally {
      setIsRerunningCategorization(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Processing Dialog */}
      <QueuedImportProcessingDialog
        open={showProcessingDialog}
        progress={0}
        stage=""
        batchId={batchId}
        restart={restart}
        onComplete={handleProcessingComplete}
        onCancel={() => router.push(importPath())}
      />

      {modern && (
        <header className="nl-mobile-batch-header md:hidden">
          <div className="nl-mobile-batch-navigation">
            <button onClick={() => router.push(importPath())}><ArrowLeft size={17} />Imports</button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild><button className="nl-mobile-icon-action" aria-label="Import batch actions"><MoreVertical size={20} /></button></DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {pendingTasks.length === 0 && <DropdownMenuItem onClick={rerunChecks} disabled={!canRerunChecks}>Rerun checks</DropdownMenuItem>}
                {hasCsvData && <DropdownMenuItem onClick={() => router.push(importPath(`/map-columns?remap=true&batchId=${encodeURIComponent(batchId)}`))}>Re-map fields</DropdownMenuItem>}
                <DropdownMenuItem disabled={pendingTasks.length > 0 || isRerunningDuplicates || isRerunningCategorization || !transactions.length} onClick={handleRerunDuplicateCheck}>{isRerunningDuplicates ? 'Checking…' : 'Re-check duplicates'}</DropdownMenuItem>
                <DropdownMenuItem className={modern ? "hidden" : undefined} disabled={pendingTasks.length > 0 || isRerunningDuplicates || isRerunningCategorization || !transactions.length} onClick={handleRerunCategorization}>{isRerunningCategorization ? 'Categorizing…' : 'Re-run categorization'}</DropdownMenuItem>
                <DropdownMenuItem variant="destructive" onClick={() => setDeleteDialogOpen(true)}>{selectedTransactionIds.size ? `Delete ${selectedTransactionIds.size} selected` : 'Delete import batch'}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <h1>Review import</h1>
          <p>{batchInfo?.target_account_name || batchInfo?.setup_name || 'Imported transactions'} · {transactions.length} transactions</p>
          <details><summary>File & import details</summary><dl>
            {importFileName && <div><dt>File</dt><dd>{importFileName}</dd></div>}
            <div><dt>Source</dt><dd>{batchInfo?.setup_name} · {batchInfo?.source_type}</dd></div>
            {(mappingTemplateName || mappingName) && <div><dt>Mapping</dt><dd>{mappingTemplateName || mappingName}</dd></div>}
            <div><dt>Duplicates</dt><dd>{duplicateCounts.database} already imported · {duplicateCounts.withinFile} possible repeats in this file</dd></div>
            {batchInfo?.is_historical && <div><dt>History</dt><dd>{batchInfo.is_historical === 'mixed' ? 'Some transactions are historical' : 'Historical import'}</dd></div>}
          </dl></details>
        </header>
      )}
      <div className={modern ? 'hidden md:block space-y-6' : 'space-y-6'}>
      <div className={modern ? "flex flex-wrap items-start gap-4" : "flex items-center gap-4"}>
        <Button variant="ghost" size="icon" onClick={() => router.push(importPath())}>
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div className={modern ? "min-w-0 flex-1 basis-80 break-words" : "flex-1"}>
          <h1 className="text-3xl font-bold">Review Import Batch</h1>
          {batchInfo && (
            <div className="mt-2 space-y-2">
              <p className="text-muted-foreground">
                {batchInfo.setup_name} • {batchInfo.source_type}
              </p>
              <div className="flex items-center gap-2 flex-wrap">
                {batchInfo.target_account_name && (
                  <div className="flex items-center gap-1.5 text-sm">
                    {batchInfo.is_credit_card ? (
                      <CreditCard className="h-4 w-4 text-muted-foreground" />
                    ) : (
                      <Wallet className="h-4 w-4 text-muted-foreground" />
                    )}
                    <span className="font-medium">{batchInfo.target_account_name}</span>
                  </div>
                )}
                {/* Import File Name */}
                {importFileName && (
                  <Badge variant="outline" className="text-xs">
                    <span className="mr-1">File:</span>
                    <span className="font-medium">{importFileName}</span>
                  </Badge>
                )}

                {/* Mapping Method and Name - Always show if we have any mapping info */}
                {(mappingName || importFileName || mappingTemplateId !== null) && (
                  <Badge variant="outline" className="text-xs">
                    <span className="mr-1">Mapping:</span>
                    <span className="font-medium">
                      {mappingTemplateId ? 'Template' : 'Automatic'} - {mappingName || 'Unknown'}
                    </span>
                    {mappingTemplateName && mappingTemplateId && (
                      <span className="ml-1 text-muted-foreground">({mappingTemplateName})</span>
                    )}
                  </Badge>
                )}

                {/* Duplicates */}
                {(duplicateCounts.database > 0 || duplicateCounts.withinFile > 0) && (
                  <Badge variant="outline" className="text-xs text-amber-600 theme-text-warning dark:text-amber-400">
                    <span className="mr-1">Duplicates:</span>
                    <span className="font-medium">
                      {duplicateCounts.database > 0 && `${duplicateCounts.database} existing`}
                      {duplicateCounts.database > 0 && duplicateCounts.withinFile > 0 && ', '}
                      {duplicateCounts.withinFile > 0 && `${duplicateCounts.withinFile} within file`}
                    </span>
                  </Badge>
                )}
                {duplicateCounts.database === 0 && duplicateCounts.withinFile === 0 && (
                  <Badge variant="outline" className="text-xs text-green-600 theme-text-accent dark:text-green-400">
                    <span className="mr-1">Duplicates:</span>
                    <span className="font-medium">None</span>
                  </Badge>
                )}
                {batchInfo.is_historical === true && (
                  <Badge variant="outline" className="text-xs text-amber-600 theme-text-warning dark:text-amber-400">
                    <Clock className="h-3 w-3 mr-1" />
                    Historical
                  </Badge>
                )}
                {batchInfo.is_historical === 'mixed' && (
                  <Badge variant="outline" className="text-xs text-amber-600 theme-text-warning dark:text-amber-400">
                    <Clock className="h-3 w-3 mr-1" />
                    Mixed (Historical)
                  </Badge>
                )}
              </div>
            </div>
          )}
        </div>
        {/* Desktop: Show individual buttons */}
        <div className="hidden md:flex flex-wrap items-center gap-2">
          {pendingTasks.length === 0 && <Button variant="outline" onClick={rerunChecks} disabled={!canRerunChecks}>
            <RefreshCw className="h-4 w-4" />Rerun checks
          </Button>}
          {/* Re-map button - show for manual imports (CSV or PDF) with CSV data */}
          {hasCsvData && (
            <Button
              variant="outline"
              onClick={async () => {
                try {
                  // Include batchId in URL so page can be reloaded/bookmarked
                  router.push(importPath(`/map-columns?remap=true&batchId=${encodeURIComponent(batchId)}`));
                } catch (err) {
                  console.error('Error initiating remap:', err);
                  toast.error('Failed to start re-mapping');
                }
              }}
            >
              <RefreshCw className="h-4 w-4 mr-2" />
              Re-map Fields
            </Button>
          )}
          {/* Re-check Duplicates button */}
          <Button
            variant="outline"
            onClick={handleRerunDuplicateCheck}
            disabled={pendingTasks.length > 0 || isRerunningDuplicates || isRerunningCategorization || transactions.length === 0}
          >
            <Search className="h-4 w-4 mr-2" />
            {isRerunningDuplicates ? 'Checking...' : 'Re-check Duplicates'}
          </Button>
          {/* Re-run Categorization button */}
          <Button
            variant="outline"
            className={modern ? "hidden" : undefined}
            onClick={handleRerunCategorization}
            disabled={pendingTasks.length > 0 || isRerunningCategorization || isRerunningDuplicates || transactions.length === 0}
          >
            <Tag className="h-4 w-4 mr-2" />
            {isRerunningCategorization ? 'Categorizing...' : 'Re-run Categorization'}
          </Button>
          <Button
            variant="outline"
            size="icon"
            onClick={() => setDeleteDialogOpen(true)}
            title={selectedTransactionIds.size > 0
              ? `Delete ${selectedTransactionIds.size} selected transaction${selectedTransactionIds.size !== 1 ? 's' : ''}`
              : 'Delete all transactions'}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
        {/* Mobile: Show delete button only */}
        <div className="md:hidden">
          <Button
            variant="outline"
            size="icon"
            onClick={() => setDeleteDialogOpen(true)}
            title={selectedTransactionIds.size > 0
              ? `Delete ${selectedTransactionIds.size} selected transaction${selectedTransactionIds.size !== 1 ? 's' : ''}`
              : 'Delete all transactions'}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {/* Mobile: Re-run Actions Dropdown - shown above transaction preview */}
      <div className="md:hidden">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" className="w-full">
              <MoreVertical className="h-4 w-4 mr-2" />
              Re-run Actions
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            {pendingTasks.length === 0 && <DropdownMenuItem onClick={rerunChecks} disabled={!canRerunChecks}>Rerun checks</DropdownMenuItem>}
            {/* Re-map option - show for any import with CSV data (includes virtual CSV for API imports) */}
            {hasCsvData && (
              <DropdownMenuItem
                onClick={async () => {
                  try {
                    router.push(importPath(`/map-columns?remap=true&batchId=${encodeURIComponent(batchId)}`));
                  } catch (err) {
                    console.error('Error initiating remap:', err);
                    toast.error('Failed to start re-mapping');
                  }
                }}
              >
                <RefreshCw className="h-4 w-4 mr-2" />
                Re-map Fields
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              onClick={handleRerunDuplicateCheck}
              disabled={pendingTasks.length > 0 || isRerunningDuplicates || isRerunningCategorization || transactions.length === 0}
            >
              <Search className="h-4 w-4 mr-2" />
              {isRerunningDuplicates ? 'Checking...' : 'Re-check Duplicates'}
            </DropdownMenuItem>
            <DropdownMenuItem
              className={modern ? "hidden" : undefined}
              onClick={handleRerunCategorization}
              disabled={pendingTasks.length > 0 || isRerunningCategorization || isRerunningDuplicates || transactions.length === 0}
            >
              <Tag className="h-4 w-4 mr-2" />
              {isRerunningCategorization ? 'Categorizing...' : 'Re-run Categorization'}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      </div>

      {pendingTasks.length > 0 && !showProcessingDialog && (
        <div className="rounded-lg border bg-muted/50 p-5 space-y-3" role="status">
          <h2 className="font-semibold">Preparing your import</h2>
          <p className="text-sm text-muted-foreground">Your completed steps are saved. Your transaction review will open when preparation finishes.</p>
        </div>
      )}
      {rowsToFix > 0 && hasCsvData && transactions.length > 0 && (
        <div className="flex flex-col gap-3 rounded-lg border border-yellow-200 bg-yellow-50 p-4 text-sm text-yellow-800 theme-surface-warning theme-border-warning theme-text-warning dark:border-yellow-800 dark:bg-yellow-950 dark:text-yellow-200 sm:flex-row sm:items-center sm:justify-between">
          <p>We couldn’t read {rowsToFix} {rowsToFix === 1 ? 'row' : 'rows'} in this file, so {rowsToFix === 1 ? 'it isn’t' : 'they aren’t'} in the list below. Fix {rowsToFix === 1 ? 'it' : 'them'} before you start reviewing.</p>
          <Button variant="outline" size="sm" className="shrink-0" onClick={() => router.push(importPath(`/map-columns?remap=true&batchId=${encodeURIComponent(batchId)}`))}>See {rowsToFix === 1 ? 'the row' : 'the rows'}</Button>
        </div>
      )}
      {(reviewStarted.current || (transactions.length > 0 && pendingTasks.length === 0)) && (
        <TransactionPreview
          transactions={transactions}
          onImportComplete={handleImportComplete}
          onRefresh={() => loadFromDatabase()}
          onSelectionChange={setSelectedTransactionIds}
        />
      )}

      {/* Delete Confirmation Dialog */}
      <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Import Batch</AlertDialogTitle>
            <AlertDialogDescription>
              {selectedTransactionIds.size > 0 ? (
                <>
                  Are you sure you want to delete {selectedTransactionIds.size} selected transaction{selectedTransactionIds.size !== 1 ? 's' : ''}?
                  This will permanently remove {selectedTransactionIds.size === 1 ? 'it' : 'them'} from the queue.
                  {batchInfo?.source_type !== 'manual' && (
                    <>
                      <br /><br />
                      <strong>Important:</strong> These transactions will not be automatically re-imported from{' '}
                      {batchInfo?.source_type === 'archived' ? 'the archived import' :
                       batchInfo?.source_type === 'email' ? 'Email Import' :
                       batchInfo?.source_type === 'plaid' ? 'Plaid' :
                       batchInfo?.source_type === 'yodlee' ? 'Yodlee' :
                       batchInfo?.source_type === 'finicity' ? 'Finicity' :
                       batchInfo?.source_type === 'mx' ? 'MX' :
                       'the integration'} on future syncs.
                    </>
                  )}
                </>
              ) : batchInfo?.source_type === 'manual' ? (
                <>
                  Are you sure you want to delete this manual import batch? This will permanently remove{' '}
                  {transactions.length} transaction{transactions.length !== 1 ? 's' : ''} from the queue.
                </>
              ) : (
                <>
                  Are you sure you want to delete this import batch from {batchInfo?.setup_name}?
                  This will remove {transactions.length} transaction{transactions.length !== 1 ? 's' : ''} from the queue.
                  <br /><br />
                  <strong>Note:</strong> To delete only specific transactions, select them first using the checkboxes.
                  <br /><br />
                  <strong>Important:</strong> These transactions will not be automatically re-imported from{' '}
                  {batchInfo?.source_type === 'archived' ? 'the archived import' :
                   batchInfo?.source_type === 'email' ? 'Email Import' :
                   batchInfo?.source_type === 'plaid' ? 'Plaid' :
                   batchInfo?.source_type === 'yodlee' ? 'Yodlee' :
                   batchInfo?.source_type === 'finicity' ? 'Finicity' :
                   batchInfo?.source_type === 'mx' ? 'MX' :
                   'the integration'} on future syncs. If you want to import them again, you will need to manually upload them or create the transactions manually.
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={handleDeleteBatch}
              disabled={isDeleting}
            >
              {isDeleting
                ? 'Deleting...'
                : selectedTransactionIds.size > 0
                  ? `Delete ${selectedTransactionIds.size} Selected`
                  : 'Delete All'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
