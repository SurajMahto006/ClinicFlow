import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AppointmentStatus, PrismaClient } from '@prisma/client';
import {
  APPOINTMENT_DURATION_MINUTES,
  MAX_BOOKING_HORIZON_DAYS,
  MIN_BOOKING_NOTICE_MINUTES,
  passwordPolicySchema,
  timeStringToMinutes,
} from '@clinicflow/shared';
import { createPrismaClient, disconnectDatabase } from '../db/prisma.js';
import { hashPassword } from '../lib/password.js';
import {
  addIstDays,
  diffIstDays,
  getIstIsoWeekday,
  istDateTimeToUtc,
  istDateToPrismaDate,
  timeStringToPrismaTime,
  utcToIstDateString,
  utcToIstTimeString,
} from '../lib/timezone.js';

export const RESERVED_DEMO_EMAIL_DOMAIN = '@demo.clinicflow.invalid' as const;
export const PINNED_STAGING_NEON_HOST = 'ep-muddy-cake-bdnn8sx8.c-8.us-east-2.aws.neon.tech' as const;

const FORBIDDEN_HOST_NAMES = new Set([
  'localhost',
  '127.0.0.1',
  '::1',
  '0.0.0.0',
  'host.docker.internal',
]);

const PRIVATE_IPV4_PATTERNS = [
  /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/,
  /^192\.168\.\d{1,3}\.\d{1,3}$/,
  /^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/,
];

const UNSAFE_HOST_TOKEN_PATTERN = /(^|[.-])(prod|production|dev|development|local)([.-]|$)/i;
const UNSAFE_DB_NAME_PATTERN = /(^|[._-])(prod|production|dev|development|local)([._-]|$)/i;

export interface DemoDoctorSpec {
  key: string;
  userId: string;
  doctorId: string;
  email: string;
  fullName: string;
  specialization: string;
  qualifications: string;
  bio: string;
  weeklyWindows: Array<{
    id: string;
    dayOfWeek: number;
    startTimeIst: string;
    endTimeIst: string;
  }>;
}

export interface DemoPatientSpec {
  key: string;
  userId: string;
  patientId: string;
  email: string;
  fullName: string;
  phone: string | null;
}

export interface DemoScheduleExceptionSpec {
  id: string;
  doctorId: string;
  dateIst: string;
  isAvailable: boolean;
  startTimeIst: string | null;
  endTimeIst: string | null;
  reason: string;
}

export interface DemoHolidaySpec {
  id: string;
  doctorId: string;
  dateIst: string;
  reason: string;
}

export interface DemoBlockedSlotSpec {
  id: string;
  doctorId: string;
  dateIst: string;
  startTimeIst: string;
  endTimeIst: string;
  startAt: Date;
  endAt: Date;
  reason: string;
}

export interface DemoAppointmentSpec {
  id: string;
  doctorId: string;
  patientId: string;
  dateIst: string;
  startTimeIst: string;
  endTimeIst: string;
  slotStartAt: Date;
  slotEndAt: Date;
  status: AppointmentStatus;
  checkedInAt: Date | null;
  startedAt: Date | null;
  completedAt: Date | null;
  cancelledAt: Date | null;
  cancelledByUserId: string | null;
  cancellationReason: string | null;
  createdAt: Date;
}

export interface DemoConsultationNoteSpec {
  id: string;
  appointmentId: string;
  doctorId: string;
  patientId: string;
  rawNotes: string;
}

export interface StagingDemoPlan {
  generatedAt: Date;
  doctors: DemoDoctorSpec[];
  patients: DemoPatientSpec[];
  scheduleException: DemoScheduleExceptionSpec;
  doctorHoliday: DemoHolidaySpec;
  blockedSlots: DemoBlockedSlotSpec[];
  appointments: DemoAppointmentSpec[];
  consultationNotes: DemoConsultationNoteSpec[];
}

export interface ValidatedStagingSeedConfig {
  stagingDatabaseUrl: string;
  targetHost: string;
  demoPassword: string;
}

export interface StagingSeedResult {
  status: 'seeded';
  targetHost: string;
  doctorsCreated: number;
  doctorsExisting: number;
  patientsCreated: number;
  patientsExisting: number;
  weeklyWindowsCreated: number;
  exceptionsCreated: number;
  holidaysCreated: number;
  blockedSlotsCreated: number;
  appointmentsCreated: number;
  appointmentsSkipped: number;
  consultationNotesCreated: number;
}

/**
 * Generates a deterministic RFC-4122-shaped UUID from a constant demo key so
 * repeated runs identify the same synthetic records without duplication.
 */
export function demoUuid(key: string): string {
  const hash = createHash('sha256').update(`clinicflow-staging-demo:${key}`).digest();
  const bytes = Buffer.from(hash.subarray(0, 16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join('-');
}

export function assertReservedDemoEmail(email: string): void {
  if (!email.toLowerCase().endsWith(RESERVED_DEMO_EMAIL_DOMAIN)) {
    throw new Error(
      `Refusing non-reserved email "${email}". All demo accounts must end with ${RESERVED_DEMO_EMAIL_DOMAIN}.`,
    );
  }
}

function tryExtractHostname(rawUrl: string | undefined): string | null {
  if (!rawUrl || !rawUrl.trim()) {
    return null;
  }
  try {
    return new URL(rawUrl.trim()).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function isDisallowedHostname(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase();
  if (!normalized) {
    return true;
  }
  if (FORBIDDEN_HOST_NAMES.has(normalized)) {
    return true;
  }
  if (normalized.endsWith('.local') || normalized.endsWith('.internal')) {
    return true;
  }
  if (PRIVATE_IPV4_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return true;
  }
  if (UNSAFE_HOST_TOKEN_PATTERN.test(normalized)) {
    return true;
  }
  return !normalized.endsWith('.neon.tech');
}

/**
 * Validates explicit confirmation flags, strict pinned staging Neon hostname
 * matching, TLS enforcement, and isolation from dev/prod/local environments.
 * Never trusts a runtime-supplied hostname and never logs credentials or URLs.
 */
export function assertSafeStagingSeedEnvironment(options: {
  argv: string[];
  env: Record<string, string | undefined>;
}): ValidatedStagingSeedConfig {
  if (!options.argv.includes('--confirm-staging')) {
    throw new Error(
      'Staging demo seed aborted: explicit --confirm-staging CLI flag is required.',
    );
  }

  if (options.env.ALLOW_STAGING_DEMO_SEED !== 'true') {
    throw new Error(
      'Staging demo seed aborted: ALLOW_STAGING_DEMO_SEED=true environment variable is required.',
    );
  }

  if (options.env.NODE_ENV === 'production' && options.env.AI_PROVIDER === 'mock') {
    throw new Error(
      'Staging demo seed aborted: AI_PROVIDER=mock is not permitted with NODE_ENV=production.',
    );
  }

  const rawStagingUrl = options.env.STAGING_DATABASE_URL?.trim();
  if (!rawStagingUrl) {
    throw new Error(
      'Staging demo seed aborted: STAGING_DATABASE_URL must be set directly in the process environment.',
    );
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawStagingUrl);
  } catch {
    throw new Error('Staging demo seed aborted: STAGING_DATABASE_URL is not a valid URL.');
  }

  if (parsedUrl.protocol !== 'postgresql:' && parsedUrl.protocol !== 'postgres:') {
    throw new Error(
      'Staging demo seed aborted: STAGING_DATABASE_URL must use postgresql:// or postgres://.',
    );
  }

  if (parsedUrl.searchParams.get('sslmode') !== 'require') {
    throw new Error(
      'Staging demo seed aborted: STAGING_DATABASE_URL must include sslmode=require.',
    );
  }

  if (parsedUrl.port && parsedUrl.port !== '5432') {
    throw new Error(
      'Staging demo seed aborted: STAGING_DATABASE_URL port must be default PostgreSQL 5432.',
    );
  }

  const targetHost = parsedUrl.hostname.toLowerCase();
  if (isDisallowedHostname(targetHost)) {
    throw new Error(
      'Staging demo seed aborted: target database host rejected (local, dev, prod, or non-Neon host).',
    );
  }

  if (targetHost !== PINNED_STAGING_NEON_HOST) {
    throw new Error(
      `Staging demo seed aborted: STAGING_DATABASE_URL hostname must exactly match pinned staging host ${PINNED_STAGING_NEON_HOST}.`,
    );
  }

  const optionalOverrideHost = options.env.STAGING_DB_HOST?.trim().toLowerCase();
  if (optionalOverrideHost && optionalOverrideHost !== PINNED_STAGING_NEON_HOST) {
    throw new Error(
      `Staging demo seed aborted: STAGING_DB_HOST does not match pinned staging host ${PINNED_STAGING_NEON_HOST}.`,
    );
  }

  const dbName = parsedUrl.pathname.replace(/^\//, '').toLowerCase();
  if (!dbName || UNSAFE_DB_NAME_PATTERN.test(dbName)) {
    throw new Error(
      'Staging demo seed aborted: target database name is missing or matches an unsafe environment.',
    );
  }

  const ambientDbHost = tryExtractHostname(options.env.DATABASE_URL);
  if (ambientDbHost && ambientDbHost === targetHost) {
    throw new Error(
      'Staging demo seed aborted: DATABASE_URL also points to the target host; unset DATABASE_URL in this shell session.',
    );
  }

  const devHost = tryExtractHostname(options.env.DEV_DATABASE_URL) ?? options.env.DEV_DB_HOST?.trim().toLowerCase();
  if (devHost && devHost === targetHost) {
    throw new Error(
      'Staging demo seed aborted: target host matches development database host.',
    );
  }

  const prodHost = tryExtractHostname(options.env.PROD_DATABASE_URL) ?? options.env.PROD_DB_HOST?.trim().toLowerCase();
  if (prodHost && prodHost === targetHost) {
    throw new Error(
      'Staging demo seed aborted: target host matches production database host.',
    );
  }

  const rawPassword = options.env.DEMO_SEED_PASSWORD ?? '';
  const parsedPassword = passwordPolicySchema.safeParse(rawPassword);
  if (!parsedPassword.success) {
    throw new Error(
      'Staging demo seed aborted: DEMO_SEED_PASSWORD must satisfy password policy (minimum 10 characters).',
    );
  }

  return {
    stagingDatabaseUrl: rawStagingUrl,
    targetHost,
    demoPassword: parsedPassword.data,
  };
}

function collectPreviousOpenDates(todayIst: string, count: number): string[] {
  const result: string[] = [];
  let cursor = addIstDays(todayIst, -1);
  while (result.length < count) {
    if (getIstIsoWeekday(cursor) !== 7) {
      result.push(cursor);
    }
    cursor = addIstDays(cursor, -1);
  }
  return result.reverse();
}

function collectUpcomingOpenDates(startDateIst: string, count: number): string[] {
  const result: string[] = [];
  let cursor = startDateIst;
  while (result.length < count) {
    if (getIstIsoWeekday(cursor) !== 7) {
      result.push(cursor);
    }
    cursor = addIstDays(cursor, 1);
  }
  return result;
}

function buildDoctorSpecs(): DemoDoctorSpec[] {
  const sharmaId = demoUuid('doctor:sharma:profile');
  const raoId = demoUuid('doctor:rao:profile');

  return [
    {
      key: 'sharma',
      userId: demoUuid('doctor:sharma:user'),
      doctorId: sharmaId,
      email: 'dr.sharma@demo.clinicflow.invalid',
      fullName: 'Dr. Ananya Sharma',
      specialization: 'General Medicine',
      qualifications: 'MBBS, MD (Internal Medicine)',
      bio: 'Synthetic demo clinician focused on preventive adult medicine and chronic care follow-ups.',
      weeklyWindows: [1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
        id: demoUuid(`weekly:sharma:${dayOfWeek}`),
        dayOfWeek,
        startTimeIst: '09:00',
        endTimeIst: '17:00',
      })),
    },
    {
      key: 'rao',
      userId: demoUuid('doctor:rao:user'),
      doctorId: raoId,
      email: 'dr.rao@demo.clinicflow.invalid',
      fullName: 'Dr. Vikram Rao',
      specialization: 'Pediatrics',
      qualifications: 'MBBS, DCH, MD (Pediatrics)',
      bio: 'Synthetic demo clinician covering outpatient pediatrics and routine family wellness visits.',
      weeklyWindows: [1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
        id: demoUuid(`weekly:rao:${dayOfWeek}`),
        dayOfWeek,
        startTimeIst: '09:00',
        endTimeIst: dayOfWeek === 6 ? '13:00' : '17:00',
      })),
    },
  ];
}

function buildPatientSpecs(): DemoPatientSpec[] {
  const specs: Array<{ key: string; email: string; fullName: string; phone: string | null }> = [
    {
      key: 'aarav',
      email: 'aarav.mehta@demo.clinicflow.invalid',
      fullName: 'Aarav Mehta',
      phone: '+91 90000 00101',
    },
    {
      key: 'diya',
      email: 'diya.nair@demo.clinicflow.invalid',
      fullName: 'Diya Nair',
      phone: '+91 90000 00102',
    },
    {
      key: 'rohan',
      email: 'rohan.kulkarni@demo.clinicflow.invalid',
      fullName: 'Rohan Kulkarni',
      phone: '+91 90000 00103',
    },
    {
      key: 'meera',
      email: 'meera.iyer@demo.clinicflow.invalid',
      fullName: 'Meera Iyer',
      phone: '+91 90000 00104',
    },
    {
      key: 'kabir',
      email: 'kabir.verma@demo.clinicflow.invalid',
      fullName: 'Kabir Verma',
      phone: '+91 90000 00105',
    },
    {
      key: 'sana',
      email: 'sana.siddiqui@demo.clinicflow.invalid',
      fullName: 'Sana Siddiqui',
      phone: null,
    },
    {
      key: 'nikhil',
      email: 'nikhil.joshi@demo.clinicflow.invalid',
      fullName: 'Nikhil Joshi',
      phone: '+91 90000 00107',
    },
    {
      key: 'tara',
      email: 'tara.sen@demo.clinicflow.invalid',
      fullName: 'Tara Sen',
      phone: null,
    },
  ];

  return specs.map((spec) => ({
    ...spec,
    userId: demoUuid(`patient:${spec.key}:user`),
    patientId: demoUuid(`patient:${spec.key}:profile`),
  }));
}

function addMinutes(date: Date, minutes: number): Date {
  return new Date(date.getTime() + minutes * 60_000);
}

/**
 * Builds an internally consistent, zero-overlap staging demo plan anchored to
 * `now` in Asia/Kolkata:
 * - 2 doctors + Mon-Sat weekly schedules
 * - 8 patients
 * - 1 schedule exception, 1 doctor-specific holiday, 2 blocked windows (no conflicts)
 * - 14 appointments covering BOOKED, CHECKED_IN, IN_PROGRESS, COMPLETED, CANCELLED
 * - Consultation notes attached to COMPLETED and IN_PROGRESS visits
 */
export function buildStagingDemoPlan(now: Date = new Date()): StagingDemoPlan {
  const doctors = buildDoctorSpecs();
  const patients = buildPatientSpecs();

  for (const doctor of doctors) {
    assertReservedDemoEmail(doctor.email);
  }
  for (const patient of patients) {
    assertReservedDemoEmail(patient.email);
  }

  const sharma = doctors[0]!;
  const rao = doctors[1]!;

  const todayIst = utcToIstDateString(now);
  const todayMinutesIst = timeStringToMinutes(utcToIstTimeString(now));
  const isTodayOpen = getIstIsoWeekday(todayIst) !== 7;
  // Place active same-day COMPLETED/IN_PROGRESS/CHECKED_IN slots on todayIst only after 11:00 IST
  const useTodayForActiveQueue = isTodayOpen && todayMinutesIst >= 11 * 60;

  const prevOpen = collectPreviousOpenDates(todayIst, 2);
  const prevOpen2 = prevOpen[0]!;
  const prevOpen1 = prevOpen[1]!;

  const futureAnchor = addIstDays(todayIst, 1);
  const upcomingOpen = collectUpcomingOpenDates(
    useTodayForActiveQueue ? futureAnchor : isTodayOpen ? todayIst : futureAnchor,
    8,
  );

  // If today is open & >= 11:00 IST, activeQueueDate = todayIst; otherwise prevOpen1 hosts
  // in-progress/checked-in items so every timestamp stays <= now and all BOOKED slots stay >= now + 30m.
  const activeQueueDate = useTodayForActiveQueue ? todayIst : prevOpen1;
  const bookedTodayEligible =
    isTodayOpen &&
    todayMinutesIst + MIN_BOOKING_NOTICE_MINUTES <= 15 * 60 + 30;
  const nextBookedDay1 = bookedTodayEligible ? todayIst : upcomingOpen[0]!;
  const nextBookedDay2 =
    nextBookedDay1 === upcomingOpen[0] ? upcomingOpen[1]! : upcomingOpen[0]!;
  const nextBookedDay3 =
    upcomingOpen.find((d) => d !== nextBookedDay1 && d !== nextBookedDay2) ?? upcomingOpen[2]!;

  const exceptionDate = upcomingOpen[4]!;
  const holidayDate = upcomingOpen[6]!;

  // Ensure all future dates remain strictly within the 30-day booking horizon
  for (const futureDate of [nextBookedDay1, nextBookedDay2, nextBookedDay3, exceptionDate, holidayDate]) {
    const horizonDiff = diffIstDays(todayIst, futureDate);
    if (horizonDiff < 0 || horizonDiff > MAX_BOOKING_HORIZON_DAYS) {
      throw new Error(`Demo future date ${futureDate} fell outside ${MAX_BOOKING_HORIZON_DAYS}-day horizon.`);
    }
  }

  const slot = (
    key: string,
    doctor: DemoDoctorSpec,
    patient: DemoPatientSpec,
    dateIst: string,
    startTimeIst: string,
    status: AppointmentStatus,
    extra?: {
      cancelledByUserId?: string;
      cancellationReason?: string;
    },
  ): DemoAppointmentSpec => {
    const slotStartAt = istDateTimeToUtc(dateIst, startTimeIst);
    const slotEndAt = addMinutes(slotStartAt, APPOINTMENT_DURATION_MINUTES);
    const endTimeIst = utcToIstTimeString(slotEndAt);

    if (getIstIsoWeekday(dateIst) === 7) {
      throw new Error(`Demo appointment ${key} scheduled on Sunday (${dateIst}).`);
    }

    const startMin = timeStringToMinutes(startTimeIst);
    const endMin = timeStringToMinutes(endTimeIst);
    const weekday = getIstIsoWeekday(dateIst);
    const coveredByWeekly = doctor.weeklyWindows.some(
      (win) =>
        win.dayOfWeek === weekday &&
        startMin >= timeStringToMinutes(win.startTimeIst) &&
        endMin <= timeStringToMinutes(win.endTimeIst),
    );
    if (!coveredByWeekly) {
      throw new Error(
        `Demo appointment ${key} (${dateIst} ${startTimeIst}-${endTimeIst}) falls outside ${doctor.fullName}'s weekly window.`,
      );
    }

    const bookedAt = new Date(
      Math.min(addMinutes(slotStartAt, -1440).getTime(), now.getTime() - 120 * 60_000),
    );

    let checkedInAt: Date | null = null;
    let startedAt: Date | null = null;
    let completedAt: Date | null = null;
    let cancelledAt: Date | null = null;

    if (status === 'CHECKED_IN' || status === 'IN_PROGRESS' || status === 'COMPLETED') {
      checkedInAt = new Date(Math.min(addMinutes(slotStartAt, -8).getTime(), now.getTime() - 10 * 60_000));
    }
    if (status === 'IN_PROGRESS' || status === 'COMPLETED') {
      startedAt = new Date(
        Math.min(
          Math.max(addMinutes(slotStartAt, 2).getTime(), (checkedInAt?.getTime() ?? 0) + 60_000),
          now.getTime() - 2 * 60_000,
        ),
      );
    }
    if (status === 'COMPLETED') {
      completedAt = new Date(
        Math.min(
          Math.max(addMinutes(slotEndAt, -2).getTime(), (startedAt?.getTime() ?? 0) + 60_000),
          now.getTime() - 60_000,
        ),
      );
    }
    if (status === 'CANCELLED') {
      cancelledAt = new Date(
        Math.min(addMinutes(slotStartAt, -180).getTime(), now.getTime() - 30 * 60_000),
      );
    }

    return {
      id: demoUuid(`appointment:${key}`),
      doctorId: doctor.doctorId,
      patientId: patient.patientId,
      dateIst,
      startTimeIst,
      endTimeIst,
      slotStartAt,
      slotEndAt,
      status,
      checkedInAt,
      startedAt,
      completedAt,
      cancelledAt,
      cancelledByUserId: extra?.cancelledByUserId ?? null,
      cancellationReason: extra?.cancellationReason ?? null,
      createdAt: bookedAt,
    };
  };

  // Pick a safe late-afternoon slot if nextBookedDay1 is today, else standard morning slot
  const todayBookedStart =
    nextBookedDay1 === todayIst ? '16:00' : '10:00';
  const todayBookedSecondaryStart =
    nextBookedDay1 === todayIst ? '16:30' : '11:00';

  const appointments: DemoAppointmentSpec[] = [
    // Historical & completed consultations (with notes)
    slot('01-completed-past-sharma', sharma, patients[0]!, prevOpen2, '09:30', 'COMPLETED'),
    slot('02-completed-past-rao', rao, patients[1]!, prevOpen2, '11:00', 'COMPLETED'),
    slot('03-cancelled-past-sharma', sharma, patients[2]!, prevOpen2, '14:00', 'CANCELLED', {
      cancelledByUserId: patients[2]!.userId,
      cancellationReason: 'Work travel rescheduled',
    }),
    slot('04-completed-prev1-rao', rao, patients[3]!, prevOpen1, '12:00', 'COMPLETED'),

    // Active clinic queue items (today after 11:00 IST, or prevOpen1 early morning / Sunday)
    slot('05-completed-queue-sharma', sharma, patients[4]!, activeQueueDate, '09:00', 'COMPLETED'),
    slot('06-inprogress-sharma', sharma, patients[5]!, activeQueueDate, '09:30', 'IN_PROGRESS'),
    slot('07-checkedin-sharma', sharma, patients[6]!, activeQueueDate, '10:00', 'CHECKED_IN'),
    slot('08-inprogress-rao', rao, patients[0]!, activeQueueDate, '09:30', 'IN_PROGRESS'),
    slot('09-checkedin-rao', rao, patients[1]!, activeQueueDate, '10:30', 'CHECKED_IN'),

    // Upcoming BOOKED appointments (including multi-doctor same-day non-overlapping pair for Patient 0)
    slot('10-booked-multi-sharma', sharma, patients[0]!, nextBookedDay2, '10:00', 'BOOKED'),
    slot('11-booked-multi-rao', rao, patients[0]!, nextBookedDay2, '11:00', 'BOOKED'),
    slot('12-booked-near-sharma', sharma, patients[7]!, nextBookedDay1, todayBookedStart, 'BOOKED'),
    slot('13-booked-near-sharma-2', sharma, patients[3]!, nextBookedDay1, todayBookedSecondaryStart, 'BOOKED'),
    slot('14-cancelled-upcoming-rao', rao, patients[4]!, nextBookedDay3, '11:30', 'CANCELLED', {
      cancelledByUserId: patients[4]!.userId,
      cancellationReason: 'Requested a different clinic day',
    }),
  ];

  // Note: ensure Appointment #13 on Saturday doesn't violate anything; Sharma works until 17:00 Mon-Sat.
  // Also ensure activeQueueDate slots never share (patientId, time) or (doctorId, time) with prevOpen1
  // when activeQueueDate === prevOpen1:
  // On prevOpen1: #04 is Rao 12:00 (Patient 3); #05 Sharma 09:00 (Pat 4); #06 Sharma 09:30 (Pat 5);
  // #07 Sharma 10:00 (Pat 6); #08 Rao 09:30 (Pat 0); #09 Rao 10:30 (Pat 1). Zero overlap!

  // Blocked windows placed on nextBookedDay3 avoiding #14 (11:30-12:00 cancelled anyway)
  const blockedSlots: DemoBlockedSlotSpec[] = [
    {
      id: demoUuid('block:sharma:chart-review'),
      doctorId: sharma.doctorId,
      dateIst: nextBookedDay3,
      startTimeIst: '13:00',
      endTimeIst: '14:00',
      startAt: istDateTimeToUtc(nextBookedDay3, '13:00'),
      endAt: istDateTimeToUtc(nextBookedDay3, '14:00'),
      reason: 'Lunch & outpatient chart review',
    },
    {
      id: demoUuid('block:rao:huddle'),
      doctorId: rao.doctorId,
      dateIst: nextBookedDay3,
      startTimeIst: '10:00',
      endTimeIst: '10:30',
      startAt: istDateTimeToUtc(nextBookedDay3, '10:00'),
      endAt: istDateTimeToUtc(nextBookedDay3, '10:30'),
      reason: 'Pediatrics case review huddle',
    },
  ];

  const scheduleException: DemoScheduleExceptionSpec = {
    id: demoUuid('exception:rao:cme-halfday'),
    doctorId: rao.doctorId,
    dateIst: exceptionDate,
    isAvailable: true,
    startTimeIst: '09:00',
    endTimeIst: '13:00',
    reason: 'Half-day clinical CME workshop',
  };

  const doctorHoliday: DemoHolidaySpec = {
    id: demoUuid('holiday:sharma:conference'),
    doctorId: sharma.doctorId,
    dateIst: holidayDate,
    reason: 'Annual internal medicine conference leave',
  };

  const consultationNotes: DemoConsultationNoteSpec[] = [
    {
      id: demoUuid('note:01-completed-past-sharma'),
      appointmentId: appointments[0]!.id,
      doctorId: sharma.doctorId,
      patientId: patients[0]!.patientId,
      rawNotes:
        'Synthetic demo note: Routine wellness check. Vitals stable within expected baseline. Patient reports consistent sleep and regular walking routine; advised hydration and routine follow-up next quarter.',
    },
    {
      id: demoUuid('note:02-completed-past-rao'),
      appointmentId: appointments[1]!.id,
      doctorId: rao.doctorId,
      patientId: patients[1]!.patientId,
      rawNotes:
        'Synthetic demo note: Seasonal check-in. Mild nasal congestion for two days without fever or respiratory distress. Parents reassured on supportive hydration and rest.',
    },
    {
      id: demoUuid('note:04-completed-prev1-rao'),
      appointmentId: appointments[3]!.id,
      doctorId: rao.doctorId,
      patientId: patients[3]!.patientId,
      rawNotes:
        'Synthetic demo note: Growth milestone review. Appetite and energy remain steady. Routine immunization schedule reviewed and confirmed up to date.',
    },
    {
      id: demoUuid('note:05-completed-queue-sharma'),
      appointmentId: appointments[4]!.id,
      doctorId: sharma.doctorId,
      patientId: patients[4]!.patientId,
      rawNotes:
        'Synthetic demo note: Follow-up visit for mild seasonal fatigue. Labs reviewed in clinic; sleep hygiene and balanced nutrition discussed.',
    },
    {
      id: demoUuid('note:06-inprogress-sharma'),
      appointmentId: appointments[5]!.id,
      doctorId: sharma.doctorId,
      patientId: patients[5]!.patientId,
      rawNotes:
        'Synthetic demo note (in progress): Patient presented for morning consultation regarding intermittent tension-type headache over three days. Reviewing hydration and screen breaks.',
    },
  ];

  // Self-verify zero active overlaps across the entire generated plan
  assertPlanInvariants({
    appointments,
    blockedSlots,
    now,
  });

  return {
    generatedAt: now,
    doctors,
    patients,
    scheduleException,
    doctorHoliday,
    blockedSlots,
    appointments,
    consultationNotes,
  };
}

export function assertPlanInvariants(plan: {
  appointments: DemoAppointmentSpec[];
  blockedSlots: DemoBlockedSlotSpec[];
  now: Date;
}): void {
  const active = plan.appointments.filter((a) => a.status !== 'CANCELLED');

  for (let i = 0; i < plan.appointments.length; i += 1) {
    const a = plan.appointments[i]!;
    if (a.slotEndAt.getTime() - a.slotStartAt.getTime() !== APPOINTMENT_DURATION_MINUTES * 60_000) {
      throw new Error(`Appointment ${a.id} duration is not 30 minutes.`);
    }
    if (a.createdAt.getTime() > plan.now.getTime()) {
      throw new Error(`Appointment ${a.id} createdAt cannot be in the future.`);
    }
    if (a.status === 'BOOKED') {
      if (a.slotStartAt.getTime() < plan.now.getTime() + MIN_BOOKING_NOTICE_MINUTES * 60_000) {
        throw new Error(`BOOKED appointment ${a.id} violates minimum booking notice.`);
      }
      if (a.checkedInAt || a.startedAt || a.completedAt || a.cancelledAt) {
        throw new Error(`BOOKED appointment ${a.id} has invalid transition timestamps.`);
      }
    }
    if (a.status === 'CHECKED_IN') {
      if (!a.checkedInAt || a.checkedInAt < a.createdAt || a.checkedInAt > plan.now || a.startedAt || a.completedAt || a.cancelledAt) {
        throw new Error(`CHECKED_IN appointment ${a.id} has inconsistent timestamps.`);
      }
    }
    if (a.status === 'IN_PROGRESS') {
      if (!a.checkedInAt || !a.startedAt || a.startedAt < a.checkedInAt || a.startedAt > plan.now || a.completedAt || a.cancelledAt) {
        throw new Error(`IN_PROGRESS appointment ${a.id} has inconsistent timestamps.`);
      }
    }
    if (a.status === 'COMPLETED') {
      if (!a.checkedInAt || !a.startedAt || !a.completedAt || a.startedAt < a.checkedInAt || a.completedAt < a.startedAt || a.completedAt > plan.now || a.cancelledAt) {
        throw new Error(`COMPLETED appointment ${a.id} has inconsistent timestamps.`);
      }
    }
    if (a.status === 'CANCELLED') {
      if (!a.cancelledAt || a.cancelledAt < a.createdAt || a.cancelledAt > plan.now || a.completedAt || a.startedAt) {
        throw new Error(`CANCELLED appointment ${a.id} has inconsistent timestamps.`);
      }
    }
  }

  for (let i = 0; i < active.length; i += 1) {
    const a = active[i]!;
    for (let j = i + 1; j < active.length; j += 1) {
      const b = active[j]!;
      const overlaps = a.slotStartAt < b.slotEndAt && a.slotEndAt > b.slotStartAt;
      if (!overlaps) {
        continue;
      }
      if (a.doctorId === b.doctorId) {
        throw new Error(`Doctor overlap detected between ${a.id} and ${b.id}.`);
      }
      if (a.patientId === b.patientId) {
        throw new Error(`Patient overlap detected between ${a.id} and ${b.id}.`);
      }
    }
  }

  for (const blk of plan.blockedSlots) {
    for (const appt of active) {
      if (
        appt.doctorId === blk.doctorId &&
        appt.slotStartAt < blk.endAt &&
        appt.slotEndAt > blk.startAt
      ) {
        throw new Error(`Blocked slot ${blk.id} overlaps active appointment ${appt.id}.`);
      }
    }
  }
}

/**
 * Executes the additive, idempotent staging demo seed strictly scoped to the
 * reserved @demo.clinicflow.invalid records. Never truncates or deletes existing data.
 */
export async function runStagingDemoSeed(
  prisma: PrismaClient,
  validated: ValidatedStagingSeedConfig,
  now: Date = new Date(),
): Promise<StagingSeedResult> {
  const plan = buildStagingDemoPlan(now);
  const passwordHash = await hashPassword(validated.demoPassword);

  const counters: StagingSeedResult = {
    status: 'seeded',
    targetHost: validated.targetHost,
    doctorsCreated: 0,
    doctorsExisting: 0,
    patientsCreated: 0,
    patientsExisting: 0,
    weeklyWindowsCreated: 0,
    exceptionsCreated: 0,
    holidaysCreated: 0,
    blockedSlotsCreated: 0,
    appointmentsCreated: 0,
    appointmentsSkipped: 0,
    consultationNotesCreated: 0,
  };

  const resolvedDoctorIdByPlanId = new Map<string, string>();
  const resolvedDoctorUserIdByPlanId = new Map<string, string>();
  const resolvedPatientIdByPlanId = new Map<string, string>();
  const resolvedPatientUserIdByPlanId = new Map<string, string>();

  await prisma.$transaction(
    async (tx) => {
      for (const doc of plan.doctors) {
        assertReservedDemoEmail(doc.email);
        const existing = await tx.user.findUnique({
          where: { email: doc.email },
          include: { doctorProfile: true },
        });

        if (existing?.doctorProfile) {
          counters.doctorsExisting += 1;
          resolvedDoctorIdByPlanId.set(doc.doctorId, existing.doctorProfile.id);
          resolvedDoctorUserIdByPlanId.set(doc.userId, existing.id);
        } else if (existing) {
          throw new Error(`Demo user ${doc.email} exists without a doctorProfile.`);
        } else {
          const created = await tx.user.create({
            data: {
              id: doc.userId,
              email: doc.email,
              passwordHash,
              role: 'DOCTOR',
              isActive: true,
              emailVerifiedAt: now,
              doctorProfile: {
                create: {
                  id: doc.doctorId,
                  fullName: doc.fullName,
                  specialization: doc.specialization,
                  qualifications: doc.qualifications,
                  bio: doc.bio,
                  isAcceptingBookings: true,
                },
              },
            },
            include: { doctorProfile: true },
          });
          counters.doctorsCreated += 1;
          resolvedDoctorIdByPlanId.set(doc.doctorId, created.doctorProfile!.id);
          resolvedDoctorUserIdByPlanId.set(doc.userId, created.id);
        }

        const actualDoctorId = resolvedDoctorIdByPlanId.get(doc.doctorId)!;
        const existingWeeklyCount = await tx.doctorWeeklySchedule.count({
          where: { doctorId: actualDoctorId },
        });
        if (existingWeeklyCount === 0) {
          await tx.doctorWeeklySchedule.createMany({
            data: doc.weeklyWindows.map((win) => ({
              id: win.id,
              doctorId: actualDoctorId,
              dayOfWeek: win.dayOfWeek,
              startTimeIst: timeStringToPrismaTime(win.startTimeIst),
              endTimeIst: timeStringToPrismaTime(win.endTimeIst),
              isActive: true,
            })),
          });
          counters.weeklyWindowsCreated += doc.weeklyWindows.length;
        }
      }

      for (const pat of plan.patients) {
        assertReservedDemoEmail(pat.email);
        const existing = await tx.user.findUnique({
          where: { email: pat.email },
          include: { patientProfile: true },
        });

        if (existing?.patientProfile) {
          counters.patientsExisting += 1;
          resolvedPatientIdByPlanId.set(pat.patientId, existing.patientProfile.id);
          resolvedPatientUserIdByPlanId.set(pat.userId, existing.id);
        } else if (existing) {
          throw new Error(`Demo user ${pat.email} exists without a patientProfile.`);
        } else {
          const created = await tx.user.create({
            data: {
              id: pat.userId,
              email: pat.email,
              passwordHash,
              role: 'PATIENT',
              isActive: true,
              emailVerifiedAt: now,
              patientProfile: {
                create: {
                  id: pat.patientId,
                  fullName: pat.fullName,
                  phone: pat.phone,
                },
              },
            },
            include: { patientProfile: true },
          });
          counters.patientsCreated += 1;
          resolvedPatientIdByPlanId.set(pat.patientId, created.patientProfile!.id);
          resolvedPatientUserIdByPlanId.set(pat.userId, created.id);
        }
      }

      // Schedule exception (scoped strictly to demo doctor; guard both deterministic id and date key)
      const excDoctorId = resolvedDoctorIdByPlanId.get(plan.scheduleException.doctorId)!;
      const excDateCol = istDateToPrismaDate(plan.scheduleException.dateIst);
      const excDayStartUtc = istDateTimeToUtc(plan.scheduleException.dateIst, '00:00');
      const excDayEndUtc = istDateTimeToUtc(plan.scheduleException.dateIst, '24:00');
      const existingExc = await tx.scheduleException.findFirst({
        where: {
          OR: [
            { id: plan.scheduleException.id },
            { doctorId: excDoctorId, exceptionDateIst: excDateCol },
          ],
        },
        select: { id: true },
      });
      const excConflictingAppt = await tx.appointment.findFirst({
        where: {
          doctorId: excDoctorId,
          status: { not: 'CANCELLED' },
          slotStartAt: { lt: excDayEndUtc },
          slotEndAt: { gt: excDayStartUtc },
        },
        select: { id: true },
      });
      if (!existingExc && !excConflictingAppt) {
        await tx.scheduleException.create({
          data: {
            id: plan.scheduleException.id,
            doctorId: excDoctorId,
            exceptionDateIst: excDateCol,
            isAvailable: plan.scheduleException.isAvailable,
            startTimeIst: plan.scheduleException.startTimeIst
              ? timeStringToPrismaTime(plan.scheduleException.startTimeIst)
              : null,
            endTimeIst: plan.scheduleException.endTimeIst
              ? timeStringToPrismaTime(plan.scheduleException.endTimeIst)
              : null,
            reason: plan.scheduleException.reason,
          },
        });
        counters.exceptionsCreated += 1;
      }

      // Doctor-specific holiday ONLY (never clinic-wide doctorId: null; guard id, date key, and active appts)
      const holDoctorId = resolvedDoctorIdByPlanId.get(plan.doctorHoliday.doctorId)!;
      const holDateCol = istDateToPrismaDate(plan.doctorHoliday.dateIst);
      const holDayStartUtc = istDateTimeToUtc(plan.doctorHoliday.dateIst, '00:00');
      const holDayEndUtc = istDateTimeToUtc(plan.doctorHoliday.dateIst, '24:00');
      const existingHol = await tx.holiday.findFirst({
        where: {
          OR: [
            { id: plan.doctorHoliday.id },
            { doctorId: holDoctorId, holidayDateIst: holDateCol },
          ],
        },
        select: { id: true },
      });
      const holConflictingAppt = await tx.appointment.findFirst({
        where: {
          doctorId: holDoctorId,
          status: { not: 'CANCELLED' },
          slotStartAt: { lt: holDayEndUtc },
          slotEndAt: { gt: holDayStartUtc },
        },
        select: { id: true },
      });
      if (!existingHol && !holConflictingAppt) {
        await tx.holiday.create({
          data: {
            id: plan.doctorHoliday.id,
            doctorId: holDoctorId,
            holidayDateIst: holDateCol,
            reason: plan.doctorHoliday.reason,
          },
        });
        counters.holidaysCreated += 1;
      }

      // Blocked slots (scoped strictly to demo doctors, skip if already exists or conflicts)
      for (const blk of plan.blockedSlots) {
        const actualDoctorId = resolvedDoctorIdByPlanId.get(blk.doctorId)!;
        const existingBlk = await tx.blockedSlot.findUnique({ where: { id: blk.id } });
        if (existingBlk) {
          continue;
        }
        const activeConflict = await tx.appointment.findFirst({
          where: {
            doctorId: actualDoctorId,
            status: { not: 'CANCELLED' },
            slotStartAt: { lt: blk.endAt },
            slotEndAt: { gt: blk.startAt },
          },
          select: { id: true },
        });
        if (activeConflict) {
          continue;
        }
        await tx.blockedSlot.create({
          data: {
            id: blk.id,
            doctorId: actualDoctorId,
            startAt: blk.startAt,
            endAt: blk.endAt,
            reason: blk.reason,
          },
        });
        counters.blockedSlotsCreated += 1;
      }

      // Appointments (skip safely if already exists OR if an active slot overlap exists)
      const createdAppointmentIdMap = new Map<string, string>();
      for (const appt of plan.appointments) {
        const actualDoctorId = resolvedDoctorIdByPlanId.get(appt.doctorId)!;
        const actualPatientId = resolvedPatientIdByPlanId.get(appt.patientId)!;

        const existingById = await tx.appointment.findUnique({
          where: { id: appt.id },
          select: { id: true },
        });
        if (existingById) {
          createdAppointmentIdMap.set(appt.id, existingById.id);
          counters.appointmentsSkipped += 1;
          continue;
        }

        if (appt.status !== 'CANCELLED') {
          const overlap = await tx.appointment.findFirst({
            where: {
              status: { not: 'CANCELLED' },
              slotStartAt: { lt: appt.slotEndAt },
              slotEndAt: { gt: appt.slotStartAt },
              OR: [{ doctorId: actualDoctorId }, { patientId: actualPatientId }],
            },
            select: { id: true },
          });
          if (overlap) {
            counters.appointmentsSkipped += 1;
            continue;
          }
        }

        const cancelledByActualUserId = appt.cancelledByUserId
          ? resolvedPatientUserIdByPlanId.get(appt.cancelledByUserId) ??
            resolvedDoctorUserIdByPlanId.get(appt.cancelledByUserId) ??
            null
          : null;

        await tx.appointment.create({
          data: {
            id: appt.id,
            doctorId: actualDoctorId,
            patientId: actualPatientId,
            slotStartAt: appt.slotStartAt,
            slotEndAt: appt.slotEndAt,
            status: appt.status,
            checkedInAt: appt.checkedInAt,
            startedAt: appt.startedAt,
            completedAt: appt.completedAt,
            cancelledAt: appt.cancelledAt,
            cancelledByUserId: cancelledByActualUserId,
            cancellationReason: appt.cancellationReason,
            createdAt: appt.createdAt,
          },
        });
        createdAppointmentIdMap.set(appt.id, appt.id);
        counters.appointmentsCreated += 1;
      }

      // Consultation notes (idempotent per appointmentId)
      for (const note of plan.consultationNotes) {
        const actualDoctorId = resolvedDoctorIdByPlanId.get(note.doctorId)!;
        const actualPatientId = resolvedPatientIdByPlanId.get(note.patientId)!;
        const apptExists = createdAppointmentIdMap.has(note.appointmentId)
          ? true
          : Boolean(
              await tx.appointment.findUnique({
                where: { id: note.appointmentId },
                select: { id: true },
              }),
            );
        if (!apptExists) {
          continue;
        }

        const existingNote = await tx.consultationNote.findUnique({
          where: { appointmentId: note.appointmentId },
          select: { id: true },
        });
        if (existingNote) {
          continue;
        }

        await tx.consultationNote.create({
          data: {
            id: note.id,
            appointmentId: note.appointmentId,
            doctorId: actualDoctorId,
            patientId: actualPatientId,
            rawNotes: note.rawNotes,
          },
        });
        counters.consultationNotesCreated += 1;
      }
    },
    { maxWait: 10_000, timeout: 60_000 },
  );

  return counters;
}

async function main(): Promise<void> {
  const validated = assertSafeStagingSeedEnvironment({
    argv: process.argv,
    env: process.env,
  });

  const prisma = createPrismaClient(validated.stagingDatabaseUrl);
  try {
    const result = await runStagingDemoSeed(prisma, validated);
    console.log(JSON.stringify(result));
  } finally {
    await disconnectDatabase(prisma);
  }
}

function isExecutedDirectly(): boolean {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  return resolve(entry) === fileURLToPath(import.meta.url);
}

if (isExecutedDirectly()) {
  main().catch((error: unknown) => {
    const message =
      error instanceof Error ? error.message : 'Staging demo seed failed safely.';
    console.error(message);
    process.exit(1);
  });
}
