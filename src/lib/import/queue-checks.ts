import type { CheckRequest } from './queued-import-processing';

interface CheckJob {
  batchId: string;
  label: string;
  restart: CheckRequest;
}

interface CheckableBatch {
  batch_id: string;
  budget_id?: number;
  needs_mapping?: boolean;
  needs_processing?: boolean;
  setup_name: string;
  file_name?: string | null;
}

export function planQueueChecks(batches: CheckableBatch[], bulk: boolean) {
  const jobs: CheckJob[] = batches.flatMap(batch => batch.budget_id && !batch.needs_mapping ? [{
    batchId: batch.batch_id,
    label: batch.file_name || batch.setup_name,
    restart: { budgetId: batch.budget_id, requestId: batch.needs_processing ? undefined : crypto.randomUUID() },
  }] : []);
  if (!jobs.length) return null;
  return { jobs, index: 0, bulk, failed: [] as string[], skipped: batches.length - jobs.length };
}

export type QueueChecks = NonNullable<ReturnType<typeof planQueueChecks>>;

export function recordJobResult(run: QueueChecks, error?: string): QueueChecks {
  const failed = error ? [...run.failed, `${run.jobs[run.index].label} (${error})`] : run.failed;
  return { ...run, failed, index: run.index + 1 };
}
