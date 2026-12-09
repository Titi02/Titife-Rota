import { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import { ShiftService, defaultShiftService } from './shift.service.js';
import {
  calendarQuerySchema,
  createShiftSchema,
  updateShiftSchema,
} from './shift.schemas.js';
import {
  ShiftError,
  ShiftOverlapError,
  ShiftNotFoundError,
  ShiftStaleVersionError,
  ShiftValidationError,
} from './shift.errors.js';

export function createShiftController(service?: ShiftService) {
  const shiftService = service ?? defaultShiftService;

  function handleError(err: unknown, res: Response, _next: NextFunction) {
    if (err instanceof ZodError) {
      // Check for specific PRD custom error codes in Zod refinements
      const windowTooLarge = err.errors.find((e: any) => e.params?.code === 'WINDOW_TOO_LARGE');
      if (windowTooLarge) {
        return res.status(400).json({
          error: 'WINDOW_TOO_LARGE',
          message: windowTooLarge.message,
        });
      }

      const shiftInPast = err.errors.find((e: any) => e.params?.code === 'SHIFT_IN_PAST');
      if (shiftInPast) {
        return res.status(422).json({
          error: 'SHIFT_IN_PAST',
          message: shiftInPast.message,
        });
      }

      return res.status(400).json({
        error: 'VALIDATION_ERROR',
        message: err.errors.map((e) => e.message).join('; '),
        details: err.errors,
      });
    }

    if (err instanceof ShiftOverlapError) {
      return res.status(409).json({
        error: 'SHIFT_OVERLAP',
        message: err.message,
        conflictingShiftId: err.conflictingShiftId,
      });
    }

    // PostgreSQL 23P01 exclusion violation, 40P01 deadlock on exclusion lock, or 40001 serialization failure
    const errStr = typeof err === 'object' && err !== null ? String((err as any).message || '') : '';
    const isExclusionViolation =
      (typeof err === 'object' &&
        err !== null &&
        ((err as any).code === '23P01' ||
          (err as any).code === '40P01' ||
          (err as any).code === '40001')) ||
      errStr.includes('23P01') ||
      errStr.includes('40P01') ||
      errStr.includes('deadlock detected') ||
      errStr.includes('violates exclusion constraint') ||
      errStr.includes('no_overlapping_active_shifts') ||
      errStr.includes('shift_no_overlap');

    if (isExclusionViolation) {
      return res.status(409).json({
        error: 'SHIFT_OVERLAP',
        message:
          'This team member already has a shift during this time. Overlapping shifts cannot be scheduled. Overrides are not supported (enforced by database constraint).',
      });
    }

    if (err instanceof ShiftStaleVersionError) {
      return res.status(409).json({
        error: 'STALE_VERSION',
        message: err.message,
      });
    }

    if (err instanceof ShiftNotFoundError) {
      return res.status(404).json({
        error: 'SHIFT_NOT_FOUND',
        message: err.message,
      });
    }

    if (err instanceof ShiftValidationError) {
      return res.status(err.status).json({
        error: err.code,
        message: err.message,
      });
    }

    if (err instanceof ShiftError) {
      return res.status(err.status).json({
        error: err.code,
        message: err.message,
      });
    }

    console.error('[UNHANDLED_SHIFT_ERROR]', err);
    return res.status(500).json({
      error: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected internal error occurred',
    });
  }

  return {
    async getCalendarShifts(req: Request, res: Response, next: NextFunction) {
      try {
        const query = calendarQuerySchema.parse(req.query);
        const result = await shiftService.getCalendarShifts(
          req.shardClient!,
          req.params.teamId,
          query
        );
        return res.status(200).json(result);
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async getShiftDetail(req: Request, res: Response, next: NextFunction) {
      try {
        const shift = await shiftService.getShiftById(
          req.shardClient!,
          req.params.teamId,
          req.params.shiftId
        );
        return res.status(200).json(shift);
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async getUpcomingShifts(req: Request, res: Response, next: NextFunction) {
      try {
        const result = await shiftService.getUpcomingShifts(
          req.shardClient!,
          req.params.teamId,
          req.user!.id
        );
        return res.status(200).json(result);
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async createShift(req: Request, res: Response, next: NextFunction) {
      try {
        const input = createShiftSchema.parse(req.body);
        const shift = await shiftService.createShift(
          req.shardClient!,
          req.params.teamId,
          req.user!.id,
          req.user!.displayName || 'Manager',
          input
        );
        return res.status(201).json(shift);
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async updateShift(req: Request, res: Response, next: NextFunction) {
      try {
        const input = updateShiftSchema.parse(req.body);
        const shift = await shiftService.updateShift(
          req.shardClient!,
          req.params.teamId,
          req.params.shiftId,
          req.user!.id,
          req.user!.displayName || 'Manager',
          input
        );
        return res.status(200).json(shift);
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async deleteShift(req: Request, res: Response, next: NextFunction) {
      try {
        await shiftService.deleteShift(
          req.shardClient!,
          req.params.teamId,
          req.params.shiftId,
          req.user!.id,
          req.user!.displayName || 'Manager'
        );
        return res.status(204).send();
      } catch (err) {
        return handleError(err, res, next);
      }
    },
  };
}

export const defaultShiftController = createShiftController();
