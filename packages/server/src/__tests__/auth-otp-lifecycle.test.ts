import { describe, it, expect } from 'vitest';
import crypto from 'node:crypto';
import {
  generateNumericOtp,
  computeOtpHash,
  verifyOtpHash,
  generateResetGrantToken,
  hashResetGrantToken,
  verifyResetGrantToken,
  OTP_CONFIG,
} from '../modules/auth/otp.service.js';

describe('OTP Crypto & Lifecycle Engine (AUTH-001 Revision 3)', () => {
  const testPepper = crypto.randomBytes(32).toString('hex'); // 64 hex chars
  const testUserId = 'u0000000-0000-4000-8000-000000000001';
  const testChallengeId = 'c0000000-0000-4000-8000-000000000001';

  it('enforces exact approved timeout and attempt constants', () => {
    expect(OTP_CONFIG.CODE_LENGTH).toBe(6);
    expect(OTP_CONFIG.EXPIRATION_MS).toBe(10 * 60 * 1000); // 10 minutes
    expect(OTP_CONFIG.RESEND_COOLDOWN_MS).toBe(60 * 1000); // 60 seconds
    expect(OTP_CONFIG.MAX_ATTEMPTS).toBe(5); // 5 attempts
    expect(OTP_CONFIG.RESET_GRANT_EXPIRATION_MS).toBe(5 * 60 * 1000); // 5 minutes
  });

  it('generates a 6-digit numeric OTP with zero-padding', () => {
    for (let i = 0; i < 50; i++) {
      const code = generateNumericOtp();
      expect(code).toMatch(/^[0-9]{6}$/);
      expect(code.length).toBe(6);
    }
  });

  it('computes deterministic HMAC-SHA256 keyed hash', () => {
    const code = '123456';
    const hash1 = computeOtpHash(testPepper, testUserId, 'EMAIL_VERIFICATION', testChallengeId, code);
    const hash2 = computeOtpHash(testPepper, testUserId, 'EMAIL_VERIFICATION', testChallengeId, code);
    expect(hash1).toBe(hash2);
    expect(hash1).toMatch(/^[0-9a-f]{64}$/);
  });

  it('verifies valid OTP successfully with constant-time equality', () => {
    const code = '654321';
    const expectedHash = computeOtpHash(testPepper, testUserId, 'PASSWORD_RESET', testChallengeId, code);
    const isValid = verifyOtpHash(testPepper, testUserId, 'PASSWORD_RESET', testChallengeId, code, expectedHash);
    expect(isValid).toBe(true);
  });

  it('rejects incorrect OTP code', () => {
    const correctCode = '654321';
    const wrongCode = '654320';
    const expectedHash = computeOtpHash(testPepper, testUserId, 'PASSWORD_RESET', testChallengeId, correctCode);
    const isValid = verifyOtpHash(testPepper, testUserId, 'PASSWORD_RESET', testChallengeId, wrongCode, expectedHash);
    expect(isValid).toBe(false);
  });

  it('rejects OTP when purpose differs (cross-purpose replay defense)', () => {
    const code = '789012';
    const emailVerifyHash = computeOtpHash(testPepper, testUserId, 'EMAIL_VERIFICATION', testChallengeId, code);
    const isValidForReset = verifyOtpHash(testPepper, testUserId, 'PASSWORD_RESET', testChallengeId, code, emailVerifyHash);
    expect(isValidForReset).toBe(false);
  });

  it('rejects OTP when challengeId differs (cross-challenge replay defense)', () => {
    const code = '789012';
    const otherChallengeId = 'c0000000-0000-4000-8000-000000000002';
    const hash1 = computeOtpHash(testPepper, testUserId, 'EMAIL_VERIFICATION', testChallengeId, code);
    const isValidForOther = verifyOtpHash(testPepper, testUserId, 'EMAIL_VERIFICATION', otherChallengeId, code, hash1);
    expect(isValidForOther).toBe(false);
  });

  it('rejects OTP when userId differs (account binding defense)', () => {
    const code = '789012';
    const otherUserId = 'u0000000-0000-4000-8000-000000000002';
    const hash1 = computeOtpHash(testPepper, testUserId, 'EMAIL_VERIFICATION', testChallengeId, code);
    const isValidForOtherUser = verifyOtpHash(testPepper, otherUserId, 'EMAIL_VERIFICATION', testChallengeId, code, hash1);
    expect(isValidForOtherUser).toBe(false);
  });

  it('generates high-entropy reset grant with pra_ prefix and SHA-256 hash', () => {
    const grant = generateResetGrantToken();
    expect(grant.rawToken).toMatch(/^pra_[0-9a-f]{64}$/);
    expect(grant.tokenHash).toBe(hashResetGrantToken(grant.rawToken));
    expect(grant.tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('verifies valid reset grant token', () => {
    const grant = generateResetGrantToken();
    expect(verifyResetGrantToken(grant.rawToken, grant.tokenHash)).toBe(true);
  });

  it('rejects tampered reset grant token', () => {
    const grant = generateResetGrantToken();
    const tampered = grant.rawToken.slice(0, -1) + (grant.rawToken.endsWith('a') ? 'b' : 'a');
    expect(verifyResetGrantToken(tampered, grant.tokenHash)).toBe(false);
  });

  it('rejects reset grant without pra_ prefix', () => {
    const fakeToken = crypto.randomBytes(32).toString('hex');
    const fakeHash = crypto.createHash('sha256').update(fakeToken).digest('hex');
    expect(verifyResetGrantToken(fakeToken, fakeHash)).toBe(false);
  });
});
