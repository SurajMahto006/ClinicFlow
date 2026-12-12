import cors from 'cors';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import type { Request, RequestHandler, Response } from 'express';
import { CSRF_HEADER_NAME } from '@clinicflow/shared';
import type { AppConfig } from '../config/env.js';
import { buildErrorEnvelope } from '../lib/errors.js';

export function createHelmetMiddleware(): RequestHandler {
  return helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'none'"],
        frameAncestors: ["'none'"],
      },
    },
    crossOriginResourcePolicy: { policy: 'same-origin' },
    referrerPolicy: { policy: 'no-referrer' },
  });
}

export function createCorsMiddleware(allowedOrigins: string[]): RequestHandler {
  const originSet = new Set(allowedOrigins.map((o) => new URL(o).origin));

  return cors({
    origin: (origin, callback) => {
      // Allow non-browser / same-host requests without an Origin header (e.g., health checks)
      if (!origin) {
        callback(null, true);
        return;
      }

      if (originSet.has(origin)) {
        callback(null, true);
        return;
      }

      callback(null, false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id', CSRF_HEADER_NAME],
    exposedHeaders: ['X-Request-Id'],
  });
}

export function createRateLimitMiddleware(
  config: Pick<AppConfig, 'RATE_LIMIT_WINDOW_MS' | 'RATE_LIMIT_MAX'>,
): RequestHandler {
  return rateLimit({
    windowMs: config.RATE_LIMIT_WINDOW_MS,
    limit: config.RATE_LIMIT_MAX,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skip: (req) => req.path === '/health' || req.path === '/ready',
    handler: (req: Request, res: Response) => {
      res.status(429).json(
        buildErrorEnvelope({
          code: 'RATE_LIMIT_EXCEEDED',
          message: 'Too many requests. Please try again later.',
          requestId: req.requestId ?? 'unknown',
        }),
      );
    },
  });
}

export function createAuthRateLimitMiddleware(
  config: Pick<AppConfig, 'AUTH_RATE_LIMIT_WINDOW_MS' | 'AUTH_RATE_LIMIT_MAX'>,
): RequestHandler {
  return rateLimit({
    windowMs: config.AUTH_RATE_LIMIT_WINDOW_MS,
    limit: config.AUTH_RATE_LIMIT_MAX,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req: Request, res: Response) => {
      res.status(429).json(
        buildErrorEnvelope({
          code: 'AUTH_RATE_LIMIT_EXCEEDED',
          message: 'Too many authentication attempts. Please try again later.',
          requestId: req.requestId ?? 'unknown',
        }),
      );
    },
  });
}

export function noStoreApiMiddleware(
  _req: Request,
  res: Response,
  next: () => void,
): void {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  next();
}

export function createAiSummaryRateLimitMiddleware(
  config: Pick<AppConfig, 'AI_RATE_LIMIT_WINDOW_MS' | 'AI_RATE_LIMIT_MAX'>,
): RequestHandler {
  return rateLimit({
    windowMs: config.AI_RATE_LIMIT_WINDOW_MS,
    limit: config.AI_RATE_LIMIT_MAX,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req: Request) =>
      req.auth?.userId ? `user:${req.auth.userId}` : (req.ip ?? 'unknown'),
    handler: (req: Request, res: Response) => {
      res.status(429).json(
        buildErrorEnvelope({
          code: 'AI_RATE_LIMIT_EXCEEDED',
          message: 'Too many AI summary requests. Please try again later.',
          requestId: req.requestId ?? 'unknown',
        }),
      );
    },
  });
}
