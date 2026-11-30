import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { drainAnalyticsBatches } from '../src/workouts/analytics/analytics-drain';

// PLAT-04: a tick works through the backfill instead of one batch per tick.
describe('drainAnalyticsBatches', () => {
  it('runs batches back to back until there is no work', async () => {
    const results = [{ processed: 2 }, { processed: 1 }, { snapshots: 0 }, null];
    let calls = 0;
    const outcome = await drainAnalyticsBatches(async () => results[calls++]);
    assert.deepEqual(outcome, { batches: 3, stoppedBy: 'idle' });
    assert.equal(calls, 4);
  });

  it('stops at a failed batch, so retries stay a tick apart', async () => {
    let calls = 0;
    const outcome = await drainAnalyticsBatches(async () => {
      calls++;
      return calls === 2 ? { jobId: 'j', failed: true } : { processed: 2 };
    });
    assert.deepEqual(outcome, { batches: 2, stoppedBy: 'failure' });
    assert.equal(calls, 2);
  });

  it('stops once the budget has passed, without starting another batch', async () => {
    let clock = 0;
    let calls = 0;
    const outcome = await drainAnalyticsBatches(
      async () => {
        calls++;
        clock += 1_500;
        return { processed: 2 };
      },
      4_000,
      () => clock,
    );
    assert.deepEqual(outcome, { batches: 3, stoppedBy: 'budget' });
    assert.equal(calls, 3);
  });

  it('does nothing when there is no work', async () => {
    const outcome = await drainAnalyticsBatches(async () => null);
    assert.deepEqual(outcome, { batches: 0, stoppedBy: 'idle' });
  });
});
