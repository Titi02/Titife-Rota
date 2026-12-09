import http from 'node:http';
import path from 'node:path';
import { createApp } from './app.js';
import { loadEnv, resolveAndLoadEnv, Env } from './config/env.js';
import { getLifecycleManager, LifecycleManager } from './infra/lifecycle.js';
import { configureArgon2MaxConcurrency } from './modules/auth/password.service.js';
import { startWorker, WorkerRuntime, WorkerRunnerOptions } from './worker.js';

export interface StartServerOptions {
  lifecycle?: LifecycleManager;
  startWorkerFn?: (opts?: WorkerRunnerOptions) => Promise<WorkerRuntime>;
  attachSignals?: boolean;
  envOverride?: Env;
}

export interface RunningServerHandle {
  server: http.Server;
  embeddedWorkerPromise: Promise<WorkerRuntime | null>;
  lifecycle: LifecycleManager;
}

export function isDirectServerEntrypoint(argv1: string | undefined = process.argv[1]): boolean {
  if (!argv1 || typeof argv1 !== 'string') {
    return false;
  }
  const base = path.basename(argv1);
  return /^server\.(ts|js|cjs|mjs)$/i.test(base);
}

/**
 * Starts the embedded background worker inside the API process when
 * `WORKER_EMBEDDED_MODE=true` (zero-cost single-instance cloud hosting).
 * Guarantees duplicate-worker prevention and registers graceful shutdown drain
 * with LifecycleManager so HTTP drains before worker + shared DB/Redis pools close.
 */
export async function initializeEmbeddedWorker(
  env: Env,
  lifecycle: LifecycleManager,
  startWorkerFn: (opts?: WorkerRunnerOptions) => Promise<WorkerRuntime> = startWorker
): Promise<WorkerRuntime | null> {
  if (!env.WORKER_EMBEDDED_MODE) {
    return null;
  }

  if (!env.REDIS_URL || env.REDIS_URL.trim() === '') {
    console.warn(
      '[SERVER] WORKER_EMBEDDED_MODE=true but REDIS_URL is not configured; embedded background worker disabled.'
    );
    return null;
  }

  try {
    const runtime = await startWorkerFn({
      singleton: true,
      manageSharedConnections: false,
    });
    lifecycle.registerShutdownHook('embedded-worker', async () => {
      await runtime.stop('EMBEDDED_SHUTDOWN');
    });
    console.log(
      `[INFO] Embedded background worker started in-process (compactRetention=${Boolean(env.BULLMQ_COMPACT_RETENTION)}, argon2MaxConcurrency=${env.ARGON2_MAX_CONCURRENCY}, dbPoolSize=${env.DATABASE_POOL_SIZE}).`
    );
    return runtime;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[SERVER] Failed to start embedded background worker: ${msg}`);
    return null;
  }
}

export function startServer(options?: StartServerOptions): RunningServerHandle {
  if (!options?.envOverride) {
    resolveAndLoadEnv();
  }
  let env: Env;
  try {
    env = options?.envOverride ?? loadEnv();
  } catch (err) {
    console.error(`[FATAL] Configuration error: ${(err as Error).message}`);
    process.exit(1);
  }

  // Apply configured Argon2id RAM concurrency bound after env load
  configureArgon2MaxConcurrency(env.ARGON2_MAX_CONCURRENCY);

  const app = createApp();

  const server = app.listen(env.PORT, () => {
    console.log(`[INFO] Rota server listening on port ${env.PORT} in ${env.NODE_ENV} mode.`);
  });

  // Attach lifecycle manager for graceful drain on SIGTERM / SIGINT (PRD NFR-032)
  const lifecycle = options?.lifecycle ?? getLifecycleManager();
  lifecycle.registerHttpServer(server);
  if (options?.attachSignals !== false) {
    lifecycle.attachSignalHandlers();
  }

  // Start embedded background worker in-process when WORKER_EMBEDDED_MODE=true
  const embeddedWorkerPromise = initializeEmbeddedWorker(
    env,
    lifecycle,
    options?.startWorkerFn ?? startWorker
  );

  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`[FATAL] Port ${env.PORT} is already in use. Exiting immediately without fallback.`);
      process.exit(1);
    }
    console.error(`[FATAL] Server error: ${err.message}`);
    process.exit(1);
  });

  return { server, embeddedWorkerPromise, lifecycle };
}

// Only start the server when run directly
if (process.env.NODE_ENV !== 'test' && isDirectServerEntrypoint()) {
  startServer();
}
