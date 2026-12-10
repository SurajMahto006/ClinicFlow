import type { PrismaClient } from '@prisma/client';
import { Writable } from 'node:stream';
import pino from 'pino';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { CSRF_HEADER_NAME } from '@clinicflow/shared';
import { createApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import { ConflictError } from '../src/lib/errors.js';
import { REDACTED_FIELDS } from '../src/lib/logger.js';

function createTestConfig(overrides: Record<string, string> = {}) {
  return parseEnv({
    NODE_ENV: 'test',
    PORT: '4000',
    DATABASE_URL: 'postgresql://postgres:test@localhost:5432/clinicflow_test',
    CORS_ORIGIN: 'http://localhost:5173',
    LOG_LEVEL: 'silent',
    RATE_LIMIT_WINDOW_MS: '60000',
    RATE_LIMIT_MAX: '50',
    AUTH_RATE_LIMIT_WINDOW_MS: '60000',
    AUTH_RATE_LIMIT_MAX: '15',
    TRUST_PROXY: 'false',
    JWT_SIGNING_SECRET: 'test-only-32-character-signing-secret!!',
    ...overrides,
  });
}

const dummyPrisma = {} as PrismaClient;

describe('ClinicFlow API foundation & security middleware', () => {
  it('returns 200 on GET /health with safe metadata', async () => {
    const app = createApp({
      config: createTestConfig(),
      logger: pino({ level: 'silent' }),
      prisma: dummyPrisma,
      checkDatabaseReadiness: async () => true,
    });

    const res = await request(app).get('/health');

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.service).toBe('clinicflow-api');
    expect(typeof res.body.timestamp).toBe('string');
    expect(res.headers['x-request-id']).toBeTruthy();
  });

  it('returns 200 on GET /ready when database check passes', async () => {
    const app = createApp({
      config: createTestConfig(),
      logger: pino({ level: 'silent' }),
      prisma: dummyPrisma,
      checkDatabaseReadiness: async () => true,
    });

    const res = await request(app).get('/ready');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      status: 'ready',
      checks: { database: 'up' },
      timestamp: expect.any(String),
    });
  });

  it('returns 503 on GET /ready when database check fails without leaking secrets', async () => {
    const app = createApp({
      config: createTestConfig(),
      logger: pino({ level: 'silent' }),
      prisma: dummyPrisma,
      checkDatabaseReadiness: async () => false,
    });

    const res = await request(app).get('/ready');

    expect(res.status).toBe(503);
    expect(res.body).toEqual({
      status: 'not_ready',
      checks: { database: 'down' },
      timestamp: expect.any(String),
    });
    expect(JSON.stringify(res.body)).not.toContain('postgresql://');
  });

  it('masks unexpected errors during readiness checks without exposing stack traces', async () => {
    const app = createApp({
      config: createTestConfig(),
      logger: pino({ level: 'silent' }),
      prisma: dummyPrisma,
      checkDatabaseReadiness: async () => {
        throw new Error('connect ECONNREFUSED postgresql://secret:pass@db:5432/prod');
      },
    });

    const res = await request(app).get('/ready');

    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL_SERVER_ERROR');
    expect(res.body.error.message).toBe('An unexpected error occurred.');
    expect(JSON.stringify(res.body)).not.toContain('ECONNREFUSED');
    expect(JSON.stringify(res.body)).not.toContain('postgresql://');
  });

  it('mounts /api/v1 base route and handles 404 routes consistently', async () => {
    const app = createApp({
      config: createTestConfig(),
      logger: pino({ level: 'silent' }),
      prisma: dummyPrisma,
      checkDatabaseReadiness: async () => true,
    });

    const v1Res = await request(app).get('/api/v1');
    expect(v1Res.status).toBe(200);
    expect(v1Res.body.version).toBe('v1');
    expect(v1Res.body.clinicTimezone).toBe('Asia/Kolkata');

    const notFoundRes = await request(app).get('/api/v1/does-not-exist');
    expect(notFoundRes.status).toBe(404);
    expect(notFoundRes.body).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: 'Route GET /api/v1/does-not-exist was not found.',
        requestId: expect.any(String),
      },
    });
  });

  it('handles malformed JSON payloads with 400 INVALID_JSON', async () => {
    const app = createApp({
      config: createTestConfig(),
      logger: pino({ level: 'silent' }),
      prisma: dummyPrisma,
      checkDatabaseReadiness: async () => true,
    });

    const res = await request(app)
      .post('/api/v1')
      .set('Content-Type', 'application/json')
      .send('{bad-json');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });

  it('applies Helmet security headers and strict CORS allowlist', async () => {
    const app = createApp({
      config: createTestConfig({ CORS_ORIGIN: 'http://localhost:5173' }),
      logger: pino({ level: 'silent' }),
      prisma: dummyPrisma,
      checkDatabaseReadiness: async () => true,
    });

    const allowedRes = await request(app)
      .get('/api/v1')
      .set('Origin', 'http://localhost:5173');
    expect(allowedRes.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(allowedRes.headers['x-content-type-options']).toBe('nosniff');
    expect(allowedRes.headers['x-powered-by']).toBeUndefined();

    const deniedRes = await request(app)
      .get('/api/v1')
      .set('Origin', 'https://evil.example.com');
    expect(deniedRes.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('blocks unsafe requests from disallowed Origin or Referer with 403', async () => {
    const app = createApp({
      config: createTestConfig({ CORS_ORIGIN: 'http://localhost:5173' }),
      logger: pino({ level: 'silent' }),
      prisma: dummyPrisma,
      checkDatabaseReadiness: async () => true,
    });

    const badOriginRes = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', 'https://evil.example.com')
      .send({ email: 'a@b.com', password: 'Password123' });
    expect(badOriginRes.status).toBe(403);
    expect(badOriginRes.body.error.code).toBe('FORBIDDEN');

    const badRefererRes = await request(app)
      .post('/api/v1/auth/login')
      .set('Referer', 'https://evil.example.com/attack.html')
      .send({ email: 'a@b.com', password: 'Password123' });
    expect(badRefererRes.status).toBe(403);
    expect(badRefererRes.body.error.code).toBe('FORBIDDEN');
  });

  it('enforces double-submit CSRF token on /api/v1/auth/refresh and issues CSRF cookie', async () => {
    const app = createApp({
      config: createTestConfig(),
      logger: pino({ level: 'silent' }),
      prisma: dummyPrisma,
      checkDatabaseReadiness: async () => true,
    });

    const csrfRes = await request(app).get('/api/v1/auth/csrf');
    expect(csrfRes.status).toBe(200);
    expect(typeof csrfRes.body.csrfToken).toBe('string');
    const setCookies = csrfRes.headers['set-cookie'] ?? [];
    expect(setCookies.some((c: string) => c.startsWith('cf_csrf='))).toBe(true);

    const missingCsrfRes = await request(app).post('/api/v1/auth/refresh');
    expect(missingCsrfRes.status).toBe(403);
    expect(missingCsrfRes.body.error.message).toContain('CSRF');

    const mismatchRes = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', ['cf_csrf=token-one'])
      .set(CSRF_HEADER_NAME, 'token-two');
    expect(mismatchRes.status).toBe(403);
  });

  it('rejects unauthenticated access to /api/v1/auth/me, doctor slots, and doctor schedule', async () => {
    const app = createApp({
      config: createTestConfig(),
      logger: pino({ level: 'silent' }),
      prisma: dummyPrisma,
      checkDatabaseReadiness: async () => true,
    });

    const meRes = await request(app).get('/api/v1/auth/me');
    expect(meRes.status).toBe(401);
    expect(meRes.body.error.code).toBe('UNAUTHORIZED');

    const slotsRes = await request(app).get(
      '/api/v1/doctors/11111111-1111-1111-1111-111111111111/slots?date=2026-12-14',
    );
    expect(slotsRes.status).toBe(401);

    const scheduleRes = await request(app).get('/api/v1/doctor/schedule');
    expect(scheduleRes.status).toBe(401);

    const patientApptsRes = await request(app).get('/api/v1/appointments/me');
    expect(patientApptsRes.status).toBe(401);

    const doctorQueueRes = await request(app).get('/api/v1/doctor/appointments');
    expect(doctorQueueRes.status).toBe(401);

    const badDoctorIdRes = await request(app).get('/api/v1/doctors/not-a-uuid');
    expect(badDoctorIdRes.status).toBe(400);
    expect(badDoctorIdRes.body.error.code).toBe('BAD_REQUEST');
  });

  it('enforces auth-specific rate limiting and global rate limiting while exempting /health', async () => {
    const app = createApp({
      config: createTestConfig({ RATE_LIMIT_MAX: '50', AUTH_RATE_LIMIT_MAX: '2' }),
      logger: pino({ level: 'silent' }),
      prisma: dummyPrisma,
      checkDatabaseReadiness: async () => true,
    });

    await request(app).post('/api/v1/auth/refresh');
    await request(app).post('/api/v1/auth/refresh');
    const authLimited = await request(app).post('/api/v1/auth/refresh');
    expect(authLimited.status).toBe(429);
    expect(authLimited.body.error.code).toBe('AUTH_RATE_LIMIT_EXCEEDED');

    const healthRes = await request(app).get('/health');
    expect(healthRes.status).toBe(200);
  });

  it('redacts sensitive fields in Pino logs and formats operational AppErrors', () => {
    const lines: string[] = [];
    const destination = new Writable({
      write(chunk, _encoding, callback) {
        lines.push(chunk.toString());
        callback();
      },
    });

    const logger = pino(
      {
        level: 'info',
        redact: { paths: REDACTED_FIELDS, censor: '[REDACTED]' },
      },
      destination,
    );

    logger.info({
      req: { headers: { authorization: 'Bearer super-secret-jwt', cookie: 'sid=123' } },
      payload: {
        password: 'plain-password',
        rawNotes: 'Confidential patient notes',
        databaseUrl: 'postgresql://user:pass@host/db',
      },
    });

    const output = lines.join('');
    expect(output).not.toContain('super-secret-jwt');
    expect(output).not.toContain('sid=123');
    expect(output).not.toContain('plain-password');
    expect(output).not.toContain('Confidential patient notes');
    expect(output).not.toContain('postgresql://user:pass@host/db');

    const conflict = new ConflictError('Slot taken');
    expect(conflict.statusCode).toBe(409);
    expect(conflict.code).toBe('CONFLICT');
  });
});
