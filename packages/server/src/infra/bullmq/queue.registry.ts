/**
 * BullMQ Queue Registry — Rota Foundation (Phase 2.1)
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md Section 6.1 (Queues), Section 6.2 (Job policy)
 * - Condition 4: Register the six queues without automatically activating their processors.
 * - Test Isolation: Supports connection injection and lazy instantiation.
 */

import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import {
  QUEUE_NAMES,
  QueueName,
  resolveQueueJobOptions,
} from './bullmq.types.js';
import { getRedisProducerClient } from '../redis/redis.client.js';

export interface QueueRegistryDependencies {
  redisClient?: Redis | null;
  prefix?: string;
}

export class QueueRegistry {
  private readonly queues: Map<QueueName, Queue> = new Map();
  private redisClient: Redis | null;
  private readonly usesSharedClient: boolean;
  private readonly prefix: string;

  constructor(deps?: QueueRegistryDependencies) {
    this.usesSharedClient = deps?.redisClient === undefined;
    this.redisClient = deps?.redisClient !== undefined ? deps.redisClient : getRedisProducerClient();
    this.prefix = deps?.prefix ?? 'rota';
  }

  /**
   * Returns a typed Queue instance by name.
   * Instantiates on first access with PRD-specified default job options.
   * Recreates queue handles cleanly if the shared Redis producer client recovered
   * from an ended state after a transient outage.
   * Does NOT activate or attach any worker processor.
   */
  public getQueue<T = any, R = any, N extends string = string>(name: QueueName): Queue<T, R, N> {
    if (this.usesSharedClient && this.redisClient?.status === 'end') {
      const recovered = getRedisProducerClient();
      if (recovered && recovered !== this.redisClient) {
        this.redisClient = recovered;
        this.queues.clear();
      }
    }

    if (this.queues.has(name)) {
      return this.queues.get(name) as Queue<T, R, N>;
    }

    if (!this.redisClient) {
      throw new Error(
        `Cannot initialize BullMQ queue '${name}': Redis client is not configured or unavailable`
      );
    }

    const defaultJobOptions = resolveQueueJobOptions(name);

    const queue = new Queue<T, R, N>(name, {
      connection: this.redisClient,
      prefix: this.prefix,
      defaultJobOptions,
    });

    this.queues.set(name, queue);
    return queue;
  }

  /**
   * Pre-registers all 6 PRD-mandated queues without attaching worker processors.
   */
  public registerAll(): void {
    const allNames: QueueName[] = [
      QUEUE_NAMES.NOTIFICATIONS,
      QUEUE_NAMES.WEBHOOKS,
      QUEUE_NAMES.PUSH_RECEIPTS,
      QUEUE_NAMES.EMAILS,
      QUEUE_NAMES.BILLING,
      QUEUE_NAMES.MAINTENANCE,
    ];

    for (const name of allNames) {
      this.getQueue(name);
    }
  }

  /**
   * Returns whether all registered queues have initialized and can communicate.
   */
  public async isReady(): Promise<boolean> {
    if (!this.redisClient) {
      return false;
    }
    try {
      if (this.redisClient.status === 'wait') {
        await this.redisClient.connect();
      }
      return this.redisClient.status === 'ready' || (await this.redisClient.ping()) === 'PONG';
    } catch {
      return false;
    }
  }

  /**
   * Closes all registered Queue instances gracefully.
   */
  public async closeAll(): Promise<void> {
    const closePromises: Promise<void>[] = [];
    for (const queue of this.queues.values()) {
      closePromises.push(queue.close());
    }
    this.queues.clear();
    await Promise.allSettled(closePromises);
  }

  /**
   * Returns list of currently active queue names.
   */
  public getRegisteredQueueNames(): QueueName[] {
    return Array.from(this.queues.keys());
  }
}

// Global registry singleton
let defaultRegistry: QueueRegistry | null = null;

export function getQueueRegistry(deps?: QueueRegistryDependencies): QueueRegistry {
  if (deps) {
    return new QueueRegistry(deps);
  }
  if (!defaultRegistry) {
    defaultRegistry = new QueueRegistry();
  }
  return defaultRegistry;
}
