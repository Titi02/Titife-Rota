import { Resend } from 'resend';

export interface VerificationEmailJob {
  email: string;
  displayName: string;
  token: string;
  deepLink: string;
}

export interface PasswordResetEmailJob {
  email: string;
  displayName: string;
  token: string;
  deepLink: string;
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

export interface ResendDispatcherOptions {
  apiKey: string;
  emailFrom: string;
  resendClient?: Resend;
}

/**
 * Production Resend transactional email dispatcher.
 * Delivers branded HTML & text emails with automatic transient retry.
 */
export class ResendEmailDispatcher implements EmailDispatcher {
  public readonly isConfigured = true;
  private readonly resend: Resend;
  private readonly emailFrom: string;

  constructor(options: ResendDispatcherOptions) {
    this.emailFrom = options.emailFrom;
    this.resend = options.resendClient ?? new Resend(options.apiKey);
  }

  private async sendWithRetry(params: {
    to: string;
    subject: string;
    html: string;
    text: string;
  }): Promise<void> {
    const maxAttempts = 2;
    let lastError: unknown = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const { error } = await this.resend.emails.send({
          from: this.emailFrom,
          to: params.to,
          subject: params.subject,
          html: params.html,
          text: params.text,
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
        if (
          err instanceof EmailDeliveryError &&
          (err.statusCode === 403 || err.statusCode === 429)
        ) {
          // Do not retry permanent validation or rate limit errors
          throw err;
        }

        if (attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, 400));
        }
      }
    }

    if (lastError instanceof EmailDeliveryError) {
      throw lastError;
    }

    const message = lastError instanceof Error ? lastError.message : 'Network error';
    throw new EmailDeliveryError('EMAIL_DELIVERY_FAILED', `Resend delivery failed: ${message}`, 502);
  }

  async sendTeamInviteEmail(job: TeamInviteEmailJob): Promise<void> {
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

    await this.sendWithRetry({
      to: job.email,
      subject,
      html,
      text,
    });
  }

  async sendVerificationEmail(job: VerificationEmailJob): Promise<void> {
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
    .button { display: inline-block; background: #3748D0; color: #FFFFFF !important; font-size: 15px; font-weight: 600; text-decoration: none; padding: 12px 24px; border-radius: 6px; margin: 20px 0; }
    .footer { font-size: 12px; color: #64748B; margin-top: 24px; line-height: 18px; }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">Rota</div>
    <p>Hi ${job.displayName || 'there'},</p>
    <p>Please confirm your email address to complete your Rota account setup.</p>
    <div style="text-align: center;">
      <a href="${job.deepLink}" class="button">Verify Email Address</a>
    </div>
    <div class="footer">
      <p>This verification link expires in 24 hours.</p>
      <p>If you did not sign up for Rota, please disregard this email.</p>
    </div>
  </div>
</body>
</html>`.trim();

    const text = `
Hi ${job.displayName || 'there'},

Please verify your email address to complete your Rota account setup:
${job.deepLink}

This link expires in 24 hours. If you did not sign up for Rota, please ignore this email.
`.trim();

    await this.sendWithRetry({
      to: job.email,
      subject,
      html,
      text,
    });
  }

  async sendPasswordResetEmail(job: PasswordResetEmailJob): Promise<void> {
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
    .button { display: inline-block; background: #3748D0; color: #FFFFFF !important; font-size: 15px; font-weight: 600; text-decoration: none; padding: 12px 24px; border-radius: 6px; margin: 20px 0; }
    .footer { font-size: 12px; color: #64748B; margin-top: 24px; line-height: 18px; }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">Rota</div>
    <p>Hi ${job.displayName || 'there'},</p>
    <p>A request was received to reset your Rota password. Tap below to set a new password:</p>
    <div style="text-align: center;">
      <a href="${job.deepLink}" class="button">Reset Password</a>
    </div>
    <div class="footer">
      <p>This password reset link expires in 30 minutes and can only be used once.</p>
      <p>If you did not request a password reset, you can safely ignore this email; your account remains secure.</p>
    </div>
  </div>
</body>
</html>`.trim();

    const text = `
Hi ${job.displayName || 'there'},

A request was received to reset your Rota password.
Reset your password here:
${job.deepLink}

This link expires in 30 minutes. If you did not request this, please ignore this email.
`.trim();

    await this.sendWithRetry({
      to: job.email,
      subject,
      html,
      text,
    });
  }

  async sendGoogleAccountNotice(job: GoogleAccountNoticeJob): Promise<void> {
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

    await this.sendWithRetry({
      to: job.email,
      subject,
      html,
      text,
    });
  }
}

/**
 * Throwing dispatcher used when Resend is unconfigured in development/production.
 * Prevents silent false-positive reporting of email delivery.
 */
export class UnconfiguredEmailDispatcher implements EmailDispatcher {
  public readonly isConfigured = false;

  async sendVerificationEmail(): Promise<void> {
    throw new EmailDeliveryError(
      'EMAIL_NOT_CONFIGURED',
      'Transactional email service is not configured. Set RESEND_API_KEY in your server environment.',
      503
    );
  }

  async sendPasswordResetEmail(): Promise<void> {
    throw new EmailDeliveryError(
      'EMAIL_NOT_CONFIGURED',
      'Transactional email service is not configured. Set RESEND_API_KEY in your server environment.',
      503
    );
  }

  async sendGoogleAccountNotice(): Promise<void> {
    throw new EmailDeliveryError(
      'EMAIL_NOT_CONFIGURED',
      'Transactional email service is not configured. Set RESEND_API_KEY in your server environment.',
      503
    );
  }

  async sendTeamInviteEmail(): Promise<void> {
    throw new EmailDeliveryError(
      'EMAIL_NOT_CONFIGURED',
      'Transactional email service is not configured. Set RESEND_API_KEY in your server environment or use Link invitation.',
      503
    );
  }
}

/**
 * In-memory test dispatcher for unit/integration testing and explicit offline dev.
 * Records dispatched email payloads for assertions without sending external emails.
 */
export class MockEmailDispatcher implements EmailDispatcher {
  public readonly isConfigured = true;
  public verificationEmails: VerificationEmailJob[] = [];
  public passwordResetEmails: PasswordResetEmailJob[] = [];
  public googleNotices: GoogleAccountNoticeJob[] = [];
  public teamInviteEmails: TeamInviteEmailJob[] = [];

  async sendVerificationEmail(job: VerificationEmailJob): Promise<void> {
    this.verificationEmails.push({ ...job });
  }

  async sendPasswordResetEmail(job: PasswordResetEmailJob): Promise<void> {
    this.passwordResetEmails.push({ ...job });
  }

  async sendGoogleAccountNotice(job: GoogleAccountNoticeJob): Promise<void> {
    this.googleNotices.push({ ...job });
  }

  async sendTeamInviteEmail(job: TeamInviteEmailJob): Promise<void> {
    this.teamInviteEmails.push({ ...job });
  }

  clear(): void {
    this.verificationEmails = [];
    this.passwordResetEmails = [];
    this.googleNotices = [];
    this.teamInviteEmails = [];
  }
}

/**
 * Factory creating the default email dispatcher based on environment settings.
 */
export function createDefaultEmailDispatcher(options?: {
  apiKey?: string;
  emailFrom?: string;
  mockMode?: boolean;
}): EmailDispatcher {
  const isTest = process.env.NODE_ENV === 'test';
  const isExplicitMock = process.env.MOCK_EMAIL === 'true' || options?.mockMode === true;

  if (isTest || isExplicitMock) {
    return new MockEmailDispatcher();
  }

  const apiKey = options?.apiKey ?? process.env.RESEND_API_KEY;
  const emailFrom = options?.emailFrom ?? process.env.EMAIL_FROM ?? 'onboarding@resend.dev';

  if (
    !apiKey ||
    apiKey.trim() === '' ||
    apiKey.includes('placeholder') ||
    apiKey.includes('re_xxxxxxxx')
  ) {
    return new UnconfiguredEmailDispatcher();
  }

  return new ResendEmailDispatcher({
    apiKey: apiKey.trim(),
    emailFrom: emailFrom.trim(),
  });
}

// Global default dispatcher
export const defaultEmailDispatcher = createDefaultEmailDispatcher();
