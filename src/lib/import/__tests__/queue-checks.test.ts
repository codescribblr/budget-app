import { describe, expect, it } from 'vitest';
import { planQueueChecks, recordJobResult } from '../queue-checks';

const batch = { batch_id: 'checking', budget_id: 3, setup_name: 'Checking', needs_processing: true };

describe('planning and running queue checks', () => {
  it('resumes pending jobs, reruns completed jobs and skips jobs that cannot run', () => {
    const run = planQueueChecks([
      batch,
      { ...batch, batch_id: 'card', needs_processing: false },
      { ...batch, batch_id: 'csv', needs_mapping: true },
      { ...batch, batch_id: 'legacy', budget_id: undefined },
    ], true)!;
    expect(run.skipped).toBe(2);
    expect(run.jobs.map(job => job.batchId)).toEqual(['checking', 'card']);
    expect(run.jobs[0].restart).toEqual({ budgetId: 3, requestId: undefined });
    expect(run.jobs[1].restart.requestId).toEqual(expect.any(String));
    const next = recordJobResult(run, 'Check failed');
    expect(next.jobs[next.index].batchId).toBe('card');
    const done = recordJobResult(next);
    expect(done.index).toBe(done.jobs.length);
    expect(done.failed).toEqual(['Checking (Check failed)']);
  });

  it('does not start an empty or unmapped queue', () => {
    expect(planQueueChecks([], true)).toBeNull();
    expect(planQueueChecks([{ ...batch, needs_mapping: true }], true)).toBeNull();
  });
});
