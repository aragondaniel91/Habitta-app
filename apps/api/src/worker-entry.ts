import { app } from './security-entry';
import { consumeIntegrationQueue } from './integrations/worker';
import type {
  IntegrationBindings,
  IntegrationQueueMessage,
  WorkerQueueMessage,
} from './integrations/types';
import { consumeNotificationQueue } from './notifications/worker';
import type { NotificationQueueMessage } from './notifications/types';
import { runScheduledJobs } from './scheduled-jobs';

const isIntegrationQueue = (queue: string) => queue.includes('integrations');

export default {
  fetch: app.fetch,
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(runScheduledJobs(env));
  },
  async queue(batch, env) {
    if (isIntegrationQueue(batch.queue)) {
      await consumeIntegrationQueue(batch as MessageBatch<IntegrationQueueMessage>, env);
      return;
    }
    await consumeNotificationQueue(batch as MessageBatch<NotificationQueueMessage>, env);
  },
} satisfies ExportedHandler<IntegrationBindings, WorkerQueueMessage>;
