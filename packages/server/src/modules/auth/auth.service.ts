import crypto from 'node:crypto';
import { PrismaClient as DirectoryPrismaClient } from '../../db/generated/directory/index.js';
import { PrismaClient as ShardPrismaClient } from '../../db/generated/shard/index.js';
import { toApiRole } from '@rota/shared';
import { resolveTeamShard } from '@rota/shared/router';
import {
  RegisterInput,
  LoginInput,
  GoogleAuthInput,
  RefreshInput,
  VerifyEmailConfirmInput,
  VerifyEmailRequestInput,
  PasswordResetRequestInput,
  PasswordResetConfirmInput,
} from './auth.schemas.js';
import { hashPassword, verifyPassword, dummyVerifyPassword } from './password.service.js';
import {
  signAccessToken,
  generateOpaqueToken,
  hashToken,
} from './token.service.js';
import { EmailDispatcher, defaultEmailDispatcher } from './email.service.js';
import {
  VerifyGoogleIdTokenFn,
  GoogleTokenVerificationError,
  defaultVerifyGoogleIdToken,
  resolveConfiguredGoogleClientIds,
} from './google.service.js';
import { getDirectoryClient, getShard0Client, getShard1Client } from '../../db/client.js';
import { resolveEffectiveAccessState } from '../teams/subscription.policy.js';
import { loadEnv } from '../../config/env.js';

export class AuthError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number = 400
  ) {
    super(message);
    this.name = 'AuthError';
  }
}

/**
 * Maps raw provider errors to a safe, predefined error code for structured failure logging.
 * Strictly prevents raw provider messages, connection strings, or sensitive data from leaking into logs.
 */
function sanitizeEmailErrorCode(err: unknown): string {
  if (err && typeof err === 'object' && 'code' in err && typeof (err as { code: unknown }).code === 'string') {
    return (err as { code: string }).code;
  }
  if (err instanceof Error) {
    const msg = err.message.toLowerCase();
    if (err.name === 'AbortError' || msg.includes('timeout')) {
      return 'EMAIL_TIMEOUT';
    }
    if (msg.includes('network') || msg.includes('econnrefused') || msg.includes('enotfound')) {
      return 'EMAIL_NETWORK_ERROR';
    }
  }
  return 'EMAIL_DISPATCH_ERROR';
}

export interface AuthServiceDependencies {
  prisma?: DirectoryPrismaClient;
  getShardClientForTeam?: (teamId: string) => ShardPrismaClient | null;
  emailDispatcher?: EmailDispatcher;
  jwtSecret?: string;
  googleClientIds?: string[];
  verifyGoogleIdToken?: VerifyGoogleIdTokenFn;
}

export class AuthService {
  private readonly getPrisma: () => DirectoryPrismaClient;
  private readonly getShardClientForTeam: (teamId: string) => ShardPrismaClient | null;
  private readonly emailDispatcher: EmailDispatcher;
  private readonly jwtSecret: string;
  private readonly googleClientIds?: string[];
  private readonly verifyGoogleIdToken: VerifyGoogleIdTokenFn;

  constructor(deps?: AuthServiceDependencies) {
    if (deps?.prisma) {
      this.getPrisma = () => deps.prisma!;
    } else {
      this.getPrisma = () => {
        const client = getDirectoryClient();
        if (!client) {
          throw new AuthError('DATABASE_UNAVAILABLE', 'Directory database is not configured or available', 503);
        }
        return client;
      };
    }

    if (deps?.getShardClientForTeam) {
      this.getShardClientForTeam = deps.getShardClientForTeam;
    } else if (deps?.prisma) {
      this.getShardClientForTeam = () => null;
    } else {
      this.getShardClientForTeam = (teamId: string) =>
        resolveTeamShard(teamId) === 0 ? getShard0Client() : getShard1Client();
    }

    this.emailDispatcher = deps?.emailDispatcher ?? defaultEmailDispatcher;
    this.jwtSecret = deps?.jwtSecret ?? (loadEnv().JWT_SECRET || 'development-jwt-secret-minimum-32-chars-long');
    this.googleClientIds = deps?.googleClientIds;
    this.verifyGoogleIdToken = deps?.verifyGoogleIdToken ?? defaultVerifyGoogleIdToken;
  }

  private async issueSessionForUser(
    prisma: DirectoryPrismaClient,
    user: {
      id: string;
      email: string;
      displayName: string;
      emailVerifiedAt: Date | null;
      authEpoch: number;
    },
    deviceId: string,
    userTeams: Array<{ teamId: string; teamName: string; role: string }>
  ) {
    const familyId = crypto.randomUUID();
    const accessToken = signAccessToken(
      { sub: user.id, sid: familyId, epoch: user.authEpoch },
      this.jwtSecret,
      { expiresInSeconds: 15 * 60 }
    );

    const rawRefreshToken = generateOpaqueToken(32);
    const refreshTokenHash = hashToken(rawRefreshToken);
    const refreshExpiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000); // 30 days

    await prisma.refreshToken.create({
      data: {
        userId: user.id,
        familyId,
        deviceId: deviceId || 'web',
        tokenHash: refreshTokenHash,
        expiresAt: refreshExpiresAt,
      },
    });

    const enrichedTeams = await Promise.all(
      userTeams.map(async (ut) => {
        let accessState: string | undefined;
        try {
          const shard = this.getShardClientForTeam(ut.teamId);
          if (shard) {
            const sub = await shard.subscription.findUnique({
              where: { teamId: ut.teamId },
            });
            accessState = resolveEffectiveAccessState(sub);
          }
        } catch {
          accessState = undefined;
        }

        return {
          teamId: ut.teamId,
          teamName: ut.teamName,
          role: toApiRole(ut.role as any),
          ...(accessState ? { accessState, status: accessState } : {}),
        };
      })
    );

    return {
      user: {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        emailVerified: Boolean(user.emailVerifiedAt),
      },
      accessToken,
      refreshToken: rawRefreshToken,
      teams: enrichedTeams,
    };
  }

  /**
   * Register a new user with email and password (FR-001, FR-002).
   * Confirm password is validated by Zod and NEVER persisted to the database.
   */
  async register(input: RegisterInput) {
    const prisma = this.getPrisma();

    const existingUser = await prisma.user.findUnique({
      where: { email: input.email },
    });

    if (existingUser) {
      // Safe recovery for existing unverified account if the submitted credentials match
      if (!existingUser.emailVerifiedAt && existingUser.passwordHash) {
        const passwordMatches = await verifyPassword(existingUser.passwordHash, input.password);
        if (passwordMatches) {
          // Re-issue a fresh email verification token
          const rawVerificationToken = 'ev_' + generateOpaqueToken(32);
          const verificationTokenHash = hashToken(rawVerificationToken);
          const verificationExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours

          await prisma.magicLinkToken.create({
            data: {
              email: existingUser.email,
              tokenHash: verificationTokenHash,
              expiresAt: verificationExpiresAt,
            },
          });

          // Attempt verification email dispatch without blocking recovery
          try {
            await this.emailDispatcher.sendVerificationEmail({
              email: existingUser.email,
              displayName: existingUser.displayName,
              token: rawVerificationToken,
              deepLink: `rota://verify-email/${rawVerificationToken}`,
            });
          } catch (emailErr) {
            console.error('[AUTH_EMAIL_DISPATCH_FAILED]', {
              event: 'verification_email_retry',
              userId: existingUser.id,
              errorCode: sanitizeEmailErrorCode(emailErr),
              timestamp: new Date().toISOString(),
            });
          }

          // Return session for unverified account per PRD FR-005a
          return this.issueSessionForUser(prisma, existingUser, 'web', []);
        }
      }

      await dummyVerifyPassword();
      throw new AuthError('EMAIL_UNAVAILABLE', 'An account with this email address already exists', 409);
    }

    const passwordHash = await hashPassword(input.password);

    const user = await prisma.user.create({
      data: {
        displayName: input.displayName,
        email: input.email,
        passwordHash,
        authEpoch: 0,
      },
    });

    // Email verification token with explicit ev_ prefix (FR-005a)
    const rawVerificationToken = 'ev_' + generateOpaqueToken(32);
    const verificationTokenHash = hashToken(rawVerificationToken);
    const verificationExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours

    await prisma.magicLinkToken.create({
      data: {
        email: user.email,
        tokenHash: verificationTokenHash,
        expiresAt: verificationExpiresAt,
      },
    });

    // Enqueue verification email dispatch
    try {
      await this.emailDispatcher.sendVerificationEmail({
        email: user.email,
        displayName: user.displayName,
        token: rawVerificationToken,
        deepLink: `rota://verify-email/${rawVerificationToken}`,
      });
    } catch (emailErr) {
      console.error('[AUTH_EMAIL_DISPATCH_FAILED]', {
        event: 'registration_verification_email',
        userId: user.id,
        errorCode: sanitizeEmailErrorCode(emailErr),
        timestamp: new Date().toISOString(),
      });
    }

    return this.issueSessionForUser(prisma, user, 'web', []);
  }

  /**
   * Log in returning user with email and password (FR-004).
   * Executes dummy Argon2id verification for unknown emails to prevent timing attacks (T-AUTH-11).
   */
  async login(input: LoginInput) {
    const prisma = this.getPrisma();

    const user = await prisma.user.findUnique({
      where: { email: input.email },
    });

    if (!user || !user.passwordHash) {
      await dummyVerifyPassword();
      throw new AuthError('INVALID_CREDENTIALS', 'Invalid email or password', 401);
    }

    const isValid = await verifyPassword(user.passwordHash, input.password);
    if (!isValid) {
      throw new AuthError('INVALID_CREDENTIALS', 'Invalid email or password', 401);
    }

    const userTeams = await prisma.userTeam.findMany({
      where: { userId: user.id },
    });

    return this.issueSessionForUser(prisma, user, input.deviceId || 'web', userTeams);
  }

  /**
   * Sign in or create a Google-authenticated user using a verified Google OIDC ID token (`POST /v1/auth/google`).
   * Rejects unsafe silent merging into an existing email/password account with 409 ACCOUNT_LINK_REQUIRED.
   */
  async loginWithGoogle(input: GoogleAuthInput) {
    const allowedClientIds =
      this.googleClientIds ?? resolveConfiguredGoogleClientIds(process.env);
    if (allowedClientIds.length === 0) {
      throw new AuthError(
        'GOOGLE_AUTH_UNAVAILABLE',
        'Google Sign-In is not configured on this server.',
        503
      );
    }

    let claims;
    try {
      claims = await this.verifyGoogleIdToken(input.idToken, allowedClientIds);
    } catch (err) {
      if (err instanceof GoogleTokenVerificationError) {
        throw new AuthError(err.code, err.message, err.statusCode);
      }
      throw err;
    }

    const prisma = this.getPrisma();
    let user = await prisma.user.findUnique({
      where: { email: claims.email },
    });

    if (user) {
      if (user.passwordHash !== null) {
        throw new AuthError(
          'ACCOUNT_LINK_REQUIRED',
          'An account with this email already exists with a password. Sign in with your email and password instead.',
          409
        );
      }

      if (!user.emailVerifiedAt) {
        user = await prisma.user.update({
          where: { id: user.id },
          data: { emailVerifiedAt: new Date() },
        });
      }
    } else {
      try {
        user = await prisma.user.create({
          data: {
            displayName: claims.name,
            email: claims.email,
            passwordHash: null,
            emailVerifiedAt: new Date(),
            authEpoch: 0,
          },
        });
      } catch (err) {
        if (
          typeof err === 'object' &&
          err !== null &&
          'code' in err &&
          (err as { code?: string }).code === 'P2002'
        ) {
          const racedUser = await prisma.user.findUnique({
            where: { email: claims.email },
          });
          if (racedUser && racedUser.passwordHash === null) {
            user = racedUser;
          } else if (racedUser) {
            throw new AuthError(
              'ACCOUNT_LINK_REQUIRED',
              'An account with this email already exists with a password. Sign in with your email and password instead.',
              409
            );
          } else {
            throw err;
          }
        } else {
          throw err;
        }
      }
    }

    if (typeof (prisma as any).userSettings?.upsert === 'function') {
      await (prisma as any).userSettings.upsert({
        where: { userId: user.id },
        create: { userId: user.id, timeZone: 'UTC' },
        update: {},
      });
    }

    const userTeams = await prisma.userTeam.findMany({
      where: { userId: user.id },
    });

    return this.issueSessionForUser(prisma, user, input.deviceId || 'web', userTeams);
  }

  /**
   * Refresh session with single-use rotating refresh tokens (FR-008).
    * Enforces strict reuse detection baseline per PRD Section 8.2 step 106.
    * Uses a database transaction and atomic conditional update to prevent concurrent split-family races (S-01).
    */
  async refresh(input: RefreshInput) {
    const prisma = this.getPrisma();
    const tokenHash = hashToken(input.refreshToken);
    const now = new Date();

    const txResult = await prisma.$transaction(async (tx) => {
      const tokenRecord = await tx.refreshToken.findUnique({
        where: { tokenHash },
      });

      if (!tokenRecord) {
        throw new AuthError('REFRESH_INVALID', 'Invalid refresh token', 401);
      }

      if (tokenRecord.expiresAt.getTime() <= now.getTime()) {
        throw new AuthError('REFRESH_INVALID', 'Refresh token has expired', 401);
      }

      // Strict Reuse Detection (PRD Section 8.2 step 106 & Decision 4):
      // If the token was already consumed or revoked, signal reuse to revoke outside the transaction.
      if (tokenRecord.usedAt !== null || tokenRecord.revokedAt !== null) {
        return {
          status: 'reuse_detected' as const,
          familyId: tokenRecord.familyId,
          userId: tokenRecord.userId,
        };
      }

      // Atomic conditional update (S-01):
      // Only one concurrent request can transition usedAt from null to non-null.
      const claimResult = await tx.refreshToken.updateMany({
        where: {
          id: tokenRecord.id,
          usedAt: null,
          revokedAt: null,
        },
        data: {
          usedAt: now,
        },
      });

      // If count is 0, a concurrent request already consumed or revoked this token
      if (claimResult.count === 0) {
        return {
          status: 'reuse_detected' as const,
          familyId: tokenRecord.familyId,
          userId: tokenRecord.userId,
        };
      }

      // Fetch user for current authEpoch
      const user = await tx.user.findUnique({
        where: { id: tokenRecord.userId },
      });

      if (!user) {
        throw new AuthError('UNAUTHORIZED', 'User not found', 401);
      }

      // Generate successor token in the same family
      const rawNewRefreshToken = generateOpaqueToken(32);
      const newRefreshTokenHash = hashToken(rawNewRefreshToken);
      const newExpiresAt = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

      const newRecord = await tx.refreshToken.create({
        data: {
          userId: user.id,
          familyId: tokenRecord.familyId,
          deviceId: input.deviceId || tokenRecord.deviceId,
          tokenHash: newRefreshTokenHash,
          expiresAt: newExpiresAt,
        },
      });

      // Link successor token ID
      await tx.refreshToken.update({
        where: { id: tokenRecord.id },
        data: {
          replacedByTokenId: newRecord.id,
        },
      });

      const accessToken = signAccessToken(
        { sub: user.id, sid: tokenRecord.familyId, epoch: user.authEpoch },
        this.jwtSecret,
        { expiresInSeconds: 15 * 60 }
      );

      return {
        status: 'success' as const,
        tokens: {
          accessToken,
          refreshToken: rawNewRefreshToken,
        },
      };
    });

    if (txResult.status === 'reuse_detected') {
      // Confirm the token's current state and family before revoking outside the transaction.
      // Avoid relying solely on a potentially stale pre-transaction lookup.
      const confirmed = await prisma.refreshToken.findUnique({
        where: { tokenHash },
      });

      const targetFamilyId = confirmed?.familyId ?? txResult.familyId;
      const targetUserId = confirmed?.userId ?? txResult.userId;

      try {
        await prisma.refreshToken.updateMany({
          where: { familyId: targetFamilyId },
          data: { revokedAt: now },
        });

        console.warn('[SECURITY] refresh_reuse_detected', {
          familyId: targetFamilyId,
          userId: targetUserId,
        });
      } catch (err) {
        console.error('[SECURITY] Failed to write family revocation during reuse detection', {
          familyId: targetFamilyId,
          error: err instanceof Error ? err.message : 'Unknown error',
        });
        throw new AuthError(
          'REFRESH_REUSED',
          'Refresh token reuse detected. All sessions in this token family have been revoked.',
          401
        );
      }

      throw new AuthError(
        'REFRESH_REUSED',
        'Refresh token reuse detected. All sessions in this token family have been revoked.',
        401
      );
    }

    return txResult.tokens;
  }

  /**
   * Log out of current device / token family (FR-010).
   */
  async logout(familyId: string) {
    const prisma = this.getPrisma();
    await prisma.refreshToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /**
   * Log out of all devices: increments authEpoch, revokes all refresh tokens, and purges devices (FR-011).
   */
  async logoutAll(userId: string) {
    const prisma = this.getPrisma();

    await prisma.user.update({
      where: { id: userId },
      data: { authEpoch: { increment: 1 } },
    });

    await prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });

    await prisma.device.deleteMany({
      where: { userId },
    });
  }

  /**
   * Confirm email address with single-use verification token (FR-005a).
   * Strictly enforces ev_ token-purpose prefix before database lookup.
   */
  async verifyEmailConfirm(input: VerifyEmailConfirmInput) {
    if (!input.token.startsWith('ev_')) {
      throw new AuthError('TOKEN_INVALID', 'Invalid verification token format: missing ev_ prefix', 400);
    }

    const prisma = this.getPrisma();
    const tokenHash = hashToken(input.token);

    const record = await prisma.magicLinkToken.findUnique({
      where: { tokenHash },
    });

    if (!record || record.usedAt !== null || record.expiresAt.getTime() <= Date.now()) {
      throw new AuthError('TOKEN_INVALID', 'Invalid, expired, or already-used verification token', 400);
    }

    await prisma.magicLinkToken.update({
      where: { id: record.id },
      data: { usedAt: new Date() },
    });

    await prisma.user.updateMany({
      where: { email: record.email },
      data: { emailVerifiedAt: new Date() },
    });

    return { verified: true };
  }

  /**
   * Request resending of email verification link (FR-005a).
   * Always returns generic 202 to mitigate email enumeration.
   */
  async verifyEmailRequest(input: VerifyEmailRequestInput) {
    const prisma = this.getPrisma();

    const user = await prisma.user.findUnique({
      where: { email: input.email },
    });

    if (user && !user.emailVerifiedAt) {
      const rawToken = 'ev_' + generateOpaqueToken(32);
      const tokenHash = hashToken(rawToken);
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

      await prisma.magicLinkToken.create({
        data: {
          email: user.email,
          tokenHash,
          expiresAt,
        },
      });

      try {
        await this.emailDispatcher.sendVerificationEmail({
          email: user.email,
          displayName: user.displayName,
          token: rawToken,
          deepLink: `rota://verify-email/${rawToken}`,
        });
      } catch (emailErr) {
        console.error('[AUTH_EMAIL_DISPATCH_FAILED]', {
          event: 'resend_verification_email',
          userId: user.id,
          errorCode: sanitizeEmailErrorCode(emailErr),
          timestamp: new Date().toISOString(),
        });
      }
    } else {
      await dummyVerifyPassword();
    }

    return {
      message: 'If that email is registered, verification instructions have been sent.',
    };
  }

  /**
   * Request password reset token (FR-012, FR-013).
   * Always returns generic 202 anti-enumeration response.
   */
  async passwordResetRequest(input: PasswordResetRequestInput) {
    const prisma = this.getPrisma();

    const user = await prisma.user.findUnique({
      where: { email: input.email },
    });

    if (user) {
      if (user.passwordHash === null) {
        // Google-only account: dispatch account notice without creating password token
        try {
          await this.emailDispatcher.sendGoogleAccountNotice({
            email: user.email,
            displayName: user.displayName,
          });
        } catch (emailErr) {
          console.error('[AUTH_EMAIL_DISPATCH_FAILED]', {
            event: 'google_account_notice',
            userId: user.id,
            errorCode: sanitizeEmailErrorCode(emailErr),
            timestamp: new Date().toISOString(),
          });
        }
      } else {
        // Invalidate earlier unused reset tokens for this user
        await prisma.passwordResetToken.updateMany({
          where: {
            userId: user.id,
            usedAt: null,
            expiresAt: { gt: new Date() },
          },
          data: { expiresAt: new Date() },
        });

        const rawToken = generateOpaqueToken(32);
        const tokenHash = hashToken(rawToken);
        const expiresAt = new Date(Date.now() + 30 * 60 * 1000); // 30 minutes

        await prisma.passwordResetToken.create({
          data: {
            userId: user.id,
            tokenHash,
            expiresAt,
          },
        });

        try {
          await this.emailDispatcher.sendPasswordResetEmail({
            email: user.email,
            displayName: user.displayName,
            token: rawToken,
            deepLink: `rota://reset-password/${rawToken}`,
          });
        } catch (emailErr) {
          console.error('[AUTH_EMAIL_DISPATCH_FAILED]', {
            event: 'password_reset_email',
            userId: user.id,
            errorCode: sanitizeEmailErrorCode(emailErr),
            timestamp: new Date().toISOString(),
          });
        }
      }
    } else {
      await dummyVerifyPassword();
    }

    return {
      message: 'If that email is registered, password reset instructions have been sent.',
    };
  }

  /**
   * Redeem password reset token (FR-014).
   * Enforces Decision 3: does NOT modify emailVerifiedAt (preserves OQ-AUTH-05).
   * Updates passwordHash, marks token used, increments authEpoch, and revokes all refresh families.
   */
  async passwordResetConfirm(input: PasswordResetConfirmInput) {
    const prisma = this.getPrisma();
    const tokenHash = hashToken(input.token);

    const record = await prisma.passwordResetToken.findUnique({
      where: { tokenHash },
    });

    if (!record || record.usedAt !== null || record.expiresAt.getTime() <= Date.now()) {
      throw new AuthError('TOKEN_INVALID', 'Invalid, expired, or already-used reset token', 400);
    }

    const newPasswordHash = await hashPassword(input.newPassword);

    // Update user password and invalidate all sessions via authEpoch bump
    // Decision 3: OQ-AUTH-05 remains open; password reset does NOT mutate emailVerifiedAt
    await prisma.user.update({
      where: { id: record.userId },
      data: {
        passwordHash: newPasswordHash,
        authEpoch: { increment: 1 },
      },
    });

    // Mark reset token used
    await prisma.passwordResetToken.update({
      where: { id: record.id },
      data: { usedAt: new Date() },
    });

    // Revoke all refresh token families for this user
    await prisma.refreshToken.updateMany({
      where: { userId: record.userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
}
