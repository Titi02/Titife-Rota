import express, { Express } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { createCompressionMiddleware } from './middleware/compression.middleware.js';
import { healthRouter } from './routes/health.js';
import { readyRouter } from './routes/ready.js';
import { authRouter as defaultAuthRouter } from './routes/auth.js';
import { defaultMeRouter } from './routes/me.js';
import { defaultTeamsRouter } from './routes/teams.js';
import { defaultInvitesRouter } from './routes/invites.js';
import { defaultShiftsRouter } from './routes/shifts.js';
import { defaultSwapsRouter } from './routes/swaps.js';
import { defaultActivityRouter } from './routes/activity.js';
import { defaultLinksRouter, createLinksRouter } from './routes/links.js';
import { defaultPlansRouter } from './routes/plans.js';
import { defaultBillingRouter } from './routes/billing.js';
import { defaultWebhooksRouter } from './routes/webhooks.js';

export interface CreateAppOptions {
  authRouter?: express.Router;
  meRouter?: express.Router;
  teamsRouter?: express.Router;
  invitesRouter?: express.Router;
  shiftsRouter?: express.Router;
  swapsRouter?: express.Router;
  activityRouter?: express.Router;
  linksRouter?: express.Router;
  plansRouter?: express.Router;
  billingRouter?: express.Router;
  webhooksRouter?: express.Router;
  trustProxy?: boolean | number | string;
  nodeEnv?: string;
}

export function createApp(options?: CreateAppOptions): Express {
  const app = express();

  app.use(helmet());
  app.use(cors());
  app.use(createCompressionMiddleware({ thresholdBytes: 1024 }));

  // Configure proxy trust before request evaluation
  const trustProxySetting = options?.trustProxy ?? (process.env.TRUST_PROXY || 'false');
  if (trustProxySetting !== 'false' && trustProxySetting !== false) {
    const val =
      trustProxySetting === 'true' || trustProxySetting === true
        ? true
        : isNaN(Number(trustProxySetting))
        ? trustProxySetting
        : Number(trustProxySetting);
    app.set('trust proxy', val);
  }

  // Mount health check endpoints before HTTPS guard (internal orchestrator probes over HTTP)
  app.use('/healthz', healthRouter);
  app.use('/readyz', readyRouter);

  // Production HTTPS enforcement
  const currentEnv = options?.nodeEnv ?? process.env.NODE_ENV;
  if (currentEnv === 'production') {
    app.use((req, res, next) => {
      if (!req.secure) {
        return res.status(403).json({
          error: 'HTTPS_REQUIRED',
          message: 'HTTPS is required in production mode.',
        });
      }
      next();
    });
  }

  // Webhooks router mounted before standard express.json()
  // to allow dedicated raw body parsing without affecting other routes
  app.use('/v1/webhooks', options?.webhooksRouter ?? defaultWebhooksRouter);

  app.use(express.json());
  app.use('/i', options?.linksRouter ?? createLinksRouter({ nodeEnv: currentEnv }));
  app.use('/v1/auth', options?.authRouter ?? defaultAuthRouter);
  app.use('/v1/me', options?.meRouter ?? defaultMeRouter);
  app.use('/v1/invites', options?.invitesRouter ?? defaultInvitesRouter);
  app.use('/v1/teams', options?.teamsRouter ?? defaultTeamsRouter);
  app.use('/v1/teams', options?.shiftsRouter ?? defaultShiftsRouter);
  app.use('/v1/teams', options?.swapsRouter ?? defaultSwapsRouter);
  app.use('/v1/teams', options?.activityRouter ?? defaultActivityRouter);
  app.use('/v1/plans', options?.plansRouter ?? defaultPlansRouter);
  app.use('/v1/teams', options?.billingRouter ?? defaultBillingRouter);

  // Global fallback JSON error handler
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('[UNHANDLED_SERVER_ERROR]', err);
    res.status(500).json({
      error: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected internal error occurred',
    });
  });

  return app;
}
