import argon2 from 'argon2';

/**
 * Pre-computed Argon2id dummy hash for timing attack mitigation (T-AUTH-11).
 * Generated with standard Argon2id parameters (m=65536, t=3, p=1).
 */
const DUMMY_HASH =
  '$argon2id$v=19$m=65536,t=3,p=1$c29tZXNhbHRmb3JkdW1teXZlcmlmeQ$uUjVj1uX6U5Jv6R9zQZ6qYQ7F3l33KxH4yW2b1Xy9rI';

export const ARGON2_PARAMS = {
  memoryCost: 65536, // 64 MiB (retained per security policy — never weakened)
  timeCost: 3,       // 3 iterations
  parallelism: 1,    // 1 lane
} as const;

/**
 * Bounded Argon2id concurrency gate protecting 512 MB cloud containers from OOM
 * when concurrent login/registration requests arrive simultaneously.
 * At 64 MiB per Argon2id call, maxConcurrency = 4 bounds working RAM to <= 256 MiB.
 */
function resolveDefaultMaxConcurrency(): number {
  const raw = process.env.ARGON2_MAX_CONCURRENCY;
  const parsed = raw ? parseInt(raw, 10) : NaN;
  if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 16) {
    return parsed;
  }
  return 4;
}

let maxArgon2Concurrency = resolveDefaultMaxConcurrency();
let activeArgon2Count = 0;
const argon2WaitQueue: Array<() => void> = [];

export function getArgon2ConcurrencyStats(): {
  active: number;
  queued: number;
  maxConcurrency: number;
} {
  return {
    active: activeArgon2Count,
    queued: argon2WaitQueue.length,
    maxConcurrency: maxArgon2Concurrency,
  };
}

export function configureArgon2MaxConcurrency(limit?: number): number {
  const resolved =
    typeof limit === 'number' && Number.isFinite(limit)
      ? Math.max(1, Math.min(16, Math.floor(limit)))
      : resolveDefaultMaxConcurrency();
  maxArgon2Concurrency = resolved;
  return maxArgon2Concurrency;
}

export function setArgon2MaxConcurrencyForTesting(limit: number): void {
  maxArgon2Concurrency = Math.max(1, Math.min(16, Math.floor(limit)));
}

export async function runWithArgon2Slot<T>(task: () => Promise<T>): Promise<T> {
  if (activeArgon2Count >= maxArgon2Concurrency) {
    await new Promise<void>((resolve) => {
      argon2WaitQueue.push(resolve);
    });
  }
  activeArgon2Count += 1;
  try {
    return await task();
  } finally {
    activeArgon2Count -= 1;
    const next = argon2WaitQueue.shift();
    if (next) {
      next();
    }
  }
}

/**
 * Hashes a plaintext password using Argon2id with cryptographically secure parameters.
 * Enforces PRD FR-002 & AR-02 while bounding concurrent RAM usage.
 */
export async function hashPassword(password: string): Promise<string> {
  return runWithArgon2Slot(() =>
    argon2.hash(password, {
      type: argon2.argon2id,
      memoryCost: ARGON2_PARAMS.memoryCost,
      timeCost: ARGON2_PARAMS.timeCost,
      parallelism: ARGON2_PARAMS.parallelism,
    })
  );
}

/**
 * Verifies a plaintext password against an Argon2id hash.
 */
export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  try {
    return await runWithArgon2Slot(() => argon2.verify(hash, password));
  } catch {
    return false;
  }
}

/**
 * Executes a dummy Argon2id verification when a user is not found or when a duplicate
 * email is registered, mitigating timing-based account enumeration attacks per PRD Section 5.1 & T-AUTH-11.
 * Always returns false.
 *
 * NOTE: If Argon2 verification fails, timing defense is degraded for that specific request (<1ms return),
 * but unauthorized access is never granted. Emits a fixed, sanitized [SECURITY_ALERT] diagnostic.
 */
export async function dummyVerifyPassword(): Promise<boolean> {
  try {
    await runWithArgon2Slot(() => argon2.verify(DUMMY_HASH, 'dummy-comparison-password-for-timing'));
  } catch {
    // Fixed static diagnostic. Zero dynamic exception messages, memory dumps, or secrets logged.
    console.error('[SECURITY_ALERT] Dummy password verification failed; timing defense degraded.');
  }
  return false;
}
