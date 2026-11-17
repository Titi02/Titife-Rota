import { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import { ActivityService, defaultActivityService } from './activity.service.js';
import { activityQuerySchema, InvalidCursorError } from './activity.schemas.js';

export function createActivityController(service?: ActivityService) {
  const activityService = service ?? defaultActivityService;

  return {
    async getActivity(req: Request, res: Response, _next: NextFunction) {
      try {
        const query = activityQuerySchema.parse(req.query);
        const result = await activityService.getActivityFeed(
          req.shardClient!,
          req.params.teamId,
          query
        );
        return res.status(200).json(result);
      } catch (err) {
        if (err instanceof InvalidCursorError) {
          return res.status(400).json({
            error: 'INVALID_CURSOR',
            message: err.message,
          });
        }

        if (err instanceof ZodError) {
          return res.status(400).json({
            error: 'VALIDATION_ERROR',
            message: err.errors.map((e) => e.message).join('; '),
            details: err.errors,
          });
        }

        console.error('[UNHANDLED_ACTIVITY_ERROR]', err);
        return res.status(500).json({
          error: 'INTERNAL_SERVER_ERROR',
          message: 'An unexpected internal error occurred',
        });
      }
    },
  };
}

export const defaultActivityController = createActivityController();

