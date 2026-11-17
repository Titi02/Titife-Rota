import argon2 from 'argon2';

/**
 * Pre-computed Argon2id dummy hash for timing attack mitigation (T-AUTH-11).
 * Generated with standard Argon2id parameters (m=65536, t=3, p=1).
 */
const DUMMY_HASH =
  '$argon2id$v=19$m=65536,t=3,p=1$c29tZXNhbHRmb3JkdW1teXZlcmlmeQ$uUjVj1uX6U5Jv6R9zQZ6qYQ7F3l33KxH4yW2b1Xy9rI';

/**
 * Hashes a plaintext password using Argon2id with cryptographically secure parameters.
 * Enforces PRD FR-002 & AR-02.
 */
export async function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: 65536, // 64 MB
    timeCost: 3,       // 3 iterations
    parallelism: 1,    // 1 lane
  });
}

/**
 * Verifies a plaintext password against an Argon2id hash.
 */
export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, password);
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
    await argon2.verify(DUMMY_HASH, 'dummy-comparison-password-for-timing');
  } catch {
    // Fixed static diagnostic. Zero dynamic exception messages, memory dumps, or secrets logged.
    console.error('[SECURITY_ALERT] Dummy password verification failed; timing defense degraded.');
  }
  return false;
}
