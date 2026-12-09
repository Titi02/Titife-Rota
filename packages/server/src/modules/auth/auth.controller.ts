import { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import { AuthService, AuthError } from './auth.service.js';
import { readSingleBearerCredential } from '../../middleware/authorizationHeader.js';
import {
  registerSchema,
  loginSchema,
  googleAuthSchema,
  refreshSchema,
  verifyEmailConfirmSchema,
  verifyEmailRequestSchema,
  passwordResetRequestSchema,
  passwordResetVerifyOtpSchema,
  passwordResetConfirmSchema,
} from './auth.schemas.js';

export function createAuthController(service?: AuthService) {
  const authService = service ?? new AuthService();

  function handleError(err: unknown, res: Response, _next: NextFunction) {
    if (err instanceof ZodError) {
      return res.status(400).json({
        error: 'VALIDATION_ERROR',
        message: err.errors.map((e) => e.message).join('; '),
        details: err.errors,
      });
    }

    if (err instanceof AuthError) {
      return res.status(err.status).json({
        error: err.code,
        message: err.message,
      });
    }

    // Prisma P2002 unique constraint violation on User.email or tokens (D-01)
    if (
      typeof err === 'object' &&
      err !== null &&
      'code' in err &&
      (err as { code?: string }).code === 'P2002'
    ) {
      return res.status(409).json({
        error: 'EMAIL_UNAVAILABLE',
        message: 'An account with this email address already exists',
      });
    }

    console.error('[UNHANDLED_AUTH_ERROR]', err);
    return res.status(500).json({
      error: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected internal error occurred',
    });
  }

  return {
    async register(req: Request, res: Response, next: NextFunction) {
      try {
        const input = registerSchema.parse(req.body);
        const result = await authService.register(input);
        return res.status(201).json(result);
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async login(req: Request, res: Response, next: NextFunction) {
      try {
        const input = loginSchema.parse(req.body);
        const result = await authService.login(input);
        return res.status(200).json(result);
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async googleAuth(req: Request, res: Response, next: NextFunction) {
      try {
        const input = googleAuthSchema.parse(req.body);
        const result = await authService.loginWithGoogle(input);
        return res.status(200).json(result);
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async refresh(req: Request, res: Response, next: NextFunction) {
      try {
        const credential = readSingleBearerCredential(req);
        if (!credential.ok && credential.reason === 'ambiguous') {
          return res.status(401).json({
            error: 'UNAUTHORIZED',
            message: 'Ambiguous Authorization header: exactly one Bearer credential is required',
          });
        }

        const input = refreshSchema.parse(req.body);
        const result = await authService.refresh(input, credential.ok ? credential.token : null);
        return res.status(200).json(result);
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async logout(req: Request, res: Response, next: NextFunction) {
      try {
        const familyId = (req as Request & { tokenFamilyId?: string }).tokenFamilyId;
        if (familyId) {
          await authService.logout(familyId);
        }
        return res.status(204).send();
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async logoutAll(req: Request, res: Response, next: NextFunction) {
      try {
        const user = (req as Request & { user?: { id: string } }).user;
        if (!user || !user.id) {
          return res.status(401).json({ error: 'UNAUTHORIZED', message: 'Authentication required' });
        }
        await authService.logoutAll(user.id);
        return res.status(204).send();
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async verifyEmailConfirm(req: Request, res: Response, next: NextFunction) {
      try {
        const user = (req as Request & { user?: { id: string } }).user;
        if (!user || !user.id) {
          return res.status(401).json({ error: 'UNAUTHORIZED', message: 'Authentication required' });
        }
        const input = verifyEmailConfirmSchema.parse(req.body);
        const result = await authService.verifyEmailConfirm(user.id, input);
        return res.status(200).json(result);
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async verifyEmailRequest(req: Request, res: Response, next: NextFunction) {
      try {
        const user = (req as Request & { user?: { id: string } }).user;
        if (!user || !user.id) {
          return res.status(401).json({ error: 'UNAUTHORIZED', message: 'Authentication required' });
        }
        verifyEmailRequestSchema.parse(req.body);
        const result = await authService.verifyEmailRequest(user.id);
        return res.status(202).json(result);
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async passwordResetRequest(req: Request, res: Response, next: NextFunction) {
      try {
        const input = passwordResetRequestSchema.parse(req.body);
        const result = await authService.passwordResetRequest(input);
        return res.status(202).json(result);
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async passwordResetVerifyOtp(req: Request, res: Response, next: NextFunction) {
      try {
        const input = passwordResetVerifyOtpSchema.parse(req.body);
        const result = await authService.passwordResetVerifyOtp(input);
        return res.status(200).json(result);
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async passwordResetConfirm(req: Request, res: Response, next: NextFunction) {
      try {
        const input = passwordResetConfirmSchema.parse(req.body);
        await authService.passwordResetConfirm(input);
        return res.status(204).send();
      } catch (err) {
        return handleError(err, res, next);
      }
    },
  };
}

export const defaultAuthController = createAuthController();
