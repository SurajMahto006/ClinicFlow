import type { PrismaClient } from '@prisma/client';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { UserRole } from '@clinicflow/shared';
import type { AppConfig } from '../config/env.js';
import { ACCESS_COOKIE_NAME, parseCookies } from '../lib/cookies.js';
import { ForbiddenError, UnauthorizedError } from '../lib/errors.js';
import { verifyAccessToken } from '../lib/jwt.js';

export function createAuthenticateMiddleware(
  prisma: PrismaClient,
  config: Pick<AppConfig, 'JWT_SIGNING_SECRET' | 'JWT_ISSUER' | 'JWT_AUDIENCE'>,
): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const cookies = parseCookies(req.headers.cookie);
      const token = cookies[ACCESS_COOKIE_NAME];
      if (!token) {
        throw new UnauthorizedError('Authentication required.');
      }

      const claims = await verifyAccessToken(token, config);

      const user = await prisma.user.findUnique({
        where: { id: claims.userId },
        select: {
          id: true,
          role: true,
          isActive: true,
          patientProfile: { select: { id: true } },
          doctorProfile: { select: { id: true } },
        },
      });

      if (!user || !user.isActive || user.role !== claims.role) {
        throw new UnauthorizedError('Session is invalid or account is deactivated.');
      }

      // Confirm session family has not been revoked (logout, password change, or token reuse)
      const activeSession = await prisma.refreshSession.findFirst({
        where: {
          familyId: claims.sessionFamilyId,
          userId: user.id,
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
        select: { id: true },
      });

      if (!activeSession) {
        throw new UnauthorizedError('Session has been revoked or expired.');
      }

      req.auth = {
        userId: user.id,
        role: user.role,
        sessionFamilyId: claims.sessionFamilyId,
        patientProfileId: user.patientProfile?.id ?? null,
        doctorProfileId: user.doctorProfile?.id ?? null,
      };

      next();
    } catch (error) {
      next(error);
    }
  };
}

export function requireRole(...allowedRoles: UserRole[]): RequestHandler {
  const roleSet = new Set<UserRole>(allowedRoles);

  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth) {
      next(new UnauthorizedError('Authentication required.'));
      return;
    }

    if (!roleSet.has(req.auth.role)) {
      next(new ForbiddenError('Insufficient permissions for this resource.'));
      return;
    }

    next();
  };
}
