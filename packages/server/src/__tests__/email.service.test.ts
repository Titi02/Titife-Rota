import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  ResendEmailDispatcher,
  GmailApiEmailDispatcher,
  UnconfiguredEmailDispatcher,
  MockEmailDispatcher,
  LazyEmailDispatcher,
  createDefaultEmailDispatcher,
  defaultEmailDispatcher,
  EmailDeliveryError,
  TeamInviteEmailJob,
  VerificationEmailJob,
  PasswordResetEmailJob,
  GoogleAccountNoticeJob,
} from '../modules/auth/email.service.js';

describe('Transactional Email Service (BUG-039)', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
  });
  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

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
    token: '123456',
  };

  const samplePasswordResetJob: PasswordResetEmailJob = {
    email: 'reset@example.com',
    displayName: 'Charlie User',
    token: '654321',
  };

  const sampleGoogleNoticeJob: GoogleAccountNoticeJob = {
    email: 'google@example.com',
    displayName: 'Dana Google',
  };

  describe('ResendEmailDispatcher (retained optional provider)', () => {
    it('successfully dispatches a branded team invite email with HTML and text', async () => {
      const mockSend = vi.fn().mockResolvedValue({ data: { id: 'msg_123' }, error: null });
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
      expect(callArg.text).toContain(sampleInviteJob.inviteUrl);
    });

    it('successfully dispatches verification, password reset, and Google security notice emails', async () => {
      const mockSend = vi.fn().mockResolvedValue({ data: { id: 'msg_ok' }, error: null });
      const dispatcher = new ResendEmailDispatcher({
        apiKey: 're_test_key_123',
        emailFrom: 'Rota <onboarding@resend.dev>',
        resendClient: { emails: { send: mockSend } } as any,
      });

      await dispatcher.sendVerificationEmail(sampleVerificationJob);
      expect(mockSend.mock.calls[0][0].subject).toContain('Verify your email');
      await dispatcher.sendPasswordResetEmail(samplePasswordResetJob);
      expect(mockSend.mock.calls[1][0].subject).toContain('Reset your Rota password');
      await dispatcher.sendGoogleAccountNotice(sampleGoogleNoticeJob);
      expect(mockSend.mock.calls[2][0].subject).toContain('Google Sign-In notice');
    });

    it('maps Resend rate limit error to 429 RATE_LIMIT_EXCEEDED without retry', async () => {
      const mockSend = vi.fn().mockResolvedValue({ data: null, error: { name: 'rate_limit_exceeded', message: 'Too many requests' } });
      const dispatcher = new ResendEmailDispatcher({ apiKey: 're_test_key_123', emailFrom: 'Rota <onboarding@resend.dev>', resendClient: { emails: { send: mockSend } } as any });
      try {
        await dispatcher.sendTeamInviteEmail(sampleInviteJob);
        expect.unreachable('Should have thrown');
      } catch (err: any) {
        expect(err).toBeInstanceOf(EmailDeliveryError);
        expect(err.code).toBe('RATE_LIMIT_EXCEEDED');
        expect(err.statusCode).toBe(429);
      }
      expect(mockSend).toHaveBeenCalledTimes(1);
    });

    it('maps unverified domain restriction to 403 without retrying', async () => {
      const mockSend = vi.fn().mockResolvedValue({ data: null, error: { name: 'validation_error', message: 'You can only send testing emails to your own email address (owner@dev.com).' } });
      const dispatcher = new ResendEmailDispatcher({ apiKey: 're_test_key_123', emailFrom: 'Rota <onboarding@resend.dev>', resendClient: { emails: { send: mockSend } } as any });
      await expect(dispatcher.sendTeamInviteEmail(sampleInviteJob)).rejects.toMatchObject({ code: 'UNVERIFIED_DOMAIN_RESTRICTION', statusCode: 403 });
      expect(mockSend).toHaveBeenCalledTimes(1);
    });

    it('retries transient network failure once before succeeding', async () => {
      const mockSend = vi.fn().mockRejectedValueOnce(new Error('Network reset')).mockResolvedValueOnce({ data: { id: 'recovered_msg' }, error: null });
      const dispatcher = new ResendEmailDispatcher({ apiKey: 're_test_key_123', emailFrom: 'Rota <onboarding@resend.dev>', resendClient: { emails: { send: mockSend } } as any });
      await dispatcher.sendTeamInviteEmail(sampleInviteJob);
      expect(mockSend).toHaveBeenCalledTimes(2);
    });
  });

  describe('GmailApiEmailDispatcher (active provider)', () => {
    it('refreshes token and sends MIME message via Gmail API', async () => {
      const calls: Array<{ url: string; init: RequestInit }> = [];
      const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
        calls.push({ url: String(url), init });
        if (String(url).includes('oauth2.googleapis.com/token')) {
          return new Response(JSON.stringify({ access_token: 'access-1', expires_in: 3599 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (String(url).includes('/gmail/v1/users/me/messages/send')) {
          return new Response(JSON.stringify({ id: 'gmail-msg-1', threadId: 't1' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return new Response('not found', { status: 404 });
      });

      const dispatcher = new GmailApiEmailDispatcher({
        clientId: 'client-id',
        clientSecret: 'client-secret',
        refreshToken: 'refresh-token',
        senderAddress: 'sender@example.com',
        fetchImpl: fetchMock as any,
      });

      await dispatcher.sendVerificationEmail(sampleVerificationJob);

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(calls[0].url).toContain('oauth2.googleapis.com/token');
      const tokenBody = String(calls[0].init.body);
      expect(tokenBody).toContain('grant_type=refresh_token');
      expect(tokenBody).toContain('refresh_token=refresh-token');
      expect(tokenBody).not.toContain('undefined');

      expect(calls[1].url).toContain('/gmail/v1/users/me/messages/send');
      expect((calls[1].init.headers as any).Authorization).toBe('Bearer access-1');
      const sendBody = JSON.parse(String(calls[1].init.body));
      expect(typeof sendBody.raw).toBe('string');
      const mime = Buffer.from(sendBody.raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
      expect(mime).toContain('From: Rota <sender@example.com>');
      expect(mime).toContain('To: verify@example.com');
      expect(mime).toContain('Subject: Verify your email for Rota');
      expect(mime).toContain('Your Rota verification code is: 123456');
      expect(mime).toContain('Content-Type: multipart/alternative;');
    });

    it('maps invalid_grant refresh failure to EMAIL_REAUTH_REQUIRED (no retry)', async () => {
      const fetchMock = vi.fn(async (url: string) => {
        if (String(url).includes('oauth2.googleapis.com/token')) {
          return new Response(JSON.stringify({ error: 'invalid_grant', error_description: 'expired' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
        }
        return new Response('{}', { status: 200 });
      });
      const dispatcher = new GmailApiEmailDispatcher({ clientId: 'c', clientSecret: 's', refreshToken: 'r', senderAddress: 'sender@example.com', fetchImpl: fetchMock as any });
      await expect(dispatcher.sendPasswordResetEmail(samplePasswordResetJob)).rejects.toMatchObject({ code: 'EMAIL_REAUTH_REQUIRED', statusCode: 503 });
      expect(fetchMock).toHaveBeenCalledTimes(1); // token call only, no send
    });

    it('maps Gmail API rate limit to RATE_LIMIT_EXCEEDED', async () => {
      const fetchMock = vi.fn(async (url: string) => {
        if (String(url).includes('oauth2.googleapis.com/token')) {
          return new Response(JSON.stringify({ access_token: 'a', expires_in: 3599 }), { status: 200 });
        }
        return new Response(JSON.stringify({ error: { code: 429, message: 'rate', status: 'RESOURCE_EXHAUSTED', errors: [{ reason: 'rateLimitExceeded' }] } }), { status: 429, headers: { 'Content-Type': 'application/json' } });
      });
      const dispatcher = new GmailApiEmailDispatcher({ clientId: 'c', clientSecret: 's', refreshToken: 'r', senderAddress: 'sender@example.com', fetchImpl: fetchMock as any });
      await expect(dispatcher.sendGoogleAccountNotice(sampleGoogleNoticeJob)).rejects.toMatchObject({ code: 'RATE_LIMIT_EXCEEDED', statusCode: 429 });
    });

    it('does not auto-retry on ambiguous/non-rate send failure (no duplicate send)', async () => {
      const fetchMock = vi.fn(async (url: string) => {
        if (String(url).includes('oauth2.googleapis.com/token')) {
          return new Response(JSON.stringify({ access_token: 'a', expires_in: 3599 }), { status: 200 });
        }
        return new Response(JSON.stringify({ error: { code: 500, message: 'backend error' } }), { status: 500, headers: { 'Content-Type': 'application/json' } });
      });
      const dispatcher = new GmailApiEmailDispatcher({ clientId: 'c', clientSecret: 's', refreshToken: 'r', senderAddress: 'sender@example.com', fetchImpl: fetchMock as any });
      await expect(dispatcher.sendTeamInviteEmail(sampleInviteJob)).rejects.toMatchObject({ code: 'EMAIL_DELIVERY_FAILED', statusCode: 502 });
      // 1 token + 1 send = 2 calls total, no retry
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  });

  describe('UnconfiguredEmailDispatcher', () => {
    it('throws 503 EMAIL_NOT_CONFIGURED and never silently succeeds', async () => {
      const unconfigured = new UnconfiguredEmailDispatcher();
      expect(unconfigured.isConfigured).toBe(false);
      await expect(unconfigured.sendTeamInviteEmail(sampleInviteJob)).rejects.toMatchObject({ code: 'EMAIL_NOT_CONFIGURED', statusCode: 503 });
      await expect(unconfigured.sendVerificationEmail(sampleVerificationJob)).rejects.toMatchObject({ code: 'EMAIL_NOT_CONFIGURED', statusCode: 503 });
      await expect(unconfigured.sendPasswordResetEmail(samplePasswordResetJob)).rejects.toMatchObject({ code: 'EMAIL_NOT_CONFIGURED', statusCode: 503 });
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
    });
  });

  describe('createDefaultEmailDispatcher factory', () => {
    it('returns MockEmailDispatcher when NODE_ENV === test', () => {
      process.env.NODE_ENV = 'test';
      delete process.env.MOCK_EMAIL;
      const dispatcher = createDefaultEmailDispatcher();
      expect(dispatcher).toBeInstanceOf(MockEmailDispatcher);
    });

    it('returns MockEmailDispatcher when MOCK_EMAIL === true', () => {
      process.env.NODE_ENV = 'development';
      process.env.MOCK_EMAIL = 'true';
      const dispatcher = createDefaultEmailDispatcher();
      expect(dispatcher).toBeInstanceOf(MockEmailDispatcher);
    });

    it('defaults to Gmail API provider (active) and returns Unconfigured when Gmail config missing', () => {
      process.env.NODE_ENV = 'development';
      delete process.env.MOCK_EMAIL;
      delete process.env.EMAIL_PROVIDER;
      delete process.env.GMAIL_CLIENT_ID;
      delete process.env.GMAIL_CLIENT_SECRET;
      delete process.env.GMAIL_REFRESH_TOKEN;
      delete process.env.GMAIL_SENDER_ADDRESS;
      const dispatcher = createDefaultEmailDispatcher();
      expect(dispatcher).toBeInstanceOf(UnconfiguredEmailDispatcher);
    });

    it('returns GmailApiEmailDispatcher when Gmail provider configured', () => {
      process.env.NODE_ENV = 'development';
      delete process.env.MOCK_EMAIL;
      process.env.EMAIL_PROVIDER = 'gmail_api';
      process.env.GMAIL_CLIENT_ID = 'id';
      process.env.GMAIL_CLIENT_SECRET = 'secret';
      process.env.GMAIL_REFRESH_TOKEN = 'refresh';
      process.env.GMAIL_SENDER_ADDRESS = 'sender@example.com';
      const dispatcher = createDefaultEmailDispatcher();
      expect(dispatcher).toBeInstanceOf(GmailApiEmailDispatcher);
    });

    it('returns ResendEmailDispatcher when Resend provider explicitly selected and configured', () => {
      process.env.NODE_ENV = 'development';
      delete process.env.MOCK_EMAIL;
      process.env.EMAIL_PROVIDER = 'resend';
      process.env.RESEND_API_KEY = 're_live_test_api_key_12345';
      process.env.EMAIL_FROM = 'Rota <invites@customdomain.com>';
      const dispatcher = createDefaultEmailDispatcher();
      expect(dispatcher).toBeInstanceOf(ResendEmailDispatcher);
    });

    it('returns UnconfiguredEmailDispatcher when Resend selected but key missing/placeholder', () => {
      process.env.NODE_ENV = 'development';
      delete process.env.MOCK_EMAIL;
      process.env.EMAIL_PROVIDER = 'resend';
      process.env.RESEND_API_KEY = 're_xxxxxxxx_placeholder';
      const dispatcher = createDefaultEmailDispatcher();
      expect(dispatcher).toBeInstanceOf(UnconfiguredEmailDispatcher);
    });
  });
  describe('LazyEmailDispatcher (env-load-order regression)', () => {
    it('resolves after env vars are loaded (simulates server importing before loadEnv)', async () => {
      process.env.NODE_ENV = 'development';
      delete process.env.MOCK_EMAIL;
      delete process.env.EMAIL_PROVIDER;
      delete process.env.GMAIL_CLIENT_ID;
      delete process.env.GMAIL_CLIENT_SECRET;
      delete process.env.GMAIL_REFRESH_TOKEN;
      delete process.env.GMAIL_SENDER_ADDRESS;

      const dispatcher = new LazyEmailDispatcher();
      // env loaded later by server startup
      process.env.EMAIL_PROVIDER = 'gmail_api';
      process.env.GMAIL_CLIENT_ID = 'id';
      process.env.GMAIL_CLIENT_SECRET = 'secret';
      process.env.GMAIL_REFRESH_TOKEN = 'refresh';
      process.env.GMAIL_SENDER_ADDRESS = 'sender@example.com';

      expect(dispatcher.isConfigured).toBe(true);
      await expect((dispatcher as any).dispatcher.constructor.name).toBe('GmailApiEmailDispatcher');
    });

    it('preserves explicit Resend selection when env loaded later', async () => {
      process.env.NODE_ENV = 'development';
      delete process.env.MOCK_EMAIL;
      delete process.env.EMAIL_PROVIDER;
      delete process.env.RESEND_API_KEY;
      delete process.env.EMAIL_FROM;

      const dispatcher = new LazyEmailDispatcher();
      process.env.EMAIL_PROVIDER = 'resend';
      process.env.RESEND_API_KEY = 're_live_test_api_key_12345';
      process.env.EMAIL_FROM = 'Rota <noreply@example.com>';

      expect(dispatcher.isConfigured).toBe(true);
      expect((dispatcher as any).dispatcher.constructor.name).toBe('ResendEmailDispatcher');
    });

    it('remains unconfigured when required env is still missing at first use', async () => {
      process.env.NODE_ENV = 'development';
      delete process.env.MOCK_EMAIL;
      process.env.EMAIL_PROVIDER = 'gmail_api';
      delete process.env.GMAIL_CLIENT_ID;
      delete process.env.GMAIL_CLIENT_SECRET;
      delete process.env.GMAIL_REFRESH_TOKEN;
      delete process.env.GMAIL_SENDER_ADDRESS;

      const dispatcher = new LazyEmailDispatcher();
      expect(dispatcher.isConfigured).toBe(false);
      await expect(dispatcher.sendVerificationEmail({
        email: 'a@example.com', displayName: 'A', token: '123456', otp: '123456'
      })).rejects.toMatchObject({ code: 'EMAIL_NOT_CONFIGURED', statusCode: 503 });
    });

    it('defaultEmailDispatcher is lazy (not resolved at import time)', () => {
      expect(defaultEmailDispatcher).toBeInstanceOf(LazyEmailDispatcher);
    });
  });

});

