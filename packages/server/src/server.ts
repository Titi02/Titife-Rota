import { createApp } from './app.js';
import { loadEnv, resolveAndLoadEnv } from './config/env.js';
import { getLifecycleManager } from './infra/lifecycle.js';

export function startServer(): void {
  resolveAndLoadEnv();
  let env;
  try {
    env = loadEnv();
  } catch (err) {
    console.error(`[FATAL] Configuration error: ${(err as Error).message}`);
    process.exit(1);
  }

  const app = createApp();

  const server = app.listen(env.PORT, () => {
    console.log(`[INFO] Rota server listening on port ${env.PORT} in ${env.NODE_ENV} mode.`);
  });

  // Attach lifecycle manager for graceful drain on SIGTERM / SIGINT (PRD NFR-032)
  const lifecycle = getLifecycleManager();
  lifecycle.registerHttpServer(server);
  lifecycle.attachSignalHandlers();

  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`[FATAL] Port ${env.PORT} is already in use. Exiting immediately without fallback.`);
      process.exit(1);
    }
    console.error(`[FATAL] Server error: ${err.message}`);
    process.exit(1);
  });
}

// Only start the server when run directly
if (process.env.NODE_ENV !== 'test') {
  startServer();
}
