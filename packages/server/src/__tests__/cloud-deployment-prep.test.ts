import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { loadEnv, resetEnvCacheForTesting } from '../config/env.js';
import {
  configureArgon2MaxConcurrency,
  getArgon2ConcurrencyStats,
  runWithArgon2Slot,
} from '../modules/auth/password.service.js';
import {
  QUEUE_NAMES,
  COMPACT_JOB_RETENTION,
  DEFAULT_JOB_OPTIONS,
  resolveQueueJobOptions,
} from '../infra/bullmq/bullmq.types.js';
import {
  checkRedisEvictionPolicy,
  isRedisUrlTlsEnabled,
} from '../infra/redis/redis.client.js';
import { EmailQueueProducer } from '../infra/bullmq/producers/email.producer.js';
import { AuthService } from '../modules/auth/auth.service.js';
import { MockEmailDispatcher } from '../modules/auth/email.service.js';
import { createInMemoryDirectoryPrisma } from './testUtils.js';
import {
  isDirectWorkerEntrypoint,
  _resetActiveWorkerForTesting,
} from '../worker.js';
import { initializeEmbeddedWorker, isDirectServerEntrypoint } from '../server.js';
import { LifecycleManager } from '../infra/lifecycle.js';
import { createApp } from '../app.js';

describe('Cloud Deployment Preparation — P0 Safeguards', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    resetEnvCacheForTesting();
    _resetActiveWorkerForTesting();
    process.env = { ...originalEnv };
    configureArgon2MaxConcurrency(4);
  });

  afterEach(() => {
    process.env = originalEnv;
    resetEnvCacheForTesting();
    _resetActiveWorkerForTesting();
    configureArgon2MaxConcurrency(4);
    vi.restoreAllMocks();
  });

  describe('1. Cloud Environment Validation (env.ts)', () => {
    it('parses embedded worker, Argon2 concurrency, DB pool size, compact retention, and public URLs', () => {
      const env = loadEnv({
        NODE_ENV: 'production',
        JWT_SECRET: 'prod_secret_high_entropy_string_64_chars_minimum_validation_pass',
        TRUST_PROXY: '1',
        PUBLIC_APP_URL: 'https://rota-api.onrender.com',
        API_BASE_URL: 'https://rota-api.onrender.com',
        WORKER_EMBEDDED_MODE: 'true',
        ARGON2_MAX_CONCURRENCY: '2',
        DATABASE_POOL_SIZE: '4',
        BULLMQ_COMPACT_RETENTION: 'true',
      });

      expect(env.WORKER_EMBEDDED_MODE).toBe(true);
      expect(env.ARGON2_MAX_CONCURRENCY).toBe(2);
      expect(env.DATABASE_POOL_SIZE).toBe(4);
      expect(env.BULLMQ_COMPACT_RETENTION).toBe(true);
      expect(env.PUBLIC_APP_URL).toBe('https://rota-api.onrender.com');
      expect(env.TRUST_PROXY).toBe('1');
    });

    it('rejects out-of-range ARGON2_MAX_CONCURRENCY and DATABASE_POOL_SIZE', () => {
      expect(() => loadEnv({ ARGON2_MAX_CONCURRENCY: '0' })).toThrow(/ARGON2_MAX_CONCURRENCY/);
      expect(() => loadEnv({ ARGON2_MAX_CONCURRENCY: '32' })).toThrow(/ARGON2_MAX_CONCURRENCY/);
      expect(() => loadEnv({ DATABASE_POOL_SIZE: '0' })).toThrow(/DATABASE_POOL_SIZE/);
      expect(() => loadEnv({ DATABASE_POOL_SIZE: '50' })).toThrow(/DATABASE_POOL_SIZE/);
    });
  });

  describe('2. Memory Guard — Argon2id Concurrency Bound (512 MB Container)', () => {
    it('enforces ARGON2_MAX_CONCURRENCY=2 so at most 2 hashes run simultaneously (<= 128 MiB)', async () => {
      configureArgon2MaxConcurrency(2);
      expect(getArgon2ConcurrencyStats().maxConcurrency).toBe(2);

      let peakActive = 0;
      let currentActive = 0;
      const tasks = Array.from({ length: 5 }, () =>
        runWithArgon2Slot(async () => {
          currentActive += 1;
          peakActive = Math.max(peakActive, currentActive);
          await new Promise((r) => setTimeout(r, 10));
          currentActive -= 1;
          return true;
        })
      );

      await Promise.all(tasks);
      expect(peakActive).toBe(2);
      expect(getArgon2ConcurrencyStats().active).toBe(0);
    });
  });

  describe('3. Redis Cloud 30 MB Compatibility & Eviction Policy', () => {
    it('preserves PRD default BullMQ retention when compact mode is disabled', () => {
      delete process.env.BULLMQ_COMPACT_RETENTION;
      const opts = resolveQueueJobOptions(QUEUE_NAMES.NOTIFICATIONS);
      expect(opts.removeOnComplete).toEqual(DEFAULT_JOB_OPTIONS.removeOnComplete);
      expect(opts.removeOnFail).toEqual(DEFAULT_JOB_OPTIONS.removeOnFail);
    });

    it('applies compact retention (50 completed / 100 failed) when BULLMQ_COMPACT_RETENTION=true', () => {
      process.env.BULLMQ_COMPACT_RETENTION = 'true';
      const opts = resolveQueueJobOptions(QUEUE_NAMES.NOTIFICATIONS);
      expect(opts.removeOnComplete).toEqual(COMPACT_JOB_RETENTION.removeOnComplete);
      expect(opts.removeOnFail).toEqual(COMPACT_JOB_RETENTION.removeOnFail);
      expect(opts.attempts).toBe(5);
    });

    it('detects noeviction vs volatile-lru and fails open on restricted ACLs', async () => {
      const okClient: any = {
        config: vi.fn().mockResolvedValue(['maxmemory-policy', 'noeviction']),
      };
      const okRes = await checkRedisEvictionPolicy(okClient);
      expect(okRes).toEqual({ policy: 'noeviction', isNoEviction: true });

      const warnClient: any = {
        config: vi.fn().mockResolvedValue(['maxmemory-policy', 'volatile-lru']),
      };
      const warnRes = await checkRedisEvictionPolicy(warnClient);
      expect(warnRes).toEqual({ policy: 'volatile-lru', isNoEviction: false });

      const aclDeniedClient: any = {
        config: vi.fn().mockRejectedValue(new Error('NOPERM this user has no permissions')),
      };
      const aclRes = await checkRedisEvictionPolicy(aclDeniedClient);
      expect(aclRes).toEqual({ policy: null, isNoEviction: null });
    });
  });

  describe('4. Embedded Worker Integration, Duplicate Prevention & Graceful Shutdown', () => {
    it('guards standalone worker entrypoint so importing worker.ts from server.ts never auto-starts', () => {
      expect(isDirectWorkerEntrypoint('/app/packages/server/dist/worker.js')).toBe(true);
      expect(isDirectWorkerEntrypoint('C:\\repo\\packages\\server\\src\\worker.ts')).toBe(true);
      expect(isDirectWorkerEntrypoint('/app/packages/server/dist/server.js')).toBe(false);
      expect(isDirectServerEntrypoint('/app/packages/server/dist/server.js')).toBe(true);
      expect(isDirectServerEntrypoint('/app/packages/server/dist/worker.js')).toBe(false);
    });

    it('starts embedded worker with singleton & shared-connection preservation and hooks LifecycleManager shutdown', async () => {
      const callOrder: string[] = [];
      const mockStop = vi.fn().mockImplementation(async () => {
        callOrder.push('embedded-worker-stop');
      });
      const mockStartWorker = vi.fn().mockResolvedValue({ stop: mockStop });
      const mockQueueRegistry: any = {
        closeAll: vi.fn().mockImplementation(async () => {
          callOrder.push('queues-close');
        }),
      };
      const mockCloseRedis = vi.fn().mockImplementation(async () => {
        callOrder.push('redis-close');
      });

      const lifecycle = new LifecycleManager({
        queueRegistry: mockQueueRegistry,
        closeRedis: mockCloseRedis,
      });

      const env = loadEnv({
        NODE_ENV: 'production',
        JWT_SECRET: 'prod_secret_high_entropy_string_64_chars_minimum_validation_pass',
        REDIS_URL: 'rediss://default:pass@redis.example.com:6379',
        WORKER_EMBEDDED_MODE: 'true',
      });

      const runtime = await initializeEmbeddedWorker(env, lifecycle, mockStartWorker);
      expect(runtime).not.toBeNull();
      expect(mockStartWorker).toHaveBeenCalledWith({
        singleton: true,
        manageSharedConnections: false,
      });

      await lifecycle.shutdown('SIGTERM');
      expect(callOrder).toEqual(['embedded-worker-stop', 'queues-close', 'redis-close']);
    });

    it('skips embedded worker cleanly when disabled or when REDIS_URL is absent', async () => {
      const mockStartWorker = vi.fn();
      const lifecycle = new LifecycleManager({
        queueRegistry: { closeAll: vi.fn() } as any,
        closeRedis: vi.fn(),
      });

      const disabledEnv = loadEnv({ WORKER_EMBEDDED_MODE: 'false', REDIS_URL: 'redis://127.0.0.1:6379' });
      expect(await initializeEmbeddedWorker(disabledEnv, lifecycle, mockStartWorker)).toBeNull();

      const noRedisEnv = loadEnv({ WORKER_EMBEDDED_MODE: 'true' });
      expect(await initializeEmbeddedWorker(noRedisEnv, lifecycle, mockStartWorker)).toBeNull();
      expect(mockStartWorker).not.toHaveBeenCalled();
    });
  });

  describe('5. Render Proxy HTTPS Enforcement & Health Check Bypass', () => {
    it('enforces HTTPS behind Render proxy (TRUST_PROXY=1) while allowing /healthz probes', async () => {
      const app = createApp({ nodeEnv: 'production', trustProxy: 1 });

      const healthRes = await request(app).get('/healthz');
      expect(healthRes.status).toBe(200);

      const plainHttpRes = await request(app).get('/i/redirect.js');
      expect(plainHttpRes.status).toBe(403);
      expect(plainHttpRes.body.error).toBe('HTTPS_REQUIRED');

      const forwardedHttpsRes = await request(app)
        .get('/i/redirect.js')
        .set('X-Forwarded-Proto', 'https');
      expect(forwardedHttpsRes.status).toBe(200);
      expect(forwardedHttpsRes.text).toContain('rota://invite/');
      expect(forwardedHttpsRes.text).not.toContain('__expo_url');
    });
  });

  describe('6. Quarantined Paystack Migrations Safely Archived', () => {
    it('keeps active Prisma migration trees free of quarantined Paystack folders', () => {
      const prismaRoot = path.resolve(__dirname, '../../prisma');
      const dirMigrations = fs
        .readdirSync(path.join(prismaRoot, 'directory/migrations'), { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name);
      const shardMigrations = fs
        .readdirSync(path.join(prismaRoot, 'shard/migrations'), { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name);

      expect(dirMigrations).toHaveLength(8);
      expect(dirMigrations).not.toContain('20261125220000_add_provider_to_transaction_claim');
      expect(shardMigrations).toHaveLength(6);
      expect(shardMigrations).not.toContain(
        '20261125220000_add_provider_to_payment_attempt_and_subscription'
      );

      expect(
        fs.existsSync(
          path.join(
            prismaRoot,
            '_archived_paystack_migrations/directory/20261125220000_add_provider_to_transaction_claim/migration.sql'
          )
        )
      ).toBe(true);
      expect(
        fs.existsSync(
          path.join(
            prismaRoot,
            '_archived_paystack_migrations/shard/20261125220000_add_provider_to_payment_attempt_and_subscription/migration.sql'
          )
        )
      ).toBe(true);
    });
  });

  describe('7. Non-TLS Redis OTP Email Protection (redis:// -> Inline HTTPS Gmail API)', () => {
    it('classifies rediss:// as TLS-enabled and redis:// as non-TLS', () => {
      expect(isRedisUrlTlsEnabled('rediss://default:secret@redis.example.com:6379')).toBe(true);
      expect(isRedisUrlTlsEnabled('REDISS://default:secret@redis.example.com:6379')).toBe(true);
      expect(isRedisUrlTlsEnabled('redis://default:secret@redis.example.com:12345')).toBe(false);
      expect(isRedisUrlTlsEnabled('redis://127.0.0.1:6379')).toBe(false);
      expect(isRedisUrlTlsEnabled(null)).toBe(false);
      expect(isRedisUrlTlsEnabled(undefined)).toBe(false);
    });

    it('blocks OTP email enqueuing when REDIS_URL uses redis:// and allows queuing when rediss://', async () => {
      const addMock = vi.fn().mockResolvedValue({ id: 'job-1' });
      const getWorkersMock = vi.fn().mockResolvedValue([{ id: 'worker-1' }]);
      const mockQueue: any = { add: addMock, getWorkers: getWorkersMock };

      const nonTlsProducer = new EmailQueueProducer({
        queue: mockQueue,
        redisUrl: 'redis://default:pass@redis-12345.eu-central-1.cloud.redislabs.com:12345',
      });
      const nonTlsRes = await nonTlsProducer.enqueueEmail({
        to: 'tester@example.com',
        template: 'VERIFICATION',
        data: { email: 'tester@example.com', displayName: 'Tester', token: '123456', otp: '123456' },
      });

      expect(nonTlsRes.enqueued).toBe(false);
      expect(nonTlsRes.reason).toBe('REDIS_TLS_REQUIRED_FOR_EMAIL_QUEUE');
      expect(addMock).not.toHaveBeenCalled();
      expect(getWorkersMock).not.toHaveBeenCalled();

      const tlsProducer = new EmailQueueProducer({
        queue: mockQueue,
        redisUrl: 'rediss://default:pass@redis-12345.eu-central-1.cloud.redislabs.com:12345',
      });
      const tlsRes = await tlsProducer.enqueueEmail({
        to: 'tester@example.com',
        template: 'VERIFICATION',
        data: { email: 'tester@example.com', displayName: 'Tester', token: '123456', otp: '123456' },
      });

      expect(tlsRes.enqueued).toBe(true);
      expect(addMock).toHaveBeenCalledTimes(1);
    });

    it('falls back to direct HTTPS email dispatch on AuthService.register when REDIS_URL is redis:// (zero stranded jobs)', async () => {
      const dirPrisma = createInMemoryDirectoryPrisma();
      const emailDispatcher = new MockEmailDispatcher();
      const addMock = vi.fn().mockResolvedValue({ id: 'job-never' });
      const nonTlsProducer = new EmailQueueProducer({
        queue: { add: addMock, getWorkers: vi.fn().mockResolvedValue([{ id: 'w1' }]) } as any,
        redisUrl: 'redis://default:pass@redis-12345.eu-central-1.cloud.redislabs.com:12345',
      });

      const authService = new AuthService({
        prisma: dirPrisma.prisma,
        emailDispatcher,
        emailQueueProducer: nonTlsProducer,
        jwtSecret: 'test-jwt-secret-minimum-32-characters-long',
      });

      const res = await authService.register({
        displayName: 'Beta Tester',
        email: 'beta.tester@example.com',
        password: 'StrongPassword!2026',
      });

      expect(res.emailDeliveryStatus).toBe('sent');
      expect(addMock).not.toHaveBeenCalled();
      expect(emailDispatcher.verificationEmails).toHaveLength(1);
      expect(emailDispatcher.verificationEmails[0].email).toBe('beta.tester@example.com');
      expect(emailDispatcher.verificationEmails[0].otp).toMatch(/^\d{6}$/);
    });
  });
});
