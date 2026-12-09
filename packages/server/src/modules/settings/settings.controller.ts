/**
 * Rota Server — User Settings, Devices & Account Controller
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.9 & Section 10.4
 */

import { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import { SettingsService, defaultSettingsService } from './settings.service.js';
import { SettingsError } from './settings.errors.js';
import {
  changePasswordSchema,
  deviceIdParamSchema,
  registerDeviceSchema,
  updateSettingsSchema,
} from './settings.schemas.js';

export function createSettingsController(service?: SettingsService) {
  const settingsService = service ?? defaultSettingsService;

  function handleError(err: unknown, res: Response, _next: NextFunction) {
    if (err instanceof ZodError) {
      // Check for specific PRD custom error codes in Zod refinements
      const customCodeIssue = err.errors.find((e: any) => e.params?.code);
      if (customCodeIssue && (customCodeIssue as any).params?.code) {
        const code = (customCodeIssue as any).params.code;
        const status = (customCodeIssue as any).params.status ?? 422;
        return res.status(status).json({
          error: code,
          message: customCodeIssue.message,
        });
      }

      return res.status(400).json({
        error: 'VALIDATION_ERROR',
        message: err.errors.map((e) => e.message).join('; '),
        details: err.errors,
      });
    }

    if (err instanceof SettingsError) {
      return res.status(err.status).json({
        error: err.code,
        message: err.message,
        ...(err.details !== undefined ? { details: err.details } : {}),
      });
    }

    console.error('[UNHANDLED_SETTINGS_ERROR]', err);
    return res.status(500).json({
      error: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected internal error occurred',
    });
  }

  return {
    async getSettings(req: Request, res: Response, next: NextFunction) {
      try {
        const settings = await settingsService.getSettings(req.user!.id);
        return res.status(200).json(settings);
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async updateSettings(req: Request, res: Response, next: NextFunction) {
      try {
        const input = updateSettingsSchema.parse(req.body);
        const updated = await settingsService.updateSettings(req.user!.id, input);
        return res.status(200).json(updated);
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async registerDevice(req: Request, res: Response, next: NextFunction) {
      try {
        const { deviceId } = deviceIdParamSchema.parse(req.params);
        const body = registerDeviceSchema.parse(req.body);
        const result = await settingsService.registerDevice(
          req.user!.id,
          deviceId,
          body,
          req.tokenFamilyId
        );
        return res.status(200).json(result);
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async unregisterDevice(req: Request, res: Response, next: NextFunction) {
      try {
        const { deviceId } = deviceIdParamSchema.parse(req.params);
        await settingsService.unregisterDevice(req.user!.id, deviceId, req.tokenFamilyId);
        return res.status(204).send();
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async changePassword(req: Request, res: Response, next: NextFunction) {
      try {
        const body = changePasswordSchema.parse(req.body);
        await settingsService.changePassword(req.user!.id, body, req.tokenFamilyId);
        return res.status(204).send();
      } catch (err) {
        return handleError(err, res, next);
      }
    },
  };
}

export const defaultSettingsController = createSettingsController();

