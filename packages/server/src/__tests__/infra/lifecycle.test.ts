/**
 * Unit Tests: Lifecycle Manager & Graceful Shutdown (Phase 2.1)
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md NFR-032 ("Graceful shutdown drains HTTP and jobs on SIGTERM")
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { LifecycleManager } from '../../infra/lifecycle.js';

describe('LifecycleManager & Graceful Shutdown (NFR-032 / Phase 2.1)', () => {
  let mockServer: any;
  let mockQueueRegistry: any;
  let mockCloseRedis: any;

  beforeEach(() => {
    mockServer = {
      close: vi.fn((cb) => {
        if (cb) cb();
      }),
    };

    mockQueueRegistry = {
      closeAll: vi.fn().mockResolvedValue(undefined),
    };

    mockCloseRedis = vi.fn().mockResolvedValue(undefined);
  });

  it('coordinates orderly shutdown: HTTP server -> BullMQ queues -> Redis connections', async () => {
    const lifecycle = new LifecycleManager({
      queueRegistry: mockQueueRegistry,
      closeRedis: mockCloseRedis,
      shutdownTimeoutMs: 1000,
    });

    lifecycle.registerHttpServer(mockServer);

    expect(lifecycle.isShutdownInProgress()).toBe(false);

    await lifecycle.shutdown('SIGTERM');

    expect(lifecycle.isShutdownInProgress()).toBe(true);
    expect(mockServer.close).toHaveBeenCalledTimes(1);
    expect(mockQueueRegistry.closeAll).toHaveBeenCalledTimes(1);
    expect(mockCloseRedis).toHaveBeenCalledTimes(1);
  });

  it('is idempotent on multiple shutdown calls', async () => {
    const lifecycle = new LifecycleManager({
      queueRegistry: mockQueueRegistry,
      closeRedis: mockCloseRedis,
    });

    lifecycle.registerHttpServer(mockServer);

    await lifecycle.shutdown('SIGINT');
    await lifecycle.shutdown('SIGTERM');

    expect(mockServer.close).toHaveBeenCalledTimes(1);
    expect(mockQueueRegistry.closeAll).toHaveBeenCalledTimes(1);
    expect(mockCloseRedis).toHaveBeenCalledTimes(1);
  });
});
