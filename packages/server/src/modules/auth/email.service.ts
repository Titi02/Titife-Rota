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
  sendVerificationEmail(job: VerificationEmailJob): Promise<void>;
  sendPasswordResetEmail(job: PasswordResetEmailJob): Promise<void>;
  sendGoogleAccountNotice(job: GoogleAccountNoticeJob): Promise<void>;
  sendTeamInviteEmail(job: TeamInviteEmailJob): Promise<void>;
}

/**
 * In-memory test dispatcher for unit and integration testing.
 * Records dispatched email payloads for assertions without sending external emails.
 */
export class MockEmailDispatcher implements EmailDispatcher {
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

// Global default mock dispatcher for development/tests
export const defaultEmailDispatcher = new MockEmailDispatcher();
