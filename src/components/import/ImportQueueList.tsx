'use client';
import { ContentLoading } from "@/components/new-look/page-skeleton";
import { freshFetch as fetch } from "@/lib/view-freshness";
import { useRouter } from "next/navigation";
import { useResourceVersion } from "@/components/new-look/use-resource-version";
import { useImportPaths } from './use-import-paths';

import { useState, useEffect, useRef, useCallback } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Badge } from '@/components/ui/badge';
import { LoadingSpinner } from '@/components/ui/loading-spinner';
import { useAccountPermissions } from '@/hooks/use-account-permissions';
import { Wallet, CreditCard, Clock, Trash2, CalendarClock, ListChecks, RotateCw } from 'lucide-react';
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
import { toast } from 'sonner';
import { parseLocalDate } from '@/lib/date-utils';
import BatchDuplicateStatus from './BatchDuplicateStatus';
import QueuedImportProcessingDialog from './QueuedImportProcessingDialog';
import { canRunPendingChecks, planQueueChecks, recordJobResult, type QueueChecks } from '@/lib/import/queue-checks';
import type { BatchDuplicateSummary } from '@/lib/import/batch-duplicates';

export interface QueuedImportBatch {
  batch_id: string;
  budget_id?: number;
  needs_mapping?: boolean;
  checks_complete?: boolean;
  needs_processing?: boolean;
  revisions?: Record<number,string>;
  import_setup_id: number;
  setup_name: string;
  source_type: string;
  count: number;
  duplicates?: BatchDuplicateSummary;
  date_range: { start: string; end: string };
  created_at: string;
  status: string;
  target_account_name: string | null;
  target_account_id: number | null;
  is_credit_card: boolean;
  is_historical: boolean | 'mixed';
  file_name?: string | null;
}

interface ImportQueueListProps {
  refreshKey?: number;
  onLoaded?: (batchCount: number) => void;
  onUpload?: () => void;
}

export default function ImportQueueList({ refreshKey = 0, onLoaded, onUpload }: ImportQueueListProps) {
  const { importPath } = useImportPaths();
  const resourceVersion = useResourceVersion("imports");
  const { isEditor, isLoading: permissionsLoading } = useAccountPermissions();
  const [batches, setBatches] = useState<QueuedImportBatch[]>([]);
  // A new upload invalidates a previously empty result. Keep actual batches
  // visible during a refresh, but never flash “No queued imports” after a save.
  const [loadedKey, setLoadedKey] = useState<number | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const router = useRouter();
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [batchToDelete, setBatchToDelete] = useState<QueuedImportBatch | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [processing, setProcessing] = useState<QueueChecks | null>(null);
  const currentJob = processing?.jobs[processing.index];
  const [checkSummary, setCheckSummary] = useState('');

  const request = useRef<AbortController | null>(null);
  const [loadError, setLoadError] = useState(false);

  const fetchBatches = useCallback(async () => {
    request.current?.abort();
    setRefreshing(true);
    const controller = new AbortController(); request.current = controller;

    try {
      const response = await fetch('/api/automatic-imports/queue?batches=true', {method:'POST',signal:controller.signal,cache:'no-store'});
      if (!response.ok) throw new Error('Failed to fetch batches');
      const data = await response.json();
      if (controller.signal.aborted) return;
      if (!Array.isArray(data?.batches)) throw new Error('Invalid import queue');
      setLoadError(false);
      setBatches(data.batches);
      onLoaded?.(data.batches.length);
    } catch (error) {
      if (!controller.signal.aborted) setLoadError(true);
    } finally {
      if (!controller.signal.aborted) {
        setLoadedKey(refreshKey);
        setRefreshing(false);
      }
    }
  }, [onLoaded, refreshKey]);

  useEffect(() => {
    if (!permissionsLoading && isEditor) void fetchBatches();
    return () => request.current?.abort();
  }, [permissionsLoading, isEditor, fetchBatches, resourceVersion]);

  const handleReviewBatch = (batchId: string) => {
    sessionStorage.setItem('queuedBatchId', batchId);
    router.push(importPath(`/${encodeURIComponent(batchId)}`));
  };

  const startChecks = (selected: QueuedImportBatch[], bulk: boolean) => {
    if (processing) return;
    const run = planQueueChecks(selected, bulk);
    if (!run) return;
    setCheckSummary('');
    setProcessing(run);
  };

  const finishJob = (error?: string) => {
    if (!processing || !currentJob) return;
    if (!error) {
      setBatches(previous => previous.map(batch => batch.batch_id === currentJob.batchId
        ? { ...batch, checks_complete: true, needs_processing: false } : batch));
    }
    const next = recordJobResult(processing, error);
    const { index, failed } = next;
    if (index < next.jobs.length) {
      setProcessing(next);
      return;
    }
    if (processing.bulk) {
      const count = index - failed.length;
      const summary = [`Checks completed for ${count} of ${index} eligible jobs.`];
      if (failed.length) summary.push(`Retry checks on these jobs: ${failed.join(', ')}.`);
      if (processing.skipped) summary.push(`Skipped ${processing.skipped} jobs that weren’t ready for checks.`);
      setCheckSummary(summary.join(' '));
    } else {
      toast.success('Checks complete. This batch is ready to review.');
    }
    setProcessing(null);
    void fetchBatches();
  };

  const runChecks = (batch: QueuedImportBatch) => {
    if (!batch.budget_id) return;
    if (batch.needs_mapping) {
      router.push(importPath(`/map-columns?remap=true&batchId=${encodeURIComponent(batch.batch_id)}`));
      return;
    }
    startChecks([batch], false);
  };

  const handleDeleteBatch = async () => {
    if (!batchToDelete || isDeleting) return;

    setIsDeleting(true);
    try {
      if (!batchToDelete.budget_id || !batchToDelete.revisions || Object.keys(batchToDelete.revisions).length !== batchToDelete.count) {
        throw new Error("Reload the imports list before deleting safely.");
      }
      const response = await fetch(
        `/api/automatic-imports/queue/batch/${encodeURIComponent(batchToDelete.batch_id)}/delete`,
        {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ expectedBudgetId: batchToDelete.budget_id, expectedRevisions: batchToDelete.revisions }),
        }
      );

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || 'Failed to delete batch');
      }

      toast.success(
        `Deleted ${batchToDelete.count} transaction${batchToDelete.count !== 1 ? 's' : ''} from queue`
      );
      setDeleteDialogOpen(false);
      setBatchToDelete(null);
      fetchBatches();
    } catch (error: unknown) {
      console.error('Error deleting batch:', error);
      const message = error instanceof Error ? error.message : 'Failed to delete batch';
      toast.error(message);
    } finally {
      setIsDeleting(false);
    }
  };

  const formatUploadedAt = (dateString: string) => {
    if (!dateString) return null;
    return new Date(dateString).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  };

  const pendingChecks = batches.filter(canRunPendingChecks).length;
  const canCheck = isEditor && !permissionsLoading && pendingChecks > 0;
  const queueHeader = (!onUpload || canCheck) && (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      {onUpload ? (
        <span className="text-sm text-muted-foreground">
          {pendingChecks} {pendingChecks === 1 ? 'batch' : 'batches'} to check
        </span>
      ) : (
        <h2 className="text-lg font-semibold">Queued imports</h2>
      )}
      {canCheck && (
        <Button variant="outline" disabled={!!processing}
          onClick={() => startChecks(batches, true)}>
          <ListChecks aria-hidden="true" /> Run all checks
        </Button>
      )}
    </div>
  );

  if (permissionsLoading || (isEditor && !batches.length && loadedKey !== refreshKey)) {
    return (
      <>{queueHeader}<ContentLoading label="Loading queued imports"><div className="flex justify-center py-8"><LoadingSpinner /></div></ContentLoading></>
    );
  }

  if (!isEditor) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Queued imports</CardTitle>
          <CardDescription>
            You don&apos;t have permission to review imports. Only editors and owners can review and
            approve imports.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  return (
    <>
      {queueHeader}
      {checkSummary && <p role="status" className="mb-3 text-sm">{checkSummary}</p>}
      {refreshing && !loadError && batches.length > 0 && (
        <p role="status" className="mb-3 text-sm text-muted-foreground">Updating queued imports…</p>
      )}
      {loadError && (
        <div role="alert" className="nl-notice">
          {batches.length ? 'Couldn’t refresh imports. Showing the last available batches.' : 'Couldn’t load queued imports.'}{' '}
          <Button size="sm" variant="outline" disabled={refreshing} aria-busy={refreshing} onClick={() => void fetchBatches()}>
            {refreshing ? 'Retrying…' : 'Try again'}
          </Button>
        </div>
      )}
      {batches.length === 0 && !loadError ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">No queued imports</CardTitle>
            <CardDescription>
              {onUpload ? (
                <button type="button" className="font-medium text-primary underline underline-offset-2" onClick={onUpload}>Upload a file</button>
              ) : 'Upload a file above'} or wait for automatic imports. New transactions will appear here for review.
            </CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <div className="grid gap-3">
          {batches.map((batch) => (
            <Card key={batch.batch_id} className="nl-import-queue-card gap-3" data-duplicates-only={batch.duplicates?.all_duplicates || undefined}>
              <CardHeader className="pb-2">
                <div className="nl-batch-header flex flex-col sm:flex-row items-start justify-between gap-3">
                  <div className="flex-1 min-w-0 w-full">
                    <CardTitle className="text-base leading-snug break-words">{batch.setup_name}</CardTitle>
                    <CardDescription className="mt-1 break-words [overflow-wrap:anywhere]">
                      {batch.count} transaction{batch.count !== 1 ? 's' : ''} •{' '}
                      {batch.source_type === 'manual'
                        ? 'Manual upload'
                        : batch.source_type === 'email'
                          ? 'Email import'
                          : batch.source_type === 'archived'
                            ? 'Archived bank import'
                            : batch.source_type === 'plaid'
                              ? 'Plaid'
                              : batch.source_type === 'yodlee'
                                ? 'Yodlee'
                                : batch.source_type === 'finicity'
                                  ? 'Finicity'
                                  : batch.source_type === 'mx'
                                    ? 'MX'
                                    : batch.source_type}
                      {batch.source_type === 'manual' && batch.file_name && (
                        <> • <span className="font-medium">{batch.file_name}</span></>
                      )}
                    </CardDescription>
                    <div className="flex items-center gap-2 mt-2 flex-wrap">
                      {batch.target_account_name && (
                        <div className="flex items-center gap-1.5 text-sm">
                          {batch.is_credit_card ? (
                            <CreditCard className="h-4 w-4 text-muted-foreground" />
                          ) : (
                            <Wallet className="h-4 w-4 text-muted-foreground" />
                          )}
                          <span className="font-medium">{batch.target_account_name}</span>
                        </div>
                      )}
                      {batch.is_historical === true && (
                        <Badge variant="outline" className="text-xs text-amber-600 theme-text-warning dark:text-amber-400">
                          <Clock className="h-3 w-3 mr-1" />
                          Historical
                        </Badge>
                      )}
                      {batch.is_historical === 'mixed' && (
                        <Badge variant="outline" className="text-xs text-amber-600 theme-text-warning dark:text-amber-400">
                          <Clock className="h-3 w-3 mr-1" />
                          Mixed (Historical)
                        </Badge>
                      )}
                    </div>
                    <div className="mt-3"><BatchDuplicateStatus summary={batch.duplicates} count={batch.count} /></div>
                  </div>
                  <div className="nl-batch-actions flex flex-wrap items-center gap-2 shrink-0 [&>button]:h-11 sm:[&>button]:h-9">
                    <Button
                      variant="outline"
                      size={batch.duplicates?.all_duplicates ? "sm" : "icon"}
                      className={batch.duplicates?.all_duplicates ? "nl-batch-delete" : "w-11 sm:w-9"}
                      aria-label={`Delete import batch ${batch.file_name || batch.setup_name || ''}`.trim()}
                      onClick={() => {
                        setBatchToDelete(batch);
                        setDeleteDialogOpen(true);
                      }}
                    >
                      <Trash2 className="h-4 w-4" />
                      {batch.duplicates?.all_duplicates && "Delete batch"}
                    </Button>
                    {batch.needs_mapping ? (
                      <Button size="sm" variant="outline" disabled={!batch.budget_id || !!processing} onClick={() => runChecks(batch)}>
                        Map fields
                      </Button>
                    ) : (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button size="icon" variant="outline" className="w-11 sm:w-9"
                            aria-label={batch.checks_complete ? 'Rerun checks' : 'Run checks'}
                            disabled={!batch.budget_id || !!processing} onClick={() => runChecks(batch)}>
                            {batch.checks_complete ? <RotateCw aria-hidden="true" /> : <ListChecks aria-hidden="true" />}
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>{batch.checks_complete ? 'Rerun checks' : 'Run checks'}</TooltipContent>
                      </Tooltip>
                    )}
                    <Button size="sm" variant={batch.duplicates?.all_duplicates ? "ghost" : "default"} onClick={() => handleReviewBatch(batch.batch_id)}>
                      Review
                    </Button>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="pt-0 space-y-1">
                {batch.created_at && (
                  <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
                    <CalendarClock className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      Uploaded {formatUploadedAt(batch.created_at)}
                    </span>
                  </div>
                )}
                <div className="text-sm text-muted-foreground">
                  Transactions: {parseLocalDate(batch.date_range.start)?.toLocaleDateString() ?? '—'} –{' '}
                  {parseLocalDate(batch.date_range.end)?.toLocaleDateString() ?? '—'}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {processing && currentJob && <QueuedImportProcessingDialog open key={currentJob.batchId} progress={0} stage="" batchId={currentJob.batchId}
        restart={currentJob.restart}
        jobLabel={processing.bulk ? `Checking job ${processing.index + 1} of ${processing.jobs.length} · ${currentJob.label}` : undefined}
        onComplete={() => finishJob()}
        onError={processing.bulk ? finishJob : undefined}
        onCancel={() => { setProcessing(null); void fetchBatches(); }}
      />}
      <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete import batch</AlertDialogTitle>
            <AlertDialogDescription>
              {batchToDelete?.duplicates?.all_duplicates && <><strong>All {batchToDelete.count} transactions in this batch are flagged as duplicates.</strong><br /><br /></>}
              {batchToDelete?.source_type === 'manual' ? (
                <>
                  Are you sure you want to delete this manual import batch? This will permanently
                  remove {batchToDelete?.count} transaction{batchToDelete?.count !== 1 ? 's' : ''}{' '}
                  from the queue.
                </>
              ) : (
                <>
                  Are you sure you want to delete this import batch from {batchToDelete?.setup_name}?
                  This will remove {batchToDelete?.count} transaction
                  {batchToDelete?.count !== 1 ? 's' : ''} from the queue.
                  <br /><br />
                  <strong>Important:</strong> These transactions will not be automatically
                  re-imported from{' '}
                  {batchToDelete?.source_type === 'archived'
                    ? 'Archived bank import'
                    : batchToDelete?.source_type === 'email'
                      ? 'Email Import'
                      : batchToDelete?.source_type === 'plaid'
                        ? 'Plaid'
                        : batchToDelete?.source_type === 'yodlee'
                          ? 'Yodlee'
                          : batchToDelete?.source_type === 'finicity'
                            ? 'Finicity'
                            : batchToDelete?.source_type === 'mx'
                              ? 'MX'
                              : 'the integration'}{' '}
                  on future syncs.
                </>
              )}
              <br /><br />
              Transactions already saved in your budget will not be deleted.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={handleDeleteBatch}
              disabled={isDeleting}
            >
              {isDeleting ? 'Deleting...' : 'Delete'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
