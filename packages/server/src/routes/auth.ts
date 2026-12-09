import { Router, Request } from 'express';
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

  // Approved OTP Issuance Limiters (Fail-Closed)
  // 10 requests per IP per hour, 3 requests per account per hour
  const otpIssuanceIpLimiter = createRateLimitMiddleware({
    keyPrefix: 'auth:otp:issuance:ip',
    limit: 10,
    windowSeconds: 3600,
    failClosed: true,
    limiter: deps?.rateLimiter,
  });

  const otpIssuanceAccountLimiter = createRateLimitMiddleware({
    keyPrefix: 'auth:otp:issuance:account',
    limit: 3,
    windowSeconds: 3600,
    failClosed: true,
    keyGenerator: (req) => {
      const user = (req as Request & { user?: { email?: string; id?: string } }).user;
      const email = user?.email || req.body?.email;
      return typeof email === 'string' && email.trim().length > 0
        ? email.trim().toLowerCase()
        : (user?.id ?? `invalid:${req.ip || 'unknown-ip'}`);
    },
    limiter: deps?.rateLimiter,
  });

  // Approved OTP Verification Limiters (Fail-Closed)
  // 20 attempts per IP per 15 min, 5 attempts per account per 10 min
  const otpVerifyIpLimiter = createRateLimitMiddleware({
    keyPrefix: 'auth:otp:verify:ip',
    limit: 20,
    windowSeconds: 900,
    failClosed: true,
    limiter: deps?.rateLimiter,
  });

  const otpVerifyAccountLimiter = createRateLimitMiddleware({
    keyPrefix: 'auth:otp:verify:account',
    limit: 5,
    windowSeconds: 600,
    failClosed: true,
    keyGenerator: (req) => {
      const user = (req as Request & { user?: { email?: string; id?: string } }).user;
      const email = user?.email || req.body?.email;
      return typeof email === 'string' && email.trim().length > 0
        ? email.trim().toLowerCase()
        : (user?.id ?? `invalid:${req.ip || 'unknown-ip'}`);
    },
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

  // 3. Email Verification (Authenticated)
  router.post(
    '/verify-email/confirm',
    authenticate,
    otpVerifyIpLimiter,
    otpVerifyAccountLimiter,
    controller.verifyEmailConfirm
  );
  router.post(
    '/verify-email/request',
    authenticate,
    otpIssuanceIpLimiter,
    otpIssuanceAccountLimiter,
    controller.verifyEmailRequest
  );

  // 4. Password Reset (Unauthenticated with Anti-Enumeration)
  router.post(
    '/password-reset/request',
    otpIssuanceIpLimiter,
    otpIssuanceAccountLimiter,
    controller.passwordResetRequest
  );
  router.post(
    '/password-reset/verify-otp',
    otpVerifyIpLimiter,
    otpVerifyAccountLimiter,
    controller.passwordResetVerifyOtp
  );
  router.post(
    '/password-reset/confirm',
    passwordResetConfirmLimiter,
    controller.passwordResetConfirm
  );

  return router;
}

export const authRouter = createAuthRouter();
