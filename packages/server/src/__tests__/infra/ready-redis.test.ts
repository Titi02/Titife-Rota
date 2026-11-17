/**
 * Unit Tests: Readiness Route with Redis Health Probes (Phase 2.1)
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md NFR-031 ("Health endpoints (/healthz, /readyz) report API, both shards, Redis")
 */

import { describe, it, expect } from 'vitest';
import request from 'supertest';
import express from 'express';
import { createReadyRouter } from '../../routes/ready.js';

describe('GET /readyz with Redis Health Probe (NFR-031 / Phase 2.1)', () => {
  it('returns HTTP 200 ready when databases and Redis are connected', async () => {
    const router = createReadyRouter({
      directoryProbe: async () => 'connected',
      shard0Probe: async () => 'connected',
      shard1Probe: async () => 'connected',
      redisProbe: async () => 'connected',
    });

    const app = express();
    app.use('/readyz', router);

    const res = await request(app).get('/readyz');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      status: 'ready',
      databases: {
        directory: 'connected',
        shard0: 'connected',
        shard1: 'connected',
      },
      redis: 'connected',
    });
  });

  it('returns HTTP 503 not_ready when Redis probe returns error', async () => {
    const router = createReadyRouter({
      directoryProbe: async () => 'connected',
      shard0Probe: async () => 'connected',
      shard1Probe: async () => 'connected',
      redisProbe: async () => 'error',
    });

    const app = express();
    app.use('/readyz', router);

    const res = await request(app).get('/readyz');
    expect(res.status).toBe(503);
    expect(res.body.status).toBe('not_ready');
    expect(res.body.redis).toBe('error');
    expect(res.body.databases.shard0).toBe('connected');
  });

  it('returns HTTP 503 not_ready when Redis probe times out', async () => {
    const router = createReadyRouter({
      directoryProbe: async () => 'connected',
      shard0Probe: async () => 'connected',
      shard1Probe: async () => 'connected',
      redisProbe: async () => 'timeout',
    });

    const app = express();
    app.use('/readyz', router);

    const res = await request(app).get('/readyz');
    expect(res.status).toBe(503);
    expect(res.body.status).toBe('not_ready');
    expect(res.body.redis).toBe('timeout');
  });
});
