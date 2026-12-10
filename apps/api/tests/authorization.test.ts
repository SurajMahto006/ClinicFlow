import type { PrismaClient } from '@prisma/client';
import type { NextFunction, Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { ForbiddenError, UnauthorizedError } from '../src/lib/errors.js';
import { requireRole } from '../src/middleware/auth.js';
import { recordAuditEvent } from '../src/modules/audit/audit.service.js';
import {
  assertDoctorClinicalRecordAccess,
  assertDoctorOwnership,
  assertPatientOwnership,
} from '../src/modules/auth/authorization.js';
import type { AuthenticatedContext } from '../src/types/express.js';

function invokeMiddleware(
  mw: (req: Request, res: Response, next: NextFunction) => void,
  auth?: AuthenticatedContext,
): unknown {
  let capturedError: unknown = null;
  const req = { auth } as Request;
  const res = {} as Response;
  mw(req, res, (err?: unknown) => {
    capturedError = err ?? null;
  });
  return capturedError;
}

describe('RBAC and ownership isolation guards', () => {
  const patientAuth: AuthenticatedContext = {
    userId: 'user-p1',
    role: 'PATIENT',
    sessionFamilyId: 'fam-1',
    patientProfileId: 'pat-1',
    doctorProfileId: null,
  };

  const doctorAuth: AuthenticatedContext = {
    userId: 'user-d1',
    role: 'DOCTOR',
    sessionFamilyId: 'fam-2',
    patientProfileId: null,
    doctorProfileId: 'doc-1',
  };

  it('enforces requireRole for authenticated actors', () => {
    expect(invokeMiddleware(requireRole('PATIENT'))).toBeInstanceOf(UnauthorizedError);
    expect(invokeMiddleware(requireRole('DOCTOR'), patientAuth)).toBeInstanceOf(
      ForbiddenError,
    );
    expect(invokeMiddleware(requireRole('DOCTOR'), doctorAuth)).toBeNull();
  });

  it('enforces strict patient-to-patient isolation', () => {
    expect(() => assertPatientOwnership(patientAuth, 'pat-1')).not.toThrow();
    expect(() => assertPatientOwnership(patientAuth, 'pat-2')).toThrow(ForbiddenError);
    expect(() => assertPatientOwnership(doctorAuth, 'pat-1')).toThrow(ForbiddenError);
  });

  it('restricts doctor access to their own profile and assigned clinical records', () => {
    expect(() => assertDoctorOwnership(doctorAuth, 'doc-1')).not.toThrow();
    expect(() => assertDoctorOwnership(doctorAuth, 'doc-2')).toThrow(ForbiddenError);
    expect(() => assertDoctorOwnership(patientAuth, 'doc-1')).toThrow(ForbiddenError);

    expect(() => assertDoctorClinicalRecordAccess(doctorAuth, 'doc-1')).not.toThrow();
    expect(() => assertDoctorClinicalRecordAccess(doctorAuth, 'doc-2')).toThrow(
      ForbiddenError,
    );
  });
});

describe('audit log metadata sanitization', () => {
  it('strips secrets, passwords, tokens, and clinical text before persisting', async () => {
    const createMock = vi.fn().mockResolvedValue({ id: 'audit-1' });
    const fakePrisma = {
      auditLog: { create: createMock },
    } as unknown as PrismaClient;

    await recordAuditEvent(fakePrisma, {
      actorUserId: 'user-1',
      actorRole: 'PATIENT',
      action: 'AUTH_LOGIN_SUCCESS',
      resourceType: 'auth_session',
      metadata: {
        password: 'plain-password',
        token: 'jwt-secret',
        refreshToken: 'refresh-secret',
        rawNotes: 'clinical note',
        reason: 'normal_login',
      },
    });

    expect(createMock).toHaveBeenCalledTimes(1);
    const callArg = createMock.mock.calls[0]?.[0] as {
      data: { metadataJson?: Record<string, unknown> };
    };
    expect(callArg.data.metadataJson).toEqual({ reason: 'normal_login' });
  });
});
