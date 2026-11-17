import { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import {
  IdempotencyError,
  validateIdempotencyKeyHeader,
} from '../../lib/idempotency.js';
import { defaultSwapsService, SwapsService } from './swaps.service.js';
import { SwapError } from './swaps.errors.js';
import {
  cancelSwapSchema,
  createSwapSchema,
  decisionSwapSchema,
  listSwapsQuerySchema,
  respondSwapSchema,
  teamSwapDetailParamsSchema,
  teamSwapsParamsSchema,
} from './swaps.schemas.js';

export function createSwapsController(service?: SwapsService) {
  const swapsService = service ?? defaultSwapsService;

  function handleError(err: unknown, res: Response, _next: NextFunction) {
    if (err instanceof ZodError) {
      return res.status(400).json({
        error: 'VALIDATION_ERROR',
        message: err.errors.map((e) => e.message).join('; '),
        details: err.errors,
      });
    }

    if (err instanceof IdempotencyError || err instanceof SwapError) {
      return res.status(err.status).json({
        error: err.code,
        message: err.message,
        ...(err instanceof SwapError && err.details !== undefined
          ? { details: err.details }
          : {}),
      });
    }

    console.error('[UNHANDLED_SWAPS_ERROR]', err);
    return res.status(500).json({
      error: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected internal error occurred',
    });
  }

  return {
    async createSwap(req: Request, res: Response, next: NextFunction) {
      try {
        const { teamId } = teamSwapsParamsSchema.parse(req.params);
        const idempotencyKey = validateIdempotencyKeyHeader(req.header('Idempotency-Key'));
        const body = createSwapSchema.parse(req.body);

        const result = await swapsService.createSwapRequest(req.shardClient!, {
          teamId,
          shiftId: body.shiftId,
          requesterUserId: req.user!.id,
          actorName: req.membership!.displayName,
          targetUserId: body.targetUserId,
          note: body.note ?? null,
          idempotencyKey,
        });

        return res.status(result.status).json(result.body);
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async listSwaps(req: Request, res: Response, next: NextFunction) {
      try {
        const { teamId } = teamSwapsParamsSchema.parse(req.params);
        const query = listSwapsQuerySchema.parse(req.query);

        const result = await swapsService.listSwaps(req.shardClient!, {
          teamId,
          actorUserId: req.user!.id,
          actorRole: req.userRole!,
          scope: query.scope,
          status: query.status,
        });

        return res.status(200).json(result);
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async getSwapDetail(req: Request, res: Response, next: NextFunction) {
      try {
        const { teamId, swapId } = teamSwapDetailParamsSchema.parse(req.params);

        const result = await swapsService.getSwapDetail(req.shardClient!, {
          teamId,
          swapId,
          actorUserId: req.user!.id,
          actorRole: req.userRole!,
        });

        return res.status(200).json(result);
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async respondToSwap(req: Request, res: Response, next: NextFunction) {
      try {
        const { teamId, swapId } = teamSwapDetailParamsSchema.parse(req.params);
        const body = respondSwapSchema.parse(req.body);

        const result = await swapsService.respondToSwap(req.shardClient!, {
          teamId,
          swapId,
          actorUserId: req.user!.id,
          actorName: req.membership!.displayName,
          decision: body.decision,
        });

        return res.status(200).json(result);
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async cancelSwap(req: Request, res: Response, next: NextFunction) {
      try {
        const { teamId, swapId } = teamSwapDetailParamsSchema.parse(req.params);
        cancelSwapSchema.parse(req.body);

        const result = await swapsService.cancelSwap(req.shardClient!, {
          teamId,
          swapId,
          actorUserId: req.user!.id,
          actorName: req.membership!.displayName,
        });

        return res.status(200).json(result);
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async decideSwap(req: Request, res: Response, next: NextFunction) {
      try {
        const { teamId, swapId } = teamSwapDetailParamsSchema.parse(req.params);
        const body = decisionSwapSchema.parse(req.body);

        const result = await swapsService.decideSwap(req.shardClient!, {
          teamId,
          swapId,
          actorUserId: req.user!.id,
          actorName: req.membership!.displayName,
          actorRole: req.userRole!,
          decision: body.decision,
          reason: body.reason ?? null,
        });

        return res.status(200).json(result);
      } catch (err) {
        return handleError(err, res, next);
      }
    },
  };
}

export const defaultSwapsController = createSwapsController();

