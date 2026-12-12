import crypto from 'node:crypto';
import { DbRole, toApiRole, UserRole } from '@rota/shared';
import { resolveTeamShard } from '@rota/shared/router';
import { PrismaClient as DirectoryPrismaClient } from '../../db/generated/directory/index.js';
import {
  PrismaClient as ShardPrismaClient,
  Prisma as ShardPrisma,
} from '../../db/generated/shard/index.js';
import { getDirectoryClient, getShard0Client, getShard1Client } from '../../db/client.js';
import { EmailDispatcher, defaultEmailDispatcher } from '../auth/email.service.js';
import { hashToken } from '../auth/token.service.js';
import { TeamsError } from './teams.errors.js';
import {
  EffectiveSubscriptionState,
  countCommittedSeats,
  countPendingInviteSeats,
  countUsedSeats,
  getRestrictedSubscriptionMessage,
  getSeatLimitForSubscription,
  isSubscriptionWriteAllowed,
  resolveEffectiveAccessState,
} from './subscription.policy.js';
import { CacheService, getDefaultCacheService } from '../../infra/redis/cache.service.js';
import { ActivityCache, defaultActivityCache } from '../activity/activity.cache.js';

const INVITE_TTL_DAYS = 7;
const INVITE_TTL_MS = INVITE_TTL_DAYS * 24 * 60 * 60 * 1000;

export interface TeamsServiceDependencies {
  directoryPrisma?: DirectoryPrismaClient;
  getShardClientForTeam?: (teamId: string) => ShardPrismaClient | null;
  getAllShardClients?: () => ShardPrismaClient[];
  ownerCountsAsSeat?: boolean;
  emailDispatcher?: EmailDispatcher;
  publicBaseUrl?: string;
  cacheService?: CacheService;
  activityCache?: ActivityCache;
}

export interface CreateInviteParams {
  teamId: string;
  actorUserId: string;
  channel: 'EMAIL' | 'LINK';
  email?: string;
  role: 'MANAGER' | 'STAFF';
  baseUrl?: string;
}

export interface NormalizedUserTeamSummary {
  id: string;
  teamId: string;
  name: string;
  teamName: string;
  myRole: UserRole;
  role: UserRole;
  accessState: EffectiveSubscriptionState;
  status: EffectiveSubscriptionState;
}

const ROLE_SORT_PRIORITY: Record<UserRole, number> = {
  Owner: 0,
  Manager: 1,
  Staff: 2,
};

function defaultOwnerCountsAsSeat(): boolean {
  const raw = process.env.OWNER_COUNTS_AS_SEAT;
  if (raw === undefined) return true;
  return raw.trim().toLowerCase() !== 'false';
}

function extractTeamIdFromInviteToken(rawToken: string): string | null {
  const cleaned = rawToken.trim().startsWith('inv_')
    ? rawToken.trim().slice(4)
    : rawToken.trim();
  const dotIdx = cleaned.indexOf('.');
  if (dotIdx <= 0) return null;
  const candidate = cleaned.slice(0, dotIdx).trim();
  return candidate.length > 0 ? candidate : null;
}

function defaultGetShardClientForTeam(teamId: string): ShardPrismaClient | null {
  const shardIndex = resolveTeamShard(teamId);
  return shardIndex === 0 ? getShard0Client() : getShard1Client();
}

function defaultGetAllShardClients(): ShardPrismaClient[] {
  const clients: ShardPrismaClient[] = [];
  const s0 = getShard0Client();
  const s1 = getShard1Client();
  if (s0) clients.push(s0);
  if (s1) clients.push(s1);
  return clients;
}

export class TeamsService {
  private readonly getDirectoryPrismaFn: () => DirectoryPrismaClient;
  private readonly getShardForTeamFn: (teamId: string) => ShardPrismaClient | null;
  private readonly getAllShardsFn: () => ShardPrismaClient[];
  private readonly ownerCountsAsSeat: boolean;
  private readonly emailDispatcher: EmailDispatcher;
  private readonly publicBaseUrl?: string;
  private readonly cacheService: CacheService;
  private readonly activityCache: ActivityCache;

  constructor(deps?: TeamsServiceDependencies) {
    this.getDirectoryPrismaFn = () => {
      if (deps?.directoryPrisma) return deps.directoryPrisma;
      const client = getDirectoryClient();
      if (!client) {
        throw new TeamsError(
          'DATABASE_UNAVAILABLE',
          'Directory database is not configured or available',
          503
        );
      }
      return client;
    };

    this.getShardForTeamFn = deps?.getShardClientForTeam ?? defaultGetShardClientForTeam;
    this.getAllShardsFn = deps?.getAllShardClients ?? defaultGetAllShardClients;
    this.ownerCountsAsSeat = deps?.ownerCountsAsSeat ?? defaultOwnerCountsAsSeat();
    this.emailDispatcher = deps?.emailDispatcher ?? defaultEmailDispatcher;
    this.publicBaseUrl = deps?.publicBaseUrl;
    this.cacheService = deps?.cacheService ?? getDefaultCacheService();
    this.activityCache = deps?.activityCache ?? defaultActivityCache;
  }

  private resolveRequiredShard(teamId: string): ShardPrismaClient {
    const client = this.getShardForTeamFn(teamId);
    if (!client) {
      throw new TeamsError(
        'DATABASE_UNAVAILABLE',
        'Unable to route team to an available database shard',
        503
      );
    }
    return client;
  }

  /**
   * Server-side enforcement of profile completion for protected business operations
   * (team creation and invitation acceptance). Incomplete Google users may still
   * complete their profile, refresh, read their own profile, and sign out.
   */
  private assertProfileComplete(user: { profileCompletedAt: Date | null }): void {
    if (!user.profileCompletedAt) {
      throw new TeamsError(
        'PROFILE_INCOMPLETE',
        'Complete your profile before continuing.',
        403
      );
    }
  }

  private async upsertDirectoryTeamMembership(
    directoryPrisma: DirectoryPrismaClient,
    params: {
      userId: string;
      teamId: string;
      role: 'OWNER' | 'MANAGER' | 'STAFF';
      teamName: string;
    }
  ): Promise<void> {
    if (typeof (directoryPrisma as any).userTeam?.upsert === 'function') {
      await (directoryPrisma as any).userTeam.upsert({
        where: {
          userId_teamId: {
            userId: params.userId,
            teamId: params.teamId,
          },
        },
        create: {
          userId: params.userId,
          teamId: params.teamId,
          role: params.role,
          teamName: params.teamName,
        },
        update: {
          role: params.role,
          teamName: params.teamName,
        },
      });
      return;
    }

    await directoryPrisma.userTeam.create({
      data: {
        userId: params.userId,
        teamId: params.teamId,
        role: params.role as any,
        teamName: params.teamName,
      },
    });
  }

  private formatTeamSummary(params: {
    teamId: string;
    teamName: string;
    role: string;
    subscription?: { status: string; graceEndsAt?: Date | string | null } | null;
  }): NormalizedUserTeamSummary {
    const apiRole = toApiRole(params.role as any);
    const accessState = resolveEffectiveAccessState(params.subscription);

    return {
      id: params.teamId,
      teamId: params.teamId,
      name: params.teamName,
      teamName: params.teamName,
      myRole: apiRole,
      role: apiRole,
      accessState,
      status: accessState,
    };
  }

  private async locateInviteOnShards(rawToken: string): Promise<{
    shard: ShardPrismaClient;
    invite: any;
  }> {
    const tokenHash = hashToken(rawToken.trim());
    const embeddedTeamId = extractTeamIdFromInviteToken(rawToken);
    const candidateShards: ShardPrismaClient[] = [];

    if (embeddedTeamId) {
      const routed = this.getShardForTeamFn(embeddedTeamId);
      if (routed) {
        candidateShards.push(routed);
      }
    }

    for (const shard of this.getAllShardsFn()) {
      if (!candidateShards.includes(shard)) {
        candidateShards.push(shard);
      }
    }

    for (const shard of candidateShards) {
      const invite = await shard.invite.findUnique({
        where: { tokenHash },
      });
      if (invite) {
        return { shard, invite };
      }
    }

    throw new TeamsError(
      'INVITE_UNAVAILABLE',
      'This invitation link is invalid, expired, or has already been used.',
      410
    );
  }

  /**
   * Returns the authenticated user's profile, IANA timezone setting, and active team memberships (`GET /v1/me`).
   */
  async getCurrentUserProfile(userId: string) {
    const directoryPrisma = this.getDirectoryPrismaFn();
    const user = await directoryPrisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      throw new TeamsError('INVALID_TOKEN', 'User account no longer exists', 401);
    }

    const userSettings =
      typeof (directoryPrisma as any).userSettings?.findUnique === 'function'
        ? await (directoryPrisma as any).userSettings.findUnique({
          where: { userId },
        })
        : null;

    const teams = await this.listUserTeams(userId);

    return {
      user: {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        emailVerified: Boolean(user.emailVerifiedAt),
        profileComplete: Boolean(user.profileCompletedAt),
      },
      settings: {
        timeZone: userSettings?.timeZone || 'UTC',
      },
      teams,
    };
  }

  /**
   * Completes a Google-authenticated user's profile (`PATCH /v1/me/profile`).
   * Concurrency-safe: the write is a conditional compare-and-set on
   * `profileCompletedAt IS NULL`, so only the first submission persists a name.
   * Concurrent or repeat submissions match zero rows and return the already
   * confirmed name unchanged — a confirmed name is never overwritten.
   */
  async completeProfile(
    userId: string,
    input: { firstName: string; lastName: string }
  ) {
    const directoryPrisma = this.getDirectoryPrismaFn();
    const user = await directoryPrisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      throw new TeamsError('INVALID_TOKEN', 'User account no longer exists', 401);
    }

    const displayName = `${input.firstName} ${input.lastName}`.trim();

    // Atomic compare-and-set: writes only while the profile is still incomplete.
    await directoryPrisma.user.updateMany({
      where: { id: userId, profileCompletedAt: null },
      data: { displayName, profileCompletedAt: new Date() },
    });

    const confirmed = await directoryPrisma.user.findUnique({
      where: { id: userId },
    });

    return {
      user: {
        id: confirmed!.id,
        email: confirmed!.email,
        displayName: confirmed!.displayName,
        emailVerified: Boolean(confirmed!.emailVerifiedAt),
        profileComplete: true,
      },
    };
  }

  /**
   * Creates a new team workspace on its deterministic shard + subscription (`NO_SUBSCRIPTION`) + directory pointer (`POST /v1/teams`).
   */
  async createTeam(userId: string, name: string) {
    const directoryPrisma = this.getDirectoryPrismaFn();
    const user = await directoryPrisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      throw new TeamsError('INVALID_TOKEN', 'User account no longer exists', 401);
    }

    this.assertProfileComplete(user);

    const teamId = crypto.randomUUID();
    const shard = this.resolveRequiredShard(teamId);
    const trimmedName = name.trim();
    const billingAnchorDay = new Date().getUTCDate();

    const created = await shard.$transaction(async (tx) => {
      const team = await tx.team.create({
        data: {
          id: teamId,
          name: trimmedName,
          ownerUserId: user.id,
        },
      });

      const membership = await tx.membership.create({
        data: {
          teamId: team.id,
          userId: user.id,
          role: 'OWNER',
          displayName: user.displayName,
        },
      });

      const subscription = await tx.subscription.create({
        data: {
          teamId: team.id,
          billingAnchorDay,
          status: 'NO_SUBSCRIPTION',
          extraSeats: 0,
        },
      });

      return { team, membership, subscription };
    });

    await this.upsertDirectoryTeamMembership(directoryPrisma, {
      userId: user.id,
      teamId: created.team.id,
      role: 'OWNER',
      teamName: created.team.name,
    });

    return {
      team: this.formatTeamSummary({
        teamId: created.team.id,
        teamName: created.team.name,
        role: created.membership.role,
        subscription: created.subscription,
      }),
      membership: {
        userId: created.membership.userId,
        role: toApiRole(created.membership.role as any),
        displayName: created.membership.displayName,
      },
    };
  }

  /**
   * Lists the authenticated user's active teams enriched with shard subscription access states (`GET /v1/teams`).
   * Reconciles shard truth against directory UserTeam pointers per PRD Section 11.1.1.
   */
  async listUserTeams(userId: string): Promise<NormalizedUserTeamSummary[]> {
    const directoryPrisma = this.getDirectoryPrismaFn();
    const directoryTeams = await directoryPrisma.userTeam.findMany({
      where: { userId },
    });

    const resolvedTeams = await Promise.all(
      directoryTeams.map(async (ut) => {
        const shard = this.getShardForTeamFn(ut.teamId);
        if (!shard) {
          return this.formatTeamSummary({
            teamId: ut.teamId,
            teamName: ut.teamName,
            role: ut.role,
            subscription: null,
          });
        }

        const [membership, team, subscription] = await Promise.all([
          shard.membership.findUnique({
            where: {
              teamId_userId: {
                teamId: ut.teamId,
                userId,
              },
            },
          }),
          typeof (shard as any).team?.findUnique === 'function'
            ? (shard as any).team.findUnique({ where: { id: ut.teamId } })
            : Promise.resolve(null),
          shard.subscription.findUnique({
            where: { teamId: ut.teamId },
          }),
        ]);

        if (!membership) {
          return null;
        }

        return this.formatTeamSummary({
          teamId: ut.teamId,
          teamName: team?.name ?? ut.teamName,
          role: membership.role,
          subscription,
        });
      })
    );

    const seenTeamIds = new Set<string>();
    const results: NormalizedUserTeamSummary[] = [];
    for (const item of resolvedTeams) {
      if (item && !seenTeamIds.has(item.teamId)) {
        seenTeamIds.add(item.teamId);
        results.push(item);
      }
    }

    // Reconcile shard memberships only when the Directory UserTeam pointer list is empty,
    // avoiding unconditional sequential cross-shard fan-out on every GET /v1/me and GET /v1/teams.
    if (results.length === 0) {
      const allShards = this.getAllShardsFn();
      const perShardMemberships = await Promise.all(
        allShards.map(async (shard) => ({
          shard,
          memberships: await shard.membership.findMany({ where: { userId } }),
        }))
      );

      for (const { shard, memberships: shardMemberships } of perShardMemberships) {
        for (const m of shardMemberships) {
          if (seenTeamIds.has(m.teamId)) continue;
          const [team, subscription] = await Promise.all([
            typeof (shard as any).team?.findUnique === 'function'
              ? (shard as any).team.findUnique({ where: { id: m.teamId } })
              : Promise.resolve(null),
            shard.subscription.findUnique({
              where: { teamId: m.teamId },
            }),
          ]);

          if (!team) continue;

          seenTeamIds.add(m.teamId);
          results.push(
            this.formatTeamSummary({
              teamId: m.teamId,
              teamName: team.name,
              role: m.role,
              subscription,
            })
          );
        }
      }
    }

    return results;
  }

  /**
   * Retrieves team details for an active team member (`GET /v1/teams/:teamId`).
   */
  async getTeamDetails(
    shardClient: ShardPrismaClient,
    teamId: string,
    myRole: string
  ) {
    const now = new Date();
    const [team, subscription, memberships, pendingInvites] = await Promise.all([
      shardClient.team.findUnique({ where: { id: teamId } }),
      shardClient.subscription.findUnique({ where: { teamId } }),
      shardClient.membership.findMany({
        where: { teamId },
        select: { role: true },
      }),
      shardClient.invite.findMany({
        where: {
          teamId,
          status: 'PENDING',
          expiresAt: { gt: now },
        },
        select: {
          id: true,
          status: true,
          expiresAt: true,
        },
      }),
    ]);

    if (!team) {
      throw new TeamsError('NOT_FOUND', 'Team workspace was not found', 404);
    }

    const summary = this.formatTeamSummary({
      teamId: team.id,
      teamName: team.name,
      role: myRole,
      subscription,
    });

    const activeSeats = countUsedSeats(memberships, this.ownerCountsAsSeat);
    const pendingInviteCount = countPendingInviteSeats(pendingInvites, {
      nowMs: now.getTime(),
    });
    const seatsUsed = countCommittedSeats({
      memberships,
      invites: pendingInvites,
      ownerCountsAsSeat: this.ownerCountsAsSeat,
      nowMs: now.getTime(),
    }).totalSeats;
    const seatLimit = getSeatLimitForSubscription(subscription);
    const planTier = subscription?.planTier ?? 'STARTER';

    return {
      team: {
        ...summary,
        planTier,
        memberCount: memberships.length,
        activeSeats,
        pendingInviteCount,
        seatsUsed,
        seatLimit,
        ownerCountsAsSeat: this.ownerCountsAsSeat,
        createdAt:
          team.createdAt instanceof Date
            ? team.createdAt.toISOString()
            : String(team.createdAt),
      },
    };
  }

  private buildInviteUrls(rawToken: string, baseUrlOverride?: string) {
    const configured =
      this.publicBaseUrl ??
      process.env.PUBLIC_APP_URL ??
      process.env.API_PUBLIC_URL ??
      process.env.API_BASE_URL ??
      baseUrlOverride ??
      'http://localhost:3000';
    const cleanBase = configured.replace(/\/+$/, '');
    return {
      url: `${cleanBase}/i#${rawToken}`,
      deepLink: `rota://invite/${rawToken}`,
    };
  }

  private formatInviteSummary(invite: any, now: Date = new Date()) {
    const expiresAt =
      invite.expiresAt instanceof Date ? invite.expiresAt : new Date(invite.expiresAt);
    const createdAt =
      invite.createdAt instanceof Date ? invite.createdAt : new Date(invite.createdAt);
    const acceptedAt = invite.acceptedAt
      ? (invite.acceptedAt instanceof Date
        ? invite.acceptedAt
        : new Date(invite.acceptedAt)
      ).toISOString()
      : null;

    const effectiveStatus =
      invite.status === 'PENDING' && expiresAt.getTime() <= now.getTime()
        ? 'EXPIRED'
        : invite.status;

    return {
      id: invite.id,
      teamId: invite.teamId,
      channel: invite.channel,
      email: invite.email ?? null,
      role: toApiRole(invite.role as DbRole),
      status: effectiveStatus,
      createdByUserId: invite.createdByUserId,
      acceptedAt,
      expiresAt: expiresAt.toISOString(),
      createdAt: createdAt.toISOString(),
    };
  }

  async createInvite(shardClient: ShardPrismaClient, params: CreateInviteParams) {
    if (params.channel === 'EMAIL' && !this.emailDispatcher.isConfigured) {
      throw new TeamsError(
        'EMAIL_NOT_CONFIGURED',
        'Email invitations require a configured transactional email provider on the server. Configure email delivery or use a link invitation.',
        503
      );
    }

    const normalizedEmail =
      params.channel === 'EMAIL' ? params.email?.trim().toLowerCase() ?? null : null;

    const directoryPrisma = this.getDirectoryPrismaFn();
    const [inviterUser, existingTargetUser] = await Promise.all([
      directoryPrisma.user.findUnique({ where: { id: params.actorUserId } }),
      normalizedEmail
        ? directoryPrisma.user.findUnique({ where: { email: normalizedEmail } })
        : Promise.resolve(null),
    ]);

    const created = await shardClient.$transaction(async (tx: ShardPrisma.TransactionClient) => {
      await this.lockTeamCapacityRow(tx as any, params.teamId);

      const now = new Date();
      const nowMs = now.getTime();
      const [team, subscription, memberships, invites] = await Promise.all([
        tx.team.findUnique({ where: { id: params.teamId } }),
        tx.subscription.findUnique({ where: { teamId: params.teamId } }),
        tx.membership.findMany({ where: { teamId: params.teamId } }),
        tx.invite.findMany({ where: { teamId: params.teamId } }),
      ]);

      if (!team) {
        throw new TeamsError('NOT_FOUND', 'Team workspace was not found', 404);
      }

      if (!isSubscriptionWriteAllowed(subscription, nowMs)) {
        throw new TeamsError(
          'TEAM_RESTRICTED',
          getRestrictedSubscriptionMessage(subscription, nowMs),
          402
        );
      }

      if (
        existingTargetUser &&
        memberships.some((m) => m.userId === existingTargetUser.id)
      ) {
        throw new TeamsError(
          'ALREADY_MEMBER',
          'A user with this email is already a member of the team',
          409
        );
      }

      if (
        normalizedEmail &&
        invites.some(
          (inv) =>
            inv.status === 'PENDING' &&
            new Date(inv.expiresAt).getTime() > nowMs &&
            typeof inv.email === 'string' &&
            inv.email.toLowerCase() === normalizedEmail
        )
      ) {
        throw new TeamsError(
          'DUPLICATE_INVITE',
          'An active invitation already exists for this email address',
          409
        );
      }

      const seatLimit = getSeatLimitForSubscription(subscription);
      const committedSeats = countCommittedSeats({
        memberships,
        invites,
        ownerCountsAsSeat: this.ownerCountsAsSeat,
        nowMs,
      }).totalSeats;

      if (committedSeats >= seatLimit) {
        throw new TeamsError(
          'SEAT_LIMIT_REACHED',
          `Your team has reached its ${seatLimit}-seat limit. Upgrade your plan or revoke a pending invite.`,
          409
        );
      }

      const rawSecret = crypto.randomBytes(32).toString('base64url');
      const rawToken = `${params.teamId}.${rawSecret}`;
      const tokenHash = hashToken(rawToken);
      const expiresAt = new Date(nowMs + INVITE_TTL_MS);

      const inviteRecord = await tx.invite.create({
        data: {
          id: crypto.randomUUID(),
          teamId: params.teamId,
          channel: params.channel,
          email: normalizedEmail,
          role: params.role,
          tokenHash,
          createdByUserId: params.actorUserId,
          status: 'PENDING',
          expiresAt,
        },
      });

      const actorMembership = memberships.find((m) => m.userId === params.actorUserId);
      const inviterName =
        inviterUser?.displayName ?? actorMembership?.displayName ?? 'Team Owner';

      return {
        invite: this.formatInviteSummary(inviteRecord, now),
        rawToken,
        teamName: team.name,
        inviterName,
      };
    });

    const urls = this.buildInviteUrls(created.rawToken, params.baseUrl);

    if (params.channel === 'EMAIL' && normalizedEmail) {
      try {
        await this.emailDispatcher.sendTeamInviteEmail({
          email: normalizedEmail,
          teamName: created.teamName,
          inviterName: created.inviterName,
          role: toApiRole(params.role),
          inviteUrl: urls.url,
          deepLink: urls.deepLink,
          expiresAt: created.invite.expiresAt,
        });
      } catch (err: unknown) {
        const errorMsg = err instanceof Error ? err.message : 'Delivery error';
        console.warn(
          `[EMAIL_DISPATCH_FAILED] Team invite ${created.invite.id} committed, but email dispatch failed: ${errorMsg}`
        );
        throw new TeamsError(
          'EMAIL_DELIVERY_FAILED',
          `Invitation created successfully, but sending the email failed (${errorMsg}). You can share the link directly or resend the invitation.`,
          502
        );
      }
    }

    return {
      invite: created.invite,
      url: urls.url,
    };
  }

  async resendInvite(
    shardClient: ShardPrismaClient,
    teamId: string,
    inviteId: string,
    actorUserId: string,
    baseUrl?: string
  ) {
    if (!this.emailDispatcher.isConfigured) {
      throw new TeamsError(
        'EMAIL_NOT_CONFIGURED',
        'Email invitations require a configured transactional email provider on the server. Configure email delivery or use a link invitation.',
        503
      );
    }

    const directoryPrisma = this.getDirectoryPrismaFn();
    const inviterUser = await directoryPrisma.user.findUnique({ where: { id: actorUserId } });

    const updated = await shardClient.$transaction(async (tx: ShardPrisma.TransactionClient) => {
      const now = new Date();
      const nowMs = now.getTime();
      const [team, subscription, invite] = await Promise.all([
        tx.team.findUnique({ where: { id: teamId } }),
        tx.subscription.findUnique({ where: { teamId } }),
        tx.invite.findFirst({ where: { id: inviteId, teamId } }),
      ]);

      if (!team) {
        throw new TeamsError('NOT_FOUND', 'Team workspace was not found', 404);
      }

      if (!isSubscriptionWriteAllowed(subscription, nowMs)) {
        throw new TeamsError(
          'TEAM_RESTRICTED',
          getRestrictedSubscriptionMessage(subscription, nowMs),
          402
        );
      }

      if (!invite) {
        throw new TeamsError('NOT_FOUND', 'Invitation was not found', 404);
      }

      if (invite.status !== 'PENDING') {
        throw new TeamsError(
          'INVITE_NOT_PENDING',
          'Only pending invitations can be resent',
          400
        );
      }

      if (new Date(invite.expiresAt).getTime() <= nowMs) {
        throw new TeamsError(
          'INVITE_EXPIRED',
          'This invitation has expired. Please create a new invitation.',
          400
        );
      }

      if (invite.channel !== 'EMAIL' || !invite.email) {
        throw new TeamsError(
          'INVALID_INVITE_CHANNEL',
          'Cannot resend an invitation created via link sharing',
          400
        );
      }

      const rawSecret = crypto.randomBytes(32).toString('base64url');
      const rawToken = `${teamId}.${rawSecret}`;
      const tokenHash = hashToken(rawToken);
      const expiresAt = new Date(nowMs + INVITE_TTL_MS);

      const refreshed = await tx.invite.update({
        where: { id: inviteId },
        data: {
          tokenHash,
          expiresAt,
          createdByUserId: actorUserId,
        },
      });

      return {
        invite: this.formatInviteSummary(refreshed, now),
        rawToken,
        teamName: team.name,
        email: invite.email,
        role: invite.role,
      };
    });

    const urls = this.buildInviteUrls(updated.rawToken, baseUrl);
    const inviterName = inviterUser?.displayName ?? 'Team Owner';

    await this.emailDispatcher.sendTeamInviteEmail({
      email: updated.email,
      teamName: updated.teamName,
      inviterName,
      role: toApiRole(updated.role),
      inviteUrl: urls.url,
      deepLink: urls.deepLink,
      expiresAt: updated.invite.expiresAt,
    });

    return {
      invite: updated.invite,
      url: urls.url,
    };
  }

  async listInvites(
    shardClient: ShardPrismaClient,
    teamId: string,
    status?: 'PENDING' | 'ACCEPTED' | 'REVOKED' | 'EXPIRED'
  ) {
    const now = new Date();

    await shardClient.invite.updateMany({
      where: {
        teamId,
        status: 'PENDING',
        expiresAt: { lte: now },
      },
      data: {
        status: 'EXPIRED',
      },
    });

    const invites = await shardClient.invite.findMany({
      where: {
        teamId,
        ...(status ? { status } : {}),
      },
      orderBy: { createdAt: 'desc' },
    });

    return {
      invites: invites.map((inv) => this.formatInviteSummary(inv, now)),
    };
  }

  async revokeInvite(
    shardClient: ShardPrismaClient,
    teamId: string,
    inviteId: string
  ): Promise<void> {
    await shardClient.$transaction(async (tx: ShardPrisma.TransactionClient) => {
      await this.lockTeamCapacityRow(tx as any, teamId);

      // Defense in depth: revocation is a restricted write even though it is
      // safe from a seat-capacity perspective.
      const nowMs = Date.now();
      const subscription = await tx.subscription.findUnique({ where: { teamId } });
      if (!isSubscriptionWriteAllowed(subscription, nowMs)) {
        throw new TeamsError(
          'TEAM_RESTRICTED',
          getRestrictedSubscriptionMessage(subscription, nowMs),
          402
        );
      }

      const invite = await tx.invite.findUnique({ where: { id: inviteId } });
      if (!invite || invite.teamId !== teamId) {
        throw new TeamsError('INVITE_NOT_FOUND', 'Invitation was not found', 404);
      }

      if (invite.status === 'ACCEPTED') {
        throw new TeamsError(
          'INVITE_ALREADY_ACCEPTED',
          'Accepted invitations cannot be revoked',
          409
        );
      }

      if (invite.status === 'REVOKED' || invite.status === 'EXPIRED') {
        return;
      }

      await tx.invite.update({
        where: { id: inviteId },
        data: { status: 'REVOKED' },
      });
    });
  }

  async updateMemberRole(
    shardClient: ShardPrismaClient,
    teamId: string,
    targetUserId: string,
    nextRole: 'MANAGER' | 'STAFF'
  ) {
    const { member, teamName } = await shardClient.$transaction(
      async (tx: ShardPrisma.TransactionClient) => {
        await this.lockTeamCapacityRow(tx as any, teamId);

        const nowMs = Date.now();
        const [team, subscription, target] = await Promise.all([
          tx.team.findUnique({ where: { id: teamId } }),
          tx.subscription.findUnique({ where: { teamId } }),
          tx.membership.findUnique({
            where: {
              teamId_userId: { teamId, userId: targetUserId },
            },
          }),
        ]);

        if (!team) {
          throw new TeamsError('NOT_FOUND', 'Team workspace was not found', 404);
        }

        if (!isSubscriptionWriteAllowed(subscription, nowMs)) {
          throw new TeamsError(
            'TEAM_RESTRICTED',
            getRestrictedSubscriptionMessage(subscription, nowMs),
            402
          );
        }

        if (!target) {
          throw new TeamsError('NOT_FOUND', 'Team member was not found', 404);
        }

        if (target.role === 'OWNER' || team.ownerUserId === targetUserId) {
          throw new TeamsError(
            'CANNOT_CHANGE_OWNER',
            'The team Owner role cannot be reassigned here',
            409
          );
        }

        const updatedTarget =
          target.role === nextRole
            ? target
            : await tx.membership.update({
              where: {
                teamId_userId: { teamId, userId: targetUserId },
              },
              data: { role: nextRole },
            });

        return {
          member: updatedTarget,
          teamName: team.name,
        };
      }
    );

    const directoryPrisma = this.getDirectoryPrismaFn();
    await this.upsertDirectoryTeamMembership(directoryPrisma, {
      userId: targetUserId,
      teamId,
      role: nextRole,
      teamName,
    });

    try {
      await this.cacheService.invalidateRoster(teamId);
      await this.cacheService.invalidateCalendar(teamId);
    } catch {
      // Invalidation failures do not fail the mutation
    }

    return {
      member: {
        userId: member.userId,
        displayName: member.displayName,
        role: toApiRole(member.role as DbRole),
        joinedAt:
          member.joinedAt instanceof Date
            ? member.joinedAt.toISOString()
            : String(member.joinedAt),
      },
    };
  }

  async removeMember(
    shardClient: ShardPrismaClient,
    teamId: string,
    actorUserId: string,
    actorName: string | undefined,
    targetUserId: string
  ): Promise<void> {
    let hadActivityRecords = false;

    await shardClient.$transaction(async (tx: ShardPrisma.TransactionClient) => {
      await this.lockTeamCapacityRow(tx as any, teamId);

      const now = new Date();
      const nowMs = now.getTime();
      const [team, subscription, target, actorMembership] = await Promise.all([
        tx.team.findUnique({ where: { id: teamId } }),
        tx.subscription.findUnique({ where: { teamId } }),
        tx.membership.findUnique({
          where: {
            teamId_userId: { teamId, userId: targetUserId },
          },
        }),
        tx.membership.findUnique({
          where: {
            teamId_userId: { teamId, userId: actorUserId },
          },
        }),
      ]);

      if (!team) {
        throw new TeamsError('NOT_FOUND', 'Team workspace was not found', 404);
      }

      if (!isSubscriptionWriteAllowed(subscription, nowMs)) {
        throw new TeamsError(
          'TEAM_RESTRICTED',
          getRestrictedSubscriptionMessage(subscription, nowMs),
          402
        );
      }

      if (!target) {
        throw new TeamsError('NOT_FOUND', 'Team member was not found', 404);
      }

      if (target.role === 'OWNER' || team.ownerUserId === targetUserId) {
        throw new TeamsError(
          'CANNOT_REMOVE_OWNER',
          'The team Owner cannot be removed from the team',
          409
        );
      }

      const upcomingShifts = await tx.shift.findMany({
        where: {
          teamId,
          assigneeUserId: targetUserId,
          deletedAt: null,
          endsAt: { gt: now },
        },
        orderBy: { startsAt: 'asc' },
      });

      if (upcomingShifts.length > 0) {
        throw new TeamsError(
          'MEMBER_HAS_UPCOMING_SHIFTS',
          'Cannot remove member with upcoming shifts. Reassign or unassign their shifts first.',
          409,
          {
            upcomingShifts: upcomingShifts.map((s) => ({
              id: s.id,
              startsAt:
                s.startsAt instanceof Date ? s.startsAt.toISOString() : String(s.startsAt),
              endsAt: s.endsAt instanceof Date ? s.endsAt.toISOString() : String(s.endsAt),
              title: s.title ?? null,
            })),
          }
        );
      }

      const activeSwaps = await tx.swapRequest.findMany({
        where: {
          teamId,
          status: { in: ['PENDING_COLLEAGUE', 'PENDING_MANAGER'] },
          OR: [{ requesterUserId: targetUserId }, { targetUserId }],
        },
      });

      if (activeSwaps.length > 0) {
        hadActivityRecords = true;
        await tx.swapRequest.updateMany({
          where: {
            id: { in: activeSwaps.map((s) => s.id) },
          },
          data: {
            status: 'CANCELLED',
            cancelReason: 'Member removed from team',
          },
        });

        const resolvedActorName = actorName || actorMembership?.displayName || 'Team Owner';
        for (const swap of activeSwaps) {
          await tx.activityRecord.create({
            data: {
              teamId,
              type: 'SWAP_CANCELLED',
              actorUserId,
              actorName: resolvedActorName,
              shiftId: swap.shiftId,
              swapRequestId: swap.id,
              summary: {
                swapRequestId: swap.id,
                shiftId: swap.shiftId,
                removedUserId: targetUserId,
                removedMemberName: target.displayName,
                cancelReason: 'Member removed from team',
              },
            },
          });
        }
      }

      await tx.membership.delete({
        where: {
          teamId_userId: { teamId, userId: targetUserId },
        },
      });
    });

    const directoryPrisma = this.getDirectoryPrismaFn();
    await directoryPrisma.userTeam.deleteMany({
      where: {
        teamId,
        userId: targetUserId,
      },
    });

    try {
      await this.cacheService.invalidateRoster(teamId);
      await this.cacheService.invalidateCalendar(teamId);
      if (hadActivityRecords) {
        await this.activityCache.invalidate(teamId);
      }
    } catch {
      // Invalidation failures do not fail the mutation
    }
  }

  /**
   * Lists active members of a team (`GET /v1/teams/:teamId/members`), ordered by role then name.
   * Uses Redis cache-aside (roster:{teamId}:{rosterver}, TTL 300s) per PRD Section 7.7.
   */
  async listTeamMembers(shardClient: ShardPrismaClient, teamId: string) {
    const { data: cached, version } = await this.cacheService.getRosterWithVersion(teamId);
    if (cached) {
      return cached;
    }

    const memberships = await shardClient.membership.findMany({
      where: { teamId },
    });

    const formatted = memberships.map((m) => ({
      userId: m.userId,
      displayName: m.displayName,
      role: toApiRole(m.role as any),
      joinedAt:
        m.joinedAt instanceof Date ? m.joinedAt.toISOString() : String(m.joinedAt),
    }));

    formatted.sort((a, b) => {
      const roleDiff = ROLE_SORT_PRIORITY[a.role] - ROLE_SORT_PRIORITY[b.role];
      if (roleDiff !== 0) return roleDiff;
      return a.displayName.localeCompare(b.displayName);
    });

    const result = {
      members: formatted,
    };

    try {
      await this.cacheService.setRoster(teamId, version, result);
    } catch {
      // Cache write failures never block response delivery
    }

    return result;
  }

  /**
   * Public invitation preview returning non-sensitive team name, role, and expiry (`GET /v1/invites/:token/preview`).
   */
  async previewInvite(rawToken: string) {
    const { shard, invite } = await this.locateInviteOnShards(rawToken);

    if (invite.status === 'ACCEPTED') {
      throw new TeamsError(
        'INVITE_ALREADY_ACCEPTED',
        'This invitation link has already been accepted.',
        410
      );
    }

    if (invite.status === 'REVOKED') {
      throw new TeamsError(
        'INVITE_REVOKED',
        'This invitation was revoked by the workspace Owner.',
        410
      );
    }

    if (
      invite.status === 'EXPIRED' ||
      invite.status !== 'PENDING' ||
      new Date(invite.expiresAt).getTime() <= Date.now()
    ) {
      throw new TeamsError(
        'INVITE_EXPIRED',
        'This invitation link has expired.',
        410
      );
    }

    const team = await shard.team.findUnique({
      where: { id: invite.teamId },
    });

    if (!team) {
      throw new TeamsError(
        'INVITE_UNAVAILABLE',
        'This invitation workspace is no longer available.',
        410
      );
    }

    return {
      teamName: team.name,
      role: toApiRole(invite.role as any),
      expiresAt:
        invite.expiresAt instanceof Date
          ? invite.expiresAt.toISOString()
          : String(invite.expiresAt),
    };
  }

  private async lockTeamCapacityRow(tx: any, teamId: string): Promise<void> {
    if (typeof tx?.$queryRaw !== 'function') {
      return;
    }

    const lockedSubscriptions = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "Subscription" WHERE "teamId" = ${teamId} FOR UPDATE
    `;
    if (!Array.isArray(lockedSubscriptions) || lockedSubscriptions.length === 0) {
      await tx.$queryRaw`
        SELECT "id" FROM "Team" WHERE "id" = ${teamId} FOR UPDATE
      `;
    }
  }

  /**
   * Accepts an active team invitation (`POST /v1/invites/accept`) with email-binding, expiry, row-lock, and seat-limit enforcement.
   */
  async acceptInvite(userId: string, rawToken: string) {
    const directoryPrisma = this.getDirectoryPrismaFn();
    const user = await directoryPrisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      throw new TeamsError('INVALID_TOKEN', 'User account no longer exists', 401);
    }

    this.assertProfileComplete(user);

    const { shard, invite: initialInvite } = await this.locateInviteOnShards(rawToken);
    const tokenHash = hashToken(rawToken.trim());
    const targetTeamId = initialInvite.teamId;

    const txResult = await shard.$transaction(
      async (tx) => {
        // Acquire team capacity row lock BEFORE reading invite or memberships so concurrent
        // transactions under PostgreSQL READ COMMITTED serialize strictly on committed state.
        await this.lockTeamCapacityRow(tx, targetTeamId);

        const nowMs = Date.now();
        const invite = await tx.invite.findUnique({
          where: { tokenHash },
        });

        if (!invite || invite.teamId !== targetTeamId) {
          throw new TeamsError(
            'INVITE_UNAVAILABLE',
            'This invitation link is invalid or no longer available.',
            410
          );
        }

        const team = await tx.team.findUnique({
          where: { id: invite.teamId },
        });

        if (!team) {
          throw new TeamsError(
            'INVITE_UNAVAILABLE',
            'The team for this invitation no longer exists.',
            410
          );
        }

        // Idempotent retry if the exact same eligible user already accepted this invite
        if (invite.status === 'ACCEPTED' && invite.acceptedByUserId === user.id) {
          if (
            invite.channel === 'EMAIL' &&
            invite.email &&
            invite.email.trim().toLowerCase() !== user.email.trim().toLowerCase()
          ) {
            throw new TeamsError(
              'INVITE_EMAIL_MISMATCH',
              'This invitation was sent to a different email address than the account you are signed in with.',
              403
            );
          }

          const [existingMembership, subscription] = await Promise.all([
            tx.membership.findUnique({
              where: {
                teamId_userId: {
                  teamId: invite.teamId,
                  userId: user.id,
                },
              },
            }),
            tx.subscription.findUnique({
              where: { teamId: invite.teamId },
            }),
          ]);

          if (existingMembership) {
            return {
              team,
              membership: existingMembership,
              subscription,
              markEmailVerified:
                invite.channel === 'EMAIL' && !user.emailVerifiedAt,
            };
          }
        }

        if (invite.status === 'ACCEPTED') {
          throw new TeamsError(
            'INVITE_ALREADY_ACCEPTED',
            'This invitation link has already been accepted.',
            410
          );
        }

        if (invite.status === 'REVOKED') {
          throw new TeamsError(
            'INVITE_REVOKED',
            'This invitation was revoked by the workspace Owner.',
            410
          );
        }

        if (
          invite.status === 'EXPIRED' ||
          invite.status !== 'PENDING' ||
          new Date(invite.expiresAt).getTime() <= nowMs
        ) {
          throw new TeamsError(
            'INVITE_EXPIRED',
            'This invitation link has expired.',
            410
          );
        }

        if (invite.role !== 'MANAGER' && invite.role !== 'STAFF') {
          throw new TeamsError(
            'INVITE_UNAVAILABLE',
            'This invitation specifies a role that cannot be granted via invite.',
            410
          );
        }

        if (
          invite.channel === 'EMAIL' &&
          invite.email &&
          invite.email.trim().toLowerCase() !== user.email.trim().toLowerCase()
        ) {
          throw new TeamsError(
            'INVITE_EMAIL_MISMATCH',
            'This invitation was sent to a different email address than the account you are signed in with.',
            403
          );
        }

        const [
          existingMembership,
          subscription,
          allMemberships,
          pendingInvites,
        ] = await Promise.all([
          tx.membership.findUnique({
            where: {
              teamId_userId: {
                teamId: invite.teamId,
                userId: user.id,
              },
            },
          }),
          tx.subscription.findUnique({
            where: { teamId: invite.teamId },
          }),
          tx.membership.findMany({
            where: { teamId: invite.teamId },
          }),
          tx.invite.findMany({
            where: {
              teamId: invite.teamId,
              status: 'PENDING',
              expiresAt: { gt: new Date(nowMs) },
              id: { not: invite.id },
            },
          }),
        ]);

        let membership = existingMembership;
        if (!membership) {
          const seatLimit = getSeatLimitForSubscription(subscription, nowMs);
          const { totalSeats } = countCommittedSeats({
            memberships: allMemberships,
            invites: pendingInvites,
            ownerCountsAsSeat: this.ownerCountsAsSeat,
            nowMs,
            excludeInviteId: invite.id,
          });
          if (totalSeats >= seatLimit) {
            throw new TeamsError(
              'SEAT_LIMIT_REACHED',
              'This team has reached its subscription seat limit. Please ask the team Owner to add seats or upgrade.',
              409
            );
          }

          membership = await tx.membership.create({
            data: {
              teamId: invite.teamId,
              userId: user.id,
              role: invite.role,
              displayName: user.displayName,
            },
          });
        }

        await tx.invite.update({
          where: { id: invite.id },
          data: {
            status: 'ACCEPTED',
            acceptedByUserId: user.id,
            acceptedAt: new Date(nowMs),
          },
        });

        return {
          team,
          membership,
          subscription,
          markEmailVerified: invite.channel === 'EMAIL' && !user.emailVerifiedAt,
        };
      },
      { maxWait: 10000, timeout: 15000 }
    );

    await this.upsertDirectoryTeamMembership(directoryPrisma, {
      userId: user.id,
      teamId: txResult.team.id,
      role: txResult.membership.role,
      teamName: txResult.team.name,
    });

    if (txResult.markEmailVerified) {
      await directoryPrisma.user.update({
        where: { id: user.id },
        data: { emailVerifiedAt: new Date() },
      });
    }

    try {
      await this.cacheService.invalidateRoster(txResult.team.id);
    } catch {
      // Invalidation failures do not fail the mutation
    }

    return {
      team: this.formatTeamSummary({
        teamId: txResult.team.id,
        teamName: txResult.team.name,
        role: txResult.membership.role,
        subscription: txResult.subscription,
      }),
      membership: {
        userId: txResult.membership.userId,
        role: toApiRole(txResult.membership.role as any),
        displayName: txResult.membership.displayName,
      },
    };
  }
}

export const defaultTeamsService = new TeamsService();
