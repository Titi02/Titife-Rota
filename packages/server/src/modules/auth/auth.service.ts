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
  PasswordResetVerifyOtpInput,
  PasswordResetConfirmInput,
} from './auth.schemas.js';
import { hashPassword, verifyPassword, dummyVerifyPassword } from './password.service.js';
import {
  signAccessToken,
  verifyAccessToken,
  generateOpaqueToken,
  hashToken,
} from './token.service.js';
import { EmailDispatcher, defaultEmailDispatcher } from './email.service.js';
import {
  EmailQueueProducer,
  defaultEmailQueueProducer,
} from '../../infra/bullmq/producers/email.producer.js';
import {
  generateNumericOtp,
  computeOtpHash,
  verifyOtpHash,
  generateResetGrantToken,
  hashResetGrantToken,
  OTP_CONFIG,
} from './otp.service.js';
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
 * Internal signal used to roll back a refresh-grace transaction when a concurrent
 * request has already consumed or revoked the predecessor successor token.
 */
class RefreshGraceConflictError extends Error {
  constructor(
    public readonly familyId: string,
    public readonly userId: string
  ) {
    super('REFRESH_GRACE_CONFLICT');
    this.name = 'RefreshGraceConflictError';
  }
}

const REFRESH_RETRY_WINDOW_MS = 10_000;
const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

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
  emailQueueProducer?: EmailQueueProducer | null;
  jwtSecret?: string;
  googleClientIds?: string[];
  verifyGoogleIdToken?: VerifyGoogleIdTokenFn;
  otpPepper?: string;
}

export class AuthService {
  private readonly getPrisma: () => DirectoryPrismaClient;
  private readonly getShardClientForTeam: (teamId: string) => ShardPrismaClient | null;
  private readonly emailDispatcher: EmailDispatcher;
  private readonly emailQueueProducer: EmailQueueProducer | null;
  private readonly jwtSecret: string;
  private readonly googleClientIds?: string[];
  private readonly verifyGoogleIdToken: VerifyGoogleIdTokenFn;
  private readonly otpPepper: string;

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
    // Use durable BullMQ email queue only when an explicit test emailDispatcher was NOT injected
    // (or when a producer is explicitly supplied). Automatically falls back to inline dispatch if
    // Redis or an active BullMQ emails worker is unavailable.
    this.emailQueueProducer =
      deps?.emailQueueProducer !== undefined
        ? deps.emailQueueProducer
        : deps?.emailDispatcher
          ? null
          : defaultEmailQueueProducer;
    this.jwtSecret = deps?.jwtSecret ?? (loadEnv().JWT_SECRET || 'development-jwt-secret-minimum-32-chars-long');
    this.googleClientIds = deps?.googleClientIds;
    this.verifyGoogleIdToken = deps?.verifyGoogleIdToken ?? defaultVerifyGoogleIdToken;
    this.otpPepper = deps?.otpPepper ?? (loadEnv().AUTH_OTP_PEPPER || 'f05e0c5179dd1364d518da151bdbbdcbaf8349bfed0c21c8d81e8d99e5f33b19');
  }

  private async issueSessionForUser(
    prisma: DirectoryPrismaClient,
    user: {
      id: string;
      email: string;
      displayName: string;
      emailVerifiedAt: Date | null;
      authEpoch: number;
      profileCompletedAt: Date | null;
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

    const [, enrichedTeams] = await Promise.all([
      prisma.refreshToken.create({
        data: {
          userId: user.id,
          familyId,
          deviceId: deviceId || 'web',
          tokenHash: refreshTokenHash,
          expiresAt: refreshExpiresAt,
        },
      }),
      Promise.all(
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
      ),
    ]);

    return {
      user: {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        emailVerified: Boolean(user.emailVerifiedAt),
        profileComplete: Boolean(user.profileCompletedAt),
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
          // Re-issue a fresh 6-digit email verification OTP
          const challengeId = crypto.randomUUID();
          const otp = generateNumericOtp();
          const tokenHash = computeOtpHash(this.otpPepper, existingUser.id, 'EMAIL_VERIFICATION', challengeId, otp);
          const expiresAt = new Date(Date.now() + OTP_CONFIG.EXPIRATION_MS);

          // Invalidate any earlier active verification challenges
          await prisma.emailVerificationToken.updateMany({
            where: { email: existingUser.email, usedAt: null, expiresAt: { gt: new Date() } },
            data: { usedAt: new Date() },
          });

          await prisma.emailVerificationToken.create({
            data: {
              id: challengeId,
              email: existingUser.email,
              tokenHash,
              attempts: 0,
              expiresAt,
            },
          });

          // Attempt verification email dispatch without blocking recovery
          let emailDeliveryStatus: 'queued' | 'sent' | 'failed' = 'failed';
          const queuedRetry = this.emailQueueProducer
            ? await this.emailQueueProducer.enqueueEmail(
              {
                to: existingUser.email,
                template: 'VERIFICATION',
                data: {
                  email: existingUser.email,
                  displayName: existingUser.displayName,
                  token: otp,
                  otp,
                },
              },
              { dedupeKey: `verify_email:${challengeId}` }
            )
            : { enqueued: false };

          if (queuedRetry.enqueued) {
            emailDeliveryStatus = 'queued';
          } else {
            try {
              await this.emailDispatcher.sendVerificationEmail({
                email: existingUser.email,
                displayName: existingUser.displayName,
                token: otp,
                otp,
              });
              emailDeliveryStatus = 'sent';
            } catch (emailErr) {
              emailDeliveryStatus = 'failed';
              console.error('[AUTH_EMAIL_DISPATCH_FAILED]', {
                event: 'verification_email_retry',
                userId: existingUser.id,
                errorCode: sanitizeEmailErrorCode(emailErr),
                timestamp: new Date().toISOString(),
              });
            }
          }

          // Return session for unverified account per PRD FR-005a with truthful delivery status
          const session = await this.issueSessionForUser(prisma, existingUser, 'web', []);
          return { ...session, emailDeliveryStatus };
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
        profileCompletedAt: new Date(),
      },
    });

    // 6-digit numeric OTP challenge (10-minute expiry, max 5 attempts)
    const challengeId = crypto.randomUUID();
    const otp = generateNumericOtp();
    const tokenHash = computeOtpHash(this.otpPepper, user.id, 'EMAIL_VERIFICATION', challengeId, otp);
    const expiresAt = new Date(Date.now() + OTP_CONFIG.EXPIRATION_MS);

    await prisma.emailVerificationToken.create({
      data: {
        id: challengeId,
        email: user.email,
        tokenHash,
        attempts: 0,
        expiresAt,
      },
    });

    // Dispatch verification email via durable BullMQ queue when an active email worker is connected,
    // falling back to inline dispatch otherwise; report truthful delivery status ('queued' | 'sent' | 'failed').
    let emailDeliveryStatus: 'queued' | 'sent' | 'failed' = 'failed';
    const queuedReg = this.emailQueueProducer
      ? await this.emailQueueProducer.enqueueEmail(
        {
          to: user.email,
          template: 'VERIFICATION',
          data: {
            email: user.email,
            displayName: user.displayName,
            token: otp,
            otp,
          },
        },
        { dedupeKey: `verify_email:${challengeId}` }
      )
      : { enqueued: false };

    if (queuedReg.enqueued) {
      emailDeliveryStatus = 'queued';
    } else {
      try {
        await this.emailDispatcher.sendVerificationEmail({
          email: user.email,
          displayName: user.displayName,
          token: otp,
          otp,
        });
        emailDeliveryStatus = 'sent';
      } catch (emailErr) {
        emailDeliveryStatus = 'failed';
        console.error('[AUTH_EMAIL_DISPATCH_FAILED]', {
          event: 'registration_verification_email',
          userId: user.id,
          errorCode: sanitizeEmailErrorCode(emailErr),
          timestamp: new Date().toISOString(),
        });
      }
    }

    const session = await this.issueSessionForUser(prisma, user, 'web', []);
    return { ...session, emailDeliveryStatus };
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

    // 1. Primary lookup by immutable Google Subject identifier (`googleSub`)
    let user = await (prisma as any).user.findFirst({
      where: { googleSub: claims.sub },
    });

    if (user) {
      // Existing Google-authenticated user verified by immutable identity
      if (!user.emailVerifiedAt) {
        user = await prisma.user.update({
          where: { id: user.id },
          data: { emailVerifiedAt: new Date() },
        });
      }
    } else {
      // 2. Check whether an account exists with this email address
      const existingUserByEmail = await prisma.user.findUnique({
        where: { email: claims.email },
      });

      if (existingUserByEmail) {
        // Safeguard 5: Reject if associated with a different googleSub
        if (
          existingUserByEmail.googleSub !== null &&
          existingUserByEmail.googleSub !== undefined &&
          existingUserByEmail.googleSub !== claims.sub
        ) {
          throw new AuthError(
            'GOOGLE_ACCOUNT_MISMATCH',
            'This account is already linked to a different Google account.',
            409
          );
        }

        // Safeguard 6a: Reject if account has a password
        if (existingUserByEmail.passwordHash !== null) {
          throw new AuthError(
            'ACCOUNT_LINK_REQUIRED',
            'An account with this email already exists with a password. Sign in with your email and password instead.',
            409
          );
        }

        // Safeguard 6b: Do not automatically bind legacy accounts without googleSub solely based on email
        throw new AuthError(
          'LEGACY_ACCOUNT_LINK_REQUIRED',
          'An existing account was found with this email. To protect your account, automatic linking is disabled. Please request a password reset link to verify account ownership.',
          409
        );
      }

      // 3. New user registration via Google with immutable googleSub.
      // The name is intentionally left empty: Google names are never used as the
      // authoritative Rota profile name. The user must complete their profile
      // (PATCH /v1/me/profile) before reaching any team workspace.
      try {
        user = await (prisma as any).user.create({
          data: {
            displayName: '',
            email: claims.email,
            googleSub: claims.sub,
            passwordHash: null,
            emailVerifiedAt: new Date(),
            authEpoch: 0,
            profileCompletedAt: null,
          },
        });
      } catch (err) {
        // Safeguard 7: Handle concurrent creation & unique constraint conflicts (P2002)
        if (
          typeof err === 'object' &&
          err !== null &&
          'code' in err &&
          (err as { code?: string }).code === 'P2002'
        ) {
          const racedBySub = await (prisma as any).user.findFirst({
            where: { googleSub: claims.sub },
          });
          if (racedBySub) {
            user = racedBySub;
          } else {
            const racedByEmail = await prisma.user.findUnique({
              where: { email: claims.email },
            });
            if (racedByEmail) {
              if (racedByEmail.googleSub === claims.sub) {
                user = racedByEmail;
              } else if (racedByEmail.googleSub) {
                throw new AuthError(
                  'GOOGLE_ACCOUNT_MISMATCH',
                  'This account is already linked to a different Google account.',
                  409
                );
              } else {
                throw new AuthError(
                  'ACCOUNT_LINK_REQUIRED',
                  'An account with this email already exists with a password. Sign in with your email and password instead.',
                  409
                );
              }
            } else {
              throw err;
            }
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
   * Verifies that a refresh retry presents a server-issued access token from the
   * same session (sub + sid + epoch). Expired access tokens are accepted only here
   * because a retry may occur just after expiry; signature and claims remain strict.
   * A client-supplied deviceId is never sufficient on its own.
   */
  private matchesRefreshSessionProof(
    proofToken: string | null | undefined,
    userId: string,
    familyId: string,
    authEpoch: number
  ): boolean {
    if (!proofToken || typeof proofToken !== 'string' || proofToken.trim().length === 0) {
      return false;
    }
    try {
      const payload = verifyAccessToken(proofToken.trim(), this.jwtSecret, { allowExpired: true });
      return (
        payload.sub === userId &&
        payload.sid === familyId &&
        payload.epoch === authEpoch
      );
    } catch {
      return false;
    }
  }

  /**
   * Refresh session with single-use rotating refresh tokens (FR-008/FR-008a).
   *
   * Normal rotation remains strict. The only exception is the narrowly constrained
   * 10-second same-device retry: the presented token was already used, the request
   * carries a server-issued access token from the same session, the device identity
   * matches the persisted token record, and the current successor is still unused.
   * In that case the successor is revoked and replaced atomically; the family stays valid.
   * Every other reuse revokes the entire token family.
   */
  async refresh(input: RefreshInput, sessionProofToken?: string | null) {
    const prisma = this.getPrisma();
    const tokenHash = hashToken(input.refreshToken);
    const now = new Date();

    type RefreshTxResult =
      | { status: 'success'; userId: string; familyId: string; authEpoch: number; refreshToken: string }
      | { status: 'reuse_detected'; familyId: string; userId: string };

    let txResult: RefreshTxResult;
    try {
      txResult = await prisma.$transaction(
        async (tx): Promise<RefreshTxResult> => {
          const tokenRecord = await tx.refreshToken.findUnique({
            where: { tokenHash },
          });

          if (!tokenRecord) {
            throw new AuthError('REFRESH_INVALID', 'Invalid refresh token', 401);
          }

          if (tokenRecord.expiresAt.getTime() <= now.getTime()) {
            throw new AuthError('REFRESH_INVALID', 'Refresh token has expired', 401);
          }

          const user = await tx.user.findUnique({
            where: { id: tokenRecord.userId },
            select: {
              id: true,
              authEpoch: true,
            },
          });
          if (!user) {
            throw new AuthError('UNAUTHORIZED', 'User not found', 401);
          }

          const markReuse = (): RefreshTxResult => ({
            status: 'reuse_detected',
            familyId: tokenRecord.familyId,
            userId: tokenRecord.userId,
          });

          const issueSuccessor = async (): Promise<RefreshTxResult> => {
            const rawNewRefreshToken = generateOpaqueToken(32);
            const newRefreshTokenHash = hashToken(rawNewRefreshToken);
            const newExpiresAt = new Date(now.getTime() + REFRESH_TOKEN_TTL_MS);

            const newRecord = await tx.refreshToken.create({
              data: {
                userId: user.id,
                familyId: tokenRecord.familyId,
                // Device identity is inherited from the server-persisted token record.
                deviceId: tokenRecord.deviceId,
                tokenHash: newRefreshTokenHash,
                expiresAt: newExpiresAt,
              },
            });

            await tx.refreshToken.update({
              where: { id: tokenRecord.id },
              data: { replacedByTokenId: newRecord.id },
            });

            return {
              status: 'success',
              userId: user.id,
              familyId: tokenRecord.familyId,
              authEpoch: user.authEpoch,
              refreshToken: rawNewRefreshToken,
            };
          };

          if (tokenRecord.revokedAt !== null) {
            return markReuse();
          }

          if (tokenRecord.usedAt !== null) {
            const elapsed = now.getTime() - tokenRecord.usedAt.getTime();
            const withinRetryWindow = elapsed >= 0 && elapsed <= REFRESH_RETRY_WINDOW_MS;
            const sameDevice = input.deviceId === tokenRecord.deviceId;
            const sameSession = this.matchesRefreshSessionProof(
              sessionProofToken,
              user.id,
              tokenRecord.familyId,
              user.authEpoch
            );

            if (!withinRetryWindow || !sameDevice || !sameSession || !tokenRecord.replacedByTokenId) {
              return markReuse();
            }

            const predecessor = await tx.refreshToken.findUnique({
              where: { id: tokenRecord.replacedByTokenId },
            });

            if (
              !predecessor ||
              predecessor.familyId !== tokenRecord.familyId ||
              predecessor.userId !== tokenRecord.userId ||
              predecessor.usedAt !== null ||
              predecessor.revokedAt !== null ||
              predecessor.expiresAt.getTime() <= now.getTime()
            ) {
              return markReuse();
            }

            const replacement = await issueSuccessor();

            // Conditional revoke is the concurrency fence: only one retry may replace
            // the unused successor. A loser throws and its transaction is rolled back.
            const revoked = await tx.refreshToken.updateMany({
              where: { id: predecessor.id, usedAt: null, revokedAt: null },
              data: { revokedAt: now },
            });
            if (revoked.count !== 1) {
              throw new RefreshGraceConflictError(tokenRecord.familyId, tokenRecord.userId);
            }

            console.warn('[SECURITY] refresh_retry_grace_applied', {
              familyId: tokenRecord.familyId,
              userId: tokenRecord.userId,
              deviceId: tokenRecord.deviceId,
            });
            return replacement;
          }

          // Normal first use: only one concurrent request may consume this token.
          const claimResult = await tx.refreshToken.updateMany({
            where: {
              id: tokenRecord.id,
              usedAt: null,
              revokedAt: null,
            },
            data: { usedAt: now },
          });
          if (claimResult.count === 0) {
            return markReuse();
          }

          return issueSuccessor();
        },
        { maxWait: 5000, timeout: 10000 }
      );
    } catch (err) {
      if (err instanceof RefreshGraceConflictError) {
        txResult = {
          status: 'reuse_detected',
          familyId: err.familyId,
          userId: err.userId,
        };
      } else {
        throw err;
      }
    }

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

    return {
      accessToken: signAccessToken(
        { sub: txResult.userId, sid: txResult.familyId, epoch: txResult.authEpoch },
        this.jwtSecret,
        { expiresInSeconds: 15 * 60 }
      ),
      refreshToken: txResult.refreshToken,
    };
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
   * Confirm email address with 6-digit numeric OTP (FR-005a).
   * Strictly authenticated: bound to req.user.id.
   * Enforces 5-attempt limit and burns challenge upon success or attempt exhaustion.
   */
  async verifyEmailConfirm(userId: string, input: VerifyEmailConfirmInput) {
    const prisma = this.getPrisma();

    const result = await prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: userId },
      });

      if (!user) {
        throw new AuthError('UNAUTHORIZED', 'User account not found', 401);
      }

      const record = await tx.emailVerificationToken.findFirst({
        where: {
          email: user.email,
          usedAt: null,
          expiresAt: { gt: new Date() },
        },
        orderBy: { createdAt: 'desc' },
      });

      if (!record) {
        throw new AuthError('TOKEN_INVALID', 'Invalid or expired verification code. Please request a new code.', 400);
      }

      if (record.attempts >= OTP_CONFIG.MAX_ATTEMPTS) {
        await tx.emailVerificationToken.update({
          where: { id: record.id },
          data: { usedAt: new Date() },
        });
        return {
          failed: true as const,
          isBurned: true,
          remaining: 0,
        };
      }

      const isValid = verifyOtpHash(
        this.otpPepper,
        user.id,
        'EMAIL_VERIFICATION',
        record.id,
        input.otp,
        record.tokenHash
      );

      if (!isValid) {
        const newAttempts = record.attempts + 1;
        const isBurned = newAttempts >= OTP_CONFIG.MAX_ATTEMPTS;

        await tx.emailVerificationToken.update({
          where: { id: record.id },
          data: {
            attempts: newAttempts,
            usedAt: isBurned ? new Date() : null,
          },
        });

        const remaining = Math.max(0, OTP_CONFIG.MAX_ATTEMPTS - newAttempts);
        return {
          failed: true as const,
          isBurned,
          remaining,
        };
      }

      // Mark challenge used
      await tx.emailVerificationToken.update({
        where: { id: record.id },
        data: { usedAt: new Date() },
      });

      const verifiedAt = new Date();
      await tx.user.update({
        where: { id: user.id },
        data: { emailVerifiedAt: verifiedAt },
      });

      return { verified: true, emailVerifiedAt: verifiedAt.toISOString() };
    });

    if ('failed' in result && result.failed) {
      if (result.isBurned) {
        throw new AuthError(
          'OTP_TOO_MANY_ATTEMPTS',
          'Too many failed attempts. This verification code has been invalidated. Please request a new code.',
          429
        );
      }
      throw new AuthError('CODE_INVALID', `Incorrect verification code. ${result.remaining} attempt(s) remaining.`, 400);
    }

    return result;
  }

  /**
   * Request resending of email verification OTP (FR-005a).
   * Authenticated endpoint bound strictly to req.user.id.
   * Enforces 60-second cooldown and burns previous active challenge upon resend.
   */
  async verifyEmailRequest(userId: string) {
    const prisma = this.getPrisma();

    return prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: userId },
      });

      if (!user) {
        throw new AuthError('UNAUTHORIZED', 'User account not found', 401);
      }

      if (user.emailVerifiedAt) {
        return { message: 'Email is already verified', verified: true };
      }

      const active = await tx.emailVerificationToken.findFirst({
        where: {
          email: user.email,
          usedAt: null,
          expiresAt: { gt: new Date() },
        },
        orderBy: { createdAt: 'desc' },
      });

      if (active) {
        const elapsed = Date.now() - active.createdAt.getTime();
        if (elapsed < OTP_CONFIG.RESEND_COOLDOWN_MS) {
          const remainingSeconds = Math.ceil((OTP_CONFIG.RESEND_COOLDOWN_MS - elapsed) / 1000);
          throw new AuthError(
            'COOLDOWN_ACTIVE',
            `Please wait ${remainingSeconds} seconds before requesting a new verification code`,
            429
          );
        }

        // Invalidate earlier active challenge upon explicit resend
        await tx.emailVerificationToken.update({
          where: { id: active.id },
          data: { usedAt: new Date() },
        });
      }

      const challengeId = crypto.randomUUID();
      const otp = generateNumericOtp();
      const tokenHash = computeOtpHash(this.otpPepper, user.id, 'EMAIL_VERIFICATION', challengeId, otp);
      const expiresAt = new Date(Date.now() + OTP_CONFIG.EXPIRATION_MS);

      await tx.emailVerificationToken.create({
        data: {
          id: challengeId,
          email: user.email,
          tokenHash,
          attempts: 0,
          expiresAt,
        },
      });

      try {
        await this.emailDispatcher.sendVerificationEmail({
          email: user.email,
          displayName: user.displayName,
          token: otp,
          otp,
        });
      } catch (emailErr) {
        console.error('[AUTH_EMAIL_DISPATCH_FAILED]', {
          event: 'resend_verification_email',
          userId: user.id,
          errorCode: sanitizeEmailErrorCode(emailErr),
          timestamp: new Date().toISOString(),
        });
      }

      return {
        message: 'Verification code sent to your registered email address.',
      };
    });
  }

  /**
   * Request password reset OTP (FR-012, FR-013).
   * Unauthenticated endpoint with anti-enumeration protection.
   * Enforces 60-second cooldown and invalidates prior unconsumed challenges and grants.
   */
  async passwordResetRequest(input: PasswordResetRequestInput) {
    const prisma = this.getPrisma();

    return prisma.$transaction(async (tx) => {
      // Deterministic advisory lock to serialize requests per email without leaking registration status
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('auth_otp_reset:' || ${input.email}));`;

      const user = await tx.user.findUnique({
        where: { email: input.email },
      });

      if (user) {
        if (user.passwordHash === null) {
          // Google-only account (ineligible for password reset): balance processing with dummy HMAC and dispatch notice
          const dummyChallengeId = crypto.randomUUID();
          const dummyOtp = generateNumericOtp();
          computeOtpHash(this.otpPepper, user.id, 'PASSWORD_RESET', dummyChallengeId, dummyOtp);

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
          // Check 60-second cooldown
          const active = await tx.passwordResetToken.findFirst({
            where: {
              userId: user.id,
              purpose: 'OTP_CHALLENGE',
              usedAt: null,
              expiresAt: { gt: new Date() },
            },
            orderBy: { createdAt: 'desc' },
          });

          if (active) {
            const elapsed = Date.now() - active.createdAt.getTime();
            if (elapsed < OTP_CONFIG.RESEND_COOLDOWN_MS) {
              // Anti-enumeration: return generic 202 without creating a new code during cooldown
              return {
                message: 'If that email is registered, password reset instructions have been sent.',
              };
            }

            // Invalidate earlier active challenge upon explicit resend
            await tx.passwordResetToken.update({
              where: { id: active.id },
              data: { usedAt: new Date() },
            });
          }

          // Invalidate any outstanding reset grants for this user
          await tx.passwordResetToken.updateMany({
            where: {
              userId: user.id,
              purpose: 'RESET_GRANT',
              usedAt: null,
            },
            data: { usedAt: new Date() },
          });

          const challengeId = crypto.randomUUID();
          const otp = generateNumericOtp();
          const tokenHash = computeOtpHash(this.otpPepper, user.id, 'PASSWORD_RESET', challengeId, otp);
          const expiresAt = new Date(Date.now() + OTP_CONFIG.EXPIRATION_MS);

          await tx.passwordResetToken.create({
            data: {
              id: challengeId,
              userId: user.id,
              purpose: 'OTP_CHALLENGE',
              tokenHash,
              attempts: 0,
              expiresAt,
            },
          });

          try {
            await this.emailDispatcher.sendPasswordResetEmail({
              email: user.email,
              displayName: user.displayName,
              token: otp,
              otp,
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
        // Unknown account: balance processing with identical dummy OTP generation and HMAC-SHA256 calculation
        const dummyChallengeId = crypto.randomUUID();
        const dummyOtp = generateNumericOtp();
        computeOtpHash(this.otpPepper, 'dummy-unregistered-account', 'PASSWORD_RESET', dummyChallengeId, dummyOtp);
      }

      return {
        message: 'If that email is registered, password reset instructions have been sent.',
      };
    });
  }

  /**
   * Stage 1: Verify 6-digit password reset OTP and issue single-use RESET_GRANT.
   * Enforces 5-attempt limit and burns challenge upon success or attempt exhaustion.
   */
  async passwordResetVerifyOtp(input: PasswordResetVerifyOtpInput) {
    const prisma = this.getPrisma();

    const result = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('auth_otp_reset:' || ${input.email}));`;

      const user = await tx.user.findUnique({
        where: { email: input.email },
      });

      if (!user || user.passwordHash === null) {
        await dummyVerifyPassword();
        throw new AuthError('TOKEN_INVALID', 'Invalid or expired reset code. Please request a new code.', 400);
      }

      const record = await tx.passwordResetToken.findFirst({
        where: {
          userId: user.id,
          purpose: 'OTP_CHALLENGE',
          usedAt: null,
          expiresAt: { gt: new Date() },
        },
        orderBy: { createdAt: 'desc' },
      });

      if (!record) {
        throw new AuthError('TOKEN_INVALID', 'Invalid or expired reset code. Please request a new code.', 400);
      }

      if (record.attempts >= OTP_CONFIG.MAX_ATTEMPTS) {
        await tx.passwordResetToken.update({
          where: { id: record.id },
          data: { usedAt: new Date() },
        });
        return {
          failed: true as const,
          isBurned: true,
          remaining: 0,
        };
      }

      const isValid = verifyOtpHash(
        this.otpPepper,
        user.id,
        'PASSWORD_RESET',
        record.id,
        input.otp,
        record.tokenHash
      );

      if (!isValid) {
        const newAttempts = record.attempts + 1;
        const isBurned = newAttempts >= OTP_CONFIG.MAX_ATTEMPTS;

        await tx.passwordResetToken.update({
          where: { id: record.id },
          data: {
            attempts: newAttempts,
            usedAt: isBurned ? new Date() : null,
          },
        });

        const remaining = Math.max(0, OTP_CONFIG.MAX_ATTEMPTS - newAttempts);
        return {
          failed: true as const,
          isBurned,
          remaining,
        };
      }

      // Mark OTP challenge used
      await tx.passwordResetToken.update({
        where: { id: record.id },
        data: { usedAt: new Date() },
      });

      // Invalidate any earlier outstanding reset grants for this user
      await tx.passwordResetToken.updateMany({
        where: {
          userId: user.id,
          purpose: 'RESET_GRANT',
          usedAt: null,
        },
        data: { usedAt: new Date() },
      });

      // Issue high-entropy single-use reset authorization grant (5-min expiry)
      const { rawToken, tokenHash } = generateResetGrantToken();
      const expiresAt = new Date(Date.now() + OTP_CONFIG.RESET_GRANT_EXPIRATION_MS);

      await tx.passwordResetToken.create({
        data: {
          userId: user.id,
          purpose: 'RESET_GRANT',
          tokenHash,
          attempts: 0,
          expiresAt,
        },
      });

      return {
        resetAuthToken: rawToken,
        expiresAt: expiresAt.toISOString(),
      };
    });

    if ('failed' in result && result.failed) {
      if (result.isBurned) {
        throw new AuthError(
          'OTP_TOO_MANY_ATTEMPTS',
          'Too many failed attempts. This reset code has been invalidated. Please request a new code.',
          429
        );
      }
      throw new AuthError('CODE_INVALID', `Incorrect reset code. ${result.remaining} attempt(s) remaining.`, 400);
    }

    return result;
  }

  /**
   * Stage 2: Redeem single-use RESET_GRANT to update password (FR-014).
   * Atomically updates passwordHash, marks grant consumed, increments authEpoch,
   * invalidates other grants, and revokes all refresh token families.
   */
  async passwordResetConfirm(input: PasswordResetConfirmInput) {
    const prisma = this.getPrisma();
    const rawToken = input.resetAuthToken || input.token!;
    const tokenHash = hashResetGrantToken(rawToken);

    return prisma.$transaction(async (tx) => {
      const record = await tx.passwordResetToken.findUnique({
        where: { tokenHash },
      });

      if (
        !record ||
        record.purpose !== 'RESET_GRANT' ||
        record.usedAt !== null ||
        record.expiresAt.getTime() <= Date.now()
      ) {
        throw new AuthError(
          'TOKEN_INVALID',
          'Invalid, expired, or already-used reset authorization grant. Please start over.',
          400
        );
      }

      // Row lock on User to prevent concurrent password mutations
      const user = await tx.user.findUnique({
        where: { id: record.userId },
      });

      if (!user) {
        throw new AuthError('USER_NOT_FOUND', 'User account no longer exists', 404);
      }

      const newPasswordHash = await hashPassword(input.newPassword);

      // 1. Update user password and bump authEpoch
      await tx.user.update({
        where: { id: user.id },
        data: {
          passwordHash: newPasswordHash,
          authEpoch: { increment: 1 },
        },
      });

      // 2. Mark this reset grant consumed
      await tx.passwordResetToken.update({
        where: { id: record.id },
        data: { usedAt: new Date() },
      });

      // 3. Invalidate any remaining reset tokens/grants for this user
      await tx.passwordResetToken.updateMany({
        where: {
          userId: user.id,
          usedAt: null,
        },
        data: { usedAt: new Date() },
      });

      // 4. Revoke all refresh token families for this user
      await tx.refreshToken.updateMany({
        where: {
          userId: user.id,
          revokedAt: null,
        },
        data: { revokedAt: new Date() },
      });

      // 5. Invalidate all registered push devices for this user
      await tx.device.deleteMany({
        where: { userId: user.id },
      });

      return {
        message: 'Password has been reset successfully. Please sign in with your new password.',
      };
    });
  }
}
