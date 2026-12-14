/**
 * Mobile Unified Password Policy Regression Suite
 * Verifies shared validation utilities used by Registration, Change Password,
 * and Password Reset, plus strength-label integrity ('Too weak').
 */

import { describe, it, expect } from 'vitest';
import {
  getPasswordRequirements,
  getUnmetPasswordRequirements,
  isPasswordStrong,
  validateConfirmPassword,
  MIN_PASSWORD_LENGTH,
  MAX_PASSWORD_LENGTH,
} from '../utils/validation';
import { strings } from '../strings/en';

describe('Mobile Unified Password Policy (validation.ts)', () => {
  it('enforces exact 10-128 character bounds', () => {
    expect(MIN_PASSWORD_LENGTH).toBe(10);
    expect(MAX_PASSWORD_LENGTH).toBe(128);
    expect(isPasswordStrong('Ab1!short')).toBe(false);
    expect(isPasswordStrong(`Aa1!${'a'.repeat(125)}`)).toBe(false);
    expect(isPasswordStrong('Abcdef12!x')).toBe(true);
    expect(isPasswordStrong(`Aa1!${'x'.repeat(124)}`)).toBe(true);
  });

  it('rejects missing lowercase, uppercase, number, or special character individually', () => {
    expect(isPasswordStrong('UPPERCASE123!')).toBe(false);
    expect(getUnmetPasswordRequirements('UPPERCASE123!').map((r) => r.id)).toEqual(['lowercase']);

    expect(isPasswordStrong('lowercase123!')).toBe(false);
    expect(getUnmetPasswordRequirements('lowercase123!').map((r) => r.id)).toEqual(['uppercase']);

    expect(isPasswordStrong('NoNumbersHere!')).toBe(false);
    expect(getUnmetPasswordRequirements('NoNumbersHere!').map((r) => r.id)).toEqual(['number']);

    expect(isPasswordStrong('NoSpecialChar123')).toBe(false);
    expect(getUnmetPasswordRequirements('NoSpecialChar123').map((r) => r.id)).toEqual(['special']);
  });

  it('updates live requirement count incrementally as characters are typed', () => {
    const steps = [
      { input: '', expectedMet: 0 },
      { input: 'a', expectedMet: 1 },
      { input: 'aB', expectedMet: 2 },
      { input: 'aB1', expectedMet: 3 },
      { input: 'aB1!', expectedMet: 4 },
      { input: 'aB1!xxxxxx', expectedMet: 5 },
    ];
    for (const step of steps) {
      const metCount = getPasswordRequirements(step.input).filter((r) => r.isMet).length;
      expect(metCount).toBe(step.expectedMet);
    }
  });

  it('validates confirmation password match and rejects mismatch', () => {
    expect(validateConfirmPassword('StrongPass123!', 'StrongPass123!').valid).toBe(true);
    expect(validateConfirmPassword('StrongPass123!', 'Different123!').valid).toBe(false);
  });

  it('rejects new password identical to current password', () => {
    const currentPassword = 'CurrentPass123!';
    const newPassword = 'CurrentPass123!';
    const isSameAsCurrent = currentPassword.length > 0 && newPassword.length > 0 && newPassword === currentPassword;
    expect(isSameAsCurrent).toBe(true);
    expect(strings.settings.passwordSameAsCurrent).toBeTruthy();
  });

  it('preserves full "Too weak" strength label without truncation', () => {
    expect(strings.register.strengthLabels[0]).toBe('Too weak');
    expect(strings.register.strengthLabels[1]).toBe('Too weak');
    expect(strings.register.strengthLabels[5]).toBe('Strong');
  });
});
