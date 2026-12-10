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
import { createClinicHoliday } from '../src/modules/scheduling/clinicHoliday.service.js';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error(
    'DATABASE_URL must be set to run PostgreSQL appointment integration tests (npm run test:integration).',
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
  RATE_LIMIT_MAX: '500',
  JWT_SIGNING_SECRET: 'integration-test-jwt-secret-32-chars!',
});

const passThroughLimiter: RequestHandler = (_req, _res, next) => next();

// Fixed reference time: Monday 2026-12-14 09:00:00 IST
const FIXED_NOW_UTC = istDateTimeToUtc('2026-12-14', '09:00');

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

interface SessionCreds {
  userId: string;
  profileId: string;
  rawHeader: string;
  csrf: string;
}

async function registerPatientSession(
  app: Express,
  fullName: string,
  email: string,
): Promise<SessionCreds> {
  const res = await request(app).post('/api/v1/auth/register').send({
    fullName,
    email,
    password: 'PatientStrongPass123!',
  });
  expect(res.status).toBe(201);
  const cookies = extractCookies(res.headers['set-cookie']);
  return {
    userId: res.body.user.id as string,
    profileId: res.body.user.patientProfile.id as string,
    rawHeader: cookies.rawHeader,
    csrf: cookies.map[CSRF_COOKIE_NAME] ?? '',
  };
}

async function provisionAndLoginDoctor(
  app: Express,
  fullName: string,
  email: string,
  specialization: string,
): Promise<SessionCreds> {
  const doc = await provisionDoctor(prisma, {
    fullName,
    email,
    password: 'DoctorStrongPass123!',
    specialization,
  });
  const loginRes = await request(app)
    .post('/api/v1/auth/login')
    .send({ email, password: 'DoctorStrongPass123!' });
  expect(loginRes.status).toBe(200);
  const cookies = extractCookies(loginRes.headers['set-cookie']);

  // Set full Monday-Saturday 09:00-17:00 schedule
  const weeklyRes = await request(app)
    .put('/api/v1/doctor/schedule/weekly')
    .set('Cookie', cookies.rawHeader)
    .set(CSRF_HEADER_NAME, cookies.map[CSRF_COOKIE_NAME] ?? '')
    .send({
      windows: [1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
        dayOfWeek,
        startTimeIst: '09:00',
        endTimeIst: '17:00',
        isActive: true,
      })),
    });
  expect(weeklyRes.status).toBe(200);

  return {
    userId: doc.userId,
    profileId: doc.doctorProfile.id,
    rawHeader: cookies.rawHeader,
    csrf: cookies.map[CSRF_COOKIE_NAME] ?? '',
  };
}

beforeEach(async () => {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE "appointments", "audit_logs", "blocked_slots", "holidays", "schedule_exceptions", "doctor_weekly_schedules", "refresh_sessions", "patient_profiles", "doctor_profiles", "users" CASCADE;',
  );
});

afterAll(async () => {
  await disconnectDatabase(prisma);
});

describe('Milestone 4 Appointment Booking, Exclusion Constraints & Queue Integration', () => {
  it('enforces the 6 mandatory booking, overlap, adjacent, cancellation, and concurrency scenarios', async () => {
    const app = buildTestApp();
    const patA = await registerPatientSession(
      app,
      'Aarav Synthetic',
      'aarav@example.invalid',
    );
    const patB = await registerPatientSession(
      app,
      'Bhavna Synthetic',
      'bhavna@example.invalid',
    );
    const doc1 = await provisionAndLoginDoctor(
      app,
      'Dr. One Synthetic',
      'dr.one@example.invalid',
      'Cardiology',
    );
    const doc2 = await provisionAndLoginDoctor(
      app,
      'Dr. Two Synthetic',
      'dr.two@example.invalid',
      'Neurology',
    );

    const slot1000 = istDateTimeToUtc('2026-12-14', '10:00').toISOString();
    const slot1030 = istDateTimeToUtc('2026-12-14', '10:30').toISOString();
    const slot1100 = istDateTimeToUtc('2026-12-14', '11:00').toISOString();
    const slot1200 = istDateTimeToUtc('2026-12-14', '12:00').toISOString();

    // 1. Same patient, different doctors, same day, non-overlapping -> both succeed
    const bookDoc1 = await request(app)
      .post('/api/v1/appointments')
      .set('Cookie', patA.rawHeader)
      .set(CSRF_HEADER_NAME, patA.csrf)
      .send({ doctorId: doc1.profileId, slotStartAt: slot1000 });
    expect(bookDoc1.status).toBe(201);
    const appt1Id = bookDoc1.body.appointment.id as string;

    const bookDoc2Later = await request(app)
      .post('/api/v1/appointments')
      .set('Cookie', patA.rawHeader)
      .set(CSRF_HEADER_NAME, patA.csrf)
      .send({ doctorId: doc2.profileId, slotStartAt: slot1100 });
    expect(bookDoc2Later.status).toBe(201);

    // 2. Same patient, different doctors, overlapping time -> 409 PATIENT_APPOINTMENT_OVERLAP
    const overlapDifferentDoc = await request(app)
      .post('/api/v1/appointments')
      .set('Cookie', patA.rawHeader)
      .set(CSRF_HEADER_NAME, patA.csrf)
      .send({ doctorId: doc2.profileId, slotStartAt: slot1000 });
    expect(overlapDifferentDoc.status).toBe(409);
    expect(overlapDifferentDoc.body.error.code).toBe('PATIENT_APPOINTMENT_OVERLAP');

    // 3. Same patient, same doctor, overlapping time -> 409 conflict
    const overlapSameDoc = await request(app)
      .post('/api/v1/appointments')
      .set('Cookie', patA.rawHeader)
      .set(CSRF_HEADER_NAME, patA.csrf)
      .send({ doctorId: doc1.profileId, slotStartAt: slot1000 });
    expect(overlapSameDoc.status).toBe(409);
    expect(['SLOT_CONFLICT', 'PATIENT_APPOINTMENT_OVERLAP']).toContain(
      overlapSameDoc.body.error.code,
    );

    // 4. Adjacent appointment [10:30, 11:00) next to [10:00, 10:30) and [11:00, 11:30) -> succeeds!
    const adjacentBook = await request(app)
      .post('/api/v1/appointments')
      .set('Cookie', patA.rawHeader)
      .set(CSRF_HEADER_NAME, patA.csrf)
      .send({ doctorId: doc1.profileId, slotStartAt: slot1030 });
    expect(adjacentBook.status).toBe(201);

    // Live availability endpoint now marks 10:00 and 10:30 unavailable for doc1
    const liveSlots = await request(app)
      .get(`/api/v1/doctors/${doc1.profileId}/slots?date=2026-12-14`)
      .set('Cookie', patB.rawHeader);
    expect(liveSlots.status).toBe(200);
    expect(liveSlots.body.availabilityStatus).toBe('live');
    expect(
      liveSlots.body.slots.find(
        (s: { startTimeIst: string }) => s.startTimeIst === '10:00',
      )?.available,
    ).toBe(false);

    // 5. Cancelled appointment releases its interval for both doctor and patient
    const cancelRes = await request(app)
      .patch(`/api/v1/appointments/${appt1Id}/cancel`)
      .set('Cookie', patA.rawHeader)
      .set(CSRF_HEADER_NAME, patA.csrf)
      .send({ reason: 'Timing changed' });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.appointment.status).toBe('CANCELLED');

    const rebookByOtherPatient = await request(app)
      .post('/api/v1/appointments')
      .set('Cookie', patB.rawHeader)
      .set(CSRF_HEADER_NAME, patB.csrf)
      .send({ doctorId: doc1.profileId, slotStartAt: slot1000 });
    expect(rebookByOtherPatient.status).toBe(201);

    // Patient A can also re-book 10:00 with doc2 now that appt1 was cancelled
    const rebookPatAOtherDoc = await request(app)
      .post('/api/v1/appointments')
      .set('Cookie', patA.rawHeader)
      .set(CSRF_HEADER_NAME, patA.csrf)
      .send({ doctorId: doc2.profileId, slotStartAt: slot1000 });
    expect(rebookPatAOtherDoc.status).toBe(201);

    // 6a. Concurrent booking race: two patients book doc1 at 12:00 -> 1x 201, 1x 409 SLOT_CONFLICT
    const [raceDocA, raceDocB] = await Promise.all([
      request(app)
        .post('/api/v1/appointments')
        .set('Cookie', patA.rawHeader)
        .set(CSRF_HEADER_NAME, patA.csrf)
        .send({ doctorId: doc1.profileId, slotStartAt: slot1200 }),
      request(app)
        .post('/api/v1/appointments')
        .set('Cookie', patB.rawHeader)
        .set(CSRF_HEADER_NAME, patB.csrf)
        .send({ doctorId: doc1.profileId, slotStartAt: slot1200 }),
    ]);
    const docRaceStatuses = [raceDocA.status, raceDocB.status].sort();
    expect(docRaceStatuses).toEqual([201, 409]);
    const docRaceLoser = raceDocA.status === 409 ? raceDocA : raceDocB;
    expect(docRaceLoser.body.error.code).toBe('SLOT_CONFLICT');

    // 6b. Concurrent booking race: same patient (patB) books doc1 and doc2 at 14:00 -> 1x 201, 1x 409 PATIENT_APPOINTMENT_OVERLAP
    const slot1400 = istDateTimeToUtc('2026-12-14', '14:00').toISOString();
    const [racePat1, racePat2] = await Promise.all([
      request(app)
        .post('/api/v1/appointments')
        .set('Cookie', patB.rawHeader)
        .set(CSRF_HEADER_NAME, patB.csrf)
        .send({ doctorId: doc1.profileId, slotStartAt: slot1400 }),
      request(app)
        .post('/api/v1/appointments')
        .set('Cookie', patB.rawHeader)
        .set(CSRF_HEADER_NAME, patB.csrf)
        .send({ doctorId: doc2.profileId, slotStartAt: slot1400 }),
    ]);
    const patRaceStatuses = [racePat1.status, racePat2.status].sort();
    expect(patRaceStatuses).toEqual([201, 409]);
    const patRaceLoser = racePat1.status === 409 ? racePat1 : racePat2;
    expect(patRaceLoser.body.error.code).toBe('PATIENT_APPOINTMENT_OVERLAP');
  });

  it('enforces PostgreSQL GiST exclusion & duration CHECK constraints directly at DB level', async () => {
    const app = buildTestApp();
    const pat = await registerPatientSession(
      app,
      'Direct DB Test',
      'dbcheck@example.invalid',
    );
    const doc1 = await provisionAndLoginDoctor(
      app,
      'Dr. DB One',
      'dr.db1@example.invalid',
      'General',
    );
    const doc2 = await provisionAndLoginDoctor(
      app,
      'Dr. DB Two',
      'dr.db2@example.invalid',
      'ENT',
    );

    const s1000 = istDateTimeToUtc('2026-12-14', '10:00');
    const s1030 = istDateTimeToUtc('2026-12-14', '10:30');
    const s1015 = istDateTimeToUtc('2026-12-14', '10:15');
    const s1045 = istDateTimeToUtc('2026-12-14', '10:45');

    // Invalid duration (45 minutes) rejected by appointments_duration_30m_check
    await expect(
      prisma.$executeRaw`
        INSERT INTO "appointments" ("id", "patient_id", "doctor_id", "slot_start_at", "slot_end_at", "updated_at")
        VALUES (gen_random_uuid(), ${pat.profileId}::uuid, ${doc1.profileId}::uuid, ${s1000}, ${s1045}, NOW())
      `,
    ).rejects.toThrow(/appointments_duration_30m_check/);

    // Insert valid [10:00, 10:30) for pat + doc1
    await prisma.$executeRaw`
      INSERT INTO "appointments" ("id", "patient_id", "doctor_id", "slot_start_at", "slot_end_at", "updated_at")
      VALUES (gen_random_uuid(), ${pat.profileId}::uuid, ${doc1.profileId}::uuid, ${s1000}, ${s1030}, NOW())
    `;

    // Partial overlap [10:15, 10:45) for same patient with doc2 rejected by appointments_patient_no_active_overlap
    await expect(
      prisma.$executeRaw`
        INSERT INTO "appointments" ("id", "patient_id", "doctor_id", "slot_start_at", "slot_end_at", "updated_at")
        VALUES (gen_random_uuid(), ${pat.profileId}::uuid, ${doc2.profileId}::uuid, ${s1015}, ${s1045}, NOW())
      `,
    ).rejects.toThrow(/appointments_patient_no_active_overlap/);

    // Partial overlap [10:15, 10:45) for another patient with doc1 rejected by appointments_doctor_no_active_overlap
    const pat2 = await registerPatientSession(
      app,
      'Direct DB Two',
      'dbcheck2@example.invalid',
    );
    await expect(
      prisma.$executeRaw`
        INSERT INTO "appointments" ("id", "patient_id", "doctor_id", "slot_start_at", "slot_end_at", "updated_at")
        VALUES (gen_random_uuid(), ${pat2.profileId}::uuid, ${doc1.profileId}::uuid, ${s1015}, ${s1045}, NOW())
      `,
    ).rejects.toThrow(/appointments_doctor_no_active_overlap/);

    // CANCELLED appointments are excluded by the WHERE (status <> 'CANCELLED') predicate on both constraints
    await prisma.$executeRaw`
      INSERT INTO "appointments" ("id", "patient_id", "doctor_id", "slot_start_at", "slot_end_at", "status", "updated_at")
      VALUES (gen_random_uuid(), ${pat.profileId}::uuid, ${doc1.profileId}::uuid, ${s1015}, ${s1045}, 'CANCELLED', NOW())
    `;
  });

  it('enforces patient isolation, doctor ownership, lifecycle transitions, doctor cancellation of checked-in appointments, and schedule conflict guards', async () => {
    let currentNow = istDateTimeToUtc('2026-12-14', '09:00');
    const app = buildTestApp(() => currentNow);

    const patA = await registerPatientSession(app, 'Pat A', 'pata@example.invalid');
    const patB = await registerPatientSession(app, 'Pat B', 'patb@example.invalid');
    const docA = await provisionAndLoginDoctor(
      app,
      'Dr. Alpha',
      'alpha@example.invalid',
      'General',
    );
    const docB = await provisionAndLoginDoctor(
      app,
      'Dr. Beta',
      'beta@example.invalid',
      'Dermatology',
    );

    const slot1000 = istDateTimeToUtc('2026-12-14', '10:00').toISOString();
    const slot1100 = istDateTimeToUtc('2026-12-14', '11:00').toISOString();

    // Doctor cannot call patient booking endpoint
    const docBookAttempt = await request(app)
      .post('/api/v1/appointments')
      .set('Cookie', docA.rawHeader)
      .set(CSRF_HEADER_NAME, docA.csrf)
      .send({ doctorId: docA.profileId, slotStartAt: slot1000 });
    expect(docBookAttempt.status).toBe(403);

    const b1 = await request(app)
      .post('/api/v1/appointments')
      .set('Cookie', patA.rawHeader)
      .set(CSRF_HEADER_NAME, patA.csrf)
      .send({ doctorId: docA.profileId, slotStartAt: slot1000 });
    expect(b1.status).toBe(201);
    const appt1Id = b1.body.appointment.id as string;

    const b2 = await request(app)
      .post('/api/v1/appointments')
      .set('Cookie', patA.rawHeader)
      .set(CSRF_HEADER_NAME, patA.csrf)
      .send({ doctorId: docA.profileId, slotStartAt: slot1100 });
    expect(b2.status).toBe(201);
    const appt2Id = b2.body.appointment.id as string;

    // Patient B isolation checks
    const patBRead = await request(app)
      .get(`/api/v1/appointments/${appt1Id}`)
      .set('Cookie', patB.rawHeader);
    expect(patBRead.status).toBe(403);

    const patBCancel = await request(app)
      .patch(`/api/v1/appointments/${appt1Id}/cancel`)
      .set('Cookie', patB.rawHeader)
      .set(CSRF_HEADER_NAME, patB.csrf)
      .send({});
    expect(patBCancel.status).toBe(403);

    const patBHistory = await request(app)
      .get('/api/v1/appointments/me')
      .set('Cookie', patB.rawHeader);
    expect(patBHistory.status).toBe(200);
    expect(patBHistory.body.appointments).toEqual([]);

    // Doctor B cannot view/update/cancel Doctor A's appointment
    const docBStart = await request(app)
      .patch(`/api/v1/doctor/appointments/${appt1Id}/status`)
      .set('Cookie', docB.rawHeader)
      .set(CSRF_HEADER_NAME, docB.csrf)
      .send({ status: 'CHECKED_IN' });
    expect(docBStart.status).toBe(403);

    // Doctor A queue ordered by slotStartAt
    const queueRes = await request(app)
      .get('/api/v1/doctor/appointments?date=2026-12-14')
      .set('Cookie', docA.rawHeader);
    expect(queueRes.status).toBe(200);
    expect(queueRes.body.appointments.map((a: { id: string }) => a.id)).toEqual([
      appt1Id,
      appt2Id,
    ]);

    // Invalid lifecycle jump BOOKED -> COMPLETED rejected 409
    const invalidJump = await request(app)
      .patch(`/api/v1/doctor/appointments/${appt1Id}/status`)
      .set('Cookie', docA.rawHeader)
      .set(CSRF_HEADER_NAME, docA.csrf)
      .send({ status: 'COMPLETED' });
    expect(invalidJump.status).toBe(409);

    // Valid check-in on appt1
    const checkInRes = await request(app)
      .post(`/api/v1/doctor/appointments/${appt1Id}/check-in`)
      .set('Cookie', docA.rawHeader)
      .set(CSRF_HEADER_NAME, docA.csrf);
    expect(checkInRes.status).toBe(200);
    expect(checkInRes.body.appointment.status).toBe('CHECKED_IN');

    // Patient cannot cancel CHECKED_IN appointment
    const patCancelCheckedIn = await request(app)
      .patch(`/api/v1/appointments/${appt1Id}/cancel`)
      .set('Cookie', patA.rawHeader)
      .set(CSRF_HEADER_NAME, patA.csrf)
      .send({});
    expect(patCancelCheckedIn.status).toBe(409);

    // Doctor CAN cancel CHECKED_IN appointment and audit log is recorded
    const docCancelCheckedIn = await request(app)
      .patch(`/api/v1/appointments/${appt1Id}/cancel`)
      .set('Cookie', docA.rawHeader)
      .set(CSRF_HEADER_NAME, docA.csrf)
      .send({ reason: 'Doctor emergency' });
    expect(docCancelCheckedIn.status).toBe(200);
    expect(docCancelCheckedIn.body.appointment.status).toBe('CANCELLED');

    const cancelAudit = await prisma.auditLog.findFirst({
      where: {
        action: 'APPOINTMENT_CANCELLED',
        resourceId: appt1Id,
      },
    });
    expect(cancelAudit?.actorRole).toBe('DOCTOR');

    // Schedule conflict protection while appt2 (11:00-11:30) is active:
    // 1. Block overlapping 11:00-11:30 rejected 409
    const blockConflict = await request(app)
      .post('/api/v1/doctor/schedule/blocks')
      .set('Cookie', docA.rawHeader)
      .set(CSRF_HEADER_NAME, docA.csrf)
      .send({
        startAt: istDateTimeToUtc('2026-12-14', '11:00').toISOString(),
        endAt: istDateTimeToUtc('2026-12-14', '11:30').toISOString(),
      });
    expect(blockConflict.status).toBe(409);
    expect(blockConflict.body.error.code).toBe('BLOCK_CONFLICTS_WITH_APPOINTMENT');

    // 2. Weekly schedule narrowing Monday to 09:00-11:00 rejected 409
    const weeklyConflict = await request(app)
      .put('/api/v1/doctor/schedule/weekly')
      .set('Cookie', docA.rawHeader)
      .set(CSRF_HEADER_NAME, docA.csrf)
      .send({
        windows: [{ dayOfWeek: 1, startTimeIst: '09:00', endTimeIst: '11:00' }],
      });
    expect(weeklyConflict.status).toBe(409);
    expect(weeklyConflict.body.error.code).toBe('SCHEDULE_CONFLICTS_WITH_APPOINTMENT');

    // 3. Unavailable exception on 2026-12-14 rejected 409
    const excConflict = await request(app)
      .post('/api/v1/doctor/schedule/exceptions')
      .set('Cookie', docA.rawHeader)
      .set(CSRF_HEADER_NAME, docA.csrf)
      .send({ exceptionDateIst: '2026-12-14', isAvailable: false });
    expect(excConflict.status).toBe(409);

    // 4. Doctor holiday & clinic-wide holiday on 2026-12-14 rejected 409
    const docHolConflict = await request(app)
      .post('/api/v1/doctor/schedule/holidays')
      .set('Cookie', docA.rawHeader)
      .set(CSRF_HEADER_NAME, docA.csrf)
      .send({ holidayDateIst: '2026-12-14' });
    expect(docHolConflict.status).toBe(409);

    await expect(
      createClinicHoliday(prisma, { holidayDateIst: '2026-12-14' }),
    ).rejects.toThrow(ConflictError);

    // Advance time past 11:00 IST: patient cancellation of appt2 must fail 422
    currentNow = istDateTimeToUtc('2026-12-14', '11:00');
    const lateCancelByPatient = await request(app)
      .patch(`/api/v1/appointments/${appt2Id}/cancel`)
      .set('Cookie', patA.rawHeader)
      .set(CSRF_HEADER_NAME, patA.csrf)
      .send({});
    expect(lateCancelByPatient.status).toBe(422);
    expect(lateCancelByPatient.body.error.code).toBe('CANCELLATION_WINDOW_CLOSED');

    // Doctor completes appt2 lifecycle: CHECKED_IN -> IN_PROGRESS -> COMPLETED
    await request(app)
      .post(`/api/v1/doctor/appointments/${appt2Id}/check-in`)
      .set('Cookie', docA.rawHeader)
      .set(CSRF_HEADER_NAME, docA.csrf);
    await request(app)
      .post(`/api/v1/doctor/appointments/${appt2Id}/start`)
      .set('Cookie', docA.rawHeader)
      .set(CSRF_HEADER_NAME, docA.csrf);
    const completeRes = await request(app)
      .post(`/api/v1/doctor/appointments/${appt2Id}/complete`)
      .set('Cookie', docA.rawHeader)
      .set(CSRF_HEADER_NAME, docA.csrf);
    expect(completeRes.status).toBe(200);
    expect(completeRes.body.appointment.status).toBe('COMPLETED');
  });
});
