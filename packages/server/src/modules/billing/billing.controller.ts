import { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import { BillingError } from './billing.errors.js';
import { BillingService } from './billing.service.js';
import {
  quoteRequestSchema,
  checkoutRequestSchema,
  changeSubscriptionRequestSchema,
  ledgerQuerySchema,
} from './billing.schemas.js';
import {
  IdempotencyError,
  validateIdempotencyKeyHeader,
  runIdempotentInTx,
  runIdempotentWithExternalCall,
} from '../../lib/idempotency.js';

export function createBillingController(billingService: BillingService = new BillingService()) {
  function handleError(err: unknown, res: Response, next: NextFunction) {
    if (err instanceof BillingError) {
      return res.status(err.status).json({
        error: err.code,
        message: err.message,
        details: err.details,
      });
    }
    if (err instanceof IdempotencyError) {
      return res.status(err.status).json({
        error: err.code,
        message: err.message,
      });
    }
    if (err instanceof ZodError) {
      const firstIssue = err.issues[0];
      return res.status(400).json({
        error: 'VALIDATION_ERROR',
        message: firstIssue?.message || 'Invalid request parameters',
        details: err.issues,
      });
    }
    return next(err);
  }

  return {
    async getPlans(_req: Request, res: Response) {
      const plans = billingService.getPlans();
      return res.status(200).json({ plans });
    },

    async getSubscription(req: Request, res: Response, next: NextFunction) {
      try {
        res.setHeader('Cache-Control', 'no-store');
        const teamId = req.params.teamId;
        const result = await billingService.getSubscription(req.shardClient, teamId);
        return res.status(200).json(result);
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async createQuote(req: Request, res: Response, next: NextFunction) {
      try {
        const teamId = req.params.teamId;
        const userId = req.user!.id;
        const parsedBody = quoteRequestSchema.parse(req.body);

        const quote = await billingService.createQuote(req.shardClient, teamId, userId, parsedBody);
        return res.status(200).json(quote);
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async initiateCheckout(req: Request, res: Response, next: NextFunction) {
      try {
        const key = validateIdempotencyKeyHeader(req.headers['idempotency-key']);
        const teamId = req.params.teamId;
        const userId = req.user!.id;
        const parsedBody = checkoutRequestSchema.parse(req.body);

        const result = await runIdempotentWithExternalCall({
          shardClient: req.shardClient as any,
          teamId,
          userId,
          key,
          method: req.method,
          path: req.originalUrl || req.path,
          body: parsedBody,
          ttlMs: 7 * 24 * 60 * 60 * 1000, // 7 days retention for payment-linked records (PRD Section 11.4)
          reserveInTx: async (tx: any) => {
            return await billingService.reserveCheckout(
              tx,
              teamId,
              userId,
              parsedBody,
              key,
              {
                email: req.user!.email,
                displayName: req.user!.displayName,
              }
            );
          },
          callExternal: async (reservation) => {
            return await billingService.executeCheckoutExternal(reservation, req.shardClient);
          },
          finalizeFailureInTx: async (tx, reservation, error) => {
            await billingService.finalizeCheckoutFailure(tx, reservation, error);
          },
        });

        return res.status(result.status).json(result.body);
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async changeSubscription(req: Request, res: Response, next: NextFunction) {
      try {
        const key = validateIdempotencyKeyHeader(req.headers['idempotency-key']);
        const teamId = req.params.teamId;
        const userId = req.user!.id;
        const parsedBody = changeSubscriptionRequestSchema.parse(req.body);

        const result = await runIdempotentWithExternalCall({
          shardClient: req.shardClient as any,
          teamId,
          userId,
          key,
          method: req.method,
          path: req.originalUrl || req.path,
          body: parsedBody,
          ttlMs: 7 * 24 * 60 * 60 * 1000, // 7 days retention for payment-linked records (PRD Section 11.4)
          reserveInTx: async (tx: any) => {
            return await billingService.reserveSubscriptionChange(
              tx,
              teamId,
              userId,
              parsedBody.quoteId,
              key,
              {
                email: req.user!.email,
                displayName: req.user!.displayName,
              }
            );
          },
          callExternal: async (reservation) => {
            return await billingService.executeSubscriptionChangeExternal(reservation, req.shardClient);
          },
          finalizeFailureInTx: async (tx, reservation, error) => {
            await billingService.finalizeSubscriptionChangeFailure(tx, reservation, error);
          },
        });

        return res.status(result.status).json(result.body);
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async cancelSubscription(req: Request, res: Response, next: NextFunction) {
      try {
        const teamId = req.params.teamId;
        const result = await billingService.cancelSubscription(req.shardClient, teamId);
        return res.status(200).json(result);
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async cancelDowngrade(req: Request, res: Response, next: NextFunction) {
      try {
        const teamId = req.params.teamId;
        const result = await billingService.cancelScheduledDowngrade(req.shardClient, teamId);
        return res.status(200).json(result);
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async retryPayment(req: Request, res: Response, next: NextFunction) {
      try {
        const key = validateIdempotencyKeyHeader(req.headers['idempotency-key']);
        const teamId = req.params.teamId;
        const userId = req.user!.id;

        const result = await runIdempotentWithExternalCall({
          shardClient: req.shardClient as any,
          teamId,
          userId,
          key,
          method: req.method,
          path: req.originalUrl || req.path,
          body: req.body || {},
          ttlMs: 7 * 24 * 60 * 60 * 1000, // 7 days retention for payment-linked records (PRD Section 11.4)
          reserveInTx: async (tx: any) => {
            const reservation = await billingService.reserveRetryPayment(
              tx,
              teamId,
              key,
              {
                email: req.user!.email,
                displayName: req.user!.displayName,
              }
            );
            return { immediate: false, reservation };
          },
          callExternal: async (reservation) => {
            return await billingService.executeRetryPaymentExternal(reservation, req.shardClient);
          },
          finalizeFailureInTx: async (tx, reservation, error) => {
            await billingService.finalizeRetryPaymentFailure(tx, reservation, error);
          },
        });

        return res.status(result.status).json(result.body);
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async getPaymentStatus(req: Request, res: Response, next: NextFunction) {
      try {
        res.setHeader('Cache-Control', 'no-store');
        const teamId = req.params.teamId;
        const paymentAttemptId = req.params.paymentAttemptId;
        const result = await billingService.getPaymentStatus(req.shardClient, teamId, paymentAttemptId);
        return res.status(200).json(result);
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async getPendingCheckout(req: Request, res: Response, next: NextFunction) {
      try {
        res.setHeader('Cache-Control', 'no-store');
        const teamId = req.params.teamId;
        const result = await billingService.getPendingCheckout(req.shardClient, teamId);
        return res.status(200).json(result);
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async resumeCheckout(req: Request, res: Response, next: NextFunction) {
      try {
        res.setHeader('Cache-Control', 'no-store');
        const teamId = req.params.teamId;
        const result = await billingService.resumeCheckout(req.shardClient, teamId);
        return res.status(200).json(result);
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async verifyPayment(req: Request, res: Response, next: NextFunction) {
      try {
        res.setHeader('Cache-Control', 'no-store');
        const teamId = req.params.teamId;
        const paymentAttemptId = req.params.paymentAttemptId;
        const result = await billingService.verifyPayment(req.shardClient, teamId, paymentAttemptId);
        return res.status(200).json(result);
      } catch (err) {
        return handleError(err, res, next);
      }
    },

    async getLedgerHistory(req: Request, res: Response, next: NextFunction) {
      try {
        res.setHeader('Cache-Control', 'no-store');
        const teamId = req.params.teamId;
        const query = ledgerQuerySchema.parse(req.query);
        const result = await billingService.getLedgerHistory(req.shardClient, teamId, query);
        return res.status(200).json(result);
      } catch (err) {
        return handleError(err, res, next);
      }
    },
  };
}

