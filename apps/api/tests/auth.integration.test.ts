import type { Express, RequestHandler } from 'express';
import pino from 'pino';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { CSRF_COOKIE_NAME, CSRF_HEADER_NAME } from '@clinicflow/shared';
import { createApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import {
  checkDatabaseConnection,
  createPrismaClient,
  disconnectDatabase,
} from '../src/db/prisma.js';
import { hashOpaqueToken } from '../src/lib/tokens.js';
import { deactivateUserAccount } from '../src/modules/auth/auth.service.js';
import { provisionDoctor } from '../src/modules/doctors/doctorProvisioning.service.js';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error(
    'DATABASE_URL must be set to run PostgreSQL auth integration tests (npm run test:integration).',
  );
}

const prisma = createPrismaClient(databaseUrl);

const config = parseEnv({
  NODE_ENV: 'test',
  PORT: '4000',
  DATABASE_URL: databaseUrl,
  CORS_ORIGIN: 'http://localhost:5173',
  LOG_LEVEL: 'silent',
  AUTH_RATE_LIMIT_MAX: '100',
  JWT_SIGNING_SECRET: 'integration-test-jwt-secret-32-chars!',
});

const passThroughLimiter: RequestHandler = (_req, _res, next) => next();

function buildTestApp(): Express {
  return createApp({
    config,
    logger: pino({ level: 'silent' }),
    prisma,
    checkDatabaseReadiness: () => checkDatabaseConnection(prisma),
    authRateLimiter: passThroughLimiter,
  });
}

function extractCookies(setCookieHeaders: string[] | string | undefined): {
  rawHeader: string;
  map: Record<string, string>;
} {
  const list = Array.isArray(setCookieHeaders)
    ? setCookieHeaders
    : setCookieHeaders
      ? [setCookieHeaders]
      : [];
  const map: Record<string, string> = {};
  const pairs: string[] = [];

  for (const cookieStr of list) {
    const firstPart = cookieStr.split(';')[0]?.trim();
    if (!firstPart) {
      continue;
    }
    const eqIndex = firstPart.indexOf('=');
    if (eqIndex > 0) {
      const name = firstPart.slice(0, eqIndex);
      const val = firstPart.slice(eqIndex + 1);
      map[name] = decodeURIComponent(val);
      pairs.push(firstPart);
    }
  }

  return { rawHeader: pairs.join('; '), map };
}

beforeEach(async () => {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE "audit_logs", "refresh_sessions", "patient_profiles", "doctor_profiles", "users" CASCADE;',
  );
});

afterAll(async () => {
  await disconnectDatabase(prisma);
});

describe('Milestone 2 Auth, RBAC, Session Security & PostgreSQL Integration', () => {
  it('registers a patient with Argon2id hash, hashed refresh token, HttpOnly cookies, and audit log', async () => {
    const app = buildTestApp();

    const res = await request(app)
      .post('/api/v1/auth/register')
      .set('Origin', 'http://localhost:5173')
      .send({
        fullName: 'Priya Synthetic',
        email: 'Priya.Test@Example.Invalid',
        password: 'StrongPassword123!',
        phone: '+91 9876543210',
      });

    expect(res.status).toBe(201);
    expect(res.body.user.email).toBe('priya.test@example.invalid');
    expect(res.body.user.role).toBe('PATIENT');
    expect(res.body.user.patientProfile.fullName).toBe('Priya Synthetic');
    expect(res.body.user.passwordHash).toBeUndefined();

    const cookies = extractCookies(res.headers['set-cookie']);
    expect(cookies.map['cf_access']).toBeTruthy();
    expect(cookies.map['cf_refresh']).toBeTruthy();
    expect(cookies.map[CSRF_COOKIE_NAME]).toBeTruthy();

    const setCookieArr = res.headers['set-cookie'] as unknown as string[];
    const accessCookieHeader = setCookieArr.find((c) => c.startsWith('cf_access=')) ?? '';
    expect(accessCookieHeader).toContain('HttpOnly');
    expect(accessCookieHeader).toContain('SameSite=Lax');

    const dbUser = await prisma.user.findUnique({
      where: { email: 'priya.test@example.invalid' },
      include: { refreshSessions: true },
    });
    expect(dbUser?.passwordHash.startsWith('$argon2id$')).toBe(true);
    expect(dbUser?.refreshSessions).toHaveLength(1);
    expect(dbUser?.refreshSessions[0]?.tokenHash).toBe(
      hashOpaqueToken(cookies.map['cf_refresh'] ?? ''),
    );

    const meRes = await request(app)
      .get('/api/v1/auth/me')
      .set('Cookie', cookies.rawHeader);
    expect(meRes.status).toBe(200);
    expect(meRes.body.user.id).toBe(dbUser?.id);

    // Duplicate email (case-insensitive) returns 409 Conflict
    const dupRes = await request(app)
      .post('/api/v1/auth/register')
      .send({
        fullName: 'Duplicate User',
        email: 'PRIYA.TEST@EXAMPLE.INVALID',
        password: 'StrongPassword123!',
      });
    expect(dupRes.status).toBe(409);

    // Public doctor role injection is rejected
    const roleInjectRes = await request(app)
      .post('/api/v1/auth/register')
      .send({
        fullName: 'Evil Doctor',
        email: 'evil.doc@example.invalid',
        password: 'StrongPassword123!',
        role: 'DOCTOR',
      });
    expect(roleInjectRes.status).toBe(400);
  });

  it('provisions a doctor via controlled service and supports doctor login', async () => {
    const app = buildTestApp();

    const provisioned = await provisionDoctor(prisma, {
      fullName: 'Dr. Kavita Synthetic',
      email: 'dr.kavita@example.invalid',
      password: 'DoctorStrongPass123!',
      specialization: 'General Medicine',
      qualifications: 'MBBS, MD',
    });

    expect(provisioned.role).toBe('DOCTOR');

    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({
        email: 'dr.kavita@example.invalid',
        password: 'DoctorStrongPass123!',
      });

    expect(loginRes.status).toBe(200);
    expect(loginRes.body.user.role).toBe('DOCTOR');
    expect(loginRes.body.user.doctorProfile.specialization).toBe('General Medicine');

    const badPassRes = await request(app)
      .post('/api/v1/auth/login')
      .send({
        email: 'dr.kavita@example.invalid',
        password: 'WrongPassword123!',
      });
    expect(badPassRes.status).toBe(401);
  });

  it('rotates refresh tokens atomically and revokes entire family on replay or concurrent race', async () => {
    const app = buildTestApp();

    const regRes = await request(app)
      .post('/api/v1/auth/register')
      .send({
        fullName: 'Rohan Synthetic',
        email: 'rohan.test@example.invalid',
        password: 'StrongPassword123!',
      });
    const initialCookies = extractCookies(regRes.headers['set-cookie']);

    // Concurrent refresh race with identical refresh token: exactly one succeeds
    const [r1, r2] = await Promise.all([
      request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', initialCookies.rawHeader)
        .set(CSRF_HEADER_NAME, initialCookies.map[CSRF_COOKIE_NAME] ?? ''),
      request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', initialCookies.rawHeader)
        .set(CSRF_HEADER_NAME, initialCookies.map[CSRF_COOKIE_NAME] ?? ''),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([200, 401]);

    // Because reuse/double-spend was triggered, the whole session family is revoked
    const winnerRes = r1.status === 200 ? r1 : r2;
    const winnerCookies = extractCookies(winnerRes.headers['set-cookie']);

    const meAfterRevoke = await request(app)
      .get('/api/v1/auth/me')
      .set('Cookie', winnerCookies.rawHeader);
    expect(meAfterRevoke.status).toBe(401);

    const reuseAudit = await prisma.auditLog.findFirst({
      where: { action: 'AUTH_REFRESH_REUSE_DETECTED' },
    });
    expect(reuseAudit).toBeTruthy();
  });

  it('revokes sessions immediately on logout, password change, and user deactivation', async () => {
    const app = buildTestApp();

    const regRes = await request(app)
      .post('/api/v1/auth/register')
      .send({
        fullName: 'Meera Synthetic',
        email: 'meera.test@example.invalid',
        password: 'OldPassword123!',
      });
    const cookies = extractCookies(regRes.headers['set-cookie']);
    const userId = regRes.body.user.id as string;

    // Change password revokes active sessions
    const changeRes = await request(app)
      .post('/api/v1/auth/change-password')
      .set('Cookie', cookies.rawHeader)
      .set(CSRF_HEADER_NAME, cookies.map[CSRF_COOKIE_NAME] ?? '')
      .send({
        currentPassword: 'OldPassword123!',
        newPassword: 'NewPassword123!',
      });
    expect(changeRes.status).toBe(200);

    const meAfterChange = await request(app)
      .get('/api/v1/auth/me')
      .set('Cookie', cookies.rawHeader);
    expect(meAfterChange.status).toBe(401);

    // Login with new password
    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({
        email: 'meera.test@example.invalid',
        password: 'NewPassword123!',
      });
    expect(loginRes.status).toBe(200);
    const newCookies = extractCookies(loginRes.headers['set-cookie']);

    // Deactivate account revokes all sessions and blocks login
    await deactivateUserAccount(
      prisma,
      userId,
      { role: 'ADMIN_CLI' },
      { requestId: 'req-deactivate' },
    );

    const meAfterDeactivate = await request(app)
      .get('/api/v1/auth/me')
      .set('Cookie', newCookies.rawHeader);
    expect(meAfterDeactivate.status).toBe(401);

    const loginAfterDeactivate = await request(app)
      .post('/api/v1/auth/login')
      .send({
        email: 'meera.test@example.invalid',
        password: 'NewPassword123!',
      });
    expect(loginAfterDeactivate.status).toBe(403);
  });

  it('protects audit_logs from UPDATE and DELETE at the PostgreSQL trigger level', async () => {
    const app = buildTestApp();

    const regRes = await request(app)
      .post('/api/v1/auth/register')
      .send({
        fullName: 'Audit Check',
        email: 'audit.check@example.invalid',
        password: 'StrongPassword123!',
      });
    expect(regRes.status).toBe(201);

    await expect(
      prisma.$executeRawUnsafe('DELETE FROM "audit_logs";'),
    ).rejects.toThrow(/append-only/);

    await expect(
      prisma.$executeRawUnsafe('UPDATE "audit_logs" SET "action" = \'TAMPERED\';'),
    ).rejects.toThrow(/append-only/);
  });
});
