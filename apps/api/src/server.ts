import { loadConfig } from './config/env.js';
import { createLogger } from './lib/logger.js';
import {
  checkDatabaseConnection,
  createPrismaClient,
  disconnectDatabase,
} from './db/prisma.js';
import { createApp } from './app.js';

async function startServer(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger(config);
  const prisma = createPrismaClient(config.DATABASE_URL);

  const app = createApp({
    config,
    logger,
    prisma,
    checkDatabaseReadiness: () => checkDatabaseConnection(prisma),
  });

  const server = app.listen(config.PORT, () => {
    logger.info({ port: config.PORT, env: config.NODE_ENV }, 'ClinicFlow API listening');
  });

  // Render reverse proxy uses 60s idle timeouts; keep Node timeouts slightly higher to prevent 502 races.
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;

  let shuttingDown = false;

  const shutdown = (signal: string, exitCode = 0): void => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;

    logger.info({ signal }, 'Shutdown signal received, closing server');

    const forceExitTimer = setTimeout(() => {
      logger.error('Graceful shutdown timed out, forcing exit');
      process.exit(1);
    }, 10_000);
    forceExitTimer.unref();

    server.close(async (closeErr) => {
      if (closeErr) {
        logger.error({ err: closeErr }, 'Error closing HTTP server');
      }
      try {
        await disconnectDatabase(prisma);
        logger.info('Database disconnected cleanly');
        process.exit(closeErr ? 1 : exitCode);
      } catch (dbErr) {
        logger.error({ err: dbErr }, 'Error disconnecting database');
        process.exit(1);
      }
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('unhandledRejection', (reason) => {
    logger.error({ err: reason }, 'Unhandled promise rejection');
    shutdown('unhandledRejection', 1);
  });
  process.on('uncaughtException', (err) => {
    logger.fatal({ err }, 'Uncaught exception');
    shutdown('uncaughtException', 1);
  });
}

startServer().catch((err: unknown) => {
  console.error('Failed to start ClinicFlow API:', err);
  process.exit(1);
});
