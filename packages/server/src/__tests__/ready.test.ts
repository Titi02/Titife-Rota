import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import express from 'express';
import { createApp } from '../app.js';
import { createReadyRouter } from '../routes/ready.js';
import {
  probeDatabaseWithDeadline,
  _clearInFlightProbesForTesting,
  _inFlightProbesCountForTesting,
  DatabaseProbeTarget,
} from '../db/client.js';

describe('GET /readyz Database Readiness Endpoint', () => {
  let savedEnv: {
    DIRECTORY_DATABASE_URL?: string;
    SHARD_0_DATABASE_URL?: string;
    SHARD_1_DATABASE_URL?: string;
  };

  beforeEach(() => {
    savedEnv = {
      DIRECTORY_DATABASE_URL: process.env.DIRECTORY_DATABASE_URL,
      SHARD_0_DATABASE_URL: process.env.SHARD_0_DATABASE_URL,
      SHARD_1_DATABASE_URL: process.env.SHARD_1_DATABASE_URL,
      REDIS_URL: process.env.REDIS_URL,
    };
    delete process.env.REDIS_URL;
    _clearInFlightProbesForTesting();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    if (savedEnv.DIRECTORY_DATABASE_URL !== undefined) {
      process.env.DIRECTORY_DATABASE_URL = savedEnv.DIRECTORY_DATABASE_URL;
    } else {
      delete process.env.DIRECTORY_DATABASE_URL;
    }
    if (savedEnv.SHARD_0_DATABASE_URL !== undefined) {
      process.env.SHARD_0_DATABASE_URL = savedEnv.SHARD_0_DATABASE_URL;
    } else {
      delete process.env.SHARD_0_DATABASE_URL;
    }
    if (savedEnv.SHARD_1_DATABASE_URL !== undefined) {
      process.env.SHARD_1_DATABASE_URL = savedEnv.SHARD_1_DATABASE_URL;
    } else {
      delete process.env.SHARD_1_DATABASE_URL;
    }
    if (savedEnv.REDIS_URL !== undefined) {
      process.env.REDIS_URL = savedEnv.REDIS_URL;
    } else {
      delete process.env.REDIS_URL;
    }
  });

  it('truthfully returns HTTP 503 not_ready when databases are unconfigured', async () => {
    delete process.env.DIRECTORY_DATABASE_URL;
    delete process.env.SHARD_0_DATABASE_URL;
    delete process.env.SHARD_1_DATABASE_URL;

    const app = createApp();
    const res = await request(app).get('/readyz');

    expect(res.status).toBe(503);
    expect(res.body).toEqual({
      status: 'not_ready',
      databases: {
        directory: 'unconfigured',
        shard0: 'unconfigured',
        shard1: 'unconfigured',
      },
    });
  });

  it('returns HTTP 200 ready when all database probes succeed', async () => {
    const customRouter = createReadyRouter({
      directoryProbe: async () => 'connected',
      shard0Probe: async () => 'connected',
      shard1Probe: async () => 'connected',
    });

    const app = express();
    app.use('/readyz', customRouter);

    const res = await request(app).get('/readyz');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      status: 'ready',
      databases: {
        directory: 'connected',
        shard0: 'connected',
        shard1: 'connected',
      },
    });
  });

  it('returns HTTP 503 not_ready if any shard probe fails or times out', async () => {
    const customRouter = createReadyRouter({
      directoryProbe: async () => 'connected',
      shard0Probe: async () => 'error',
      shard1Probe: async () => 'connected',
    });

    const app = express();
    app.use('/readyz', customRouter);

    const res = await request(app).get('/readyz');
    expect(res.status).toBe(503);
    expect(res.body).toEqual({
      status: 'not_ready',
      databases: {
        directory: 'connected',
        shard0: 'error',
        shard1: 'connected',
      },
    });
  });

  describe('Single-Flight Probe Mechanism & Per-Request Deadline', () => {
    it('reuses a single in-flight probe promise for concurrent calls on the same database key', async () => {
      let resolveQuery: (val: unknown) => void = () => {};
      const queryPromise = new Promise((resolve) => {
        resolveQuery = resolve;
      });

      const mockClient: DatabaseProbeTarget = {
        $queryRaw: vi.fn().mockImplementation(() => queryPromise),
      };

      const p1 = probeDatabaseWithDeadline(
        'shard0',
        mockClient,
        'postgresql://user:pass@localhost:5432/shard0',
        1000
      );
      const p2 = probeDatabaseWithDeadline(
        'shard0',
        mockClient,
        'postgresql://user:pass@localhost:5432/shard0',
        1000
      );

      // Verify that while pending, only 1 underlying query was launched
      expect(mockClient.$queryRaw).toHaveBeenCalledTimes(1);
      expect(_inFlightProbesCountForTesting()).toBe(1);

      resolveQuery(1);
      const [res1, res2] = await Promise.all([p1, p2]);
      expect(res1).toBe('connected');
      expect(res2).toBe('connected');

      // After settling, map entry is cleared
      expect(_inFlightProbesCountForTesting()).toBe(0);
    });

    it('returns timeout for a request when deadline expires before probe finishes', async () => {
      const mockClient: DatabaseProbeTarget = {
        $queryRaw: vi.fn().mockImplementation(() => new Promise(() => {})), // never resolves
      };

      const outcome = await probeDatabaseWithDeadline(
        'directory',
        mockClient,
        'postgresql://user:pass@localhost:5432/directory',
        50 // short deadline for fast test
      );

      expect(outcome).toBe('timeout');
    });
  });
});
