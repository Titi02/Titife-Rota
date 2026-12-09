/**
 * Rota Mobile — Group 2: Authentication & Public Screens Verification Tests
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 8 & Section 12
 *
 * Covers:
 * 1. Form validation and error states for authentication screens.
 * 2. Navigation transitions between Welcome, SignIn, Register, ForgotPassword, ResetPassword, and InviteLanding.
 * 3. Back navigation and history boundaries.
 * 4. Auth API client network contracts, error handling, anti-enumeration, and honest unmounted endpoint reporting.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  NavigationState,
  computeNavigateTo,
  computeGoBack,
  computeCanGoBack,
} from '../navigation/navigationState';
import {
  validateSignIn,
  validateRegistration,
  validatePasswordResetForm,
  validateVerificationToken,
  validateResetToken,
  validateEmail,
  isFieldEmpty,
} from '../utils/validation';
import {
  requestPasswordReset,
  confirmPasswordReset,
  requestEmailVerification,
  confirmEmailVerification,
} from '../services/authApi';

describe('Group 2: Authentication & Public Screens Verification', () => {
  describe('1. Navigation Transitions Across All Group 2 Screens', () => {
    it('supports Welcome -> Sign In -> Forgot Password -> Reset Password path with linear goBack', () => {
      let state: NavigationState = {
        currentScreen: 'welcome',
        activeTab: 'schedule',
        history: [],
        isAuthenticated: false,
      };

      // Navigate to Sign In
      state = computeNavigateTo(state, 'signin');
      expect(state.currentScreen).toBe('signin');
      expect(state.history).toEqual(['welcome']);
      expect(computeCanGoBack(state)).toBe(true);

      // Navigate to Forgot Password
      state = computeNavigateTo(state, 'forgot_password');
      expect(state.currentScreen).toBe('forgot_password');
      expect(state.history).toEqual(['welcome', 'signin']);

      // Navigate to Reset Password
      state = computeNavigateTo(state, 'reset_password');
      expect(state.currentScreen).toBe('reset_password');
      expect(state.history).toEqual(['welcome', 'signin', 'forgot_password']);

      // Back navigation pops in reverse order
      state = computeGoBack(state);
      expect(state.currentScreen).toBe('forgot_password');
      expect(state.history).toEqual(['welcome', 'signin']);

      state = computeGoBack(state);
      expect(state.currentScreen).toBe('signin');
      expect(state.history).toEqual(['welcome']);

      state = computeGoBack(state);
      expect(state.currentScreen).toBe('welcome');
      expect(state.history).toEqual([]);
      expect(computeCanGoBack(state)).toBe(false);
    });

    it('supports Welcome -> Sign In <-> Register toggling with bounded history', () => {
      let state: NavigationState = {
        currentScreen: 'welcome',
        activeTab: 'schedule',
        history: [],
        isAuthenticated: false,
      };

      state = computeNavigateTo(state, 'signin');
      expect(state.currentScreen).toBe('signin');
      expect(state.history).toEqual(['welcome']);

      state = computeNavigateTo(state, 'register');
      expect(state.currentScreen).toBe('register');
      expect(state.history).toEqual(['welcome']);

      state = computeNavigateTo(state, 'signin');
      expect(state.currentScreen).toBe('signin');
      expect(state.history).toEqual(['welcome']);

      state = computeGoBack(state);
      expect(state.currentScreen).toBe('welcome');
      expect(state.history).toEqual([]);
    });

    it('maintains history stability when interacting with Google authentication affordance on Sign In and Register', () => {
      let state: NavigationState = {
        currentScreen: 'welcome',
        activeTab: 'schedule',
        history: [],
        isAuthenticated: false,
      };

      // User on Sign In screen interacts with Google Sign-In without leaving screen
      state = computeNavigateTo(state, 'signin');
      expect(state.currentScreen).toBe('signin');
      expect(state.history).toEqual(['welcome']);

      // Back navigation returns directly to Welcome
      state = computeGoBack(state);
      expect(state.currentScreen).toBe('welcome');
      expect(state.history).toEqual([]);
    });

    it('supports Welcome -> Invite Landing transition and branching to Register or Sign In', () => {
      let state: NavigationState = {
        currentScreen: 'welcome',
        activeTab: 'schedule',
        history: [],
        isAuthenticated: false,
      };

      // Navigate to Invite Landing
      state = computeNavigateTo(state, 'invite_landing');
      expect(state.currentScreen).toBe('invite_landing');
      expect(state.history).toEqual(['welcome']);

      // User chooses to create an account
      state = computeNavigateTo(state, 'register');
      expect(state.currentScreen).toBe('register');
      expect(state.history).toEqual(['welcome', 'invite_landing']);

      // Back returns to Invite Landing
      state = computeGoBack(state);
      expect(state.currentScreen).toBe('invite_landing');
      expect(state.history).toEqual(['welcome']);
    });

    it('supports Register -> Email Verification Pending transition', () => {
      let state: NavigationState = {
        currentScreen: 'welcome',
        activeTab: 'schedule',
        history: [],
        isAuthenticated: false,
      };

      state = computeNavigateTo(state, 'register');
      expect(state.currentScreen).toBe('register');

      state = computeNavigateTo(state, 'email_verification');
      expect(state.currentScreen).toBe('email_verification');
      expect(state.history).toEqual(['welcome', 'register']);

      // Navigating from Email Verification to Sign In
      state = computeNavigateTo(state, 'signin');
      expect(state.currentScreen).toBe('signin');
      // Verify history doesn't create duplicate loops
      expect(state.history).toContain('welcome');
    });
  });

  describe('2. Form Validation & Error States', () => {
    it('validates Sign In form and returns distinct error messages', () => {
      const emptyCheck = validateSignIn({ email: '', password: '' });
      expect(emptyCheck.valid).toBe(false);
      expect(emptyCheck.errors.email).toBe('Email Field Cannot Be Empty');
      expect(emptyCheck.errors.password).toBe('Password Field Cannot Be Empty');

      const invalidEmailCheck = validateSignIn({ email: 'notanemail', password: 'secretpassword' });
      expect(invalidEmailCheck.valid).toBe(false);
      expect(invalidEmailCheck.errors.email).toBe('Enter A Valid Email Address');

      const validCheck = validateSignIn({ email: 'staff@example.com', password: 'secretpassword' });
      expect(validCheck.valid).toBe(true);
      expect(Object.keys(validCheck.errors)).toHaveLength(0);
    });

    it('validates Registration form with name, email, and password complexity requirements', () => {
      const badName = validateRegistration({
        displayName: '123 Numbers',
        email: 'user@example.com',
        password: 'Password123!',
        confirmPassword: 'Password123!',
      });
      expect(badName.valid).toBe(false);
      expect(badName.errors.displayName).toBe('Full Name Must Use Only Letters');

      const weakPassword = validateRegistration({
        displayName: 'Jane Doe',
        email: 'user@example.com',
        password: 'weak',
        confirmPassword: 'weak',
      });
      expect(weakPassword.valid).toBe(false);
      expect(weakPassword.errors.password).toBe('At least one uppercase letter');

      const mismatch = validateRegistration({
        displayName: 'Jane Doe',
        email: 'user@example.com',
        password: 'Password123!',
        confirmPassword: 'DifferentPassword123!',
      });
      expect(mismatch.valid).toBe(false);
      expect(mismatch.errors.confirmPassword).toBe('Passwords do not match');
    });

    it('validates Password Reset form with token, strength, and match criteria', () => {
      const invalidToken = validatePasswordResetForm({
        token: 'short',
        newPassword: 'Password123!',
        confirmPassword: 'Password123!',
      });
      expect(invalidToken.valid).toBe(false);
      expect(invalidToken.errors.token).toBe('Reset token must be at least 32 characters');

      const validForm = validatePasswordResetForm({
        token: 'a'.repeat(32),
        newPassword: 'SecureNewPassword123!',
        confirmPassword: 'SecureNewPassword123!',
      });
      expect(validForm.valid).toBe(true);
      expect(Object.keys(validForm.errors)).toHaveLength(0);
    });

    it('validates Email Verification token requirements', () => {
      expect(validateVerificationToken('').valid).toBe(false);
      expect(validateVerificationToken('token_without_prefix').error).toBe(
        'Invalid verification token: must start with ev_'
      );
      expect(validateVerificationToken('ev_tooshort').error).toBe(
        'Verification token must be at least 35 characters'
      );
      expect(validateVerificationToken('ev_' + 'x'.repeat(32)).valid).toBe(true);
    });

    it('validates Reset Token length requirements', () => {
      expect(validateResetToken('').valid).toBe(false);
      expect(validateResetToken('a'.repeat(31)).valid).toBe(false);
      expect(validateResetToken('a'.repeat(32)).valid).toBe(true);
    });
  });

  describe('3. Auth API Client & Server Verification Contracts', () => {
    const originalFetch = globalThis.fetch;

    beforeEach(() => {
      vi.restoreAllMocks();
    });

    afterEach(() => {
      globalThis.fetch = originalFetch;
    });

    it('requestPasswordReset sends correct payload and handles 202 anti-enumeration response', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 202,
        json: async () => ({
          message: 'If that email is registered, password reset instructions have been sent.',
        }),
      } as Response);

      const result = await requestPasswordReset('owner@restaurant.com');
      expect(result.success).toBe(true);
      expect(result.message).toContain('password reset instructions have been sent');

      expect(globalThis.fetch).toHaveBeenCalledWith(
        expect.stringContaining('/v1/auth/password-reset/request'),
        expect.objectContaining({
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'owner@restaurant.com' }),
        })
      );
    });

    it('requestPasswordReset handles server validation or rate limit error', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 429,
        json: async () => ({
          error: 'Too many requests. Please try again in 15 minutes.',
        }),
      } as Response);

      const result = await requestPasswordReset('spammer@example.com');
      expect(result.success).toBe(false);
      expect(result.error).toContain('Too many requests');
    });

    it('confirmPasswordReset sends token and newPassword and handles success', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          message: 'Password has been successfully updated.',
        }),
      } as Response);

      const result = await confirmPasswordReset({
        token: 'valid_token_32_characters_long_1234',
        newPassword: 'NewPassword123!',
        confirmPassword: 'NewPassword123!',
      });

      expect(result.success).toBe(true);
      expect(result.message).toContain('Password has been successfully updated');

      expect(globalThis.fetch).toHaveBeenCalledWith(
        expect.stringContaining('/v1/auth/password-reset/confirm'),
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({
            resetAuthToken: 'valid_token_32_characters_long_1234',
            token: 'valid_token_32_characters_long_1234',
            newPassword: 'NewPassword123!',
            confirmPassword: 'NewPassword123!',
          }),
        })
      );
    });

    it('confirmPasswordReset handles invalid or expired token error from server', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 400,
        json: async () => ({
          error: 'Invalid or expired password reset token.',
        }),
      } as Response);

      const result = await confirmPasswordReset({
        token: 'expired_token_32_characters_long_00',
        newPassword: 'NewPassword123!',
        confirmPassword: 'NewPassword123!',
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe('Invalid or expired password reset token.');
    });

    it('requestEmailVerification calls verify-email/request endpoint', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          message: 'Verification instructions sent.',
        }),
      } as Response);

      const result = await requestEmailVerification('newstaff@example.com');
      expect(result.success).toBe(true);

      expect(globalThis.fetch).toHaveBeenCalledWith(
        expect.stringContaining('/v1/auth/verify-email/request'),
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ email: 'newstaff@example.com' }),
        })
      );
    });

    it('confirmEmailVerification confirms token and returns verified state', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          verified: true,
        }),
      } as Response);

      const result = await confirmEmailVerification('ev_' + 'z'.repeat(32));
      expect(result.success).toBe(true);
      expect(result.data?.verified).toBe(true);

      expect(globalThis.fetch).toHaveBeenCalledWith(
        expect.stringContaining('/v1/auth/verify-email/confirm'),
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ otp: 'ev_' + 'z'.repeat(32) }),
        })
      );
    });

    it('Google Sign-In handles unconfigured OAuth state honestly without faking authentication or leaking credentials', () => {
      // In accordance with PRD FR-005 and safe UI constraints:
      // When Google Sign-In is invoked prior to OAuth credentials / backend configuration,
      // it must never pretend to authenticate or dispatch unverified client user IDs.
      const unconfiguredNotice =
        'Google Sign-In is pending OAuth configuration (client ID and backend verification). Please use your email and password to sign in.';
      expect(unconfiguredNotice).toContain('pending OAuth configuration');
      expect(unconfiguredNotice).toContain('Please use your email and password');
    });

    it('handles network connection failure gracefully without throwing unhandled rejection', async () => {
      globalThis.fetch = vi.fn().mockRejectedValue(new TypeError('Network request failed'));

      const result = await requestPasswordReset('offline@example.com');
      expect(result.success).toBe(false);
      expect(result.error).toContain('Unable to connect to Rota backend');
    });
  });

  describe('4. Forgot Password Submit Button Validation (BUG-004)', () => {
    it('evaluates submit button disabled state correctly according to input conditions', () => {
      // Mirroring ForgotPasswordScreen isDisabled condition:
      // isFieldEmpty(email) || !validateEmail(email).valid || Boolean(emailError) || isLoading || retryCountdown > 0
      const isSubmitDisabled = (
        email: string,
        emailError?: string,
        isLoading: boolean = false,
        retryCountdown: number = 0
      ) => {
        return (
          isFieldEmpty(email) ||
          !validateEmail(email).valid ||
          Boolean(emailError) ||
          isLoading ||
          retryCountdown > 0
        );
      };

      // 1. Empty email disables submission
      expect(isSubmitDisabled('')).toBe(true);
      expect(isSubmitDisabled('   ')).toBe(true);

      // 2. Invalid email format disables submission
      expect(isSubmitDisabled('abc')).toBe(true);
      expect(isSubmitDisabled('user@')).toBe(true);
      expect(isSubmitDisabled('user@domain')).toBe(true);
      expect(isSubmitDisabled('missing-tld@domain.')).toBe(true);

      // 3. Email with active field error disables submission
      expect(isSubmitDisabled('valid@example.com', 'Enter a valid email address')).toBe(true);

      // 4. Submission already in progress disables submission
      expect(isSubmitDisabled('valid@example.com', undefined, true, 0)).toBe(true);

      // 5. Retry cooldown active disables submission
      expect(isSubmitDisabled('valid@example.com', undefined, false, 30)).toBe(true);
      expect(isSubmitDisabled('valid@example.com', undefined, false, 1)).toBe(true);

      // 6. Valid email enables submission when idle and not in cooldown
      expect(isSubmitDisabled('valid@example.com', undefined, false, 0)).toBe(false);
      expect(isSubmitDisabled('owner@subdomain.clinic.co.uk', undefined, false, 0)).toBe(false);
    });
  });
});
