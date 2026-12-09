import { describe, expect, it } from 'vitest';
import { canRunPendingChecks, planQueueChecks, recordJobResult } from '../queue-checks';

const batch = { batch_id: 'checking', budget_id: 3, setup_name: 'Checking', needs_processing: true };

describe('planning and running queue checks', () => {
  it('runs only eligible unchecked jobs, including older jobs without checkpoints', () => {
    const run = planQueueChecks([
      batch,
      { ...batch, batch_id: 'finished', checks_complete: true, needs_processing: false },
      { ...batch, batch_id: 'card', needs_processing: false },
      { ...batch, batch_id: 'csv', needs_mapping: true },
      { ...batch, batch_id: 'legacy', budget_id: undefined },
    ], true)!;
    expect(run.skipped).toBe(2);
    expect(run.jobs.map(job => job.batchId)).toEqual(['checking', 'card']);
    expect(run.jobs[0].restart).toEqual({ budgetId: 3, requestId: undefined });
    expect(run.jobs[1].restart.requestId).toEqual(expect.any(String));
    expect(run.jobs[1].restart.onlyIfUnchecked).toBe(true);
    const next = recordJobResult(run, 'Check failed');
    expect(next.jobs[next.index].batchId).toBe('card');
    const done = recordJobResult(next);
    expect(done.index).toBe(done.jobs.length);
    expect(done.failed).toEqual(['Checking (Check failed)']);
  });

  it('hides the bulk action for a completed queue and preserves explicit reruns', () => {
    const completed = { ...batch, checks_complete: true, needs_processing: false };
    expect(canRunPendingChecks(completed)).toBe(false);
    expect(canRunPendingChecks(batch)).toBe(true);
    expect(canRunPendingChecks({ ...batch, needs_mapping: true })).toBe(false);
    expect(planQueueChecks([completed], true)).toBeNull();
    expect(planQueueChecks([completed], false)?.jobs[0].restart).toEqual({
      budgetId: batch.budget_id, requestId: expect.any(String),
    });
  });

  it('does not start an empty or unmapped queue', () => {
    expect(planQueueChecks([], true)).toBeNull();
    expect(planQueueChecks([{ ...batch, needs_mapping: true }], true)).toBeNull();
  });
});
