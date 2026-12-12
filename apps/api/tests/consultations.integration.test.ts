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
import { istDateTimeToUtc } from '../src/lib/timezone.js';
import type {
  ConsultationSummarizer,
  ConsultationSummarizerInput,
} from '../src/modules/ai-summary/aiSummary.service.js';
import { provisionDoctor } from '../src/modules/doctors/doctorProvisioning.service.js';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error(
    'DATABASE_URL must be set to run PostgreSQL consultation integration tests (npm run test:integration).',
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
  AI_RATE_LIMIT_MAX: '100',
  AI_REQUEST_TIMEOUT_MS: '500',
  JWT_SIGNING_SECRET: 'integration-test-jwt-secret-32-chars!',
});

const passThroughLimiter: RequestHandler = (_req, _res, next) => next();
const FIXED_NOW_UTC = istDateTimeToUtc('2026-12-14', '09:00');

function buildTestApp(options: {
  summarizer?: ConsultationSummarizer;
  nowProvider?: () => Date;
} = {}): Express {
  return createApp({
    config,
    logger: pino({ level: 'silent' }),
    prisma,
    checkDatabaseReadiness: () => checkDatabaseConnection(prisma),
    authRateLimiter: passThroughLimiter,
    aiRateLimiter: passThroughLimiter,
    summarizer: options.summarizer,
    nowProvider: options.nowProvider ?? (() => FIXED_NOW_UTC),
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
    if (!firstPart) continue;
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

async function setupDoctorAndPatientAppointment(app: Express): Promise<{
  doctorA: SessionCreds;
  doctorB: SessionCreds;
  patient: SessionCreds;
  appointmentId: string;
}> {
  const docA = await provisionDoctor(prisma, {
    fullName: 'Dr. Ananya Consult',
    email: 'ananya.consult@example.invalid',
    password: 'DoctorStrongPass123!',
    specialization: 'General Medicine',
  });
  const docB = await provisionDoctor(prisma, {
    fullName: 'Dr. Vikram Other',
    email: 'vikram.other@example.invalid',
    password: 'DoctorStrongPass123!',
    specialization: 'Cardiology',
  });

  const loginDoc = async (email: string, profileId: string, userId: string): Promise<SessionCreds> => {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password: 'DoctorStrongPass123!' });
    expect(res.status).toBe(200);
    const cookies = extractCookies(res.headers['set-cookie']);
    return {
      userId,
      profileId,
      rawHeader: cookies.rawHeader,
      csrf: cookies.map[CSRF_COOKIE_NAME] ?? '',
    };
  };

  const doctorA = await loginDoc('ananya.consult@example.invalid', docA.doctorProfile.id, docA.userId);
  const doctorB = await loginDoc('vikram.other@example.invalid', docB.doctorProfile.id, docB.userId);

  const weeklyRes = await request(app)
    .put('/api/v1/doctor/schedule/weekly')
    .set('Cookie', doctorA.rawHeader)
    .set(CSRF_HEADER_NAME, doctorA.csrf)
    .send({
      windows: [1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
        dayOfWeek,
        startTimeIst: '09:00',
        endTimeIst: '17:00',
        isActive: true,
      })),
    });
  expect(weeklyRes.status).toBe(200);

  const regPat = await request(app).post('/api/v1/auth/register').send({
    fullName: 'Synthetic Consult Patient',
    email: 'consult.patient@example.invalid',
    phone: '+91 98000 55555',
    password: 'PatientStrongPass123!',
  });
  expect(regPat.status).toBe(201);
  const patCookies = extractCookies(regPat.headers['set-cookie']);
  const patient: SessionCreds = {
    userId: regPat.body.user.id as string,
    profileId: regPat.body.user.patientProfile.id as string,
    rawHeader: patCookies.rawHeader,
    csrf: patCookies.map[CSRF_COOKIE_NAME] ?? '',
  };

  const bookRes = await request(app)
    .post('/api/v1/appointments')
    .set('Cookie', patient.rawHeader)
    .set(CSRF_HEADER_NAME, patient.csrf)
    .send({
      doctorId: doctorA.profileId,
      slotStartAt: istDateTimeToUtc('2026-12-14', '10:00').toISOString(),
    });
  expect(bookRes.status).toBe(201);

  return {
    doctorA,
    doctorB,
    patient,
    appointmentId: bookRes.body.appointment.id as string,
  };
}

beforeEach(async () => {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE "ai_summaries", "consultation_notes", "appointments", "audit_logs", "blocked_slots", "holidays", "schedule_exceptions", "doctor_weekly_schedules", "refresh_sessions", "patient_profiles", "doctor_profiles", "users" CASCADE;',
  );
});

afterAll(async () => {
  await disconnectDatabase(prisma);
});

describe('Milestone 6 Consultation Notes & AI Summary PostgreSQL Integration', () => {
  it('enforces appointment status, cross-doctor/patient isolation, manual AI generation, PII minimization, and review lifecycle', async () => {
    const capturedInputs: ConsultationSummarizerInput[] = [];
    const spySummarizer: ConsultationSummarizer = {
      providerName: 'spy-mock',
      async summarize(input) {
        capturedInputs.push(input);
        return {
          summaryText:
            '## Chief Complaint\nPatient discussed seasonal cough.\n\n## Discussion\nNotes recorded.\n\n## Follow-up Plan\nReview in 7 days.',
          modelIdentifier: 'spy-model-1',
        };
      },
    };

    const app = buildTestApp({ summarizer: spySummarizer });
    const { doctorA, doctorB, patient, appointmentId } =
      await setupDoctorAndPatientAppointment(app);

    const rawText = 'Patient reports 3-day dry cough; vitals stable at visit.';

    // BOOKED -> rejected (409)
    const noteWhenBooked = await request(app)
      .put(`/api/v1/doctor/appointments/${appointmentId}/notes`)
      .set('Cookie', doctorA.rawHeader)
      .set(CSRF_HEADER_NAME, doctorA.csrf)
      .send({ rawNotes: rawText });
    expect(noteWhenBooked.status).toBe(409);
    expect(noteWhenBooked.body.error.code).toBe('INVALID_APPOINTMENT_STATUS');

    // Cross-doctor GET before any notes exist -> 403 (not 200 or 404 probe leak)
    const docBGetEarly = await request(app)
      .get(`/api/v1/doctor/appointments/${appointmentId}/consultation`)
      .set('Cookie', doctorB.rawHeader);
    expect(docBGetEarly.status).toBe(403);

    // Patient access -> 403
    const patGet = await request(app)
      .get(`/api/v1/doctor/appointments/${appointmentId}/consultation`)
      .set('Cookie', patient.rawHeader);
    expect(patGet.status).toBe(403);

    // Transition BOOKED -> CHECKED_IN -> IN_PROGRESS
    const checkIn = await request(app)
      .post(`/api/v1/doctor/appointments/${appointmentId}/check-in`)
      .set('Cookie', doctorA.rawHeader)
      .set(CSRF_HEADER_NAME, doctorA.csrf)
      .send({});
    expect(checkIn.status).toBe(200);

    const start = await request(app)
      .post(`/api/v1/doctor/appointments/${appointmentId}/start`)
      .set('Cookie', doctorA.rawHeader)
      .set(CSRF_HEADER_NAME, doctorA.csrf)
      .send({});
    expect(start.status).toBe(200);

    // Doctor A creates consultation note (201)
    const createNote = await request(app)
      .put(`/api/v1/doctor/appointments/${appointmentId}/notes`)
      .set('Cookie', doctorA.rawHeader)
      .set(CSRF_HEADER_NAME, doctorA.csrf)
      .send({ rawNotes: rawText });
    expect(createNote.status).toBe(201);
    expect(createNote.body.consultationNote.rawNotes).toBe(rawText);
    expect(createNote.body.aiSummary).toBeNull();

    // Cross-doctor cannot read or modify saved notes or trigger AI
    expect(
      (
        await request(app)
          .get(`/api/v1/doctor/appointments/${appointmentId}/consultation`)
          .set('Cookie', doctorB.rawHeader)
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .put(`/api/v1/doctor/appointments/${appointmentId}/notes`)
          .set('Cookie', doctorB.rawHeader)
          .set(CSRF_HEADER_NAME, doctorB.csrf)
          .send({ rawNotes: 'Tampered' })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .post(`/api/v1/doctor/appointments/${appointmentId}/ai-summary/generate`)
          .set('Cookie', doctorB.rawHeader)
          .set(CSRF_HEADER_NAME, doctorB.csrf)
          .send({})
      ).status,
    ).toBe(403);

    // Manual AI trigger
    const genRes = await request(app)
      .post(`/api/v1/doctor/appointments/${appointmentId}/ai-summary/generate`)
      .set('Cookie', doctorA.rawHeader)
      .set(CSRF_HEADER_NAME, doctorA.csrf)
      .send({});
    expect(genRes.status).toBe(200);
    expect(genRes.body.aiSummary.reviewStatus).toBe('PENDING_REVIEW');
    expect(genRes.body.aiSummary.providerName).toBe('spy-mock');
    expect(genRes.body.consultationNote.rawNotes).toBe(rawText);

    // Verify PII minimization & IST date sent to summarizer
    expect(capturedInputs).toHaveLength(1);
    expect(capturedInputs[0]?.appointmentContext?.visitDateIst).toBe('2026-12-14');
    const serializedContext = JSON.stringify(capturedInputs[0]);
    expect(serializedContext).not.toContain('Synthetic Consult Patient');
    expect(serializedContext).not.toContain('consult.patient@example.invalid');
    expect(serializedContext).not.toContain('98000 55555');

    // Doctor edits and approves summary
    const editedText =
      '## Chief Complaint\n3-day dry cough.\n\n## Discussion\nStable vitals noted.\n\n## Follow-up Plan\nDoctor-approved follow-up in 1 week.';
    const reviewRes = await request(app)
      .put(`/api/v1/doctor/appointments/${appointmentId}/ai-summary/review`)
      .set('Cookie', doctorA.rawHeader)
      .set(CSRF_HEADER_NAME, doctorA.csrf)
      .send({ editedSummary: editedText });
    expect(reviewRes.status).toBe(200);
    expect(reviewRes.body.aiSummary.reviewStatus).toBe('REVIEWED');
    expect(reviewRes.body.aiSummary.editedSummary).toBe(editedText);
    expect(reviewRes.body.aiSummary.reviewedByDoctorId).toBe(doctorA.profileId);

    // Cannot regenerate once REVIEWED (409 ALREADY_REVIEWED)
    const regenAfterReview = await request(app)
      .post(`/api/v1/doctor/appointments/${appointmentId}/ai-summary/generate`)
      .set('Cookie', doctorA.rawHeader)
      .set(CSRF_HEADER_NAME, doctorA.csrf)
      .send({});
    expect(regenAfterReview.status).toBe(409);
    expect(regenAfterReview.body.error.code).toBe('ALREADY_REVIEWED');

    // Verify original rawNotes remained untouched and audit logs contain no raw text
    const noteRow = await prisma.consultationNote.findUnique({ where: { appointmentId } });
    expect(noteRow?.rawNotes).toBe(rawText);

    const audits = await prisma.auditLog.findMany({
      where: {
        action: {
          in: [
            'CONSULTATION_NOTE_CREATED',
            'AI_SUMMARY_GENERATED',
            'AI_SUMMARY_REVIEWED',
          ],
        },
      },
    });
    expect(audits).toHaveLength(3);
    expect(JSON.stringify(audits)).not.toContain(rawText);
    expect(JSON.stringify(audits)).not.toContain(editedText);
  });

  it('preserves original consultation notes on AI timeout, transient retry failure, and safety violation', async () => {
    let attempts = 0;
    const flakyTimeoutSummarizer: ConsultationSummarizer = {
      providerName: 'flaky-timeout',
      async summarize() {
        attempts += 1;
        await new Promise((resolve) => setTimeout(resolve, 1_200));
        return { summaryText: 'Late response', modelIdentifier: 'slow-1' };
      },
    };

    const appTimeout = buildTestApp({ summarizer: flakyTimeoutSummarizer });
    const { doctorA, appointmentId } = await setupDoctorAndPatientAppointment(appTimeout);

    await request(appTimeout)
      .post(`/api/v1/doctor/appointments/${appointmentId}/check-in`)
      .set('Cookie', doctorA.rawHeader)
      .set(CSRF_HEADER_NAME, doctorA.csrf)
      .send({});
    await request(appTimeout)
      .post(`/api/v1/doctor/appointments/${appointmentId}/start`)
      .set('Cookie', doctorA.rawHeader)
      .set(CSRF_HEADER_NAME, doctorA.csrf)
      .send({});

    const originalNotes = 'Original preserved clinical assessment text.';
    const saveRes = await request(appTimeout)
      .put(`/api/v1/doctor/appointments/${appointmentId}/notes`)
      .set('Cookie', doctorA.rawHeader)
      .set(CSRF_HEADER_NAME, doctorA.csrf)
      .send({ rawNotes: originalNotes });
    expect(saveRes.status).toBe(201);

    // Timeout (>500ms test config) -> 503 + FAILED state + rawNotes unchanged
    const timeoutRes = await request(appTimeout)
      .post(`/api/v1/doctor/appointments/${appointmentId}/ai-summary/generate`)
      .set('Cookie', doctorA.rawHeader)
      .set(CSRF_HEADER_NAME, doctorA.csrf)
      .send({});
    expect(timeoutRes.status).toBe(503);
    expect(timeoutRes.body.error.code).toBe('AI_PROVIDER_UNAVAILABLE');
    expect(attempts).toBe(2); // initial attempt + 1 bounded retry

    const afterTimeout = await request(appTimeout)
      .get(`/api/v1/doctor/appointments/${appointmentId}/consultation`)
      .set('Cookie', doctorA.rawHeader);
    expect(afterTimeout.status).toBe(200);
    expect(afterTimeout.body.consultationNote.rawNotes).toBe(originalNotes);
    expect(afterTimeout.body.aiSummary.reviewStatus).toBe('FAILED');

    // Cannot approve a FAILED summary
    const reviewFailed = await request(appTimeout)
      .put(`/api/v1/doctor/appointments/${appointmentId}/ai-summary/review`)
      .set('Cookie', doctorA.rawHeader)
      .set(CSRF_HEADER_NAME, doctorA.csrf)
      .send({ editedSummary: 'Should fail' });
    expect(reviewFailed.status).toBe(409);
    expect(reviewFailed.body.error.code).toBe('SUMMARY_FAILED');

    // Safety-violating provider output -> 502 + rawNotes unchanged
    const unsafeApp = buildTestApp({
      summarizer: {
        providerName: 'unsafe-mock',
        async summarize() {
          return {
            summaryText: 'Diagnosis: Acute bronchitis. Prescribed Azithromycin 500mg.',
            modelIdentifier: 'unsafe-1',
          };
        },
      },
    });
    const safetyFailRes = await request(unsafeApp)
      .post(`/api/v1/doctor/appointments/${appointmentId}/ai-summary/generate`)
      .set('Cookie', doctorA.rawHeader)
      .set(CSRF_HEADER_NAME, doctorA.csrf)
      .send({});
    expect(safetyFailRes.status).toBe(502);
    expect(safetyFailRes.body.error.code).toBe('AI_PROVIDER_ERROR');

    const failedAudit = await prisma.auditLog.findMany({
      where: { action: 'AI_SUMMARY_FAILED' },
    });
    expect(failedAudit.length).toBeGreaterThanOrEqual(2);

    const preservedRow = await prisma.consultationNote.findUnique({
      where: { appointmentId },
    });
    expect(preservedRow?.rawNotes).toBe(originalNotes);
  });
});

