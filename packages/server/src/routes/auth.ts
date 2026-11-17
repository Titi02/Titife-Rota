import { Router } from 'express';
import { createAuthController } from '../modules/auth/auth.controller.js';
import { createAuthMiddleware, defaultAuthMiddleware } from '../middleware/auth.middleware.js';
import { createRateLimitMiddleware, RateLimiter } from '../middleware/rateLimit.middleware.js';

export interface AuthRouterDependencies {
  authController?: ReturnType<typeof createAuthController>;
  authMiddleware?: ReturnType<typeof createAuthMiddleware>;
  rateLimiter?: RateLimiter;
}

export function createAuthRouter(deps?: AuthRouterDependencies): Router {
  const router = Router();
  const controller = deps?.authController ?? createAuthController();
  const authenticate = deps?.authMiddleware ?? defaultAuthMiddleware;

  // Rate Limiter instances
  const registerLimiter = createRateLimitMiddleware({
    keyPrefix: 'auth:register',
    limit: 15, // 15 registrations per hour per IP
    windowSeconds: 3600,
    failClosed: false,
    limiter: deps?.rateLimiter,
  });

  const accountRegisterLimiter = createRateLimitMiddleware({
    keyPrefix: 'auth:register:account',
    limit: 3, // 3 registrations per hour per account
    windowSeconds: 3600,
    failClosed: false,
    keyGenerator: (req) => {
      const email = req.body?.email;
      return typeof email === 'string' && email.trim().length > 0
        ? email.trim().toLowerCase()
        : `invalid:${req.ip || 'unknown-ip'}`;
    },
    limiter: deps?.rateLimiter,
  });

  const loginLimiter = createRateLimitMiddleware({
    keyPrefix: 'auth:login',
    limit: 200, // 200 login requests per 15 min per IP
    windowSeconds: 900,
    failClosed: false,
    limiter: deps?.rateLimiter,
  });

  const accountLoginLimiter = createRateLimitMiddleware({
    keyPrefix: 'auth:login:account',
    limit: 10, // 10 login attempts per 15 min per account
    windowSeconds: 900,
    failClosed: false,
    keyGenerator: (req) => {
      const email = req.body?.email;
      return typeof email === 'string' && email.trim().length > 0
        ? email.trim().toLowerCase()
        : `invalid:${req.ip || 'unknown-ip'}`;
    },
    limiter: deps?.rateLimiter,
  });

  const refreshLimiter = createRateLimitMiddleware({
    keyPrefix: 'auth:refresh',
    limit: 30,
    windowSeconds: 900,
    failClosed: false,
    limiter: deps?.rateLimiter,
  });

  const verifyConfirmLimiter = createRateLimitMiddleware({
    keyPrefix: 'auth:verify:confirm',
    limit: 10,
    windowSeconds: 3600,
    failClosed: false,
    limiter: deps?.rateLimiter,
  });

  const verifyRequestLimiter = createRateLimitMiddleware({
    keyPrefix: 'auth:verify:request',
    limit: 10,
    windowSeconds: 3600,
    failClosed: false,
    limiter: deps?.rateLimiter,
  });

  const passwordResetRequestLimiter = createRateLimitMiddleware({
    keyPrefix: 'auth:password-reset:request',
    limit: 10,
    windowSeconds: 3600,
    failClosed: false,
    limiter: deps?.rateLimiter,
  });

  // Sensitive route fails closed during rate limiter outage (PRD Section 8.4 & T-RATE-OUTAGE)
  const passwordResetConfirmLimiter = createRateLimitMiddleware({
    keyPrefix: 'auth:password-reset:confirm',
    limit: 10,
    windowSeconds: 3600,
    failClosed: true,
    limiter: deps?.rateLimiter,
  });

  // 1. Registration & Login
  router.post('/register', registerLimiter, accountRegisterLimiter, controller.register);
  router.post('/login', loginLimiter, accountLoginLimiter, controller.login);
  router.post('/google', loginLimiter, controller.googleAuth);
  router.post('/refresh', refreshLimiter, controller.refresh);

  // 2. Logout Workflows
  router.post('/logout', authenticate, controller.logout);
  router.post('/logout-all', authenticate, controller.logoutAll);

  // 3. Email Verification
  router.post('/verify-email/confirm', verifyConfirmLimiter, controller.verifyEmailConfirm);
  router.post('/verify-email/request', verifyRequestLimiter, controller.verifyEmailRequest);

  // 4. Password Reset
  router.post('/password-reset/request', passwordResetRequestLimiter, controller.passwordResetRequest);
  router.post('/password-reset/confirm', passwordResetConfirmLimiter, controller.passwordResetConfirm);

  return router;
}

export const authRouter = createAuthRouter();
