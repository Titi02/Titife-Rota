import crypto from 'node:crypto';
import { PrismaClient as ShardPrismaClient } from '../db/generated/shard/index.js';

const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_KEY_LENGTH = 128;

export class IdempotencyError extends Error {
  public readonly code: string;
  public readonly status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = 'IdempotencyError';
    this.code = code;
    this.status = status;
  }
}

export function validateIdempotencyKeyHeader(rawHeader: unknown): string {
  if (typeof rawHeader !== 'string') {
    throw new IdempotencyError(
      'VALIDATION_ERROR',
      'Idempotency-Key header is required for this operation',
      400
    );
  }

  const trimmed = rawHeader.trim();
  if (!trimmed || trimmed.length > MAX_KEY_LENGTH || /\s/.test(trimmed)) {
    throw new IdempotencyError(
      'VALIDATION_ERROR',
      'Idempotency-Key header must be a non-empty token up to 128 characters without whitespace',
      400
    );
  }

  return trimmed;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

export function computeIdempotencyRequestHash(
  method: string,
  path: string,
  body: unknown
): string {
  const payload = `${method.toUpperCase()}:${path}:${stableStringify(body ?? null)}`;
  return crypto.createHash('sha256').update(payload).digest('hex');
}

export function isTimeoutOrNetworkError(err: unknown): boolean {
  if (!err) return false;
  const anyErr = err as any;
  const msg = String(anyErr.message || '').toLowerCase();
  const name = String(anyErr.name || '');
  const code = String(anyErr.code || '');
  return (
    name === 'AbortError' ||
    name === 'TimeoutError' ||
    code === 'ETIMEDOUT' ||
    code === 'ECONNRESET' ||
    code === 'ECONNREFUSED' ||
    code === 'UND_ERR_CONNECT_TIMEOUT' ||
    code === 'PROVIDER_TIMEOUT' ||
    code === 'PROVIDER_NETWORK_ERROR' ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('econnreset')
  );
}

function isUniqueConstraintError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as any).code;
  const message = String((err as any).message || '');
  return code === 'P2002' || code === '23505' || message.includes('Unique constraint');
}

export interface RunIdempotentOptions<TBody> {
  shardClient: ShardPrismaClient;
  teamId: string;
  userId: string;
  key: string;
  method: string;
  path: string;
  body: unknown;
  ttlMs?: number;
  now?: Date;
  executeInTx: (tx: any) => Promise<{ status: number; body: TBody }>;
}

export interface RunIdempotentResult<TBody> {
  status: number;
  body: TBody;
  replayed: boolean;
}

/**
 * Executes a transactional write guarded by IdempotencyRecord (PRD FR-073, T-IDEM-01..03).
 * Replays stored completed responses for identical key + request hash, returns
 * 422 IDEMPOTENCY_KEY_REUSED if the payload differs, and 409 IDEMPOTENCY_IN_PROGRESS
 * if an active in-progress record exists.
 */
export async function runIdempotentInTx<TBody>(
  options: RunIdempotentOptions<TBody>
): Promise<RunIdempotentResult<TBody>> {
  const now = options.now ?? new Date();
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
  const requestHash = computeIdempotencyRequestHash(
    options.method,
    options.path,
    options.body
  );

  return await options.shardClient.$transaction(
    async (tx: any) => {
      if (typeof tx.$queryRaw === 'function') {
        await tx.$queryRaw`
          SELECT "id" FROM "Team" WHERE "id" = ${options.teamId} FOR UPDATE
        `;
      }

      const idempotencyDelegate = tx.idempotencyRecord;
      if (!idempotencyDelegate) {
        const result = await options.executeInTx(tx);
        return { ...result, replayed: false };
      }

      let existing = await idempotencyDelegate.findUnique({
        where: {
          teamId_userId_key: {
            teamId: options.teamId,
            userId: options.userId,
            key: options.key,
          },
        },
      });

      if (existing && new Date(existing.expiresAt).getTime() <= now.getTime()) {
        await idempotencyDelegate.delete({
          where: { id: existing.id },
        });
        existing = null;
      }

      if (existing) {
        if (existing.requestHash !== requestHash) {
          throw new IdempotencyError(
            'IDEMPOTENCY_KEY_REUSED',
            'This Idempotency-Key was already used with a different request payload',
            422
          );
        }
        if (existing.status === 'IN_PROGRESS') {
          throw new IdempotencyError(
            'IDEMPOTENCY_IN_PROGRESS',
            'A request with this Idempotency-Key is currently in progress',
            409
          );
        }
        return {
          status: existing.responseStatus ?? 200,
          body: existing.responseBody as TBody,
          replayed: true,
        };
      }

      let createdRecord: any;
      try {
        createdRecord = await idempotencyDelegate.create({
          data: {
            teamId: options.teamId,
            userId: options.userId,
            key: options.key,
            method: options.method.toUpperCase(),
            path: options.path,
            requestHash,
            status: 'IN_PROGRESS',
            expiresAt: new Date(now.getTime() + ttlMs),
          },
        });
      } catch (err) {
        if (!isUniqueConstraintError(err)) {
          throw err;
        }
        const raced = await idempotencyDelegate.findUnique({
          where: {
            teamId_userId_key: {
              teamId: options.teamId,
              userId: options.userId,
              key: options.key,
            },
          },
        });
        if (!raced) {
          throw err;
        }
        if (raced.requestHash !== requestHash) {
          throw new IdempotencyError(
            'IDEMPOTENCY_KEY_REUSED',
            'This Idempotency-Key was already used with a different request payload',
            422
          );
        }
        if (raced.status === 'IN_PROGRESS') {
          throw new IdempotencyError(
            'IDEMPOTENCY_IN_PROGRESS',
            'A request with this Idempotency-Key is currently in progress',
            409
          );
        }
        return {
          status: raced.responseStatus ?? 200,
          body: raced.responseBody as TBody,
          replayed: true,
        };
      }

      const executionResult = await options.executeInTx(tx);

      await idempotencyDelegate.update({
        where: { id: createdRecord.id },
        data: {
          status: 'COMPLETED',
          responseStatus: executionResult.status,
          responseBody: executionResult.body,
        },
      });

      return {
        ...executionResult,
        replayed: false,
      };
    },
    { maxWait: 10000, timeout: 15000 }
  );
}

export interface RunIdempotentWithExternalCallOptions<TReservation, TResult> {
  shardClient: ShardPrismaClient;
  teamId: string;
  userId: string;
  key: string;
  method: string;
  path: string;
  body: unknown;
  ttlMs?: number;
  now?: Date;
  /**
   * Phase 1 (DB Transaction 1):
   * Executed inside a short transaction (< 5ms).
   * Atomically locks team row, checks idempotency, reserves attempt, and sets status to IN_PROGRESS.
   */
  reserveInTx: (tx: any) => Promise<
    | { immediate: true; status: number; body: TResult }
    | { immediate: false; reservation: TReservation }
  >;
  /**
   * Phase 2 (Outside DB Transaction):
   * Executed with ZERO open database transactions or connection locks.
   * Performs external network call (e.g. Flutterwave API).
   */
  callExternal: (reservation: TReservation) => Promise<{ status: number; body: TResult }>;
  /**
   * Phase 3 (DB Transaction 2 - Success):
   * Executed inside a short transaction upon successful external call.
   */
  finalizeSuccessInTx?: (tx: any, reservation: TReservation, result: { status: number; body: TResult }) => Promise<void>;
  /**
   * Phase 3 (DB Transaction 2 - Failure):
   * Executed inside a short transaction if callExternal throws an error.
   */
  finalizeFailureInTx?: (tx: any, reservation: TReservation, error: unknown) => Promise<void>;
}

/**
 * Executes a write requiring external provider interaction without holding database transactions open.
 * Guarantees zero connection pool starvation during external HTTP latency/timeouts.
 */
export async function runIdempotentWithExternalCall<TReservation, TResult>(
  options: RunIdempotentWithExternalCallOptions<TReservation, TResult>
): Promise<RunIdempotentResult<TResult>> {
  const now = options.now ?? new Date();
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
  const requestHash = computeIdempotencyRequestHash(
    options.method,
    options.path,
    options.body
  );

  type Tx1Output =
    | { replayed: true; recordId: string; status: number; body: TResult }
    | {
        replayed: false;
        recordId: string | null;
        reserveResult:
          | { immediate: true; status: number; body: TResult }
          | { immediate: false; reservation: TReservation };
      };

  // Phase 1: Database Transaction 1 - Atomic Reservation (< 5ms)
  const tx1Result = await options.shardClient.$transaction<Tx1Output>(
    async (tx: any): Promise<Tx1Output> => {
      if (typeof tx.$queryRaw === 'function') {
        await tx.$queryRaw`
          SELECT "id" FROM "Team" WHERE "id" = ${options.teamId} FOR UPDATE
        `;
      }

      const idempotencyDelegate = tx.idempotencyRecord;
      if (!idempotencyDelegate) {
        const reserveResult = await options.reserveInTx(tx);
        return {
          replayed: false,
          recordId: null,
          reserveResult,
        };
      }

      let existing = await idempotencyDelegate.findUnique({
        where: {
          teamId_userId_key: {
            teamId: options.teamId,
            userId: options.userId,
            key: options.key,
          },
        },
      });

      if (existing && new Date(existing.expiresAt).getTime() <= now.getTime()) {
        await idempotencyDelegate.delete({
          where: { id: existing.id },
        });
        existing = null;
      }

      if (existing) {
        if (existing.requestHash !== requestHash) {
          throw new IdempotencyError(
            'IDEMPOTENCY_KEY_REUSED',
            'This Idempotency-Key was already used with a different request payload',
            422
          );
        }
        if (existing.status === 'IN_PROGRESS') {
          throw new IdempotencyError(
            'IDEMPOTENCY_IN_PROGRESS',
            'A request with this Idempotency-Key is currently in progress',
            409
          );
        }
        return {
          replayed: true,
          recordId: existing.id,
          status: existing.responseStatus ?? 200,
          body: existing.responseBody as TResult,
        };
      }

      let createdRecord: any;
      try {
        createdRecord = await idempotencyDelegate.create({
          data: {
            teamId: options.teamId,
            userId: options.userId,
            key: options.key,
            method: options.method.toUpperCase(),
            path: options.path,
            requestHash,
            status: 'IN_PROGRESS',
            expiresAt: new Date(now.getTime() + ttlMs),
          },
        });
      } catch (err) {
        if (!isUniqueConstraintError(err)) {
          throw err;
        }
        const raced = await idempotencyDelegate.findUnique({
          where: {
            teamId_userId_key: {
              teamId: options.teamId,
              userId: options.userId,
              key: options.key,
            },
          },
        });
        if (!raced) {
          throw err;
        }
        if (raced.requestHash !== requestHash) {
          throw new IdempotencyError(
            'IDEMPOTENCY_KEY_REUSED',
            'This Idempotency-Key was already used with a different request payload',
            422
          );
        }
        if (raced.status === 'IN_PROGRESS') {
          throw new IdempotencyError(
            'IDEMPOTENCY_IN_PROGRESS',
            'A request with this Idempotency-Key is currently in progress',
            409
          );
        }
        return {
          replayed: true,
          recordId: raced.id,
          status: raced.responseStatus ?? 200,
          body: raced.responseBody as TResult,
        };
      }

      const reserveResult = await options.reserveInTx(tx);
      if (reserveResult.immediate) {
        await idempotencyDelegate.update({
          where: { id: createdRecord.id },
          data: {
            status: 'COMPLETED',
            responseStatus: reserveResult.status,
            responseBody: reserveResult.body,
          },
        });
        return {
          replayed: false,
          recordId: createdRecord.id,
          reserveResult,
        };
      }

      return {
        replayed: false,
        recordId: createdRecord.id,
        reserveResult,
      };
    },
    { maxWait: 10000, timeout: 15000 }
  );

  // If already replayed from existing completed record
  if (tx1Result.replayed) {
    return {
      status: tx1Result.status,
      body: tx1Result.body,
      replayed: true,
    };
  }

  // If the operation resolved immediately in Phase 1 (no external call needed)
  if (tx1Result.reserveResult.immediate) {
    return {
      status: tx1Result.reserveResult.status,
      body: tx1Result.reserveResult.body,
      replayed: false,
    };
  }

  const reservation = tx1Result.reserveResult.reservation;

  // Phase 2: External HTTP call outside database transaction
  let externalResult: { status: number; body: TResult };
  try {
    externalResult = await options.callExternal(reservation);
  } catch (err) {
    // Phase 3 (Failure): Execute cleanup in separate short transaction
    try {
      await options.shardClient.$transaction(async (tx: any) => {
        if (options.finalizeFailureInTx) {
          await options.finalizeFailureInTx(tx, reservation, err);
        }
        if (tx1Result.recordId && tx.idempotencyRecord) {
          // Remove IN_PROGRESS idempotency record so caller can retry safely
          await tx.idempotencyRecord.delete({
            where: { id: tx1Result.recordId },
          }).catch(() => {});
        }
      });
    } catch (cleanupErr) {
      console.error('[IDEMPOTENCY_CLEANUP_ERROR]', cleanupErr);
    }

    throw err;
  }

  // Phase 3 (Success): Finalize idempotency record in separate short transaction
  await options.shardClient.$transaction(async (tx: any) => {
    if (options.finalizeSuccessInTx) {
      await options.finalizeSuccessInTx(tx, reservation, externalResult);
    }
    if (tx1Result.recordId && tx.idempotencyRecord) {
      await tx.idempotencyRecord.update({
        where: { id: tx1Result.recordId },
        data: {
          status: 'COMPLETED',
          responseStatus: externalResult.status,
          responseBody: externalResult.body,
        },
      });
    }
  });

  return {
    status: externalResult.status,
    body: externalResult.body,
    replayed: false,
  };
}
