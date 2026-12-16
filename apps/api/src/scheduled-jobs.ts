// The Cron Trigger's independent jobs. Each one runs to completion whatever happens to the others:
// with Promise.all, the first failure (an announcements RPC, say) settled the promise handed to
// waitUntil and the runtime cut the remaining work short, so a requested data export was never
// claimed and stayed "En cola" indefinitely.
import { enqueuePendingIntegrationEvents } from './integrations/worker';
import type { IntegrationBindings } from './integrations/types';
import { runScheduled } from './notifications/worker';
import { runPaymentProofRetentionCleanup } from './payment-proof-retention';
import { runDataExports } from './data-export/worker';

type Job = readonly [name: string, run: (env: IntegrationBindings) => Promise<unknown>];

export const SCHEDULED_JOBS: readonly Job[] = [
  ['notifications', runScheduled],
  ['integrations', enqueuePendingIntegrationEvents],
  ['payment_proof_retention', runPaymentProofRetentionCleanup],
  ['data_exports', runDataExports],
];

export async function runScheduledJobs(
  env: IntegrationBindings,
  jobs: readonly Job[] = SCHEDULED_JOBS,
) {
  const results = await Promise.allSettled(jobs.map(([, run]) => run(env)));
  results.forEach((result, index) => {
    if (result.status === 'rejected')
      console.error('scheduled_job_failed', {
        job: jobs[index]![0],
        error:
          result.reason instanceof Error ? result.reason.message.slice(0, 120) : 'unknown_error',
      });
  });
  return results;
}
