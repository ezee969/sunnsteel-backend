/**
 * PLAT-04: how much of the analytics backfill one tick works through.
 *
 * Each tick used to run a single batch -- at most two workouts of one account
 * -- every five seconds, so a new account waited two ticks before progress
 * answered, and every account waited behind the others: in the load test 800
 * new members left progress answering 503 for the whole 21-minute run. A tick
 * now runs batches back to back, each in its own transaction as before, until
 * there is no work, a batch fails, or `budgetMs` has passed.
 *
 * Stopping on a failure keeps a failing job's three attempts a tick apart, as
 * they always were, instead of spending them within milliseconds. The budget
 * stays under the tick interval so one tick never runs into the next.
 */
export const ANALYTICS_TICK_BUDGET_MS = 4_000;

export interface DrainOutcome {
  batches: number;
  stoppedBy: 'idle' | 'failure' | 'budget';
}

export async function drainAnalyticsBatches(
  runBatch: () => Promise<unknown>,
  budgetMs = ANALYTICS_TICK_BUDGET_MS,
  now: () => number = Date.now,
): Promise<DrainOutcome> {
  const started = now();
  let batches = 0;
  while (now() - started < budgetMs) {
    const result = await runBatch();
    if (!result) return { batches, stoppedBy: 'idle' };
    batches++;
    if ((result as { failed?: boolean }).failed) {
      return { batches, stoppedBy: 'failure' };
    }
  }
  return { batches, stoppedBy: 'budget' };
}
