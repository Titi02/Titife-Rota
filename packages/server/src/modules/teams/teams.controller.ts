import { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import { TeamsService, defaultTeamsService } from './teams.service.js';
import { TeamsError } from './teams.errors.js';
import {
  createTeamSchema,
  acceptInviteSchema,
  invitePreviewParamsSchema,
  teamIdParamsSchema,
  inviteParamsSchema,
  memberParamsSchema,
  createInviteSchema,
  listInvitesQuerySchema,
  updateMemberRoleSchema,
  completeProfileSchema,
} from './teams.schemas.js';

function deriveRequestBaseUrl(req: Request): string | undefined {
  const host = req.get('host');
  if (!host) {
    return undefined;
  }
  return `${req.protocol}://${host}`;
}

export function createTeamsController(service?: TeamsService) {
  const teamsService = service ?? defaultTeamsService;

  function handleError(err: unknown, res: Response, _next: NextFunction) {
    if (err instanceof ZodError) {
      return res.status(400).json({
        error: 'VALIDATION_ERROR',
        message: err.errors.map((e) => e.message).join('; '),
        details: err.errors,
      });
    }

    if (err instanceof TeamsError) {
      return res.status(err.status).json({
        error: err.code,
        message: err.message,
        ...(err.details !== undefined ? { details: err.details } : {}),
      });
    }

    console.error('[UNHANDLED_TEAMS_ERROR]', err);
    return res.status(500).json({
      error: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected internal error occurred',
    });
  }

  return {
    async getMe(req: Request, res: Response, next: NextFunction) {
      try {
        const result = await teamsService.getCurrentUserProfile(req.user!.id);
        return res.status(200).json(result);
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async completeProfile(req: Request, res: Response, next: NextFunction) {
      try {
        const input = completeProfileSchema.parse(req.body);
        const result = await teamsService.completeProfile(req.user!.id, input);
        return res.status(200).json(result);
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async createTeam(req: Request, res: Response, next: NextFunction) {
      try {
        const input = createTeamSchema.parse(req.body);
        const result = await teamsService.createTeam(req.user!.id, input.name);
        return res.status(201).json(result);
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async listTeams(req: Request, res: Response, next: NextFunction) {
      try {
        const teams = await teamsService.listUserTeams(req.user!.id);
        return res.status(200).json({ teams });
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async getTeamDetails(req: Request, res: Response, next: NextFunction) {
      try {
        const result = await teamsService.getTeamDetails(
          req.shardClient!,
          req.params.teamId,
          req.membership!.role
        );
        return res.status(200).json(result);
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async listMembers(req: Request, res: Response, next: NextFunction) {
      try {
        const result = await teamsService.listTeamMembers(
          req.shardClient!,
          req.params.teamId
        );
        return res.status(200).json(result);
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async previewInvite(req: Request, res: Response, next: NextFunction) {
      try {
        const parsed = invitePreviewParamsSchema.parse({ token: req.params.token });
        const result = await teamsService.previewInvite(parsed.token);
        return res.status(200).json(result);
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async acceptInvite(req: Request, res: Response, next: NextFunction) {
      try {
        const input = acceptInviteSchema.parse(req.body);
        const result = await teamsService.acceptInvite(req.user!.id, input.token);
        return res.status(200).json(result);
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async createInvite(req: Request, res: Response, next: NextFunction) {
      try {
        const { teamId } = teamIdParamsSchema.parse(req.params);
        const input = createInviteSchema.parse(req.body);
        const actorName = (req.user as { displayName?: string } | undefined)?.displayName;
        void actorName;
        const result = await teamsService.createInvite(req.shardClient!, {
          teamId,
          actorUserId: req.user!.id,
          channel: input.channel,
          email: input.email,
          role: input.role,
          baseUrl: deriveRequestBaseUrl(req),
        });
        return res.status(201).json(result);
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async resendInvite(req: Request, res: Response, next: NextFunction) {
      try {
        const { teamId, inviteId } = inviteParamsSchema.parse(req.params);
        const result = await teamsService.resendInvite(
          req.shardClient!,
          teamId,
          inviteId,
          req.user!.id,
          deriveRequestBaseUrl(req)
        );
        return res.status(200).json(result);
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async listInvites(req: Request, res: Response, next: NextFunction) {
      try {
        const { teamId } = teamIdParamsSchema.parse(req.params);
        const query = listInvitesQuerySchema.parse(req.query);
        const result = await teamsService.listInvites(
          req.shardClient!,
          teamId,
          query.status
        );
        return res.status(200).json(result);
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async revokeInvite(req: Request, res: Response, next: NextFunction) {
      try {
        const { teamId, inviteId } = inviteParamsSchema.parse(req.params);
        await teamsService.revokeInvite(req.shardClient!, teamId, inviteId);
        return res.status(204).send();
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async updateMemberRole(req: Request, res: Response, next: NextFunction) {
      try {
        const { teamId, userId } = memberParamsSchema.parse(req.params);
        const input = updateMemberRoleSchema.parse(req.body);
        const result = await teamsService.updateMemberRole(
          req.shardClient!,
          teamId,
          userId,
          input.role
        );
        return res.status(200).json(result);
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async removeMember(req: Request, res: Response, next: NextFunction) {
      try {
        const { teamId, userId } = memberParamsSchema.parse(req.params);
        const actorName = (req.user as { displayName?: string } | undefined)?.displayName;
        await teamsService.removeMember(
          req.shardClient!,
          teamId,
          req.user!.id,
          actorName,
          userId
        );
        return res.status(204).send();
      } catch (err) {
        return handleError(err, res, next);
      }
    },
  };
}

export const defaultTeamsController = createTeamsController();

