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
  checks_complete?: boolean;
  needs_processing?: boolean;
  setup_name: string;
  file_name?: string | null;
}

function canRunChecks(batch: CheckableBatch): batch is CheckableBatch & { budget_id: number } {
  return !!batch.budget_id && !batch.needs_mapping;
}

export function canRunPendingChecks(batch: CheckableBatch) {
  return canRunChecks(batch) && !batch.checks_complete;
}

export function planQueueChecks(batches: CheckableBatch[], bulk: boolean) {
  const jobs: CheckJob[] = [];
  let skipped = 0;
  for (const batch of batches) {
    if (bulk && batch.checks_complete) continue;
    if (!canRunChecks(batch)) {
      skipped++;
      continue;
    }
    const restart: CheckRequest = { budgetId: batch.budget_id };
    if (!batch.needs_processing) {
      restart.requestId = crypto.randomUUID();
      if (bulk) restart.onlyIfUnchecked = true;
    }
    jobs.push({ batchId: batch.batch_id, label: batch.file_name || batch.setup_name, restart });
  }
  if (!jobs.length) return null;
  return { jobs, index: 0, bulk, failed: [] as string[], skipped };
}

export type QueueChecks = NonNullable<ReturnType<typeof planQueueChecks>>;

export function recordJobResult(run: QueueChecks, error?: string): QueueChecks {
  const failed = error ? [...run.failed, `${run.jobs[run.index].label} (${error})`] : run.failed;
  return { ...run, failed, index: run.index + 1 };
}
