import { Request, Response, NextFunction } from 'express';
import { PrismaClient as ShardPrismaClient } from '../db/generated/shard/index.js';
import { resolveTeamShard, ShardIndex } from '@rota/shared/router';
import { toApiRole } from '@rota/shared';
import { getShard0Client, getShard1Client } from '../db/client.js';
import {
  getRestrictedSubscriptionMessage,
  isSubscriptionWriteAllowed,
} from '../modules/teams/subscription.policy.js';

export interface TeamMembershipContext {
  id: string;
  teamId: string;
  userId: string;
  role: string;
  displayName: string;
  joinedAt: Date;
}

declare global {
  namespace Express {
    interface Request {
      membership?: TeamMembershipContext;
      shardClient?: ShardPrismaClient;
      teamId?: string;
    }
  }
}

export interface TeamMiddlewareDependencies {
  getShardClientForTeam?: (teamId: string) => ShardPrismaClient | null;
}

export function createTeamMiddleware(deps?: TeamMiddlewareDependencies) {
  const getShardClient = deps?.getShardClientForTeam ?? ((teamId: string) => {
    const shardIdx = resolveTeamShard(teamId);
    return shardIdx === 0 ? getShard0Client() : getShard1Client();
  });

  async function requireTeamMember(req: Request, res: Response, next: NextFunction) {
    if (!req.user) {
      return res.status(401).json({
        error: 'UNAUTHORIZED',
        message: 'Authentication required before checking team membership',
      });
    }

    const teamId = req.params.teamId;
    if (!teamId || typeof teamId !== 'string' || teamId.trim().length === 0) {
      return res.status(400).json({
        error: 'INVALID_TEAM_ID',
        message: 'A valid teamId parameter is required',
      });
    }

    const normalizedTeamId = teamId.trim();
    let shardClient: ShardPrismaClient | null;
    try {
      shardClient = getShardClient(normalizedTeamId);
    } catch {
      return res.status(400).json({
        error: 'INVALID_TEAM_ID',
        message: 'Unable to route teamId to database shard',
      });
    }

    if (!shardClient) {
      return res.status(503).json({
        error: 'DATABASE_UNAVAILABLE',
        message: 'Shard database for this team is unavailable',
      });
    }

    // Verify membership on the resolved shard
    const membership = await shardClient.membership.findUnique({
      where: {
        teamId_userId: {
          teamId: normalizedTeamId,
          userId: req.user.id,
        },
      },
    });

    // PRD Section 10.1 (Line 1642): "Non-members get 404" to preserve tenant isolation
    if (!membership) {
      return res.status(404).json({
        error: 'TEAM_NOT_FOUND',
        message: 'Team not found or you are not an active member',
      });
    }

    req.teamId = normalizedTeamId;
    req.membership = membership;
    req.shardClient = shardClient;
    req.userRole = toApiRole(membership.role);

    return next();
  }

  async function enforceActiveSubscription(req: Request, res: Response, next: NextFunction) {
    const teamId = req.teamId || req.params.teamId;
    const shardClient = req.shardClient || (teamId ? getShardClient(teamId) : null);

    // BUG-036: a missing team/shard context is an infrastructure failure, not
    // permission to bypass restricted-mode protection.
    if (!shardClient || !teamId) {
      return res.status(503).json({
        error: 'DATABASE_UNAVAILABLE',
        message: 'Unable to verify subscription access for this team',
      });
    }

    const subscription = await shardClient.subscription.findUnique({
      where: { teamId },
    });

    // Enforce verified paid subscription gating (no free trial; 3-day grace while PAST_DUE; PRD Section 10.1 Line 1643)
    if (!isSubscriptionWriteAllowed(subscription)) {
      return res.status(402).json({
        error: 'TEAM_RESTRICTED',
        message: getRestrictedSubscriptionMessage(subscription),
      });
    }

    return next();
  }

  return {
    requireTeamMember,
    enforceActiveSubscription,
  };
}

export const defaultTeamMiddleware = createTeamMiddleware();
