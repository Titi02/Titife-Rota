/**
 * Unit Tests: Redis Client Connection Factory & Probe Deadlines (Phase 2.1)
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md AR-03, AR-04, NFR-031
 * - Condition 2: Ensure Redis connection failures do not cause API requests to hang indefinitely.
 * - BullMQ Invariant: Worker connections require `maxRetriesPerRequest: null`.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  resolveRedisUrl,
  withTimeout,
  probeRedisWithDeadline,
} from '../../infra/redis/redis.client.js';

describe('Redis Client Infrastructure (Phase 2.1)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('resolveRedisUrl', () => {
    it('returns override URL when explicitly provided', () => {
      const url = resolveRedisUrl('redis://custom-host:6379');
      expect(url).toBe('redis://custom-host:6379');
    });

    it('falls back to environment variable or null', () => {
      const original = process.env.REDIS_URL;
      delete process.env.REDIS_URL;

      expect(resolveRedisUrl()).toBeNull();

      process.env.REDIS_URL = 'redis://env-host:6380';
      expect(resolveRedisUrl()).toBe('redis://env-host:6380');

      if (original !== undefined) {
        process.env.REDIS_URL = original;
      } else {
        delete process.env.REDIS_URL;
      }
    });
  });

  describe('withTimeout', () => {
    it('resolves value when promise fulfills before timeout deadline', async () => {
      const fastPromise = Promise.resolve('quick_result');
      const result = await withTimeout(fastPromise, 500);
      expect(result).toBe('quick_result');
    });

    it('rejects with timeout error when promise exceeds deadline', async () => {
      const hangingPromise = new Promise((resolve) => setTimeout(resolve, 200));

      await expect(
        withTimeout(hangingPromise, 50, 'Custom operation timeout')
      ).rejects.toThrow('Custom operation timeout');
    });
  });

  describe('probeRedisWithDeadline', () => {
    it('truthfully returns unconfigured when client is null or undefined', async () => {
      const result = await probeRedisWithDeadline(null);
      expect(result).toBe('unconfigured');
    });

    it('returns connected when client ping resolves PONG within deadline', async () => {
      const mockClient: any = {
        status: 'ready',
        ping: vi.fn().mockResolvedValue('PONG'),
      };

      const result = await probeRedisWithDeadline(mockClient, 1000);
      expect(result).toBe('connected');
      expect(mockClient.ping).toHaveBeenCalledTimes(1);
    });

    it('returns timeout when ping hangs beyond deadline', async () => {
      const hangingClient: any = {
        status: 'ready',
        ping: vi.fn().mockImplementation(() => new Promise(() => {})), // never settles
      };

      const result = await probeRedisWithDeadline(hangingClient, 50);
      expect(result).toBe('timeout');
    });

    it('returns error when ping throws or rejects', async () => {
      const failingClient: any = {
        status: 'ready',
        ping: vi.fn().mockRejectedValue(new Error('ECONNREFUSED 127.0.0.1:6379')),
      };

      const result = await probeRedisWithDeadline(failingClient, 1000);
      expect(result).toBe('error');
    });
  });
});
