/**
 * Application Lifecycle & Graceful Shutdown Manager (Phase 2.1)
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md NFR-032 ("Graceful shutdown drains HTTP and jobs on SIGTERM")
 * - Coordinates ordered teardown: HTTP Server -> BullMQ Queues -> Redis Connections -> Database Clients
 */

import http from 'node:http';
import { getQueueRegistry, QueueRegistry } from './bullmq/queue.registry.js';
import { closeRedisClients } from './redis/redis.client.js';
import { getDirectoryClient, getShard0Client, getShard1Client } from '../db/client.js';

export interface LifecycleManagerDependencies {
  queueRegistry?: QueueRegistry;
  closeRedis?: () => Promise<void>;
  shutdownTimeoutMs?: number;
}

export class LifecycleManager {
  private server: http.Server | null = null;
  private readonly queueRegistry: QueueRegistry;
  private readonly closeRedisFn: () => Promise<void>;
  private readonly shutdownTimeoutMs: number;
  private readonly shutdownHooks: Array<{ name: string; hook: () => Promise<void> }> = [];
  private isShuttingDown = false;

  constructor(deps?: LifecycleManagerDependencies) {
    this.queueRegistry = deps?.queueRegistry ?? getQueueRegistry();
    this.closeRedisFn = deps?.closeRedis ?? closeRedisClients;
    this.shutdownTimeoutMs = deps?.shutdownTimeoutMs ?? 10000; // 10s default
  }

  /**
   * Registers the active Node HTTP server instance for drain control.
   */
  public registerHttpServer(server: http.Server): void {
    this.server = server;
  }

  /**
   * Registers an ordered shutdown hook (e.g., embedded worker drain) executed
   * after the HTTP server stops accepting connections and before shared Redis/DB pools close.
   */
  public registerShutdownHook(name: string, hook: () => Promise<void>): void {
    const existingIdx = this.shutdownHooks.findIndex((h) => h.name === name);
    if (existingIdx >= 0) {
      this.shutdownHooks[existingIdx] = { name, hook };
    } else {
      this.shutdownHooks.push({ name, hook });
    }
  }

  /**
   * Attaches SIGTERM and SIGINT listeners to the Node process.
   * Only called in production or standalone server startup, never in test mode.
   */
  public attachSignalHandlers(): void {
    const handleSignal = async (signal: string) => {
      console.log(`[LIFECYCLE] Received ${signal}. Initiating graceful shutdown...`);
      await this.shutdown(signal);
      process.exit(0);
    };

    process.once('SIGTERM', () => handleSignal('SIGTERM'));
    process.once('SIGINT', () => handleSignal('SIGINT'));
  }

  /**
   * Executes coordinated graceful shutdown adhering to PRD NFR-032:
   * 1. Stops accepting new HTTP requests.
   * 2. Closes all BullMQ queues.
   * 3. Disconnects Redis connections.
   * 4. Disconnects PostgreSQL Prisma clients.
   */
  public async shutdown(signal = 'MANUAL'): Promise<void> {
    if (this.isShuttingDown) {
      return;
    }
    this.isShuttingDown = true;

    console.log(`[LIFECYCLE] Beginning shutdown sequence (signal: ${signal})...`);

    // Step 1: Drain and close HTTP server
    if (this.server) {
      await new Promise<void>((resolve) => {
        this.server!.close((err) => {
          if (err) {
            console.warn('[LIFECYCLE] Error closing HTTP server:', err.message);
          }
          resolve();
        });
      });
      console.log('[LIFECYCLE] HTTP server stopped accepting connections.');
    }

    // Step 1.5: Drain registered subsystem hooks (e.g., embedded background worker)
    for (const entry of this.shutdownHooks) {
      try {
        await entry.hook();
        console.log(`[LIFECYCLE] Shutdown hook '${entry.name}' completed.`);
      } catch (err: unknown) {
        console.warn(`[LIFECYCLE] Shutdown hook '${entry.name}' failed:`, err);
      }
    }

    // Step 2: Close BullMQ Queues
    try {
      await this.queueRegistry.closeAll();
      console.log('[LIFECYCLE] BullMQ queues closed.');
    } catch (err: unknown) {
      console.warn('[LIFECYCLE] Error closing BullMQ queues:', err);
    }

    // Step 3: Close Redis Connections
    try {
      await this.closeRedisFn();
      console.log('[LIFECYCLE] Redis connections closed.');
    } catch (err: unknown) {
      console.warn('[LIFECYCLE] Error closing Redis connections:', err);
    }

    // Step 4: Disconnect Prisma Database Clients
    try {
      const dirClient = getDirectoryClient();
      const s0Client = getShard0Client();
      const s1Client = getShard1Client();

      await Promise.allSettled([
        dirClient?.$disconnect(),
        s0Client?.$disconnect(),
        s1Client?.$disconnect(),
      ]);
      console.log('[LIFECYCLE] Database connections disconnected.');
    } catch (err: unknown) {
      console.warn('[LIFECYCLE] Error disconnecting Prisma clients:', err);
    }

    console.log('[LIFECYCLE] Graceful shutdown complete.');
  }

  public isShutdownInProgress(): boolean {
    return this.isShuttingDown;
  }
}

// Global singleton
let defaultLifecycleManager: LifecycleManager | null = null;

export function getLifecycleManager(deps?: LifecycleManagerDependencies): LifecycleManager {
  if (deps) {
    return new LifecycleManager(deps);
  }
  if (!defaultLifecycleManager) {
    defaultLifecycleManager = new LifecycleManager();
  }
  return defaultLifecycleManager;
}
