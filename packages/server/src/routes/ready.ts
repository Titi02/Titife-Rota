import { Router, Request, Response } from 'express';
import { loadEnv } from '../config/env.js';
import {
  getDirectoryClient,
  getShard0Client,
  getShard1Client,
  probeDatabaseWithDeadline,
  ProbeStatus,
} from '../db/client.js';
import { probeRedisWithDeadline } from '../infra/redis/redis.client.js';

export interface ReadyRouteOptions {
  directoryProbe?: () => Promise<ProbeStatus>;
  shard0Probe?: () => Promise<ProbeStatus>;
  shard1Probe?: () => Promise<ProbeStatus>;
  redisProbe?: () => Promise<ProbeStatus>;
}

export function createReadyRouter(options?: ReadyRouteOptions): Router {
  const router = Router();

  router.get('/', async (_req: Request, res: Response) => {
    const env = loadEnv();

    const [directoryStatus, shard0Status, shard1Status, redisStatus] = await Promise.all([
      options?.directoryProbe
        ? options.directoryProbe()
        : probeDatabaseWithDeadline('directory', getDirectoryClient(), env.DIRECTORY_DATABASE_URL),
      options?.shard0Probe
        ? options.shard0Probe()
        : probeDatabaseWithDeadline('shard0', getShard0Client(), env.SHARD_0_DATABASE_URL),
      options?.shard1Probe
        ? options.shard1Probe()
        : probeDatabaseWithDeadline('shard1', getShard1Client(), env.SHARD_1_DATABASE_URL),
      options?.redisProbe
        ? options.redisProbe()
        : probeRedisWithDeadline(),
    ]);

    const databases = {
      directory: directoryStatus,
      shard0: shard0Status,
      shard1: shard1Status,
    };

    let isReady =
      directoryStatus === 'connected' &&
      shard0Status === 'connected' &&
      shard1Status === 'connected';

    const responseBody: Record<string, any> = {
      status: isReady ? 'ready' : 'not_ready',
      databases,
    };

    // Include Redis in health response if probed or configured (PRD NFR-031)
    if (options?.redisProbe || redisStatus !== 'unconfigured') {
      responseBody.redis = redisStatus;
      if (redisStatus !== 'connected') {
        isReady = false;
        responseBody.status = 'not_ready';
      }
    }

    if (isReady) {
      res.status(200).json(responseBody);
    } else {
      res.status(503).json(responseBody);
    }
  });

  return router;
}

export const readyRouter = createReadyRouter();
