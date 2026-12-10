import { randomUUID } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import { USER_ROLES, type UserRole } from '@clinicflow/shared';
import type { AppConfig } from '../config/env.js';
import { UnauthorizedError } from './errors.js';

export interface AccessTokenPayload {
  userId: string;
  role: UserRole;
  sessionFamilyId: string;
  jti: string;
}

const VALID_ROLES = new Set<string>(USER_ROLES);

function getSecretKey(secret: string): Uint8Array {
  return new TextEncoder().encode(secret);
}

export async function signAccessToken(
  payload: Omit<AccessTokenPayload, 'jti'>,
  config: Pick<
    AppConfig,
    'JWT_SIGNING_SECRET' | 'JWT_ISSUER' | 'JWT_AUDIENCE' | 'JWT_ACCESS_TTL_SECONDS'
  >,
): Promise<string> {
  const jti = randomUUID();
  return new SignJWT({
    role: payload.role,
    sid: payload.sessionFamilyId,
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(payload.userId)
    .setIssuer(config.JWT_ISSUER)
    .setAudience(config.JWT_AUDIENCE)
    .setJti(jti)
    .setIssuedAt()
    .setExpirationTime(`${config.JWT_ACCESS_TTL_SECONDS}s`)
    .sign(getSecretKey(config.JWT_SIGNING_SECRET));
}

export async function verifyAccessToken(
  token: string,
  config: Pick<AppConfig, 'JWT_SIGNING_SECRET' | 'JWT_ISSUER' | 'JWT_AUDIENCE'>,
): Promise<AccessTokenPayload> {
  try {
    const { payload } = await jwtVerify(
      token,
      getSecretKey(config.JWT_SIGNING_SECRET),
      {
        algorithms: ['HS256'],
        issuer: config.JWT_ISSUER,
        audience: config.JWT_AUDIENCE,
      },
    );

    const userId = payload.sub;
    const role = payload.role;
    const sessionFamilyId = payload.sid;
    const jti = payload.jti;

    if (
      typeof userId !== 'string' ||
      userId.length === 0 ||
      typeof role !== 'string' ||
      !VALID_ROLES.has(role) ||
      typeof sessionFamilyId !== 'string' ||
      sessionFamilyId.length === 0 ||
      typeof jti !== 'string' ||
      jti.length === 0
    ) {
      throw new UnauthorizedError('Invalid authentication token.');
    }

    return {
      userId,
      role: role as UserRole,
      sessionFamilyId,
      jti,
    };
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      throw error;
    }
    throw new UnauthorizedError('Authentication token is invalid or expired.');
  }
}
