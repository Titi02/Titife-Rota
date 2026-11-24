import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  ResendEmailDispatcher,
  UnconfiguredEmailDispatcher,
  MockEmailDispatcher,
  createDefaultEmailDispatcher,
  EmailDeliveryError,
  TeamInviteEmailJob,
  VerificationEmailJob,
  PasswordResetEmailJob,
  GoogleAccountNoticeJob,
} from '../modules/auth/email.service.js';

describe('Resend Email Integration Suite', () => {
  const sampleInviteJob: TeamInviteEmailJob = {
    email: 'newstaff@example.com',
    teamName: 'Acme Cafe',
    inviterName: 'Alice Owner',
    role: 'STAFF',
    inviteUrl: 'https://rota.app/i/test-token-123',
    deepLink: 'rota://invites/test-token-123',
    expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
  };

  const sampleVerificationJob: VerificationEmailJob = {
    email: 'verify@example.com',
    displayName: 'Bob Verifier',
    token: 'ev_test123',
    deepLink: 'rota://verify-email/ev_test123',
  };

  const samplePasswordResetJob: PasswordResetEmailJob = {
    email: 'reset@example.com',
    displayName: 'Charlie User',
    token: 'pr_test123',
    deepLink: 'rota://reset-password/pr_test123',
  };

  const sampleGoogleNoticeJob: GoogleAccountNoticeJob = {
    email: 'google@example.com',
    displayName: 'Dana Google',
  };

  describe('ResendEmailDispatcher', () => {
    it('successfully dispatches a branded team invite email with HTML and text', async () => {
      const mockSend = vi.fn().mockResolvedValue({
        data: { id: 'msg_123' },
        error: null,
      });

      const dispatcher = new ResendEmailDispatcher({
        apiKey: 're_test_key_123',
        emailFrom: 'Rota <onboarding@resend.dev>',
        resendClient: { emails: { send: mockSend } } as any,
      });

      await dispatcher.sendTeamInviteEmail(sampleInviteJob);

      expect(mockSend).toHaveBeenCalledTimes(1);
      const callArg = mockSend.mock.calls[0][0];
      expect(callArg.from).toBe('Rota <onboarding@resend.dev>');
      expect(callArg.to).toBe('newstaff@example.com');
      expect(callArg.subject).toContain('Acme Cafe');
      expect(callArg.html).toContain('Alice Owner');
      expect(callArg.html).toContain(sampleInviteJob.inviteUrl);
      expect(callArg.html).toContain('Staff Member');
      expect(callArg.text).toContain(sampleInviteJob.inviteUrl);
    });

    it('successfully dispatches verification, password reset, and Google security notice emails', async () => {
      const mockSend = vi.fn().mockResolvedValue({
        data: { id: 'msg_ok' },
        error: null,
      });

      const dispatcher = new ResendEmailDispatcher({
        apiKey: 're_test_key_123',
        emailFrom: 'Rota <onboarding@resend.dev>',
        resendClient: { emails: { send: mockSend } } as any,
      });

      await dispatcher.sendVerificationEmail(sampleVerificationJob);
      expect(mockSend).toHaveBeenCalledTimes(1);
      expect(mockSend.mock.calls[0][0].subject).toContain('Verify your email');

      await dispatcher.sendPasswordResetEmail(samplePasswordResetJob);
      expect(mockSend).toHaveBeenCalledTimes(2);
      expect(mockSend.mock.calls[1][0].subject).toContain('Reset your Rota password');

      await dispatcher.sendGoogleAccountNotice(sampleGoogleNoticeJob);
      expect(mockSend).toHaveBeenCalledTimes(3);
      expect(mockSend.mock.calls[2][0].subject).toContain('Google Sign-In notice');
    });

    it('maps Resend rate limit error to 429 RATE_LIMIT_EXCEEDED without infinite retry', async () => {
      const mockSend = vi.fn().mockResolvedValue({
        data: null,
        error: { name: 'rate_limit_exceeded', message: 'Too many requests' },
      });

      const dispatcher = new ResendEmailDispatcher({
        apiKey: 're_test_key_123',
        emailFrom: 'Rota <onboarding@resend.dev>',
        resendClient: { emails: { send: mockSend } } as any,
      });

      await expect(dispatcher.sendTeamInviteEmail(sampleInviteJob)).rejects.toThrow(
        /Resend delivery failed/
      );

      try {
        await dispatcher.sendTeamInviteEmail(sampleInviteJob);
      } catch (err: any) {
        expect(err).toBeInstanceOf(EmailDeliveryError);
        expect(err.code).toBe('RATE_LIMIT_EXCEEDED');
        expect(err.statusCode).toBe(429);
      }
    });

    it('maps unverified domain restriction to 403 UNVERIFIED_DOMAIN_RESTRICTION without retrying', async () => {
      const mockSend = vi.fn().mockResolvedValue({
        data: null,
        error: {
          name: 'validation_error',
          message: 'You can only send testing emails to your own email address (owner@dev.com).',
        },
      });

      const dispatcher = new ResendEmailDispatcher({
        apiKey: 're_test_key_123',
        emailFrom: 'Rota <onboarding@resend.dev>',
        resendClient: { emails: { send: mockSend } } as any,
      });

      try {
        await dispatcher.sendTeamInviteEmail(sampleInviteJob);
        expect.unreachable('Should have thrown EmailDeliveryError');
      } catch (err: any) {
        expect(err).toBeInstanceOf(EmailDeliveryError);
        expect(err.code).toBe('UNVERIFIED_DOMAIN_RESTRICTION');
        expect(err.statusCode).toBe(403);
      }

      // Proves non-retryable for 403
      expect(mockSend).toHaveBeenCalledTimes(1);
    });

    it('retries transient network failure once before throwing 502', async () => {
      const mockSend = vi
        .fn()
        .mockRejectedValueOnce(new Error('Network reset'))
        .mockResolvedValueOnce({ data: { id: 'recovered_msg' }, error: null });

      const dispatcher = new ResendEmailDispatcher({
        apiKey: 're_test_key_123',
        emailFrom: 'Rota <onboarding@resend.dev>',
        resendClient: { emails: { send: mockSend } } as any,
      });

      await dispatcher.sendTeamInviteEmail(sampleInviteJob);
      expect(mockSend).toHaveBeenCalledTimes(2);
    });
  });

  describe('UnconfiguredEmailDispatcher', () => {
    it('throws 503 EMAIL_NOT_CONFIGURED and never silently succeeds', async () => {
      const unconfigured = new UnconfiguredEmailDispatcher();
      expect(unconfigured.isConfigured).toBe(false);

      await expect(unconfigured.sendTeamInviteEmail(sampleInviteJob)).rejects.toThrow(
        /Transactional email service is not configured/
      );

      await expect(unconfigured.sendVerificationEmail(sampleVerificationJob)).rejects.toThrow(
        /Transactional email service is not configured/
      );

      await expect(unconfigured.sendPasswordResetEmail(samplePasswordResetJob)).rejects.toThrow(
        /Transactional email service is not configured/
      );
    });
  });

  describe('MockEmailDispatcher', () => {
    it('records dispatched jobs in memory and resets cleanly', async () => {
      const mock = new MockEmailDispatcher();
      expect(mock.isConfigured).toBe(true);

      await mock.sendTeamInviteEmail(sampleInviteJob);
      await mock.sendVerificationEmail(sampleVerificationJob);
      await mock.sendPasswordResetEmail(samplePasswordResetJob);
      await mock.sendGoogleAccountNotice(sampleGoogleNoticeJob);

      expect(mock.teamInviteEmails).toHaveLength(1);
      expect(mock.verificationEmails).toHaveLength(1);
      expect(mock.passwordResetEmails).toHaveLength(1);
      expect(mock.googleNotices).toHaveLength(1);

      mock.clear();
      expect(mock.teamInviteEmails).toHaveLength(0);
      expect(mock.verificationEmails).toHaveLength(0);
      expect(mock.passwordResetEmails).toHaveLength(0);
      expect(mock.googleNotices).toHaveLength(0);
    });
  });

  describe('createDefaultEmailDispatcher factory', () => {
    const originalEnv = { ...process.env };

    beforeEach(() => {
      process.env = { ...originalEnv };
    });

    it('returns MockEmailDispatcher when NODE_ENV === test', () => {
      process.env.NODE_ENV = 'test';
      delete process.env.MOCK_EMAIL;
      delete process.env.RESEND_API_KEY;

      const dispatcher = createDefaultEmailDispatcher();
      expect(dispatcher).toBeInstanceOf(MockEmailDispatcher);
    });

    it('returns MockEmailDispatcher when MOCK_EMAIL === true in development', () => {
      process.env.NODE_ENV = 'development';
      process.env.MOCK_EMAIL = 'true';
      delete process.env.RESEND_API_KEY;

      const dispatcher = createDefaultEmailDispatcher();
      expect(dispatcher).toBeInstanceOf(MockEmailDispatcher);
    });

    it('returns UnconfiguredEmailDispatcher when API key is missing or placeholder in non-test mode', () => {
      process.env.NODE_ENV = 'development';
      delete process.env.MOCK_EMAIL;
      delete process.env.RESEND_API_KEY;

      const dispatcher = createDefaultEmailDispatcher();
      expect(dispatcher).toBeInstanceOf(UnconfiguredEmailDispatcher);

      process.env.RESEND_API_KEY = 're_xxxxxxxx_placeholder';
      const placeholderDispatcher = createDefaultEmailDispatcher();
      expect(placeholderDispatcher).toBeInstanceOf(UnconfiguredEmailDispatcher);
    });

    it('returns ResendEmailDispatcher when valid RESEND_API_KEY is configured in development', () => {
      process.env.NODE_ENV = 'development';
      delete process.env.MOCK_EMAIL;
      process.env.RESEND_API_KEY = 're_live_test_api_key_12345';
      process.env.EMAIL_FROM = 'Rota <invites@customdomain.com>';

      const dispatcher = createDefaultEmailDispatcher();
      expect(dispatcher).toBeInstanceOf(ResendEmailDispatcher);
    });
  });
});
