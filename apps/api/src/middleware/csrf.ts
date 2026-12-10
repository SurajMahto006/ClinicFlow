import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { CSRF_COOKIE_NAME, CSRF_HEADER_NAME } from '@clinicflow/shared';
import type { AppConfig } from '../config/env.js';
import { parseCookies } from '../lib/cookies.js';
import { ForbiddenError } from '../lib/errors.js';
import { constantTimeEqual } from '../lib/tokens.js';

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function extractOrigin(urlValue: string): string | null {
  try {
    return new URL(urlValue).origin;
  } catch {
    return null;
  }
}

/**
 * Validates Origin / Referer headers when present on unsafe requests against
 * the configured CORS_ORIGIN allowlist.
 */
export function createStrictOriginMiddleware(
  config: Pick<AppConfig, 'CORS_ORIGIN'>,
): RequestHandler {
  const allowedOrigins = new Set(config.CORS_ORIGIN.map((o) => new URL(o).origin));

  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!UNSAFE_METHODS.has(req.method.toUpperCase())) {
      next();
      return;
    }

    const originHeader = req.header('origin');
    if (originHeader !== undefined) {
      const normalized = extractOrigin(originHeader);
      if (!normalized || !allowedOrigins.has(normalized)) {
        next(new ForbiddenError('Request origin is not permitted.'));
        return;
      }
      next();
      return;
    }

    const refererHeader = req.header('referer');
    if (refererHeader !== undefined) {
      const normalized = extractOrigin(refererHeader);
      if (!normalized || !allowedOrigins.has(normalized)) {
        next(new ForbiddenError('Request referer origin is not permitted.'));
        return;
      }
    }

    next();
  };
}

/**
 * Double-submit CSRF verification for state-changing cookie-authenticated routes.
 */
export function requireCsrfToken(
  req: Request,
  _res: Response,
  next: NextFunction,
): void {
  if (!UNSAFE_METHODS.has(req.method.toUpperCase())) {
    next();
    return;
  }

  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[CSRF_COOKIE_NAME];
  const headerToken = req.header(CSRF_HEADER_NAME);

  if (!cookieToken || !headerToken || !constantTimeEqual(cookieToken, headerToken)) {
    next(new ForbiddenError('Missing or invalid CSRF token.'));
    return;
  }

  next();
}
