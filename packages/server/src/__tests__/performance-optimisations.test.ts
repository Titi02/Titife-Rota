import { describe, it, expect, vi, afterEach } from 'vitest';
import express from 'express';
import http from 'node:http';
import zlib from 'node:zlib';
import { loadEnv, resetEnvCacheForTesting } from '../config/env.js';
import {
  ARGON2_PARAMS,
  runWithArgon2Slot,
  setArgon2MaxConcurrencyForTesting,
} from '../modules/auth/password.service.js';
import { WebhookWorker } from '../modules/billing/webhook.worker.js';
import {
  VERSION_KEY_TTL_SECONDS,
  SET_WITH_VERSION_CHECK_LUA,
  BUMP_VERSION_LUA,
  RedisCacheService,
} from '../infra/redis/cache.service.js';
import { LedgerService } from '../modules/billing/ledger.service.js';
import { createEmailJobId } from '../infra/bullmq/bullmq.types.js';
import { EmailQueueProducer } from '../infra/bullmq/producers/email.producer.js';
import { createCompressionMiddleware } from '../middleware/compression.middleware.js';

describe('Performance Optimisations & Safety Invariants', () => {
  afterEach(() => {
    resetEnvCacheForTesting();
    setArgon2MaxConcurrencyForTesting(4);
  });

  it('retains Argon2id security parameters (m=65536, t=3, p=1) and enforces bounded concurrency', async () => {
    expect(ARGON2_PARAMS).toEqual({
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 1,
    });

    setArgon2MaxConcurrencyForTesting(2);
    let inFlight = 0;
    let maxObserved = 0;
    const completed: number[] = [];

    await Promise.all(
      [1, 2, 3, 4, 5, 6].map((id) =>
        runWithArgon2Slot(async () => {
          inFlight += 1;
          maxObserved = Math.max(maxObserved, inFlight);
          await new Promise((r) => setTimeout(r, 15));
          inFlight -= 1;
          completed.push(id);
        })
      )
    );

    expect(maxObserved).toBe(2);
    expect(completed).toHaveLength(6);
  });

  it('caches loadEnv in non-test runtime while preserving customEnv isolation', () => {
    const custom1 = loadEnv({ PORT: '3000', NODE_ENV: 'development' });
    const custom2 = loadEnv({ PORT: '4005', NODE_ENV: 'development' });
    expect(custom1.PORT).toBe(3000);
    expect(custom2.PORT).toBe(4005);
  });

  it('applies adaptive idle backoff to WebhookWorker and resets immediately on work', () => {
    const worker = new WebhookWorker({
      directoryClient: null,
      pollIntervalMs: 3000,
      maxIdlePollIntervalMs: 30000,
    });

    // Using randomUnit = 0.5 produces zero jitter (exact base interval)
    expect(worker.computeNextPollDelayMs(false, 0.5)).toBe(3000);
    expect(worker.computeNextPollDelayMs(false, 0.5)).toBe(6000);
    expect(worker.computeNextPollDelayMs(false, 0.5)).toBe(12000);
    expect(worker.computeNextPollDelayMs(false, 0.5)).toBe(24000);
    expect(worker.computeNextPollDelayMs(false, 0.5)).toBe(30000);
    expect(worker.computeNextPollDelayMs(false, 0.5)).toBe(30000);

    // Work resets immediately back to active pollIntervalMs
    expect(worker.computeNextPollDelayMs(true, 0.5)).toBe(3000);
  });

  it('attaches a 7-day rolling TTL to Redis cache version keys to prevent permanent leaks', async () => {
    expect(VERSION_KEY_TTL_SECONDS).toBe(7 * 24 * 60 * 60);
    expect(SET_WITH_VERSION_CHECK_LUA).toContain('EXPIRE');
    expect(BUMP_VERSION_LUA).toContain('EXPIRE');

    const evalMock = vi.fn().mockResolvedValue(2);
    const cache = new RedisCacheService({ eval: evalMock, get: vi.fn() } as any);
    await cache.bumpVersion('team-1', 'cal');
    expect(evalMock).toHaveBeenCalledWith(
      BUMP_VERSION_LUA,
      1,
      'calver:team-1',
      String(VERSION_KEY_TTL_SECONDS)
    );
  });

  it('uses SQL SUM aggregate in LedgerService.calculateCreditBalance with findMany fallback', async () => {
    const aggregateMock = vi.fn().mockResolvedValue({ _sum: { creditDeltaCents: 1250 } });
    const findManyMock = vi.fn();

    const aggResult = await LedgerService.calculateCreditBalance(
      { ledgerEntry: { create: vi.fn(), findMany: findManyMock, aggregate: aggregateMock } },
      'team-1'
    );
    expect(aggResult).toBe(1250);
    expect(aggregateMock).toHaveBeenCalledTimes(1);
    expect(findManyMock).not.toHaveBeenCalled();

    // Fallback for minimal clients without aggregate()
    const findManyOnly = vi
      .fn()
      .mockResolvedValue([{ creditDeltaCents: 500 }, { creditDeltaCents: -200 }]);
    const fallbackResult = await LedgerService.calculateCreditBalance(
      { ledgerEntry: { create: vi.fn(), findMany: findManyOnly } },
      'team-1'
    );
    expect(fallbackResult).toBe(300);
  });

  it('enqueues durable email jobs only when an active BullMQ email worker is present', async () => {
    const jobId = createEmailJobId('verify_email:challenge-123');
    expect(jobId).toMatch(/^email_[0-9a-f]{64}$/);
    expect(jobId).not.toContain(':');

    const addMock = vi.fn().mockResolvedValue({ id: jobId });
    const idleProducer = new EmailQueueProducer({
      queue: { getWorkers: vi.fn().mockResolvedValue([]), add: addMock } as any,
    });
    const skipped = await idleProducer.enqueueEmail(
      { to: 'a@example.com', template: 'VERIFICATION', data: {} },
      { dedupeKey: 'verify_email:challenge-123' }
    );
    expect(skipped.enqueued).toBe(false);
    expect(skipped.reason).toBe('NO_ACTIVE_EMAIL_WORKER');
    expect(addMock).not.toHaveBeenCalled();

    const activeProducer = new EmailQueueProducer({
      queue: { getWorkers: vi.fn().mockResolvedValue([{ id: 'w1' }]), add: addMock } as any,
    });
    const queued = await activeProducer.enqueueEmail(
      { to: 'a@example.com', template: 'VERIFICATION', data: {} },
      { dedupeKey: 'verify_email:challenge-123' }
    );
    expect(queued.enqueued).toBe(true);
    expect(addMock).toHaveBeenCalledTimes(1);
  });

  it('compresses JSON responses >= 1024 bytes when gzip is accepted and skips small responses', async () => {
    const app = express();
    app.use(createCompressionMiddleware({ thresholdBytes: 1024 }));
    app.get('/small', (_req, res) => res.json({ status: 'ok' }));
    app.get('/large', (_req, res) =>
      res.json({ items: Array.from({ length: 40 }, (_, i) => ({ id: `m-${i}`, name: `Member ${i}`, role: 'Staff' })) })
    );

    const server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    const port = (server.address() as { port: number }).port;

    const requestRaw = (path: string) =>
      new Promise<{ headers: http.IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
        http
          .get({ hostname: '127.0.0.1', port, path, headers: { 'Accept-Encoding': 'gzip' } }, (res) => {
            const chunks: Buffer[] = [];
            res.on('data', (c) => chunks.push(Buffer.from(c)));
            res.on('end', () => resolve({ headers: res.headers, body: Buffer.concat(chunks) }));
          })
          .on('error', reject);
      });

    try {
      const small = await requestRaw('/small');
      expect(small.headers['content-encoding']).toBeUndefined();

      const large = await requestRaw('/large');
      expect(large.headers['content-encoding']).toBe('gzip');
      const decompressed = JSON.parse(zlib.gunzipSync(large.body).toString('utf8'));
      expect(decompressed.items).toHaveLength(40);
      expect(large.body.length).toBeLessThan(600);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
