/**
 * Rota Mobile — Authentication Form & Onboarding Validation Tests
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 8 & Section 12
 * Rule: Validates all client-side validation rules, required-field errors,
 * real-time feedback, and boundary conditions.
 */

import { describe, it, expect } from 'vitest';
import * as validateUtils from '../utils/validation';
import {
  isFieldEmpty,
  getRequiredFieldError,
  validateName,
  validateFullName,
  validateEmail,
  getPasswordRequirements,
  getUnmetPasswordRequirements,
  isPasswordStrong,
  validateRegistrationPassword,
  validateConfirmPassword,
  validateRegistration,
  validateSignInPassword,
  validateSignIn,
  validateTeamCreation,
  validateInviteToken,
  validateVerificationToken,
  validateResetToken,
  validatePasswordResetForm,
} from '../utils/validation';


describe('Mobile Authentication Client-Side Validation', () => {
  describe('1. Required-Field Validation ({label} Field Cannot Be Empty)', () => {
    it('formats required field error as "{label} Field Cannot Be Empty"', () => {
      expect(getRequiredFieldError('Full Name')).toBe('Full Name Field Cannot Be Empty');
      expect(getRequiredFieldError('Email')).toBe('Email Field Cannot Be Empty');
      expect(getRequiredFieldError('Password')).toBe('Password Field Cannot Be Empty');
      expect(getRequiredFieldError('Confirm Password')).toBe('Confirm Password Field Cannot Be Empty');
      expect(getRequiredFieldError('Name')).toBe('Name Field Cannot Be Empty');
    });

    it('identifies empty strings, whitespace-only strings, null, and undefined as empty', () => {
      expect(isFieldEmpty('')).toBe(true);
      expect(isFieldEmpty(' ')).toBe(true);
      expect(isFieldEmpty('   \t  \n  ')).toBe(true);
      expect(isFieldEmpty(null)).toBe(true);
      expect(isFieldEmpty(undefined)).toBe(true);
    });

    it('identifies trimmed non-empty text as not empty', () => {
      expect(isFieldEmpty('a')).toBe(false);
      expect(isFieldEmpty('  Jane Doe  ')).toBe(false);
      expect(isFieldEmpty('password123')).toBe(false);
    });
  });

  describe('2. Name Field Validation (Standalone)', () => {
    it('rejects empty or whitespace-only name with required field message', () => {
      const resEmpty = validateName('');
      expect(resEmpty.valid).toBe(false);
      expect(resEmpty.error).toBe('Name Field Cannot Be Empty');

      const resSpaces = validateName('   ');
      expect(resSpaces.valid).toBe(false);
      expect(resSpaces.error).toBe('Name Field Cannot Be Empty');
    });

    it('rejects numbers and special characters with "Name Must Use Only Letters"', () => {
      const resNum = validateName('Alex1');
      expect(resNum.valid).toBe(false);
      expect(resNum.error).toBe('Name Must Use Only Letters');

      const resSymbol = validateName('Alex@');
      expect(resSymbol.valid).toBe(false);
      expect(resSymbol.error).toBe('Name Must Use Only Letters');

      const resUnderscore = validateName('Alex_Smith');
      expect(resUnderscore.valid).toBe(false);
      expect(resUnderscore.error).toBe('Name Must Use Only Letters');
    });

    it('accepts letters and spaces between words', () => {
      expect(validateName('Alex').valid).toBe(true);
      expect(validateName('Mary Jane').valid).toBe(true);
    });
  });

  describe('3. Full Name Validation — Create Account', () => {
    it('rejects empty and whitespace-only with "Full Name Field Cannot Be Empty"', () => {
      const res = validateFullName('');
      expect(res.valid).toBe(false);
      expect(res.error).toBe('Full Name Field Cannot Be Empty');

      const resSpaces = validateFullName('   ');
      expect(resSpaces.valid).toBe(false);
      expect(resSpaces.error).toBe('Full Name Field Cannot Be Empty');
    });

    it('immediately rejects numbers and special characters with "Full Name Must Use Only Letters"', () => {
      expect(validateFullName('Jane1 Doe').error).toBe('Full Name Must Use Only Letters');
      expect(validateFullName('Jane@Doe').error).toBe('Full Name Must Use Only Letters');
      expect(validateFullName('Jane-Doe').error).toBe('Full Name Must Use Only Letters');
      expect(validateFullName('123 456').error).toBe('Full Name Must Use Only Letters');
    });

    it('requires at least two words when checkWords=true', () => {
      const singleWord = validateFullName('Jane', true);
      expect(singleWord.valid).toBe(false);
      expect(singleWord.error).toBe('Full Name Must Contain At Least Two Words');
    });

    it('ensures trailing space alone does not satisfy the two-word requirement', () => {
      const trailingSpace = validateFullName('Jane   ', true);
      expect(trailingSpace.valid).toBe(false);
      expect(trailingSpace.error).toBe('Full Name Must Contain At Least Two Words');
    });

    it('accepts full names with exactly two words', () => {
      const res = validateFullName('Jane Doe', true);
      expect(res.valid).toBe(true);
      expect(res.error).toBeUndefined();
    });

    it('accepts full names with three and more than three words', () => {
      expect(validateFullName('Mary Jane Watson', true).valid).toBe(true);
      expect(validateFullName('Alexander Boris de Pfeffel Johnson', true).valid).toBe(true);
      expect(validateFullName('Juan Carlos Antonio de la Cruz', true).valid).toBe(true);
    });

    it('enforces backend length bounds (2 to 60 characters)', () => {
      // 1 char
      expect(validateFullName('A', false).error).toBe('Full name must be at least 2 characters');

      // 60 chars
      const name60 = 'Jane ' + 'Doe '.repeat(13) + 'Doe'; // 5 + 52 + 3 = 60
      expect(name60.length).toBe(60);
      expect(validateFullName(name60, true).valid).toBe(true);

      // 61 chars
      const name61 = name60 + 'e';
      expect(name61.length).toBe(61);
      expect(validateFullName(name61, true).error).toBe('Full name cannot exceed 60 characters');
    });
  });

  describe('4. Email Validation (Real-Time & Format)', () => {
    it('returns "Email Field Cannot Be Empty" when empty or whitespace', () => {
      expect(validateEmail('').error).toBe('Email Field Cannot Be Empty');
      expect(validateEmail('   ').error).toBe('Email Field Cannot Be Empty');
    });

    it('returns "Enter A Valid Email Address" for malformed emails', () => {
      expect(validateEmail('plainaddress').error).toBe('Enter A Valid Email Address');
      expect(validateEmail('user@').error).toBe('Enter A Valid Email Address');
      expect(validateEmail('@domain.com').error).toBe('Enter A Valid Email Address');
      expect(validateEmail('user@domain').error).toBe('Enter A Valid Email Address');
      expect(validateEmail('user@domain.c').error).toBe('Enter A Valid Email Address'); // TLD < 2 chars
      expect(validateEmail('two@@signs.com').error).toBe('Enter A Valid Email Address');
      expect(validateEmail('user name@domain.com').error).toBe('Enter A Valid Email Address');
    });

    it('accepts valid email addresses with subdomains, tags, and surrounding whitespace', () => {
      expect(validateEmail('staff@example.com').valid).toBe(true);
      expect(validateEmail('dr.smith@clinic.co.uk').valid).toBe(true);
      expect(validateEmail('user+billing@restaurant.org').valid).toBe(true);
      expect(validateEmail('  owner@bistro.com  ').valid).toBe(true);
    });
  });

  describe('5. Password Requirements (Real-time Checklist & Length Last)', () => {
    it('evaluates all 5 requirements in correct order with length guaranteed last', () => {
      const reqs = getPasswordRequirements('');
      expect(reqs).toHaveLength(5);
      expect(reqs[0].id).toBe('lowercase');
      expect(reqs[1].id).toBe('uppercase');
      expect(reqs[2].id).toBe('number');
      expect(reqs[3].id).toBe('special');
      expect(reqs[4].id).toBe('length'); // MUST be last
      expect(reqs[4].label).toBe('At least 10 characters');
    });

    it('returns all requirements as unmet for an empty password', () => {
      const unmet = getUnmetPasswordRequirements('');
      expect(unmet).toHaveLength(5);
      expect(unmet[unmet.length - 1].id).toBe('length');
    });

    it('removes requirements individually as they are satisfied while keeping length last', () => {
      // Add lowercase
      let unmet = getUnmetPasswordRequirements('abc');
      expect(unmet.map((r) => r.id)).toEqual(['uppercase', 'number', 'special', 'length']);

      // Add uppercase
      unmet = getUnmetPasswordRequirements('abcD');
      expect(unmet.map((r) => r.id)).toEqual(['number', 'special', 'length']);

      // Add number
      unmet = getUnmetPasswordRequirements('abcD1');
      expect(unmet.map((r) => r.id)).toEqual(['special', 'length']);

      // Add special character (only length remains)
      unmet = getUnmetPasswordRequirements('abcD1!');
      expect(unmet.map((r) => r.id)).toEqual(['length']);
      expect(unmet[0].label).toBe('At least 10 characters');

      // Satisfy length (>= 10 chars)
      unmet = getUnmetPasswordRequirements('abcD1!long');
      expect(unmet).toHaveLength(0);
      expect(isPasswordStrong('abcD1!long')).toBe(true);
    });

    it('boundary: 9 characters fails length, 10 characters satisfies length', () => {
      // 9 chars with all 4 other requirements met
      const pass9 = 'Abc1!long'; // 9 chars
      expect(pass9.length).toBe(9);
      const unmet9 = getUnmetPasswordRequirements(pass9);
      expect(unmet9).toHaveLength(1);
      expect(unmet9[0].id).toBe('length');
      expect(isPasswordStrong(pass9)).toBe(false);

      // 10 chars
      const pass10 = 'Abc1!long0'; // 10 chars
      expect(pass10.length).toBe(10);
      expect(getUnmetPasswordRequirements(pass10)).toHaveLength(0);
      expect(isPasswordStrong(pass10)).toBe(true);
    });

    it('boundary: 128 characters satisfies length, 129 characters fails length', () => {
      const pass128 = 'Abc1!' + 'x'.repeat(123);
      expect(pass128.length).toBe(128);
      expect(isPasswordStrong(pass128)).toBe(true);

      const pass129 = pass128 + 'x';
      expect(pass129.length).toBe(129);
      expect(isPasswordStrong(pass129)).toBe(false);
    });
  });

  describe('6. Confirm Password Validation', () => {
    it('returns "Confirm Password Field Cannot Be Empty" when empty', () => {
      expect(validateConfirmPassword('Secret123!', '').error).toBe('Confirm Password Field Cannot Be Empty');
      expect(validateConfirmPassword('Secret123!', '   ').error).toBe('Confirm Password Field Cannot Be Empty');
    });

    it('returns "Passwords do not match" when values differ', () => {
      const res = validateConfirmPassword('Secret123!', 'Different123!');
      expect(res.valid).toBe(false);
      expect(res.error).toBe('Passwords do not match');
    });

    it('accepts matching confirm password', () => {
      const res = validateConfirmPassword('Secret123!', 'Secret123!');
      expect(res.valid).toBe(true);
      expect(res.error).toBeUndefined();
    });
  });

  describe('7. Sign-In Form Validation (Decoupled from Registration Rules)', () => {
    it('rejects empty password on sign-in with "Password Field Cannot Be Empty"', () => {
      expect(validateSignInPassword('').error).toBe('Password Field Cannot Be Empty');
      expect(validateSignInPassword('   ').error).toBe('Password Field Cannot Be Empty');
    });

    it('allows shorter passwords on sign-in without enforcing registration strength rules', () => {
      expect(validateSignInPassword('simple').valid).toBe(true);
      expect(validateSignInPassword('12345').valid).toBe(true);
    });

    it('validates sign-in composite form', () => {
      // Both empty
      const emptyRes = validateSignIn({ email: '', password: '' });
      expect(emptyRes.valid).toBe(false);
      expect(emptyRes.errors.email).toBe('Email Field Cannot Be Empty');
      expect(emptyRes.errors.password).toBe('Password Field Cannot Be Empty');

      // Invalid email
      const badEmailRes = validateSignIn({ email: 'bad-email', password: 'mypassword' });
      expect(badEmailRes.valid).toBe(false);
      expect(badEmailRes.errors.email).toBe('Enter A Valid Email Address');
      expect(badEmailRes.errors.password).toBeUndefined();

      // Valid
      const validRes = validateSignIn({ email: 'user@example.com', password: 'anypassword' });
      expect(validRes.valid).toBe(true);
      expect(Object.keys(validRes.errors)).toHaveLength(0);
    });
  });

  describe('8. Registration Composite Form Validation', () => {
    it('returns required-field errors for all fields when submitted empty', () => {
      const res = validateRegistration({
        displayName: '',
        email: '',
        password: '',
        confirmPassword: '',
      });

      expect(res.valid).toBe(false);
      expect(res.errors.displayName).toBe('Full Name Field Cannot Be Empty');
      expect(res.errors.email).toBe('Email Field Cannot Be Empty');
      expect(res.errors.password).toBe('Password Field Cannot Be Empty');
      expect(res.errors.confirmPassword).toBe('Confirm Password Field Cannot Be Empty');
    });

    it('accepts complete, valid registration input', () => {
      const res = validateRegistration({
        displayName: 'Jane Doe',
        email: 'jane@example.com',
        password: 'Password123!',
        confirmPassword: 'Password123!',
      });

      expect(res.valid).toBe(true);
      expect(Object.keys(res.errors)).toHaveLength(0);
    });
  });

  describe('9. Team Creation Validation', () => {
    it('requires team name between 2 and 60 characters matching FR-018', () => {
      expect(validateTeamCreation('').valid).toBe(false);
      expect(validateTeamCreation('A').valid).toBe(false);
      expect(validateTeamCreation('Bistro Team').valid).toBe(true);
      expect(validateTeamCreation('T'.repeat(60)).valid).toBe(true);

      const tooLong = validateTeamCreation('T'.repeat(61));
      expect(tooLong.valid).toBe(false);
      expect(tooLong.error).toContain('cannot exceed 60 characters');
    });

    it('enforces email 254-char bound and invite token validation', () => {
      const longEmail = `${'a'.repeat(246)}@test.com`; // 255 chars
      expect(longEmail.length).toBe(255);
      const emailRes = validateEmail(longEmail);
      expect(emailRes.valid).toBe(false);
      expect(emailRes.error).toContain('cannot exceed 254');

      expect(validateInviteToken('').valid).toBe(false);
      expect(validateInviteToken('abc').error).toContain('incomplete');
      expect(validateInviteToken('bad token').error).toContain('whitespace');
      expect(validateInviteToken('team123.secretTokenValue').valid).toBe(true);
    });

    it('reports password > 128 chars clearly matching server Zod registerSchema', () => {
      const tooLongPass = 'Aa1!' + 'x'.repeat(125);
      expect(tooLongPass.length).toBe(129);
      const res = validateRegistrationPassword(tooLongPass);
      expect(res.valid).toBe(false);
      expect(res.error).toContain('cannot exceed 128 characters');
    });
  });

  describe('10. Email Verification Token Validation', () => {
    it('rejects empty or whitespace token with required field message', () => {
      const res = validateVerificationToken('');
      expect(res.valid).toBe(false);
      expect(res.error).toBe('Verification Token Field Cannot Be Empty');

      const resSpace = validateVerificationToken('   ');
      expect(resSpace.valid).toBe(false);
      expect(resSpace.error).toBe('Verification Token Field Cannot Be Empty');
    });

    it('rejects tokens that do not start with ev_', () => {
      const res = validateVerificationToken('token_1234567890abcdef1234567890abcdef');
      expect(res.valid).toBe(false);
      expect(res.error).toBe('Invalid verification token: must start with ev_');
    });

    it('rejects tokens shorter than 35 characters', () => {
      const res = validateVerificationToken('ev_short_token');
      expect(res.valid).toBe(false);
      expect(res.error).toBe('Verification token must be at least 35 characters');
    });

    it('accepts valid verification token starting with ev_ and length >= 35', () => {
      const validToken = 'ev_' + 'a'.repeat(32); // length 35
      const res = validateVerificationToken(validToken);
      expect(res.valid).toBe(true);
      expect(res.error).toBeUndefined();
    });
  });

  describe('11. Password Reset Token Validation', () => {
    it('rejects empty or whitespace token with required field message', () => {
      const res = validateResetToken('');
      expect(res.valid).toBe(false);
      expect(res.error).toBe('Reset Token Field Cannot Be Empty');

      const resSpace = validateResetToken('   ');
      expect(resSpace.valid).toBe(false);
      expect(resSpace.error).toBe('Reset Token Field Cannot Be Empty');
    });

    it('rejects tokens shorter than 32 characters', () => {
      const res = validateResetToken('too_short_reset_token');
      expect(res.valid).toBe(false);
      expect(res.error).toBe('Reset token must be at least 32 characters');
    });

    it('accepts valid 32+ character reset token', () => {
      const validToken = 'f'.repeat(32);
      const res = validateResetToken(validToken);
      expect(res.valid).toBe(true);
      expect(res.error).toBeUndefined();
    });
  });

  describe('12. Password Reset Composite Form Validation', () => {
    it('returns errors for all empty fields', () => {
      const res = validatePasswordResetForm({
        token: '',
        newPassword: '',
        confirmPassword: '',
      });
      expect(res.valid).toBe(false);
      expect(res.errors.token).toBe('Reset Token Field Cannot Be Empty');
      expect(res.errors.newPassword).toBe('Password Field Cannot Be Empty');
      expect(res.errors.confirmPassword).toBe('Confirm Password Field Cannot Be Empty');
    });

    it('rejects weak password and mismatching confirmPassword', () => {
      const res = validatePasswordResetForm({
        token: 'a'.repeat(32),
        newPassword: 'weak',
        confirmPassword: 'different',
      });
      expect(res.valid).toBe(false);
      expect(res.errors.token).toBeUndefined();
      expect(res.errors.newPassword).toBe('At least one uppercase letter');
      expect(res.errors.confirmPassword).toBe('Passwords do not match');
    });

    it('accepts valid reset form submission', () => {
      const res = validatePasswordResetForm({
        token: 'b'.repeat(32),
        newPassword: 'StrongPassword123!',
        confirmPassword: 'StrongPassword123!',
      });
      expect(res.valid).toBe(true);
      expect(Object.keys(res.errors)).toHaveLength(0);
    });
  });

  describe('8. Shift & Scheduling Validation (FR-041 to FR-045)', () => {
    describe('isValidIsoDateString()', () => {
      it('validates ISO 8601 UTC date-time strings', () => {
        expect(validateUtils.isValidIsoDateString('2026-10-30T09:00:00Z')).toBe(true);
        expect(validateUtils.isValidIsoDateString('2026-10-30T09:00:00.000Z')).toBe(true);
        expect(validateUtils.isValidIsoDateString('2026-10-30T09:00:00+01:00')).toBe(true);
      });

      it('rejects invalid, non-date, or malformed strings', () => {
        expect(validateUtils.isValidIsoDateString('')).toBe(false);
        expect(validateUtils.isValidIsoDateString('not-a-date')).toBe(false);
        expect(validateUtils.isValidIsoDateString('2026-13-45T99:99:99Z')).toBe(false);
        expect(validateUtils.isValidIsoDateString(null)).toBe(false);
        expect(validateUtils.isValidIsoDateString(undefined)).toBe(false);
      });
    });

    describe('validateShiftTitle() & validateShiftNotes()', () => {
      it('permits empty, null, and undefined titles/notes', () => {
        expect(validateUtils.validateShiftTitle('').valid).toBe(true);
        expect(validateUtils.validateShiftTitle(null).valid).toBe(true);
        expect(validateUtils.validateShiftTitle(undefined).valid).toBe(true);

        expect(validateUtils.validateShiftNotes('').valid).toBe(true);
        expect(validateUtils.validateShiftNotes(null).valid).toBe(true);
        expect(validateUtils.validateShiftNotes(undefined).valid).toBe(true);
      });

      it('enforces maximum 60 characters for shift title', () => {
        expect(validateUtils.validateShiftTitle('a'.repeat(60)).valid).toBe(true);
        const over = validateUtils.validateShiftTitle('a'.repeat(61));
        expect(over.valid).toBe(false);
        expect(over.error).toBe('Title cannot exceed 60 characters');
      });

      it('enforces maximum 500 characters for shift notes', () => {
        expect(validateUtils.validateShiftNotes('a'.repeat(500)).valid).toBe(true);
        const over = validateUtils.validateShiftNotes('a'.repeat(501));
        expect(over.valid).toBe(false);
        expect(over.error).toBe('Notes cannot exceed 500 characters');
      });
    });

    describe('validateShiftTimes() (FR-043)', () => {
      it('accepts valid 8-hour shift window', () => {
        const start = '2026-10-30T09:00:00Z';
        const end = '2026-10-30T17:00:00Z';
        expect(validateUtils.validateShiftTimes(start, end).valid).toBe(true);
      });

      it('rejects inverted time range (endsAt <= startsAt)', () => {
        const start = '2026-10-30T17:00:00Z';
        const end = '2026-10-30T09:00:00Z';
        const res = validateUtils.validateShiftTimes(start, end);
        expect(res.valid).toBe(false);
        expect(res.error).toBe('End time must be strictly after start time');
        expect(res.field).toBe('endsAt');
      });

      it('rejects identical start and end times', () => {
        const start = '2026-10-30T09:00:00Z';
        const end = '2026-10-30T09:00:00Z';
        const res = validateUtils.validateShiftTimes(start, end);
        expect(res.valid).toBe(false);
        expect(res.error).toBe('End time must be strictly after start time');
      });

      it('rejects shift length exceeding 24 hours (FR-043)', () => {
        const start = '2026-10-30T09:00:00Z';
        const end = '2026-10-31T09:00:01Z'; // 24 hours + 1 ms
        const res = validateUtils.validateShiftTimes(start, end);
        expect(res.valid).toBe(false);
        expect(res.error).toBe('Shift duration cannot exceed 24 hours');
      });

      it('allows exactly 24-hour shift', () => {
        const start = '2026-10-30T09:00:00Z';
        const end = '2026-10-31T09:00:00Z';
        expect(validateUtils.validateShiftTimes(start, end).valid).toBe(true);
      });

      it('rejects past starts when checkNotInPast is true', () => {
        const fixedNow = new Date('2026-10-30T12:00:00Z').getTime();
        const start = '2026-10-30T10:00:00Z'; // 2 hours in the past
        const end = '2026-10-30T18:00:00Z';
        const res = validateUtils.validateShiftTimes(start, end, {
          checkNotInPast: true,
          now: fixedNow,
        });
        expect(res.valid).toBe(false);
        expect(res.error).toBe('Shift cannot start in the past');
        expect(res.field).toBe('startsAt');
      });
    });

    describe('validateCreateShiftInput()', () => {
      it('validates a complete, compliant shift create payload', () => {
        const res = validateUtils.validateCreateShiftInput({
          assigneeUserId: 'user-cook-01',
          startsAt: '2026-10-30T09:00:00Z',
          endsAt: '2026-10-30T17:00:00Z',
          title: 'Opening Kitchen Prep',
          notes: 'Prep pantry and sanitize station',
        });
        expect(res.valid).toBe(true);
        expect(Object.keys(res.errors)).toHaveLength(0);
      });

      it('flags missing required fields (assignee, startsAt, endsAt)', () => {
        const res = validateUtils.validateCreateShiftInput({});
        expect(res.valid).toBe(false);
        expect(res.errors.assigneeUserId).toBe('Assignee is required');
        expect(res.errors.startsAt).toBe('Start time is required');
        expect(res.errors.endsAt).toBe('End time is required');
      });
    });

    describe('validateUpdateShiftInput() (FR-045)', () => {
      it('requires a positive integer version', () => {
        const res1 = validateUtils.validateUpdateShiftInput({});
        expect(res1.valid).toBe(false);
        expect(res1.errors.version).toBe('Version must be a positive integer');

        const res2 = validateUtils.validateUpdateShiftInput({ version: 0 });
        expect(res2.valid).toBe(false);
        expect(res2.errors.version).toBe('Version must be a positive integer');

        const res3 = validateUtils.validateUpdateShiftInput({ version: 1.5 });
        expect(res3.valid).toBe(false);
        expect(res3.errors.version).toBe('Version must be a positive integer');
      });

      it('accepts valid version and partial updates', () => {
        const res = validateUtils.validateUpdateShiftInput({
          version: 2,
          title: 'Updated Shift Title',
          startsAt: '2026-10-30T10:00:00Z',
          endsAt: '2026-10-30T18:00:00Z',
        });
        expect(res.valid).toBe(true);
        expect(Object.keys(res.errors)).toHaveLength(0);
      });
    });
  });
});


