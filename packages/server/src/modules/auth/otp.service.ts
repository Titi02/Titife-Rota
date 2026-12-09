import crypto from 'node:crypto';

export type OtpPurpose = 'EMAIL_VERIFICATION' | 'PASSWORD_RESET';

export const OTP_CONFIG = {
  CODE_LENGTH: 6,
  EXPIRATION_MS: 10 * 60 * 1000, // 10 minutes
  RESEND_COOLDOWN_MS: 60 * 1000, // 60 seconds
  MAX_ATTEMPTS: 5,
  RESET_GRANT_EXPIRATION_MS: 5 * 60 * 1000, // 5 minutes
} as const;

/**
 * Generates a cryptographically random 6-digit numeric OTP code.
 */
export function generateNumericOtp(): string {
  return crypto.randomInt(0, 1000000).toString().padStart(OTP_CONFIG.CODE_LENGTH, '0');
}

/**
 * Computes a keyed HMAC-SHA256 hash over user, purpose, challenge ID, and OTP.
 * Prevents rainbow table attacks and cross-context replay.
 */
export function computeOtpHash(
  pepper: string,
  userId: string,
  purpose: OtpPurpose,
  challengeId: string,
  otp: string
): string {
  if (!pepper || pepper.length !== 64) {
    throw new Error('[FATAL] AUTH_OTP_PEPPER must be a 64-character hex string.');
  }
  const payload = `${userId}:${purpose}:${challengeId}:${otp}`;
  return crypto.createHmac('sha256', pepper).update(payload).digest('hex');
}

/**
 * Constant-time comparison of a submitted OTP against the stored HMAC-SHA256 hash.
 */
export function verifyOtpHash(
  pepper: string,
  userId: string,
  purpose: OtpPurpose,
  challengeId: string,
  candidateOtp: string,
  expectedHash: string
): boolean {
  if (!candidateOtp || candidateOtp.length !== OTP_CONFIG.CODE_LENGTH || !expectedHash) {
    return false;
  }
  const candidateHash = computeOtpHash(pepper, userId, purpose, challengeId, candidateOtp);
  try {
    const candidateBuf = Buffer.from(candidateHash, 'hex');
    const expectedBuf = Buffer.from(expectedHash, 'hex');
    if (candidateBuf.length !== expectedBuf.length) {
      return false;
    }
    return crypto.timingSafeEqual(candidateBuf, expectedBuf);
  } catch {
    return false;
  }
}

/**
 * Generates a high-entropy, purpose-bound, single-use password reset authorization grant.
 * The raw token is delivered once to the client in memory; only its SHA-256 hash is persisted.
 */
export function generateResetGrantToken(): { rawToken: string; tokenHash: string } {
  const rawToken = `pra_${crypto.randomBytes(32).toString('hex')}`;
  const tokenHash = hashResetGrantToken(rawToken);
  return { rawToken, tokenHash };
}

/**
 * Computes the SHA-256 hash of a reset authorization grant token.
 */
export function hashResetGrantToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

/**
 * Constant-time verification of a reset authorization grant token.
 */
export function verifyResetGrantToken(rawToken: string, expectedHash: string): boolean {
  if (!rawToken || !expectedHash || !rawToken.startsWith('pra_')) {
    return false;
  }
  const candidateHash = hashResetGrantToken(rawToken);
  try {
    const candidateBuf = Buffer.from(candidateHash, 'hex');
    const expectedBuf = Buffer.from(expectedHash, 'hex');
    if (candidateBuf.length !== expectedBuf.length) {
      return false;
    }
    return crypto.timingSafeEqual(candidateBuf, expectedBuf);
  } catch {
    return false;
  }
}
