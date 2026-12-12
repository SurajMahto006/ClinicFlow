import type { PrismaClient } from '@prisma/client';
import express, { type Express, type RequestHandler } from 'express';
import type { Logger } from 'pino';
import type { AppConfig } from './config/env.js';
import { errorHandler } from './lib/errors.js';
import { createStrictOriginMiddleware } from './middleware/csrf.js';
import { notFoundMiddleware } from './middleware/notFound.js';
import { requestIdMiddleware } from './middleware/requestId.js';
import { createRequestLogger } from './middleware/requestLogger.js';
import {
  createCorsMiddleware,
  createHelmetMiddleware,
  createRateLimitMiddleware,
  noStoreApiMiddleware,
} from './middleware/security.js';
import { createHealthRouter, type ReadinessProbe } from './routes/health.js';
import { createV1Router } from './routes/v1/index.js';
import type { ConsultationSummarizer } from './modules/ai-summary/aiSummary.service.js';
import type { OccupiedIntervalLookup } from './modules/scheduling/availability.service.js';

export interface CreateAppDependencies {
  config: AppConfig;
  logger: Logger;
  prisma: PrismaClient;
  checkDatabaseReadiness: ReadinessProbe;
  authRateLimiter?: RequestHandler;
  aiRateLimiter?: RequestHandler;
  summarizer?: ConsultationSummarizer;
  occupiedIntervalLookup?: OccupiedIntervalLookup;
  nowProvider?: () => Date;
}

export function createApp(deps: CreateAppDependencies): Express {
  const app = express();

  app.disable('x-powered-by');
  if (deps.config.TRUST_PROXY) {
    app.set('trust proxy', 1);
  }

  app.use(requestIdMiddleware);
  app.use(createRequestLogger(deps.logger));
  app.use(createHelmetMiddleware());
  app.use(createCorsMiddleware(deps.config.CORS_ORIGIN));
  app.use(createStrictOriginMiddleware(deps.config));
  app.use(createRateLimitMiddleware(deps.config));
  app.use(express.json({ limit: '64kb' }));

  app.use(createHealthRouter(deps.checkDatabaseReadiness));
  app.use('/api/v1', noStoreApiMiddleware);
  app.use(
    '/api/v1',
    createV1Router({
      prisma: deps.prisma,
      config: deps.config,
      authRateLimiter: deps.authRateLimiter,
      aiRateLimiter: deps.aiRateLimiter,
      summarizer: deps.summarizer,
      occupiedIntervalLookup: deps.occupiedIntervalLookup,
      nowProvider: deps.nowProvider,
    }),
  );

  app.use(notFoundMiddleware);
  app.use(errorHandler);

  return app;
}
