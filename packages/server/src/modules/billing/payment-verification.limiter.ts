/**
 * Payment Verification Rate Limiter & Concurrency Coordinator
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md Section 8.4, Section 9.10, AR-03, AR-05, AR-51
 * - .agents/rules/financial-integrity.md
 * - .agents/rules/backend-architecture.md
 *
 * Implements:
 * 1. Per-Reference Cooldown: Bounded 10-second debounce preventing hammering of provider API.
 * 2. Per-Reference Concurrency Lock: Atomic distributed lock ensuring only one actor
 *    (webhook, manual verification, or background sweeper) verifies an attempt at any instant.
 * 3. Global Provider Request Limit: Sliding window protecting global Flutterwave API rate limits.
 * 4. Fault Tolerance: Seamlessly degrades to in-memory coordination during Redis outages.
 */

import type { Redis } from 'ioredis';
import { getRedisProducerClient } from '../../infra/redis/redis.client.js';

export interface PaymentVerificationLimiterOptions {
  redisClient?: Redis | null;
  cooldownSeconds?: number;
  lockTtlSeconds?: number;
  globalLimitPerMinute?: number;
  allowInMemoryFallback?: boolean;
}

export class PaymentVerificationLimiter {
  private readonly redisClient: Redis | null;
  public readonly cooldownSeconds: number;
  public readonly lockTtlSeconds: number;
  public readonly globalLimitPerMinute: number;
  public readonly allowInMemoryFallback: boolean;

  // In-memory fallback structures for development, unit testing, or Redis outages
  private readonly memoryLocks = new Map<string, { token: string; expiresAt: number }>();
  private readonly memoryCooldowns = new Map<string, number>();
  private readonly memoryGlobalCalls: number[] = [];

  constructor(options?: PaymentVerificationLimiterOptions) {
    this.redisClient = options?.redisClient !== undefined ? options.redisClient : getRedisProducerClient();
    this.cooldownSeconds = options?.cooldownSeconds ?? 10;
    this.lockTtlSeconds = options?.lockTtlSeconds ?? 30;
    this.globalLimitPerMinute = options?.globalLimitPerMinute ?? 60;
    this.allowInMemoryFallback = options?.allowInMemoryFallback ?? false;
  }

  private isRedisUsable(): boolean {
    return !!(this.redisClient && this.redisClient.status === 'ready');
  }

  /**
   * Attempts to acquire an atomic distributed verification lock for a transaction reference.
   * Prevents simultaneous provider verification by webhooks, user clicks, and background sweepers.
   * Lock acquisition is strictly atomic via Redis SET ... EX NX.
   * Fails closed if Redis is unavailable unless in-memory fallback is explicitly configured.
   */
  async acquireLock(reference: string, lockToken: string = 'lock'): Promise<boolean> {
    const key = `flw:lock:ref:${reference}`;
    const ttlSeconds = this.lockTtlSeconds;

    if (this.isRedisUsable()) {
      try {
        const res = await this.redisClient!.set(key, lockToken, 'EX', ttlSeconds, 'NX');
        return res === 'OK';
      } catch (err) {
        console.warn(`[VERIFY_LIMITER_WARN] Redis error acquiring lock for ${reference}:`, (err as Error).message);
      }
    }

    if (!this.allowInMemoryFallback) {
      console.warn(`[VERIFY_LIMITER_FAIL_CLOSED] Redis unavailable; failing closed on verification lock for ${reference}.`);
      return false;
    }

    // In-memory fallback (only when allowInMemoryFallback is explicitly enabled)
    const now = Date.now();
    const existing = this.memoryLocks.get(reference);
    if (existing && existing.expiresAt > now) {
      return false;
    }
    this.memoryLocks.set(reference, {
      token: lockToken,
      expiresAt: now + ttlSeconds * 1000,
    });
    return true;
  }

  /**
   * Releases the atomic verification lock for a transaction reference.
   * When lockToken is provided, verifies lock ownership using a Lua script to prevent
   * releasing a lock that expired and was re-acquired by another process.
   */
  async releaseLock(reference: string, lockToken?: string): Promise<void> {
    const key = `flw:lock:ref:${reference}`;

    if (this.isRedisUsable()) {
      try {
        if (lockToken !== undefined) {
          // Atomic ownership-verifying release via Lua script
          const script = `
            if redis.call("get", KEYS[1]) == ARGV[1] then
              return redis.call("del", KEYS[1])
            else
              return 0
            end
          `;
          await this.redisClient!.eval(script, 1, key, lockToken);
        } else {
          await this.redisClient!.del(key);
        }
      } catch (err) {
        console.warn(`[VERIFY_LIMITER_WARN] Redis error releasing lock for ${reference}:`, (err as Error).message);
      }
    }

    const existing = this.memoryLocks.get(reference);
    if (existing) {
      if (lockToken === undefined || existing.token === lockToken) {
        this.memoryLocks.delete(reference);
      }
    }
  }

  /**
   * Checks whether a transaction reference is currently on cooldown (<10 seconds since last provider call).
   */
  async isCooldownActive(reference: string): Promise<boolean> {
    const key = `flw:cooldown:ref:${reference}`;

    if (this.isRedisUsable()) {
      try {
        const exists = await this.redisClient!.exists(key);
        return exists === 1;
      } catch (err) {
        console.warn(`[VERIFY_LIMITER_WARN] Redis error checking cooldown for ${reference}:`, (err as Error).message);
      }
    }

    if (!this.allowInMemoryFallback) {
      console.warn(`[VERIFY_LIMITER_FAIL_CLOSED] Redis unavailable; failing closed on cooldown check for ${reference}.`);
      return true;
    }

    // In-memory fallback
    const now = Date.now();
    const expiresAt = this.memoryCooldowns.get(reference);
    if (expiresAt && expiresAt > now) {
      return true;
    }
    return false;
  }

  /**
   * Sets the cooldown window for a transaction reference after a provider call.
   */
  async recordProviderCall(reference: string, cooldownSeconds?: number): Promise<void> {
    const ttl = cooldownSeconds ?? this.cooldownSeconds;
    const key = `flw:cooldown:ref:${reference}`;

    if (this.isRedisUsable()) {
      try {
        await this.redisClient!.set(key, '1', 'EX', ttl);
      } catch (err) {
        console.warn(`[VERIFY_LIMITER_WARN] Redis error setting cooldown for ${reference}:`, (err as Error).message);
      }
    }

    // Always update in-memory record
    this.memoryCooldowns.set(reference, Date.now() + ttl * 1000);
  }

  /**
   * Checks and consumes a global provider request slot using sliding-window rate limiting.
   */
  async checkGlobalLimit(): Promise<{ allowed: boolean; retryAfter?: number }> {
    const now = Date.now();
    const windowStart = now - 60_000;
    const limit = this.globalLimitPerMinute;

    if (this.isRedisUsable()) {
      const key = 'flw:global_calls';
      try {
        // Atomic sliding window via transaction
        const multi = this.redisClient!.multi();
        multi.zremrangebyscore(key, '-inf', windowStart);
        multi.zcard(key);
        const results = await multi.exec();

        const count = typeof results?.[1]?.[1] === 'number' ? (results[1][1] as number) : 0;
        if (count >= limit) {
          return { allowed: false, retryAfter: 15 };
        }

        // Add call timestamp with member ID = timestamp:random
        const member = `${now}:${Math.random().toString(36).slice(2, 8)}`;
        const addMulti = this.redisClient!.multi();
        addMulti.zadd(key, now, member);
        addMulti.expire(key, 120);
        await addMulti.exec();

        return { allowed: true };
      } catch (err) {
        console.warn('[VERIFY_LIMITER_WARN] Redis error checking global rate limit, falling back to memory:', (err as Error).message);
      }
    }

    // Fail closed: database transaction locks and claims do not replace provider rate limiting.
    if (!this.allowInMemoryFallback) {
      console.warn('[VERIFY_LIMITER_FAIL_CLOSED] Redis is unavailable; failing closed for provider verification rate limiting.');
      return { allowed: false, retryAfter: 30 };
    }

    // In-memory fallback (only when allowInMemoryFallback is explicitly enabled)
    while (this.memoryGlobalCalls.length > 0 && this.memoryGlobalCalls[0] <= windowStart) {
      this.memoryGlobalCalls.shift();
    }

    if (this.memoryGlobalCalls.length >= limit) {
      return { allowed: false, retryAfter: 15 };
    }

    this.memoryGlobalCalls.push(now);
    return { allowed: true };
  }

  /**
   * Clears internal state (primarily for test resets).
   */
  clearMemory(): void {
    this.memoryLocks.clear();
    this.memoryCooldowns.clear();
    this.memoryGlobalCalls.length = 0;
  }
}
