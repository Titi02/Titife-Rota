/**
 * Background Worker Entrypoint — Rota Notification & Outbox Sweeper
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md Section 6.1 (Queues), Section 6.2 (Job policy), Section 6.7 (Maintenance)
 * - PRD AR-04, AR-14, NFR-032
 *
 * Invariants:
 * 1. Dedicated BullMQ Connection: Uses unshared Redis client with maxRetriesPerRequest: null.
 * 2. Concurrency: QUEUE_CONCURRENCY[QUEUE_NAMES.NOTIFICATIONS] (10 concurrent jobs).
 * 3. Graceful Shutdown: Listens to SIGTERM/SIGINT, closes BullMQ worker, drains active jobs,
 *    and closes Redis and Prisma database pools cleanly.
 * 4. Transactional Outbox Sweeper: Periodically sweeps stuck and due notification intents across both shards.
 */

import path from 'node:path';
import { Worker, Job } from 'bullmq';
import {
  QUEUE_NAMES,
  QUEUE_CONCURRENCY,
  NotificationJobPayload,
  PushReceiptJobPayload,
  EmailJobPayload,
} from './infra/bullmq/bullmq.types.js';
import { EmailDispatcher, defaultEmailDispatcher } from './modules/auth/email.service.js';
import {
  createRedisWorkerClient,
  closeRedisClients,
  closeWorkerRedisClients,
  checkRedisEvictionPolicy,
  isRedisUrlTlsEnabled,
  resolveRedisUrl,
} from './infra/redis/redis.client.js';
import {
  NotificationWorker,
  NotificationWorkerOutcome,
} from './modules/notifications/notification.worker.js';
import {
  PushReceiptWorker,
} from './modules/notifications/receipt.worker.js';
import {
  NotificationOutboxRecoveryService,
  MultiShardRecoverySummary,
} from './modules/notifications/outbox.recovery.js';
import {
  WebhookWorker,
  WEBHOOK_WAKEUP_CHANNEL,
} from './modules/billing/webhook.worker.js';
import {
  PaymentSweeper,
} from './modules/billing/payment.sweeper.js';
import {
  BillingLifecycleSweeper,
} from './modules/billing/billing.lifecycle.sweeper.js';
import { loadEnv, resolveAndLoadEnv } from './config/env.js';
import {
  getDirectoryClient,
  getShard0Client,
  getShard1Client,
} from './db/client.js';

export interface WorkerRunnerOptions {
  outboxSweepIntervalMs?: number;
  initialSweepDelayMs?: number;
  enableOutboxSweep?: boolean;
  notificationWorker?: NotificationWorker;
  outboxRecoveryService?: NotificationOutboxRecoveryService;
  enableReceiptWorker?: boolean;
  receiptWorker?: PushReceiptWorker;
  receiptSweepIntervalMs?: number;
  enableReceiptSweep?: boolean;
  enableEmailWorker?: boolean;
  emailDispatcher?: EmailDispatcher;
  enableWebhookWorker?: boolean;
  webhookWorker?: WebhookWorker;
  webhookWorkerPollIntervalMs?: number;
  webhookWorkerMaxIdlePollIntervalMs?: number;
  webhookWorkerLeaseDurationSeconds?: number;
  enablePaymentSweeper?: boolean;
  paymentSweeper?: PaymentSweeper;
  paymentSweeperTier1IntervalMs?: number;
  paymentSweeperTier2IntervalMs?: number;
  enableBillingLifecycleSweeper?: boolean;
  billingLifecycleSweeper?: BillingLifecycleSweeper;
  billingLifecycleIntervalMs?: number;
  /**
   * When true (default for standalone / embedded runtime), prevents duplicate worker
   * runtimes from starting concurrently in the same Node process.
   */
  singleton?: boolean;
  /**
   * When false (embedded mode inside Express server), `stop()` drains only worker-owned
   * BullMQ workers, timers, and dedicated worker Redis clients, leaving shared Redis
   * producer and Prisma pools for LifecycleManager to close after HTTP drain.
   */
  manageSharedConnections?: boolean;
}

export interface WorkerRuntime {
  worker: Worker<NotificationJobPayload, NotificationWorkerOutcome>;
  receiptBullWorker: Worker<PushReceiptJobPayload, any> | null;
  emailBullWorker: Worker<EmailJobPayload, { template: string; status: 'sent' }> | null;
  webhookWorker: WebhookWorker | null;
  paymentSweeper: PaymentSweeper | null;
  billingLifecycleSweeper: BillingLifecycleSweeper | null;
  stop: (signal?: string) => Promise<void>;
  runOutboxSweep: () => Promise<MultiShardRecoverySummary | null>;
  runReceiptSweep: () => Promise<any>;
}

export function createNotificationJobProcessor(
  processor: NotificationWorker = new NotificationWorker()
) {
  return async (job: Job<NotificationJobPayload>): Promise<NotificationWorkerOutcome> => {
    const logId = job.data?.notificationLogId ?? 'unknown';
    console.log(`[WORKER] Received notification job ${job.id} (logId: ${logId})`);

    const outcome = await processor.processNotification(job.data);

    if (outcome.status === 'FAILED') {
      console.warn(`[WORKER] Job ${job.id} (logId: ${logId}) marked FAILED: ${outcome.reason ?? 'unknown'}`);
    } else if (outcome.status === 'SENT') {
      console.log(`[WORKER] Job ${job.id} (logId: ${logId}) SENT successfully`);
    } else {
      console.log(`[WORKER] Job ${job.id} (logId: ${logId}) completed with status: ${outcome.status}`);
    }

    return outcome;
  };
}

let activeWorkerRuntime: WorkerRuntime | null = null;
let activeWorkerStartPromise: Promise<WorkerRuntime> | null = null;

export function getActiveWorkerRuntime(): WorkerRuntime | null {
  return activeWorkerRuntime;
}

export function _resetActiveWorkerForTesting(): void {
  activeWorkerRuntime = null;
  activeWorkerStartPromise = null;
}

export function isDirectWorkerEntrypoint(argv1: string | undefined = process.argv[1]): boolean {
  if (!argv1 || typeof argv1 !== 'string') {
    return false;
  }
  const base = path.basename(argv1);
  return /^worker\.(ts|js|cjs|mjs)$/i.test(base);
}

export async function startWorker(options?: WorkerRunnerOptions): Promise<WorkerRuntime> {
  const enforceSingleton = options?.singleton === true;
  if (enforceSingleton) {
    if (activeWorkerRuntime) {
      console.warn('[WORKER] Duplicate worker start suppressed; returning existing active worker runtime.');
      return activeWorkerRuntime;
    }
    if (activeWorkerStartPromise) {
      console.warn('[WORKER] Concurrent duplicate worker start suppressed; awaiting in-flight initialization.');
      return activeWorkerStartPromise;
    }
  }

  const initPromise = startWorkerInternal(options, enforceSingleton);
  if (enforceSingleton) {
    activeWorkerStartPromise = initPromise;
  }

  try {
    const runtime = await initPromise;
    if (enforceSingleton) {
      activeWorkerRuntime = runtime;
    }
    return runtime;
  } finally {
    if (enforceSingleton && activeWorkerStartPromise === initPromise) {
      activeWorkerStartPromise = null;
    }
  }
}

async function startWorkerInternal(
  options: WorkerRunnerOptions | undefined,
  isSingleton: boolean
): Promise<WorkerRuntime> {
  resolveAndLoadEnv();
  const env = loadEnv();
  void env;

  const redisUrl = resolveRedisUrl();
  if (!redisUrl) {
    throw new Error('REDIS_URL is required to start the background worker process.');
  }

  const manageSharedConnections = options?.manageSharedConnections ?? true;
  const notificationWorker = options?.notificationWorker ?? new NotificationWorker();
  const outboxRecovery = options?.outboxRecoveryService ?? new NotificationOutboxRecoveryService();

  const redisConnection = createRedisWorkerClient();

  // Fail-open Redis Cloud eviction policy advisory check (BullMQ requires `noeviction`)
  void checkRedisEvictionPolicy(redisConnection)
    .then((result) => {
      if (result.isNoEviction === false) {
        console.warn(
          `[REDIS_POLICY_WARN] Redis maxmemory-policy is '${result.policy}'. BullMQ requires 'noeviction' to prevent silent queue/lock loss under memory pressure.`
        );
      }
    })
    .catch(() => {});

  const concurrency = QUEUE_CONCURRENCY[QUEUE_NAMES.NOTIFICATIONS] ?? 10;
  const processJob = createNotificationJobProcessor(notificationWorker);

  const worker = new Worker<NotificationJobPayload, NotificationWorkerOutcome>(
    QUEUE_NAMES.NOTIFICATIONS,
    processJob,
    {
      connection: redisConnection,
      prefix: 'rota',
      concurrency,
    }
  );

  worker.on('ready', () => {
    console.log(`[WORKER] BullMQ worker attached to queue '${QUEUE_NAMES.NOTIFICATIONS}' (concurrency: ${concurrency}).`);
  });

  worker.on('failed', (job, err) => {
    console.error(`[WORKER] Job ${job?.id} failed with error: ${err.message}`);
  });

  worker.on('error', (err) => {
    console.error(`[WORKER] Worker connection error: ${err.message}`);
  });

  // Push Receipt Worker attachment (PRD Section 6.1)
  const enableReceiptWorker = options?.enableReceiptWorker ?? true;
  const receiptWorkerInstance = options?.receiptWorker ?? new PushReceiptWorker();
  let receiptBullWorker: Worker<PushReceiptJobPayload, any> | null = null;

  if (enableReceiptWorker) {
    const receiptConcurrency = QUEUE_CONCURRENCY[QUEUE_NAMES.PUSH_RECEIPTS] ?? 5;
    receiptBullWorker = new Worker<PushReceiptJobPayload, any>(
      QUEUE_NAMES.PUSH_RECEIPTS,
      async (job) => {
        return receiptWorkerInstance.processReceiptsJob(job.data);
      },
      {
        connection: redisConnection,
        prefix: 'rota',
        concurrency: receiptConcurrency,
      }
    );

    receiptBullWorker.on('ready', () => {
      console.log(
        `[WORKER] BullMQ worker attached to queue '${QUEUE_NAMES.PUSH_RECEIPTS}' (concurrency: ${receiptConcurrency}).`
      );
    });

    receiptBullWorker.on('failed', (job, err) => {
      console.error(`[WORKER] Receipt job ${job?.id} failed with error: ${err.message}`);
    });
  }

  // Durable Email Worker attachment (PRD Section 6.1 — QUEUE_NAMES.EMAILS)
  // Automatically disabled on non-TLS `redis://` connections so OTP verification emails
  // dispatch directly via HTTPS (Gmail API) without crossing unencrypted Redis or leaving jobs stranded.
  const redisTlsEnabled = isRedisUrlTlsEnabled(redisUrl);
  const enableEmailWorker = options?.enableEmailWorker ?? redisTlsEnabled;
  const emailDispatcherInstance = options?.emailDispatcher ?? defaultEmailDispatcher;
  let emailBullWorker: Worker<EmailJobPayload, { template: string; status: 'sent' }> | null = null;

  if (!enableEmailWorker && options?.enableEmailWorker === undefined && !redisTlsEnabled) {
    console.log(
      "[WORKER] Skipping BullMQ 'emails' worker because REDIS_URL uses non-TLS (redis://); registration verification emails will dispatch directly over HTTPS."
    );
  }

  if (enableEmailWorker) {
    const emailConcurrency = QUEUE_CONCURRENCY[QUEUE_NAMES.EMAILS] ?? 5;
    emailBullWorker = new Worker<EmailJobPayload, { template: string; status: 'sent' }>(
      QUEUE_NAMES.EMAILS,
      async (job) => {
        const { template, data } = job.data;
        if (template === 'VERIFICATION') {
          await emailDispatcherInstance.sendVerificationEmail(data as any);
        } else if (template === 'PASSWORD_RESET') {
          await emailDispatcherInstance.sendPasswordResetEmail(data as any);
        } else if (template === 'GOOGLE_NOTICE') {
          await emailDispatcherInstance.sendGoogleAccountNotice(data as any);
        } else if (template === 'INVITE') {
          await emailDispatcherInstance.sendTeamInviteEmail(data as any);
        } else {
          throw new Error(`Unsupported email template: ${String(template)}`);
        }
        return { template, status: 'sent' };
      },
      {
        connection: redisConnection,
        prefix: 'rota',
        concurrency: emailConcurrency,
      }
    );

    emailBullWorker.on('ready', () => {
      console.log(
        `[WORKER] BullMQ worker attached to queue '${QUEUE_NAMES.EMAILS}' (concurrency: ${emailConcurrency}).`
      );
    });

    emailBullWorker.on('failed', (job, err) => {
      // Never log job.data (contains OTP / invite token); log job ID & sanitized message only.
      console.error(`[WORKER] Email job ${job?.id} (${job?.data?.template ?? 'unknown'}) failed: ${err.message}`);
    });
  }

  let receiptSweepTimer: NodeJS.Timeout | null = null;
  let receiptInitialTimeout: NodeJS.Timeout | null = null;
  let isReceiptSweeping = false;

  const runReceiptSweep = async () => {
    if (isReceiptSweeping) {
      return null;
    }
    isReceiptSweeping = true;
    try {
      const outcome = await receiptWorkerInstance.processReceiptsJob();
      if (
        outcome.processedCount > 0 ||
        outcome.confirmedOkCount > 0 ||
        outcome.invalidatedTokensCount > 0 ||
        outcome.retriedCount > 0 ||
        outcome.expiredCount > 0 ||
        outcome.cleanedCount > 0 ||
        outcome.errors.length > 0
      ) {
        console.log(
          `[RECEIPT_SWEEP] processed=${outcome.processedCount} ok=${outcome.confirmedOkCount} invalidated=${outcome.invalidatedTokensCount} retried=${outcome.retriedCount} expired=${outcome.expiredCount} cleaned=${outcome.cleanedCount} errors=${outcome.errors.length}`
        );
      }
      return outcome;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`[RECEIPT_SWEEP] Error during push receipt sweep: ${msg}`);
      return null;
    } finally {
      isReceiptSweeping = false;
    }
  };

  const enableReceiptSweep = options?.enableReceiptSweep ?? enableReceiptWorker;
  if (enableReceiptSweep) {
    const receiptSweepIntervalMs = options?.receiptSweepIntervalMs ?? 60_000;
    const initialDelayMs = options?.initialSweepDelayMs ?? 3_000;

    receiptInitialTimeout = setTimeout(() => {
      void runReceiptSweep();
      receiptSweepTimer = setInterval(() => {
        void runReceiptSweep();
      }, receiptSweepIntervalMs);
      if (typeof receiptSweepTimer.unref === 'function') {
        receiptSweepTimer.unref();
      }
    }, initialDelayMs);

    if (typeof receiptInitialTimeout.unref === 'function') {
      receiptInitialTimeout.unref();
    }
  }

  // Outbox recovery coordination
  let recoveryTimer: NodeJS.Timeout | null = null;
  let recoveryInitialTimeout: NodeJS.Timeout | null = null;
  let isSweeping = false;

  const runOutboxSweep = async (): Promise<MultiShardRecoverySummary | null> => {
    if (isSweeping) {
      return null;
    }
    isSweeping = true;
    try {
      const summary = await outboxRecovery.recoverAllShards();
      if (summary.totalScanned > 0 || summary.totalEnqueued > 0) {
        console.log(
          `[OUTBOX_RECOVERY] Scanned ${summary.totalScanned} candidates across shards, enqueued ${summary.totalEnqueued}, skipped ${summary.totalSkipped}.`
        );
      }
      return summary;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`[OUTBOX_RECOVERY] Error during multi-shard outbox recovery sweep: ${msg}`);
      return null;
    } finally {
      isSweeping = false;
    }
  };

  const enableSweep = options?.enableOutboxSweep ?? true;
  if (enableSweep) {
    const sweepIntervalMs = options?.outboxSweepIntervalMs ?? 60_000;
    const initialDelayMs = options?.initialSweepDelayMs ?? 3_000;

    recoveryInitialTimeout = setTimeout(() => {
      void runOutboxSweep();
      recoveryTimer = setInterval(() => {
        void runOutboxSweep();
      }, sweepIntervalMs);
      if (typeof recoveryTimer.unref === 'function') {
        recoveryTimer.unref();
      }
    }, initialDelayMs);

    if (typeof recoveryInitialTimeout.unref === 'function') {
      recoveryInitialTimeout.unref();
    }
  }

  // Webhook worker coordination (adaptive idle backoff + Redis pub/sub instant wakeup)
  const enableWebhookWorker = options?.enableWebhookWorker ?? true;
  let webhookWorkerInstance: WebhookWorker | null = null;
  let webhookWakeupSub: ReturnType<typeof createRedisWorkerClient> | null = null;
  if (enableWebhookWorker) {
    webhookWorkerInstance =
      options?.webhookWorker ??
      new WebhookWorker({
        pollIntervalMs: options?.webhookWorkerPollIntervalMs,
        maxIdlePollIntervalMs: options?.webhookWorkerMaxIdlePollIntervalMs,
        leaseDurationSeconds: options?.webhookWorkerLeaseDurationSeconds,
      });
    webhookWorkerInstance.start();
    try {
      webhookWakeupSub = createRedisWorkerClient();
      webhookWakeupSub.on('message', (channel) => {
        if (channel === WEBHOOK_WAKEUP_CHANNEL) {
          webhookWorkerInstance?.wakeUp();
        }
      });
      void webhookWakeupSub.subscribe(WEBHOOK_WAKEUP_CHANNEL).catch(() => {});
    } catch {
      webhookWakeupSub = null;
    }
    console.log(
      `[WORKER] WebhookWorker initialized and polling Directory WebhookEvent queue (pollInterval: ${webhookWorkerInstance.pollIntervalMs}ms, maxIdle: ${webhookWorkerInstance.maxIdlePollIntervalMs}ms, lease: ${webhookWorkerInstance.leaseDurationSeconds}s).`
    );
  }

  // Payment sweeper coordination
  const enablePaymentSweeper = options?.enablePaymentSweeper ?? true;
  let paymentSweeperInstance: PaymentSweeper | null = null;
  if (enablePaymentSweeper) {
    paymentSweeperInstance =
      options?.paymentSweeper ??
      new PaymentSweeper({
        tier1IntervalMs: options?.paymentSweeperTier1IntervalMs,
        tier2IntervalMs: options?.paymentSweeperTier2IntervalMs,
      });
    paymentSweeperInstance.start();
  }

  // Billing lifecycle sweeper coordination (INT-2B: renewal/grace/restriction/cancellation)
  const enableBillingLifecycleSweeper = options?.enableBillingLifecycleSweeper ?? true;
  let billingLifecycleSweeperInstance: BillingLifecycleSweeper | null = null;
  if (enableBillingLifecycleSweeper) {
    billingLifecycleSweeperInstance =
      options?.billingLifecycleSweeper ??
      new BillingLifecycleSweeper({
        intervalMs: options?.billingLifecycleIntervalMs,
      });
    billingLifecycleSweeperInstance.start();
    console.log('[WORKER] BillingLifecycleSweeper initialized.');
  }

  let isStopping = false;
  const stop = async (signal = 'MANUAL'): Promise<void> => {
    if (isStopping) return;
    isStopping = true;
    console.log(`[WORKER] Initiating graceful worker shutdown (signal: ${signal})...`);

    if (receiptInitialTimeout) {
      clearTimeout(receiptInitialTimeout);
      receiptInitialTimeout = null;
    }
    if (receiptSweepTimer) {
      clearInterval(receiptSweepTimer);
      receiptSweepTimer = null;
    }
    if (recoveryInitialTimeout) {
      clearTimeout(recoveryInitialTimeout);
      recoveryInitialTimeout = null;
    }
    if (recoveryTimer) {
      clearInterval(recoveryTimer);
      recoveryTimer = null;
    }

    if (billingLifecycleSweeperInstance) {
      try {
        billingLifecycleSweeperInstance.stop();
        console.log('[WORKER] BillingLifecycleSweeper stopped.');
      } catch (err) {
        console.warn('[WORKER] Error stopping BillingLifecycleSweeper:', err);
      }
    }

    if (paymentSweeperInstance) {
      try {
        await paymentSweeperInstance.stop();
        console.log('[WORKER] PaymentSweeper stopped.');
      } catch (err) {
        console.warn('[WORKER] Error stopping PaymentSweeper:', err);
      }
    }

    if (webhookWakeupSub) {
      try {
        await webhookWakeupSub.unsubscribe(WEBHOOK_WAKEUP_CHANNEL).catch(() => {});
      } catch {
        // ignore cleanup error
      }
      webhookWakeupSub = null;
    }

    if (webhookWorkerInstance) {
      try {
        await webhookWorkerInstance.stop();
        console.log('[WORKER] WebhookWorker stopped.');
      } catch (err) {
        console.warn('[WORKER] Error stopping WebhookWorker:', err);
      }
    }

    if (emailBullWorker) {
      try {
        await emailBullWorker.close();
        console.log('[WORKER] Email BullMQ worker stopped and drained.');
      } catch (err) {
        console.warn('[WORKER] Error stopping Email BullMQ worker:', err);
      }
    }

    if (receiptBullWorker) {
      try {
        await receiptBullWorker.close();
        console.log('[WORKER] PushReceipt BullMQ worker stopped and drained.');
      } catch (err) {
        console.warn('[WORKER] Error stopping PushReceipt BullMQ worker:', err);
      }
    }

    try {
      await worker.close();
      console.log('[WORKER] BullMQ worker stopped and drained.');
    } catch (err) {
      console.warn('[WORKER] Error stopping BullMQ worker:', err);
    }

    try {
      if (manageSharedConnections) {
        await closeRedisClients();
        console.log('[WORKER] Redis connections closed.');
      } else {
        await closeWorkerRedisClients();
        console.log('[WORKER] Dedicated worker Redis connections closed.');
      }
    } catch (err) {
      console.warn('[WORKER] Error closing Redis connections:', err);
    }

    if (manageSharedConnections) {
      try {
        await Promise.allSettled([
          getDirectoryClient()?.$disconnect(),
          getShard0Client()?.$disconnect(),
          getShard1Client()?.$disconnect(),
        ]);
        console.log('[WORKER] PostgreSQL database connections disconnected.');
      } catch (err) {
        console.warn('[WORKER] Error disconnecting database clients:', err);
      }
    }

    if (isSingleton && activeWorkerRuntime?.stop === stop) {
      activeWorkerRuntime = null;
    }

    console.log('[WORKER] Graceful shutdown complete.');
  };

  return {
    worker,
    receiptBullWorker,
    emailBullWorker,
    webhookWorker: webhookWorkerInstance,
    paymentSweeper: paymentSweeperInstance,
    billingLifecycleSweeper: billingLifecycleSweeperInstance,
    stop,
    runOutboxSweep,
    runReceiptSweep,
  };
}

// Standalone execution — ONLY runs when worker.ts/worker.js is invoked directly,
// never when imported by server.ts for WORKER_EMBEDDED_MODE.
if (process.env.NODE_ENV !== 'test' && isDirectWorkerEntrypoint()) {
  startWorker({ singleton: true, manageSharedConnections: true })
    .then((runtime) => {
      console.log('[INFO] Background worker runtime initialized and listening for jobs.');

      const handleSignal = (signal: string) => {
        runtime
          .stop(signal)
          .then(() => process.exit(0))
          .catch((err) => {
            console.error('[FATAL] Error during worker shutdown:', err);
            process.exit(1);
          });
      };

      process.once('SIGTERM', () => handleSignal('SIGTERM'));
      process.once('SIGINT', () => handleSignal('SIGINT'));
    })
    .catch((err) => {
      console.error(`[FATAL] Failed to initialize background worker: ${(err as Error).message}`);
      process.exit(1);
    });
}
