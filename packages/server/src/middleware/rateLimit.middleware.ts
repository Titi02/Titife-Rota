import { Request, Response, NextFunction } from 'express';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfter?: number; // seconds
}

export interface RateLimiter {
  consume(key: string, limit: number, windowSeconds: number): Promise<RateLimitResult>;
}

/**
 * In-memory sliding-window rate limiter for development and unit testing.
 * Enforces sliding-window rate limiting identical to Redis sorted sets without requiring live services.
 */
export class InMemoryRateLimiter implements RateLimiter {
  private windows = new Map<string, number[]>();

  async consume(key: string, limit: number, windowSeconds: number): Promise<RateLimitResult> {
    const now = Date.now();
    const windowStart = now - windowSeconds * 1000;

    let timestamps = this.windows.get(key) || [];
    // Remove expired entries outside the sliding window
    timestamps = timestamps.filter((t) => t > windowStart);

    if (timestamps.length >= limit) {
      const oldest = timestamps[0];
      const retryAfter = Math.max(1, Math.ceil((oldest + windowSeconds * 1000 - now) / 1000));
      this.windows.set(key, timestamps);
      return { allowed: false, remaining: 0, retryAfter };
    }

    timestamps.push(now);
    this.windows.set(key, timestamps);
    return {
      allowed: true,
      remaining: limit - timestamps.length,
    };
  }

  clear(): void {
    this.windows.clear();
  }
}

export interface RateLimitMiddlewareOptions {
  keyPrefix: string;
  limit: number;
  windowSeconds: number;
  failClosed?: boolean; // If true, halts with 503 during limiter outage; if false, fails open (PRD §8.4)
  keyGenerator?: (req: Request) => string;
  limiter?: RateLimiter;
}

export const defaultInMemoryLimiter = new InMemoryRateLimiter();

export function createRateLimitMiddleware(options: RateLimitMiddlewareOptions) {
  const limiter = options.limiter ?? defaultInMemoryLimiter;
  const keyGen = options.keyGenerator ?? ((req: Request) => req.ip || req.socket.remoteAddress || 'unknown-ip');

  return async function rateLimitMiddleware(req: Request, res: Response, next: NextFunction) {
    const key = `${options.keyPrefix}:${keyGen(req)}`;

    try {
      const result = await limiter.consume(key, options.limit, options.windowSeconds);

      res.setHeader('X-RateLimit-Limit', options.limit);
      res.setHeader('X-RateLimit-Remaining', result.remaining);

      if (!result.allowed) {
        if (result.retryAfter) {
          res.setHeader('Retry-After', result.retryAfter);
        }
        return res.status(429).json({
          error: 'TOO_MANY_REQUESTS',
          message: 'Rate limit exceeded. Please try again later.',
          retryAfter: result.retryAfter,
        });
      }

      return next();
    } catch (err) {
      // Outage behavior (PRD Section 8.4 & T-RATE-OUTAGE)
      if (options.failClosed) {
        res.setHeader('Retry-After', 30);
        return res.status(503).json({
          error: 'SERVICE_UNAVAILABLE',
          message: 'Rate limit service unavailable',
        });
      }

      console.warn(`[WARN] Rate limit service unreachable for ${key}; failing open per policy.`);
      return next();
    }
  };
}
