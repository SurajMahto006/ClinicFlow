import type { PrismaClient } from '@prisma/client';
import { Router, type Request, type RequestHandler } from 'express';
import type { AppConfig } from '../../config/env.js';
import {
  clearAuthCookies,
  parseCookies,
  REFRESH_COOKIE_NAME,
  setAuthCookies,
  setCsrfCookie,
} from '../../lib/cookies.js';
import { UnauthorizedError } from '../../lib/errors.js';
import { generateCsrfToken } from '../../lib/tokens.js';
import { requireCsrfToken } from '../../middleware/csrf.js';
import {
  changePassword,
  getAuthenticatedUser,
  loginUser,
  logoutSession,
  refreshAuthSession,
  registerPatient,
  type RequestMetadata,
} from '../../modules/auth/auth.service.js';

function extractRequestMeta(req: Request): RequestMetadata {
  return {
    ipAddress: req.ip ?? null,
    userAgent: req.header('user-agent') ?? null,
    requestId: req.requestId ?? null,
  };
}

export interface CreateAuthRouterDeps {
  prisma: PrismaClient;
  config: AppConfig;
  authenticate: RequestHandler;
  authRateLimiter: RequestHandler;
}

export function createAuthRouter(deps: CreateAuthRouterDeps): Router {
  const router = Router();

  router.get('/csrf', (_req, res) => {
    const csrfToken = generateCsrfToken();
    setCsrfCookie(res, deps.config, csrfToken);
    res.status(200).json({ csrfToken });
  });

  router.post('/register', deps.authRateLimiter, async (req, res, next) => {
    try {
      const session = await registerPatient(
        deps.prisma,
        deps.config,
        req.body,
        extractRequestMeta(req),
      );
      setAuthCookies(res, deps.config, session);
      res.status(201).json({ user: session.user });
    } catch (error) {
      next(error);
    }
  });

  router.post('/login', deps.authRateLimiter, async (req, res, next) => {
    try {
      const session = await loginUser(
        deps.prisma,
        deps.config,
        req.body,
        extractRequestMeta(req),
      );
      setAuthCookies(res, deps.config, session);
      res.status(200).json({ user: session.user });
    } catch (error) {
      next(error);
    }
  });

  router.post(
    '/refresh',
    deps.authRateLimiter,
    requireCsrfToken,
    async (req, res, next) => {
      try {
        const cookies = parseCookies(req.headers.cookie);
        const rawRefreshToken = cookies[REFRESH_COOKIE_NAME];
        const session = await refreshAuthSession(
          deps.prisma,
          deps.config,
          rawRefreshToken,
          extractRequestMeta(req),
        );
        setAuthCookies(res, deps.config, session);
        res.status(200).json({ user: session.user });
      } catch (error) {
        clearAuthCookies(res, deps.config);
        next(error);
      }
    },
  );

  router.post(
    '/logout',
    deps.authenticate,
    requireCsrfToken,
    async (req, res, next) => {
      try {
        if (!req.auth) {
          throw new UnauthorizedError('Authentication required.');
        }
        await logoutSession(deps.prisma, req.auth, extractRequestMeta(req));
        clearAuthCookies(res, deps.config);
        res.status(200).json({ status: 'logged_out' });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/change-password',
    deps.authenticate,
    requireCsrfToken,
    async (req, res, next) => {
      try {
        if (!req.auth) {
          throw new UnauthorizedError('Authentication required.');
        }
        await changePassword(deps.prisma, req.auth, req.body, extractRequestMeta(req));
        clearAuthCookies(res, deps.config);
        res.status(200).json({ status: 'password_changed' });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get('/me', deps.authenticate, async (req, res, next) => {
    try {
      if (!req.auth) {
        throw new UnauthorizedError('Authentication required.');
      }
      const user = await getAuthenticatedUser(deps.prisma, req.auth.userId);
      res.status(200).json({ user });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
