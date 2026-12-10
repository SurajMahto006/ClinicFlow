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
import { ConflictError } from '../src/lib/errors.js';
import { istDateTimeToUtc } from '../src/lib/timezone.js';
import { provisionDoctor } from '../src/modules/doctors/doctorProvisioning.service.js';
import {
  createClinicHoliday,
  deleteClinicHolidayByDate,
} from '../src/modules/scheduling/clinicHoliday.service.js';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error(
    'DATABASE_URL must be set to run PostgreSQL scheduling integration tests (npm run test:integration).',
  );
}

const prisma = createPrismaClient(databaseUrl);

const config = parseEnv({
  NODE_ENV: 'test',
  PORT: '4000',
  DATABASE_URL: databaseUrl,
  CORS_ORIGIN: 'http://localhost:5173',
  LOG_LEVEL: 'silent',
  AUTH_RATE_LIMIT_MAX: '200',
  JWT_SIGNING_SECRET: 'integration-test-jwt-secret-32-chars!',
});

const passThroughLimiter: RequestHandler = (_req, _res, next) => next();

// Fixed clinic reference time: Monday 2026-12-14 09:45:00 IST
const FIXED_NOW_UTC = istDateTimeToUtc('2026-12-14', '09:45');

function buildTestApp(nowProvider: () => Date = () => FIXED_NOW_UTC): Express {
  return createApp({
    config,
    logger: pino({ level: 'silent' }),
    prisma,
    checkDatabaseReadiness: () => checkDatabaseConnection(prisma),
    authRateLimiter: passThroughLimiter,
    nowProvider,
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

async function loginAs(
  app: Express,
  email: string,
  password: string,
): Promise<{ rawHeader: string; csrf: string }> {
  const res = await request(app)
    .post('/api/v1/auth/login')
    .send({ email, password });
  expect(res.status).toBe(200);
  const cookies = extractCookies(res.headers['set-cookie']);
  return {
    rawHeader: cookies.rawHeader,
    csrf: cookies.map[CSRF_COOKIE_NAME] ?? '',
  };
}

beforeEach(async () => {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE "audit_logs", "blocked_slots", "holidays", "schedule_exceptions", "doctor_weekly_schedules", "refresh_sessions", "patient_profiles", "doctor_profiles", "users" CASCADE;',
  );
});

afterAll(async () => {
  await disconnectDatabase(prisma);
});

describe('Milestone 3 Doctor Scheduling, Holidays & Slot Availability PostgreSQL Integration', () => {
  it('enforces doctor ownership isolation and blocks patient access to schedule endpoints', async () => {
    const app = buildTestApp();

    const docA = await provisionDoctor(prisma, {
      fullName: 'Dr. Ananya Synthetic',
      email: 'dr.ananya@example.invalid',
      password: 'DoctorStrongPass123!',
      specialization: 'Dermatology',
    });

    const docB = await provisionDoctor(prisma, {
      fullName: 'Dr. Vikram Synthetic',
      email: 'dr.vikram@example.invalid',
      password: 'DoctorStrongPass123!',
      specialization: 'Pediatrics',
    });

    const patReg = await request(app).post('/api/v1/auth/register').send({
      fullName: 'Sita Synthetic',
      email: 'sita@example.invalid',
      password: 'PatientStrongPass123!',
    });
    expect(patReg.status).toBe(201);
    const patCookies = extractCookies(patReg.headers['set-cookie']);

    // Patient cannot access doctor schedule endpoints
    const patScheduleRes = await request(app)
      .get('/api/v1/doctor/schedule')
      .set('Cookie', patCookies.rawHeader);
    expect(patScheduleRes.status).toBe(403);

    const authA = await loginAs(app, 'dr.ananya@example.invalid', 'DoctorStrongPass123!');
    const authB = await loginAs(app, 'dr.vikram@example.invalid', 'DoctorStrongPass123!');

    // Doctor A creates exception, holiday, and block
    const excRes = await request(app)
      .post('/api/v1/doctor/schedule/exceptions')
      .set('Cookie', authA.rawHeader)
      .set(CSRF_HEADER_NAME, authA.csrf)
      .send({
        exceptionDateIst: '2026-12-16',
        isAvailable: true,
        startTimeIst: '10:00',
        endTimeIst: '13:00',
        reason: 'Extended clinic',
      });
    expect(excRes.status).toBe(200);
    const exceptionId = excRes.body.exception.id as string;

    const holRes = await request(app)
      .post('/api/v1/doctor/schedule/holidays')
      .set('Cookie', authA.rawHeader)
      .set(CSRF_HEADER_NAME, authA.csrf)
      .send({ holidayDateIst: '2026-12-18', reason: 'Personal leave' });
    expect(holRes.status).toBe(201);
    const holidayId = holRes.body.holiday.id as string;

    const blkRes = await request(app)
      .post('/api/v1/doctor/schedule/blocks')
      .set('Cookie', authA.rawHeader)
      .set(CSRF_HEADER_NAME, authA.csrf)
      .send({
        startAt: istDateTimeToUtc('2026-12-15', '11:00').toISOString(),
        endAt: istDateTimeToUtc('2026-12-15', '12:00').toISOString(),
        reason: 'Board meeting',
      });
    expect(blkRes.status).toBe(201);
    const blockId = blkRes.body.block.id as string;

    // Doctor B cannot delete Doctor A's resources
    const delExcByB = await request(app)
      .delete(`/api/v1/doctor/schedule/exceptions/${exceptionId}`)
      .set('Cookie', authB.rawHeader)
      .set(CSRF_HEADER_NAME, authB.csrf);
    expect(delExcByB.status).toBe(403);

    const delHolByB = await request(app)
      .delete(`/api/v1/doctor/schedule/holidays/${holidayId}`)
      .set('Cookie', authB.rawHeader)
      .set(CSRF_HEADER_NAME, authB.csrf);
    expect(delHolByB.status).toBe(403);

    const delBlkByB = await request(app)
      .delete(`/api/v1/doctor/schedule/blocks/${blockId}`)
      .set('Cookie', authB.rawHeader)
      .set(CSRF_HEADER_NAME, authB.csrf);
    expect(delBlkByB.status).toBe(403);

    // Doctor directory lists both active doctors without leaking auth/email fields
    const dirRes = await request(app).get('/api/v1/doctors');
    expect(dirRes.status).toBe(200);
    expect(dirRes.body.doctors).toHaveLength(2);
    expect(JSON.stringify(dirRes.body)).not.toContain('dr.ananya@example.invalid');
    expect(docA.doctorProfile.id).toBeTruthy();
    expect(docB.doctorProfile.id).toBeTruthy();

    // Audit log recorded Doctor A's mutations
    const auditActions = await prisma.auditLog.findMany({
      where: { actorUserId: docA.userId },
      select: { action: true },
    });
    const actionNames = auditActions.map((a) => a.action);
    expect(actionNames).toContain('DOCTOR_EXCEPTION_UPSERTED');
    expect(actionNames).toContain('DOCTOR_HOLIDAY_CREATED');
    expect(actionNames).toContain('DOCTOR_BLOCK_CREATED');
  });

  it('prevents duplicate clinic-wide and doctor holidays, blocks doctor deletion of clinic holidays, and enforces holiday precedence', async () => {
    const app = buildTestApp();

    const doc = await provisionDoctor(prisma, {
      fullName: 'Dr. Arjun Synthetic',
      email: 'dr.arjun@example.invalid',
      password: 'DoctorStrongPass123!',
      specialization: 'General Medicine',
    });
    const docAuth = await loginAs(app, 'dr.arjun@example.invalid', 'DoctorStrongPass123!');

    const patReg = await request(app).post('/api/v1/auth/register').send({
      fullName: 'Kiran Synthetic',
      email: 'kiran@example.invalid',
      password: 'PatientStrongPass123!',
    });
    const patCookies = extractCookies(patReg.headers['set-cookie']);

    // Set weekly Monday-Saturday schedule
    const weeklyRes = await request(app)
      .put('/api/v1/doctor/schedule/weekly')
      .set('Cookie', docAuth.rawHeader)
      .set(CSRF_HEADER_NAME, docAuth.csrf)
      .send({
        windows: [
          { dayOfWeek: 1, startTimeIst: '09:00', endTimeIst: '13:00', isActive: true },
          { dayOfWeek: 5, startTimeIst: '09:00', endTimeIst: '13:00', isActive: true },
        ],
      });
    expect(weeklyRes.status).toBe(200);

    // Controlled clinic-wide holiday on Friday 2026-12-25
    const clinicHol = await createClinicHoliday(prisma, {
      holidayDateIst: '2026-12-25',
      reason: 'Clinic Holiday',
    });
    expect(clinicHol.scope).toBe('CLINIC');

    // Duplicate clinic-wide holiday on same date is rejected (partial unique index on NULL doctor_id)
    await expect(
      createClinicHoliday(prisma, {
        holidayDateIst: '2026-12-25',
        reason: 'Duplicate',
      }),
    ).rejects.toThrow(ConflictError);

    // Duplicate doctor-specific holiday returns 409
    const docHol1 = await request(app)
      .post('/api/v1/doctor/schedule/holidays')
      .set('Cookie', docAuth.rawHeader)
      .set(CSRF_HEADER_NAME, docAuth.csrf)
      .send({ holidayDateIst: '2026-12-21' });
    expect(docHol1.status).toBe(201);

    const docHolDup = await request(app)
      .post('/api/v1/doctor/schedule/holidays')
      .set('Cookie', docAuth.rawHeader)
      .set(CSRF_HEADER_NAME, docAuth.csrf)
      .send({ holidayDateIst: '2026-12-21' });
    expect(docHolDup.status).toBe(409);

    // Doctor cannot delete clinic-wide holiday
    const delClinicByDoc = await request(app)
      .delete(`/api/v1/doctor/schedule/holidays/${clinicHol.id}`)
      .set('Cookie', docAuth.rawHeader)
      .set(CSRF_HEADER_NAME, docAuth.csrf);
    expect(delClinicByDoc.status).toBe(403);

    // Doctor adds an available exception on 2026-12-25 — clinic holiday still overrides it!
    await request(app)
      .post('/api/v1/doctor/schedule/exceptions')
      .set('Cookie', docAuth.rawHeader)
      .set(CSRF_HEADER_NAME, docAuth.csrf)
      .send({
        exceptionDateIst: '2026-12-25',
        isAvailable: true,
        startTimeIst: '10:00',
        endTimeIst: '12:00',
      });

    const slotsOnClinicHoliday = await request(app)
      .get(`/api/v1/doctors/${doc.doctorProfile.id}/slots?date=2026-12-25`)
      .set('Cookie', patCookies.rawHeader);
    expect(slotsOnClinicHoliday.status).toBe(200);
    expect(slotsOnClinicHoliday.body.isHoliday).toBe(true);
    expect(slotsOnClinicHoliday.body.holidayScope).toBe('CLINIC');
    expect(slotsOnClinicHoliday.body.slots).toEqual([]);

    // Removing clinic holiday via controlled service works and exposes the exception slots
    await deleteClinicHolidayByDate(prisma, '2026-12-25');
    const slotsAfterRemove = await request(app)
      .get(`/api/v1/doctors/${doc.doctorProfile.id}/slots?date=2026-12-25`)
      .set('Cookie', patCookies.rawHeader);
    expect(slotsAfterRemove.status).toBe(200);
    expect(slotsAfterRemove.body.isHoliday).toBe(false);
    expect(slotsAfterRemove.body.slots).toHaveLength(4);
  });

  it('enforces Sunday closure, 30-day horizon, 30-min notice, blocks, and DB CHECK constraints', async () => {
    const app = buildTestApp(); // Fixed at Monday 2026-12-14 09:45 IST

    const doc = await provisionDoctor(prisma, {
      fullName: 'Dr. Neha Synthetic',
      email: 'dr.neha@example.invalid',
      password: 'DoctorStrongPass123!',
      specialization: 'ENT',
    });
    const docAuth = await loginAs(app, 'dr.neha@example.invalid', 'DoctorStrongPass123!');

    const patReg = await request(app).post('/api/v1/auth/register').send({
      fullName: 'Dev Synthetic',
      email: 'dev@example.invalid',
      password: 'PatientStrongPass123!',
    });
    const patCookies = extractCookies(patReg.headers['set-cookie']);

    await request(app)
      .put('/api/v1/doctor/schedule/weekly')
      .set('Cookie', docAuth.rawHeader)
      .set(CSRF_HEADER_NAME, docAuth.csrf)
      .send({
        windows: [
          { dayOfWeek: 1, startTimeIst: '09:00', endTimeIst: '12:00', isActive: true },
          { dayOfWeek: 3, startTimeIst: '09:00', endTimeIst: '11:00', isActive: true },
        ],
      });

    // Block 11:00-11:30 IST on 2026-12-14
    await request(app)
      .post('/api/v1/doctor/schedule/blocks')
      .set('Cookie', docAuth.rawHeader)
      .set(CSRF_HEADER_NAME, docAuth.csrf)
      .send({
        startAt: istDateTimeToUtc('2026-12-14', '11:00').toISOString(),
        endAt: istDateTimeToUtc('2026-12-14', '11:30').toISOString(),
      });

    // At 09:45 IST: 09:00 (past), 09:30 (past), 10:00 (+15m < 30m notice), 10:30 (+45m -> true), 11:00 (blocked -> false), 11:30 (true)
    const todaySlots = await request(app)
      .get(`/api/v1/doctors/${doc.doctorProfile.id}/slots?date=2026-12-14`)
      .set('Cookie', patCookies.rawHeader);
    expect(todaySlots.status).toBe(200);
    expect(todaySlots.body.availabilityStatus).toBe('provisional');
    expect(
      todaySlots.body.slots.map((s: { startTimeIst: string; available: boolean }) => ({
        time: s.startTimeIst,
        available: s.available,
      })),
    ).toEqual([
      { time: '09:00', available: false },
      { time: '09:30', available: false },
      { time: '10:00', available: false },
      { time: '10:30', available: true },
      { time: '11:00', available: false },
      { time: '11:30', available: true },
    ]);

    // Sunday 2026-12-20 returns empty slots
    const sundayRes = await request(app)
      .get(`/api/v1/doctors/${doc.doctorProfile.id}/slots?date=2026-12-20`)
      .set('Cookie', patCookies.rawHeader);
    expect(sundayRes.status).toBe(200);
    expect(sundayRes.body.slots).toEqual([]);

    // Day +30 (2027-01-13, Wednesday) allowed; Day +31 (2027-01-14) rejected 422
    const day30Res = await request(app)
      .get(`/api/v1/doctors/${doc.doctorProfile.id}/slots?date=2027-01-13`)
      .set('Cookie', patCookies.rawHeader);
    expect(day30Res.status).toBe(200);
    expect(day30Res.body.slots).toHaveLength(4);

    const day31Res = await request(app)
      .get(`/api/v1/doctors/${doc.doctorProfile.id}/slots?date=2027-01-14`)
      .set('Cookie', patCookies.rawHeader);
    expect(day31Res.status).toBe(422);

    // PostgreSQL CHECK constraints reject Sunday (day_of_week = 7) directly at DB level
    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO "doctor_weekly_schedules" ("id", "doctor_id", "day_of_week", "start_time_ist", "end_time_ist", "updated_at")
         VALUES (gen_random_uuid(), '${doc.doctorProfile.id}', 7, TIME '09:00:00', TIME '12:00:00', NOW());`,
      ),
    ).rejects.toThrow();
  });

  it('handles concurrent weekly schedule updates and concurrent clinic holiday inserts safely', async () => {
    const app = buildTestApp();

    await provisionDoctor(prisma, {
      fullName: 'Dr. Concurrent Synthetic',
      email: 'dr.concurrent@example.invalid',
      password: 'DoctorStrongPass123!',
      specialization: 'Orthopedics',
    });
    const docAuth = await loginAs(
      app,
      'dr.concurrent@example.invalid',
      'DoctorStrongPass123!',
    );

    // Concurrent PUT /weekly calls serialize cleanly via FOR UPDATE row lock
    const [w1, w2] = await Promise.all([
      request(app)
        .put('/api/v1/doctor/schedule/weekly')
        .set('Cookie', docAuth.rawHeader)
        .set(CSRF_HEADER_NAME, docAuth.csrf)
        .send({
          windows: [
            { dayOfWeek: 1, startTimeIst: '09:00', endTimeIst: '12:00', isActive: true },
          ],
        }),
      request(app)
        .put('/api/v1/doctor/schedule/weekly')
        .set('Cookie', docAuth.rawHeader)
        .set(CSRF_HEADER_NAME, docAuth.csrf)
        .send({
          windows: [
            { dayOfWeek: 2, startTimeIst: '10:00', endTimeIst: '14:00', isActive: true },
            { dayOfWeek: 4, startTimeIst: '14:00', endTimeIst: '17:00', isActive: true },
          ],
        }),
    ]);

    expect(w1.status).toBe(200);
    expect(w2.status).toBe(200);

    const finalSchedule = await request(app)
      .get('/api/v1/doctor/schedule')
      .set('Cookie', docAuth.rawHeader);
    expect(finalSchedule.status).toBe(200);
    // Result is strictly one of the two consistent sets (never an interleaved mix of 3 windows)
    expect([1, 2]).toContain(finalSchedule.body.weeklySchedules.length);

    // Concurrent clinic holiday creation on the same date: exactly one succeeds, one throws ConflictError
    const outcomes = await Promise.allSettled([
      createClinicHoliday(prisma, { holidayDateIst: '2026-12-26', reason: 'Race A' }),
      createClinicHoliday(prisma, { holidayDateIst: '2026-12-26', reason: 'Race B' }),
    ]);

    const fulfilled = outcomes.filter((o) => o.status === 'fulfilled');
    const rejected = outcomes.filter((o) => o.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(ConflictError);
  });
});
