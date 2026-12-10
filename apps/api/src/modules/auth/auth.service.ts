import { randomUUID } from 'node:crypto';
import { Prisma, type PrismaClient } from '@prisma/client';
import {
  changePasswordSchema,
  loginSchema,
  registerPatientSchema,
  type AuthenticatedUserDto,
  type ChangePasswordInput,
  type LoginInput,
  type RegisterPatientInput,
  type UserRole,
} from '@clinicflow/shared';
import type { AppConfig } from '../../config/env.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  UnauthorizedError,
} from '../../lib/errors.js';
import { signAccessToken } from '../../lib/jwt.js';
import { hashPassword, verifyDummyPassword, verifyPassword } from '../../lib/password.js';
import {
  generateCsrfToken,
  generateOpaqueToken,
  hashOpaqueToken,
} from '../../lib/tokens.js';
import type { AuthenticatedContext } from '../../types/express.js';
import { recordAuditEvent } from '../audit/audit.service.js';

export interface RequestMetadata {
  ipAddress?: string | null;
  userAgent?: string | null;
  requestId?: string | null;
}

export interface AuthSessionResult {
  user: AuthenticatedUserDto;
  accessToken: string;
  refreshToken: string;
  csrfToken: string;
}

type UserWithProfiles = Prisma.UserGetPayload<{
  include: { patientProfile: true; doctorProfile: true };
}>;

function toAuthenticatedUserDto(user: UserWithProfiles): AuthenticatedUserDto {
  return {
    id: user.id,
    email: user.email,
    role: user.role,
    isActive: user.isActive,
    emailVerifiedAt: user.emailVerifiedAt ? user.emailVerifiedAt.toISOString() : null,
    patientProfile: user.patientProfile
      ? {
          id: user.patientProfile.id,
          fullName: user.patientProfile.fullName,
          phone: user.patientProfile.phone,
        }
      : null,
    doctorProfile: user.doctorProfile
      ? {
          id: user.doctorProfile.id,
          fullName: user.doctorProfile.fullName,
          specialization: user.doctorProfile.specialization,
          qualifications: user.doctorProfile.qualifications,
          bio: user.doctorProfile.bio,
          isAcceptingBookings: user.doctorProfile.isAcceptingBookings,
        }
      : null,
  };
}

function parseWithZod<T>(
  schema: { safeParse: (v: unknown) => { success: true; data: T } | { success: false; error: { issues: Array<{ path: (string | number)[]; message: string }> } } },
  raw: unknown,
): T {
  const result = schema.safeParse(raw);
  if (!result.success) {
    const details: Record<string, string> = {};
    for (const issue of result.error.issues) {
      const key = issue.path.join('.') || 'body';
      details[key] = issue.message;
    }
    throw new BadRequestError('Validation failed.', details);
  }
  return result.data;
}

function truncateUserAgent(ua: string | null | undefined): string | null {
  if (!ua) {
    return null;
  }
  return ua.slice(0, 255);
}

export async function registerPatient(
  prisma: PrismaClient,
  config: AppConfig,
  rawInput: unknown,
  meta: RequestMetadata,
): Promise<AuthSessionResult> {
  const input: RegisterPatientInput = parseWithZod(registerPatientSchema, rawInput);
  const passwordHash = await hashPassword(input.password);

  const familyId = randomUUID();
  const refreshToken = generateOpaqueToken();
  const refreshTokenHash = hashOpaqueToken(refreshToken);
  const expiresAt = new Date(Date.now() + config.JWT_REFRESH_TTL_SECONDS * 1_000);

  let createdUser: UserWithProfiles;
  try {
    createdUser = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email: input.email,
          passwordHash,
          role: 'PATIENT',
          isActive: true,
          patientProfile: {
            create: {
              fullName: input.fullName,
              phone: input.phone ?? null,
            },
          },
        },
        include: {
          patientProfile: true,
          doctorProfile: true,
        },
      });

      await tx.refreshSession.create({
        data: {
          userId: user.id,
          familyId,
          tokenHash: refreshTokenHash,
          expiresAt,
          ipAddress: meta.ipAddress ?? null,
          userAgent: truncateUserAgent(meta.userAgent),
        },
      });

      await recordAuditEvent(tx, {
        actorUserId: user.id,
        actorRole: 'PATIENT',
        action: 'AUTH_REGISTER_SUCCESS',
        resourceType: 'user',
        resourceId: user.id,
        ipAddress: meta.ipAddress,
        requestId: meta.requestId,
      });

      return user;
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new ConflictError('An account with this email already exists.');
    }
    throw error;
  }

  const accessToken = await signAccessToken(
    {
      userId: createdUser.id,
      role: createdUser.role,
      sessionFamilyId: familyId,
    },
    config,
  );

  return {
    user: toAuthenticatedUserDto(createdUser),
    accessToken,
    refreshToken,
    csrfToken: generateCsrfToken(),
  };
}

export async function loginUser(
  prisma: PrismaClient,
  config: AppConfig,
  rawInput: unknown,
  meta: RequestMetadata,
): Promise<AuthSessionResult> {
  const input: LoginInput = parseWithZod(loginSchema, rawInput);

  const user = await prisma.user.findUnique({
    where: { email: input.email },
    include: {
      patientProfile: true,
      doctorProfile: true,
    },
  });

  if (!user) {
    await verifyDummyPassword(input.password);
    await recordAuditEvent(prisma, {
      actorUserId: null,
      actorRole: null,
      action: 'AUTH_LOGIN_FAILED',
      resourceType: 'auth_session',
      metadata: { reason: 'invalid_credentials' },
      ipAddress: meta.ipAddress,
      requestId: meta.requestId,
    });
    throw new UnauthorizedError('Invalid email or password.');
  }

  const passwordValid = await verifyPassword(user.passwordHash, input.password);
  if (!passwordValid) {
    await recordAuditEvent(prisma, {
      actorUserId: user.id,
      actorRole: user.role,
      action: 'AUTH_LOGIN_FAILED',
      resourceType: 'auth_session',
      resourceId: user.id,
      metadata: { reason: 'invalid_credentials' },
      ipAddress: meta.ipAddress,
      requestId: meta.requestId,
    });
    throw new UnauthorizedError('Invalid email or password.');
  }

  if (!user.isActive) {
    await recordAuditEvent(prisma, {
      actorUserId: user.id,
      actorRole: user.role,
      action: 'AUTH_LOGIN_FAILED',
      resourceType: 'auth_session',
      resourceId: user.id,
      metadata: { reason: 'account_inactive' },
      ipAddress: meta.ipAddress,
      requestId: meta.requestId,
    });
    throw new ForbiddenError('Account is deactivated.');
  }

  const familyId = randomUUID();
  const refreshToken = generateOpaqueToken();
  const refreshTokenHash = hashOpaqueToken(refreshToken);
  const expiresAt = new Date(Date.now() + config.JWT_REFRESH_TTL_SECONDS * 1_000);

  await prisma.$transaction(async (tx) => {
    await tx.refreshSession.create({
      data: {
        userId: user.id,
        familyId,
        tokenHash: refreshTokenHash,
        expiresAt,
        ipAddress: meta.ipAddress ?? null,
        userAgent: truncateUserAgent(meta.userAgent),
      },
    });

    await recordAuditEvent(tx, {
      actorUserId: user.id,
      actorRole: user.role,
      action: 'AUTH_LOGIN_SUCCESS',
      resourceType: 'auth_session',
      resourceId: familyId,
      ipAddress: meta.ipAddress,
      requestId: meta.requestId,
    });
  });

  const accessToken = await signAccessToken(
    {
      userId: user.id,
      role: user.role,
      sessionFamilyId: familyId,
    },
    config,
  );

  return {
    user: toAuthenticatedUserDto(user),
    accessToken,
    refreshToken,
    csrfToken: generateCsrfToken(),
  };
}

export async function refreshAuthSession(
  prisma: PrismaClient,
  config: AppConfig,
  rawRefreshToken: string | undefined,
  meta: RequestMetadata,
): Promise<AuthSessionResult> {
  if (!rawRefreshToken) {
    throw new UnauthorizedError('Refresh token is missing.');
  }

  const tokenHash = hashOpaqueToken(rawRefreshToken);
  const nextRefreshToken = generateOpaqueToken();
  const nextTokenHash = hashOpaqueToken(nextRefreshToken);
  const now = new Date();
  const nextExpiresAt = new Date(now.getTime() + config.JWT_REFRESH_TTL_SECONDS * 1_000);

  type TxResult =
    | { outcome: 'ok'; user: UserWithProfiles; familyId: string }
    | { outcome: 'invalid' }
    | { outcome: 'inactive' }
    | { outcome: 'expired' }
    | { outcome: 'reuse_detected' };

  const txResult: TxResult = await prisma.$transaction(async (tx) => {
    const existing = await tx.refreshSession.findUnique({
      where: { tokenHash },
      include: {
        user: {
          include: {
            patientProfile: true,
            doctorProfile: true,
          },
        },
      },
    });

    if (!existing) {
      return { outcome: 'invalid' };
    }

    if (!existing.user.isActive) {
      await tx.refreshSession.updateMany({
        where: { userId: existing.userId, revokedAt: null },
        data: { revokedAt: now },
      });
      return { outcome: 'inactive' };
    }

    // Atomic conditional claim ensures only one concurrent refresh can rotate a token
    const claimed = await tx.refreshSession.updateMany({
      where: {
        id: existing.id,
        revokedAt: null,
        expiresAt: { gt: now },
      },
      data: { revokedAt: now },
    });

    if (claimed.count === 0) {
      const latest = await tx.refreshSession.findUnique({
        where: { id: existing.id },
        select: { revokedAt: true },
      });

      if (latest?.revokedAt !== null && latest?.revokedAt !== undefined) {
        // Refresh token replay detected: revoke the entire session family
        await tx.refreshSession.updateMany({
          where: { familyId: existing.familyId, revokedAt: null },
          data: { revokedAt: now },
        });
        await recordAuditEvent(tx, {
          actorUserId: existing.userId,
          actorRole: existing.user.role,
          action: 'AUTH_REFRESH_REUSE_DETECTED',
          resourceType: 'auth_session',
          resourceId: existing.familyId,
          ipAddress: meta.ipAddress,
          requestId: meta.requestId,
        });
        return { outcome: 'reuse_detected' };
      }

      return { outcome: 'expired' };
    }

    const nextSession = await tx.refreshSession.create({
      data: {
        userId: existing.userId,
        familyId: existing.familyId,
        tokenHash: nextTokenHash,
        expiresAt: nextExpiresAt,
        ipAddress: meta.ipAddress ?? null,
        userAgent: truncateUserAgent(meta.userAgent),
      },
    });

    await tx.refreshSession.update({
      where: { id: existing.id },
      data: { replacedById: nextSession.id },
    });

    await recordAuditEvent(tx, {
      actorUserId: existing.userId,
      actorRole: existing.user.role,
      action: 'AUTH_REFRESH_SUCCESS',
      resourceType: 'auth_session',
      resourceId: existing.familyId,
      ipAddress: meta.ipAddress,
      requestId: meta.requestId,
    });

    return {
      outcome: 'ok',
      user: existing.user,
      familyId: existing.familyId,
    };
  });

  if (txResult.outcome !== 'ok') {
    throw new UnauthorizedError('Refresh session is invalid, expired, or revoked.');
  }

  const accessToken = await signAccessToken(
    {
      userId: txResult.user.id,
      role: txResult.user.role,
      sessionFamilyId: txResult.familyId,
    },
    config,
  );

  return {
    user: toAuthenticatedUserDto(txResult.user),
    accessToken,
    refreshToken: nextRefreshToken,
    csrfToken: generateCsrfToken(),
  };
}

export async function logoutSession(
  prisma: PrismaClient,
  auth: AuthenticatedContext,
  meta: RequestMetadata,
): Promise<void> {
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.refreshSession.updateMany({
      where: {
        userId: auth.userId,
        familyId: auth.sessionFamilyId,
        revokedAt: null,
      },
      data: { revokedAt: now },
    });

    await recordAuditEvent(tx, {
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'AUTH_LOGOUT',
      resourceType: 'auth_session',
      resourceId: auth.sessionFamilyId,
      ipAddress: meta.ipAddress,
      requestId: meta.requestId,
    });
  });
}

export async function changePassword(
  prisma: PrismaClient,
  auth: AuthenticatedContext,
  rawInput: unknown,
  meta: RequestMetadata,
): Promise<void> {
  const input: ChangePasswordInput = parseWithZod(changePasswordSchema, rawInput);

  const user = await prisma.user.findUnique({
    where: { id: auth.userId },
    select: { id: true, role: true, isActive: true, passwordHash: true },
  });

  if (!user || !user.isActive) {
    throw new UnauthorizedError('Account is invalid or deactivated.');
  }

  const validCurrent = await verifyPassword(user.passwordHash, input.currentPassword);
  if (!validCurrent) {
    throw new UnauthorizedError('Current password is incorrect.');
  }

  const newPasswordHash = await hashPassword(input.newPassword);
  const now = new Date();

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: {
        passwordHash: newPasswordHash,
        passwordChangedAt: now,
      },
    });

    // Revoke all active sessions for the user on password change
    await tx.refreshSession.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: now },
    });

    await recordAuditEvent(tx, {
      actorUserId: user.id,
      actorRole: user.role,
      action: 'AUTH_PASSWORD_CHANGED',
      resourceType: 'user',
      resourceId: user.id,
      ipAddress: meta.ipAddress,
      requestId: meta.requestId,
    });
  });
}

export async function deactivateUserAccount(
  prisma: PrismaClient,
  targetUserId: string,
  actor: { userId?: string | null; role: UserRole | 'ADMIN_CLI' },
  meta: RequestMetadata,
): Promise<void> {
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: targetUserId },
      data: { isActive: false },
    });

    await tx.refreshSession.updateMany({
      where: { userId: targetUserId, revokedAt: null },
      data: { revokedAt: now },
    });

    await recordAuditEvent(tx, {
      actorUserId: actor.userId ?? null,
      actorRole: actor.role,
      action: 'USER_DEACTIVATED',
      resourceType: 'user',
      resourceId: targetUserId,
      ipAddress: meta.ipAddress,
      requestId: meta.requestId,
    });
  });
}

export async function getAuthenticatedUser(
  prisma: PrismaClient,
  userId: string,
): Promise<AuthenticatedUserDto> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: {
      patientProfile: true,
      doctorProfile: true,
    },
  });

  if (!user || !user.isActive) {
    throw new UnauthorizedError('Authenticated user not found or inactive.');
  }

  return toAuthenticatedUserDto(user);
}
