import { Resend } from 'resend';

export interface VerificationEmailJob {
  email: string;
  displayName: string;
  token: string;
  otp?: string;
  deepLink?: string;
}

export interface PasswordResetEmailJob {
  email: string;
  displayName: string;
  token: string;
  otp?: string;
  deepLink?: string;
}

export interface GoogleAccountNoticeJob {
  email: string;
  displayName: string;
}

export interface TeamInviteEmailJob {
  email: string;
  teamName: string;
  inviterName: string;
  role: string;
  inviteUrl: string;
  deepLink: string;
  expiresAt: string;
}

export interface EmailDispatcher {
  readonly isConfigured: boolean;
  sendVerificationEmail(job: VerificationEmailJob): Promise<void>;
  sendPasswordResetEmail(job: PasswordResetEmailJob): Promise<void>;
  sendGoogleAccountNotice(job: GoogleAccountNoticeJob): Promise<void>;
  sendTeamInviteEmail(job: TeamInviteEmailJob): Promise<void>;
}

export class EmailDeliveryError extends Error {
  public readonly code: string;
  public readonly statusCode: number;

  constructor(code: string, message: string, statusCode = 502) {
    super(message);
    this.name = 'EmailDeliveryError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

type EmailPayload = {
  to: string;
  subject: string;
  html: string;
  text: string;
};

function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

function encodeMimeWord(value: string): string {
  if (/^[\x20-\x7E]*$/.test(value)) return value;
  return `=?UTF-8?B?${Buffer.from(value, 'utf8').toString('base64')}?=`;
}

function formatAddress(email: string, displayName?: string): string {
  const safeEmail = sanitizeHeaderValue(email);
  if (!displayName || !displayName.trim()) return safeEmail;
  const safeName = sanitizeHeaderValue(displayName).replace(/"/g, "'");
  return `${encodeMimeWord(safeName)} <${safeEmail}>`;
}

function maskEmail(email: string): string {
  const [local = '', domain = ''] = String(email).split('@');
  if (!domain) return '***';
  const head = local.slice(0, 1);
  return `${head}***@${domain}`;
}

function toBase64Url(input: string): string {
  return Buffer.from(input, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function buildMimeMessage(payload: EmailPayload & { from: string }): string {
  const boundary = `rota_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
  const headers = [
    `From: ${sanitizeHeaderValue(payload.from)}`,
    `To: ${sanitizeHeaderValue(payload.to)}`,
    `Subject: ${encodeMimeWord(sanitizeHeaderValue(payload.subject))}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];

  const body = [
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: 8bit',
    '',
    payload.text,
    '',
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: 8bit',
    '',
    payload.html,
    '',
    `--${boundary}--`,
    '',
  ].join('\r\n');

  return `${headers.join('\r\n')}\r\n\r\n${body}`;
}

function buildVerificationEmail(job: VerificationEmailJob): EmailPayload {
  const subject = 'Verify your email for Rota';
  const html = `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>${subject}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #F8FAFC; color: #0F172A; margin: 0; padding: 24px 0; }
    .container { max-width: 560px; margin: 0 auto; background: #FFFFFF; border-radius: 12px; border: 1px solid #E2E8F0; padding: 32px; }
    .header { font-size: 24px; font-weight: 700; color: #3748D0; margin-bottom: 16px; }
    .otp-code { font-size: 32px; font-weight: 700; letter-spacing: 6px; color: #3748D0; text-align: center; margin: 24px 0; background: #EEF2FF; padding: 16px; border-radius: 8px; }
    .instruction { font-size: 15px; color: #334155; line-height: 22px; text-align: center; margin: 12px 0; }
    .footer { font-size: 12px; color: #64748B; margin-top: 24px; line-height: 18px; }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">Rota</div>
    <p>Hi ${job.displayName || 'there'},</p>
    <p>Please use the following 6-digit verification code to complete your Rota account setup:</p>
    <div class="otp-code">${job.token}</div>
    <p class="instruction">Enter this code in the Rota app to verify your email address.</p>
    <div class="footer">
      <p>This verification code expires in 10 minutes and can only be used once.</p>
      <p>If you did not sign up for Rota, please disregard this email.</p>
    </div>
  </div>
</body>
</html>`.trim();
  const text = `
Hi ${job.displayName || 'there'},

Your Rota verification code is: ${job.token}

Enter this 6-digit code in the Rota app to verify your email address.
This code expires in 10 minutes. If you did not sign up for Rota, please ignore this email.
`.trim();
  return { to: job.email, subject, html, text };
}

function buildPasswordResetEmail(job: PasswordResetEmailJob): EmailPayload {
  const subject = 'Reset your Rota password';
  const html = `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>${subject}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #F8FAFC; color: #0F172A; margin: 0; padding: 24px 0; }
    .container { max-width: 560px; margin: 0 auto; background: #FFFFFF; border-radius: 12px; border: 1px solid #E2E8F0; padding: 32px; }
    .header { font-size: 24px; font-weight: 700; color: #3748D0; margin-bottom: 16px; }
    .otp-code { font-size: 32px; font-weight: 700; letter-spacing: 6px; color: #3748D0; text-align: center; margin: 24px 0; background: #EEF2FF; padding: 16px; border-radius: 8px; }
    .instruction { font-size: 15px; color: #334155; line-height: 22px; text-align: center; margin: 12px 0; }
    .footer { font-size: 12px; color: #64748B; margin-top: 24px; line-height: 18px; }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">Rota</div>
    <p>Hi ${job.displayName || 'there'},</p>
    <p>A request was received to reset your Rota password. Use the 6-digit code below to continue:</p>
    <div class="otp-code">${job.token}</div>
    <p class="instruction">Enter this code in the Rota app to reset your password.</p>
    <div class="footer">
      <p>This code expires in 10 minutes and can only be used once.</p>
      <p>If you did not request a password reset, you can safely ignore this email; your account remains secure.</p>
    </div>
  </div>
</body>
</html>`.trim();
  const text = `
Hi ${job.displayName || 'there'},

A request was received to reset your Rota password.
Your reset code is: ${job.token}

Enter this 6-digit code in the Rota app to proceed.
This code expires in 10 minutes. If you did not request this, please ignore this email.
`.trim();
  return { to: job.email, subject, html, text };
}

function buildGoogleAccountNotice(job: GoogleAccountNoticeJob): EmailPayload {
  const subject = 'Google Sign-In notice for your Rota account';
  const html = `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>${subject}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #F8FAFC; color: #0F172A; margin: 0; padding: 24px 0; }
    .container { max-width: 560px; margin: 0 auto; background: #FFFFFF; border-radius: 12px; border: 1px solid #E2E8F0; padding: 32px; }
    .header { font-size: 24px; font-weight: 700; color: #3748D0; margin-bottom: 16px; }
    .footer { font-size: 12px; color: #64748B; margin-top: 24px; line-height: 18px; }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">Rota Account Security</div>
    <p>Hi ${job.displayName || 'there'},</p>
    <p>A password reset was requested for your account, but your Rota account is authenticated exclusively using Google Sign-In.</p>
    <p>You do not have a password configured. Please use <strong>Continue with Google</strong> on the login screen to access your account.</p>
    <div class="footer">
      <p>If this was not you, we recommend reviewing your Google account security settings.</p>
    </div>
  </div>
</body>
</html>`.trim();
  const text = `
Hi ${job.displayName || 'there'},

A password reset was requested for your account, but your Rota account is authenticated exclusively using Google Sign-In.

You do not have a password configured. Please use Continue with Google to sign in.

If this was not you, we recommend reviewing your Google account security settings.
`.trim();
  return { to: job.email, subject, html, text };
}

function buildTeamInviteEmail(job: TeamInviteEmailJob): EmailPayload {
  const roleLabel = job.role === 'MANAGER' ? 'Manager' : 'Staff Member';
  const expiresFormatted = new Date(job.expiresAt).toUTCString();
  const subject = `You've been invited to join ${job.teamName} on Rota`;
  const html = `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${subject}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #F8FAFC; color: #0F172A; margin: 0; padding: 24px 0; }
    .container { max-width: 560px; margin: 0 auto; background: #FFFFFF; border-radius: 12px; border: 1px solid #E2E8F0; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,0.05); }
    .header { background: #3748D0; padding: 28px 32px; text-align: center; }
    .header h1 { color: #FFFFFF; font-size: 26px; margin: 0; font-weight: 700; letter-spacing: -0.5px; }
    .content { padding: 32px; }
    .greeting { font-size: 16px; line-height: 24px; margin-bottom: 20px; color: #1E293B; }
    .badge { display: inline-block; background: #EEF2FF; color: #3748D0; font-weight: 600; padding: 4px 12px; border-radius: 6px; font-size: 14px; margin: 8px 0 20px 0; }
    .cta-container { text-align: center; margin: 28px 0; }
    .cta-button { display: inline-block; background: #3748D0; color: #FFFFFF !important; font-size: 16px; font-weight: 600; text-decoration: none; padding: 14px 32px; border-radius: 8px; box-shadow: 0 2px 4px rgba(55, 72, 208, 0.25); }
    .meta-note { font-size: 13px; color: #64748B; line-height: 20px; margin-top: 24px; }
    .footer { padding: 20px 32px; background: #F8FAFC; border-top: 1px solid #E2E8F0; font-size: 12px; color: #64748B; line-height: 18px; }
    .link-text { word-break: break-all; color: #3748D0; }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <h1>Rota</h1>
    </div>
    <div class="content">
      <p class="greeting"><strong>${job.inviterName}</strong> has invited you to join <strong>${job.teamName}</strong> on Rota.</p>
      <div>Assigned Role: <br><span class="badge">${roleLabel}</span></div>
      <p>Tap below to accept your invitation and view your shifts:</p>
      <div class="cta-container">
        <a href="${job.inviteUrl}" class="cta-button">Accept Invitation</a>
      </div>
      <p class="meta-note">This invitation is single-use and expires on <strong>${expiresFormatted}</strong>.</p>
      <p class="meta-note">If you have the Rota mobile app installed, you can also open via deep link: <a href="${job.deepLink}" class="link-text">${job.deepLink}</a></p>
    </div>
    <div class="footer">
      <p>If the button above does not open, copy and paste this URL into your browser:</p>
      <p class="link-text">${job.inviteUrl}</p>
      <p style="margin-top: 12px;">If you weren't expecting this invitation, you can safely disregard this email.</p>
    </div>
  </div>
</body>
</html>`.trim();
  const text = `
You've been invited to join ${job.teamName} on Rota!

${job.inviterName} has invited you to join as a ${roleLabel}.

Accept your invitation:
${job.inviteUrl}

Or open directly in the Rota app:
${job.deepLink}

This invitation is single-use and expires on ${expiresFormatted}.

If you weren't expecting this invitation, you can safely ignore this email.
`.trim();
  return { to: job.email, subject, html, text };
}
export interface ResendDispatcherOptions {
  apiKey: string;
  emailFrom: string;
  resendClient?: Resend;
}

export class ResendEmailDispatcher implements EmailDispatcher {
  public readonly isConfigured = true;
  private readonly resend: Resend;
  private readonly emailFrom: string;

  constructor(options: ResendDispatcherOptions) {
    this.emailFrom = options.emailFrom;
    this.resend = options.resendClient ?? new Resend(options.apiKey);
  }

  private async sendWithRetry(payload: EmailPayload): Promise<void> {
    const maxAttempts = 2;
    let lastError: unknown = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const { error } = await this.resend.emails.send({
          from: this.emailFrom,
          to: payload.to,
          subject: payload.subject,
          html: payload.html,
          text: payload.text,
        });

        if (error) {
          const isRateLimit = error.name === 'rate_limit_exceeded';
          const isDomainRestriction =
            error.name === 'validation_error' ||
            (typeof error.message === 'string' &&
              (error.message.includes('own email address') ||
                error.message.includes('domain is not verified')));

          const code = isRateLimit
            ? 'RATE_LIMIT_EXCEEDED'
            : isDomainRestriction
              ? 'UNVERIFIED_DOMAIN_RESTRICTION'
              : 'EMAIL_DELIVERY_FAILED';

          const status = isRateLimit ? 429 : isDomainRestriction ? 403 : 502;
          throw new EmailDeliveryError(code, `Resend delivery failed: ${error.message}`, status);
        }

        return;
      } catch (err: unknown) {
        lastError = err;
        if (err instanceof EmailDeliveryError && (err.statusCode === 403 || err.statusCode === 429)) {
          throw err;
        }
        if (attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, 400));
        }
      }
    }

    if (lastError instanceof EmailDeliveryError) throw lastError;
    const message = lastError instanceof Error ? lastError.message : 'Network error';
    throw new EmailDeliveryError('EMAIL_DELIVERY_FAILED', `Resend delivery failed: ${message}`, 502);
  }

  async sendTeamInviteEmail(job: TeamInviteEmailJob): Promise<void> { await this.sendWithRetry(buildTeamInviteEmail(job)); }
  async sendVerificationEmail(job: VerificationEmailJob): Promise<void> { await this.sendWithRetry(buildVerificationEmail(job)); }
  async sendPasswordResetEmail(job: PasswordResetEmailJob): Promise<void> { await this.sendWithRetry(buildPasswordResetEmail(job)); }
  async sendGoogleAccountNotice(job: GoogleAccountNoticeJob): Promise<void> { await this.sendWithRetry(buildGoogleAccountNotice(job)); }
}

export interface GmailApiDispatcherOptions {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  senderAddress: string;
  senderName?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  tokenUrl?: string;
  apiBaseUrl?: string;
}

type GmailTokenResponse = { access_token?: string; expires_in?: number; error?: string; error_description?: string };
type GmailSendResponse = { id?: string; threadId?: string; error?: { code?: number; message?: string; status?: string; errors?: Array<{ reason?: string; message?: string }> } };

export class GmailApiEmailDispatcher implements EmailDispatcher {
  public readonly isConfigured = true;
  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly refreshToken: string;
  private readonly senderAddress: string;
  private readonly senderName: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly tokenUrl: string;
  private readonly apiBaseUrl: string;
  private accessToken: string | null = null;
  private accessTokenExpiresAt = 0;

  constructor(options: GmailApiDispatcherOptions) {
    this.clientId = options.clientId;
    this.clientSecret = options.clientSecret;
    this.refreshToken = options.refreshToken;
    this.senderAddress = options.senderAddress;
    this.senderName = options.senderName ?? 'Rota';
    this.timeoutMs = options.timeoutMs ?? 10000;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.tokenUrl = options.tokenUrl ?? 'https://oauth2.googleapis.com/token';
    this.apiBaseUrl = options.apiBaseUrl ?? 'https://gmail.googleapis.com/gmail/v1';
  }

  private async fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      return await this.fetchImpl(url, { ...init, signal: controller.signal });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw new EmailDeliveryError('EMAIL_TIMEOUT', 'Gmail API request timed out', 504);
      }
      const message = err instanceof Error ? err.message : 'Network error';
      throw new EmailDeliveryError('EMAIL_NETWORK_ERROR', `Gmail API request failed: ${message}`, 502);
    } finally {
      clearTimeout(timer);
    }
  }

  private async getAccessToken(): Promise<string> {
    const now = Date.now();
    if (this.accessToken && this.accessTokenExpiresAt - now > 60_000) return this.accessToken;

    const body = new URLSearchParams({
      client_id: this.clientId,
      client_secret: this.clientSecret,
      refresh_token: this.refreshToken,
      grant_type: 'refresh_token',
    });

    const res = await this.fetchWithTimeout(this.tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });

    let data: GmailTokenResponse | null = null;
    try { data = (await res.json()) as GmailTokenResponse; } catch { data = null; }

    if (!res.ok) {
      if ((data?.error ?? '') === 'invalid_grant') {
        throw new EmailDeliveryError('EMAIL_REAUTH_REQUIRED', 'Gmail OAuth refresh token is invalid or expired. Re-authorize the Gmail sender account.', 503);
      }
      throw new EmailDeliveryError('EMAIL_DELIVERY_FAILED', `Gmail token refresh failed (${res.status})`, 502);
    }
    if (!data?.access_token || typeof data.access_token !== 'string') {
      throw new EmailDeliveryError('EMAIL_DELIVERY_FAILED', 'Gmail token refresh returned no access token', 502);
    }
    const expiresInSec = typeof data.expires_in === 'number' ? data.expires_in : 3600;
    this.accessToken = data.access_token;
    this.accessTokenExpiresAt = Date.now() + expiresInSec * 1000;
    return this.accessToken;
  }

  private mapGmailSendError(status: number, data: GmailSendResponse | null): EmailDeliveryError {
    const reason = data?.error?.errors?.[0]?.reason ?? '';
    const message = data?.error?.message ?? `Gmail API send failed (${status})`;
    if (status === 401 || status === 403) {
      if (reason === 'invalid_grant') return new EmailDeliveryError('EMAIL_REAUTH_REQUIRED', 'Gmail OAuth authorization is no longer valid. Re-authorize.', 503);
      if (['dailyLimitExceeded', 'rateLimitExceeded', 'userRateLimitExceeded', 'quotaExceeded'].includes(reason)) {
        return new EmailDeliveryError('RATE_LIMIT_EXCEEDED', `Gmail API rate/limit error: ${message}`, 429);
      }
      return new EmailDeliveryError('EMAIL_DELIVERY_FAILED', `Gmail API rejected request: ${message}`, 502);
    }
    if (status === 429) return new EmailDeliveryError('RATE_LIMIT_EXCEEDED', `Gmail API rate limit: ${message}`, 429);
    if (status === 400) return new EmailDeliveryError('EMAIL_DELIVERY_FAILED', `Gmail API invalid request: ${message}`, 400);
    if (status >= 500) return new EmailDeliveryError('EMAIL_DELIVERY_FAILED', `Gmail API temporary failure (${status})`, 502);
    return new EmailDeliveryError('EMAIL_DELIVERY_FAILED', `Gmail API send failed: ${message}`, 502);
  }

  private async send(payload: EmailPayload): Promise<void> {
    const accessToken = await this.getAccessToken();
    const from = formatAddress(this.senderAddress, this.senderName);
    const raw = toBase64Url(buildMimeMessage({ ...payload, from }));
    const res = await this.fetchWithTimeout(`${this.apiBaseUrl}/users/me/messages/send`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ raw }),
    });
    let data: GmailSendResponse | null = null;
    try { data = (await res.json()) as GmailSendResponse; } catch { data = null; }
    if (!res.ok) throw this.mapGmailSendError(res.status, data);
    console.info('[EMAIL_DISPATCH_OK]', {
      provider: 'gmail_api',
      status: res.status,
      messageId: data?.id ?? null,
      threadId: data?.threadId ?? null,
      toMasked: maskEmail(payload.to),
    });
    // Accepted by Gmail API. No automatic retry/fallback.
  }

  async sendVerificationEmail(job: VerificationEmailJob): Promise<void> { await this.send(buildVerificationEmail(job)); }
  async sendPasswordResetEmail(job: PasswordResetEmailJob): Promise<void> { await this.send(buildPasswordResetEmail(job)); }
  async sendGoogleAccountNotice(job: GoogleAccountNoticeJob): Promise<void> { await this.send(buildGoogleAccountNotice(job)); }
  async sendTeamInviteEmail(job: TeamInviteEmailJob): Promise<void> { await this.send(buildTeamInviteEmail(job)); }
}
export class UnconfiguredEmailDispatcher implements EmailDispatcher {
  public readonly isConfigured = false;
  private readonly reason: string;
  constructor(reason?: string) { this.reason = reason ?? 'Transactional email service is not configured.'; }
  private fail(): never { throw new EmailDeliveryError('EMAIL_NOT_CONFIGURED', this.reason, 503); }
  async sendVerificationEmail(): Promise<void> { this.fail(); }
  async sendPasswordResetEmail(): Promise<void> { this.fail(); }
  async sendGoogleAccountNotice(): Promise<void> { this.fail(); }
  async sendTeamInviteEmail(): Promise<void> { this.fail(); }
}

export class MockEmailDispatcher implements EmailDispatcher {
  public readonly isConfigured = true;
  public verificationEmails: VerificationEmailJob[] = [];
  public passwordResetEmails: PasswordResetEmailJob[] = [];
  public googleNotices: GoogleAccountNoticeJob[] = [];
  public teamInviteEmails: TeamInviteEmailJob[] = [];
  async sendVerificationEmail(job: VerificationEmailJob): Promise<void> { this.verificationEmails.push({ ...job }); }
  async sendPasswordResetEmail(job: PasswordResetEmailJob): Promise<void> { this.passwordResetEmails.push({ ...job }); }
  async sendGoogleAccountNotice(job: GoogleAccountNoticeJob): Promise<void> { this.googleNotices.push({ ...job }); }
  async sendTeamInviteEmail(job: TeamInviteEmailJob): Promise<void> { this.teamInviteEmails.push({ ...job }); }
  clear(): void { this.verificationEmails = []; this.passwordResetEmails = []; this.googleNotices = []; this.teamInviteEmails = []; }
}

export interface CreateEmailDispatcherOptions {
  provider?: 'gmail_api' | 'resend';
  apiKey?: string;
  emailFrom?: string;
  mockMode?: boolean;
  gmailClientId?: string;
  gmailClientSecret?: string;
  gmailRefreshToken?: string;
  gmailSenderAddress?: string;
  emailSendTimeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export function createDefaultEmailDispatcher(options?: CreateEmailDispatcherOptions): EmailDispatcher {
  const isTest = process.env.NODE_ENV === 'test';
  const isExplicitMock = process.env.MOCK_EMAIL === 'true' || options?.mockMode === true;
  if (isTest || isExplicitMock) return new MockEmailDispatcher();

  const requested = (options?.provider ?? process.env.EMAIL_PROVIDER ?? 'gmail_api').toLowerCase();
  const provider = requested === 'resend' ? 'resend' : requested === 'gmail_api' ? 'gmail_api' : null;
  if (!provider) return new UnconfiguredEmailDispatcher('EMAIL_PROVIDER must be "gmail_api" or "resend".');

  if (provider === 'gmail_api') {
    const clientId = (options?.gmailClientId ?? process.env.GMAIL_CLIENT_ID ?? '').trim();
    const clientSecret = (options?.gmailClientSecret ?? process.env.GMAIL_CLIENT_SECRET ?? '').trim();
    const refreshToken = (options?.gmailRefreshToken ?? process.env.GMAIL_REFRESH_TOKEN ?? '').trim();
    const senderAddress = (options?.gmailSenderAddress ?? process.env.GMAIL_SENDER_ADDRESS ?? '').trim();
    const missing = [!clientId ? 'GMAIL_CLIENT_ID' : null, !clientSecret ? 'GMAIL_CLIENT_SECRET' : null, !refreshToken ? 'GMAIL_REFRESH_TOKEN' : null, !senderAddress ? 'GMAIL_SENDER_ADDRESS' : null].filter(Boolean) as string[];
    if (missing.length > 0) return new UnconfiguredEmailDispatcher(`Gmail API email is not configured. Missing: ${missing.join(', ')}.`);
    return new GmailApiEmailDispatcher({ clientId, clientSecret, refreshToken, senderAddress, senderName: 'Rota', timeoutMs: options?.emailSendTimeoutMs ?? Number(process.env.EMAIL_SEND_TIMEOUT_MS ?? 10000), fetchImpl: options?.fetchImpl });
  }

  const apiKey = options?.apiKey ?? process.env.RESEND_API_KEY;
  const emailFrom = options?.emailFrom ?? process.env.EMAIL_FROM ?? 'onboarding@resend.dev';
  if (!apiKey || apiKey.trim() === '' || apiKey.includes('placeholder') || apiKey.includes('re_xxxxxxxx')) {
    return new UnconfiguredEmailDispatcher('Resend is selected but RESEND_API_KEY is not configured.');
  }
  return new ResendEmailDispatcher({ apiKey: apiKey.trim(), emailFrom: emailFrom.trim() });
}

/**
 * Lazy dispatcher: resolves the real dispatcher on first use so env loading
 * (server startup loads .env after module imports) is respected.
 */
export class LazyEmailDispatcher implements EmailDispatcher {
  private resolved: EmailDispatcher | null = null;
  constructor(private readonly options?: CreateEmailDispatcherOptions) {}

  private get dispatcher(): EmailDispatcher {
    if (!this.resolved) this.resolved = createDefaultEmailDispatcher(this.options);
    return this.resolved;
  }

  get isConfigured(): boolean {
    return this.dispatcher.isConfigured;
  }

  async sendVerificationEmail(job: VerificationEmailJob): Promise<void> { return this.dispatcher.sendVerificationEmail(job); }
  async sendPasswordResetEmail(job: PasswordResetEmailJob): Promise<void> { return this.dispatcher.sendPasswordResetEmail(job); }
  async sendGoogleAccountNotice(job: GoogleAccountNoticeJob): Promise<void> { return this.dispatcher.sendGoogleAccountNotice(job); }
  async sendTeamInviteEmail(job: TeamInviteEmailJob): Promise<void> { return this.dispatcher.sendTeamInviteEmail(job); }
}

export const defaultEmailDispatcher: EmailDispatcher = new LazyEmailDispatcher();

