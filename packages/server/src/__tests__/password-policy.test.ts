/**
 * Unified Backend Password Policy Regression Suite
 * Verifies that Registration, Change Password, and Password Reset Confirmation
 * all enforce the identical strong password policy:
 * - 10 to 128 characters
 * - At least one lowercase letter
 * - At least one uppercase letter
 * - At least one number
 * - At least one special character
 */

import { describe, it, expect } from 'vitest';
import {
  registerSchema,
  passwordResetConfirmSchema,
  loginSchema,
} from '../modules/auth/auth.schemas.js';
import { changePasswordSchema } from '../modules/settings/settings.schemas.js';
import { strongPasswordSchema } from '../modules/auth/password.policy.js';

const VALID_TOKEN = `pra_${'a'.repeat(64)}`;

const INVALID_PASSWORDS: Array<{ label: string; value: string }> = [
  { label: 'shorter than 10 characters', value: 'Ab1!short' },
  { label: 'longer than 128 characters', value: `Aa1!${'a'.repeat(125)}` },
  { label: 'missing lowercase letter', value: 'UPPERCASE123!' },
  { label: 'missing uppercase letter', value: 'lowercase123!' },
  { label: 'missing number', value: 'NoNumbersHere!' },
  { label: 'missing special character', value: 'NoSpecialChar123' },
];

const VALID_PASSWORDS: Array<{ label: string; value: string }> = [
  { label: 'standard strong password', value: 'StrongPass123!' },
  { label: 'exact minimum length (10 chars)', value: 'Abcdef12!x' },
  { label: 'exact maximum length (128 chars)', value: `Aa1!${'x'.repeat(124)}` },
];

describe('Unified Backend Password Policy (strongPasswordSchema)', () => {
  it.each(INVALID_PASSWORDS)('rejects password $label', ({ value }) => {
    const res = strongPasswordSchema.safeParse(value);
    expect(res.success).toBe(false);
  });

  it.each(VALID_PASSWORDS)('accepts password $label', ({ value }) => {
    const res = strongPasswordSchema.safeParse(value);
    expect(res.success).toBe(true);
  });
});

describe('Registration Schema (registerSchema)', () => {
  it.each(INVALID_PASSWORDS)('rejects registration with password $label', ({ value }) => {
    const res = registerSchema.safeParse({
      displayName: 'Jane Doe',
      email: 'jane@example.com',
      password: value,
      confirmPassword: value,
    });
    expect(res.success).toBe(false);
  });

  it.each(VALID_PASSWORDS)('accepts registration with $label', ({ value }) => {
    const res = registerSchema.safeParse({
      displayName: 'Jane Doe',
      email: 'jane@example.com',
      password: value,
      confirmPassword: value,
    });
    expect(res.success).toBe(true);
  });

  it('rejects password confirmation mismatch', () => {
    const res = registerSchema.safeParse({
      displayName: 'Jane Doe',
      email: 'jane@example.com',
      password: 'StrongPass123!',
      confirmPassword: 'DifferentPass123!',
    });
    expect(res.success).toBe(false);
  });
});

describe('Change Password Schema (changePasswordSchema)', () => {
  it.each(INVALID_PASSWORDS)('rejects change-password with newPassword $label', ({ value }) => {
    const res = changePasswordSchema.safeParse({
      currentPassword: 'OldPassword1!',
      newPassword: value,
    });
    expect(res.success).toBe(false);
  });

  it.each(VALID_PASSWORDS)('accepts change-password with $label', ({ value }) => {
    const res = changePasswordSchema.safeParse({
      currentPassword: 'legacy-password',
      newPassword: value,
    });
    expect(res.success).toBe(true);
  });
});

describe('Password Reset Confirmation Schema (passwordResetConfirmSchema)', () => {
  it.each(INVALID_PASSWORDS)('rejects password reset with newPassword $label', ({ value }) => {
    const res = passwordResetConfirmSchema.safeParse({
      resetAuthToken: VALID_TOKEN,
      newPassword: value,
      confirmPassword: value,
    });
    expect(res.success).toBe(false);
  });

  it.each(VALID_PASSWORDS)('accepts password reset with $label', ({ value }) => {
    const res = passwordResetConfirmSchema.safeParse({
      resetAuthToken: VALID_TOKEN,
      newPassword: value,
      confirmPassword: value,
    });
    expect(res.success).toBe(true);
  });

  it('rejects password confirmation mismatch on reset', () => {
    const res = passwordResetConfirmSchema.safeParse({
      resetAuthToken: VALID_TOKEN,
      newPassword: 'StrongPass123!',
      confirmPassword: 'OtherStrongPass123!',
    });
    expect(res.success).toBe(false);
  });
});

describe('Login Schema Compatibility', () => {
  it('continues accepting non-empty legacy passwords on login', () => {
    const res = loginSchema.safeParse({
      email: 'legacy@example.com',
      password: 'oldpassword123',
    });
    expect(res.success).toBe(true);
  });
});
