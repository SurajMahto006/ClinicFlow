import { Prisma, type PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { ConflictError, ForbiddenError, UnprocessableEntityError } from '../src/lib/errors.js';
import { istDateTimeToUtc } from '../src/lib/timezone.js';
import {
  assertCancellationAllowed,
  bookAppointment,
  validateAppointmentForwardTransition,
} from '../src/modules/appointments/appointment.service.js';
import { mapAppointmentDbError } from '../src/modules/appointments/appointmentErrors.js';
import type { AuthenticatedContext } from '../src/types/express.js';

describe('appointment lifecycle and cancellation policy unit tests', () => {
  it('enforces strict forward status transitions BOOKED -> CHECKED_IN -> IN_PROGRESS -> COMPLETED', () => {
    expect(() =>
      validateAppointmentForwardTransition('BOOKED', 'CHECKED_IN'),
    ).not.toThrow();
    expect(() =>
      validateAppointmentForwardTransition('CHECKED_IN', 'IN_PROGRESS'),
    ).not.toThrow();
    expect(() =>
      validateAppointmentForwardTransition('IN_PROGRESS', 'COMPLETED'),
    ).not.toThrow();

    expect(() =>
      validateAppointmentForwardTransition('BOOKED', 'IN_PROGRESS'),
    ).toThrow(ConflictError);
    expect(() =>
      validateAppointmentForwardTransition('BOOKED', 'COMPLETED'),
    ).toThrow(ConflictError);
    expect(() =>
      validateAppointmentForwardTransition('COMPLETED', 'IN_PROGRESS'),
    ).toThrow(ConflictError);
    expect(() =>
      validateAppointmentForwardTransition('CANCELLED', 'CHECKED_IN'),
    ).toThrow(ConflictError);
  });

  it('enforces approved cancellation policy for patients and doctors', () => {
    const slotStartAt = istDateTimeToUtc('2026-12-14', '10:00');
    const beforeStart = istDateTimeToUtc('2026-12-14', '09:59');
    const atStart = istDateTimeToUtc('2026-12-14', '10:00');

    // Patient can cancel BOOKED before start time
    expect(() =>
      assertCancellationAllowed({
        role: 'PATIENT',
        status: 'BOOKED',
        slotStartAt,
        now: beforeStart,
      }),
    ).not.toThrow();

    // Patient cannot cancel at or after start time
    expect(() =>
      assertCancellationAllowed({
        role: 'PATIENT',
        status: 'BOOKED',
        slotStartAt,
        now: atStart,
      }),
    ).toThrow(UnprocessableEntityError);

    // Patient cannot cancel CHECKED_IN appointment
    expect(() =>
      assertCancellationAllowed({
        role: 'PATIENT',
        status: 'CHECKED_IN',
        slotStartAt,
        now: beforeStart,
      }),
    ).toThrow(ConflictError);

    // Doctor can cancel BOOKED and CHECKED_IN appointments
    expect(() =>
      assertCancellationAllowed({
        role: 'DOCTOR',
        status: 'BOOKED',
        slotStartAt,
        now: atStart,
      }),
    ).not.toThrow();
    expect(() =>
      assertCancellationAllowed({
        role: 'DOCTOR',
        status: 'CHECKED_IN',
        slotStartAt,
        now: atStart,
      }),
    ).not.toThrow();

    // Neither role can cancel COMPLETED or already CANCELLED
    expect(() =>
      assertCancellationAllowed({
        role: 'DOCTOR',
        status: 'COMPLETED',
        slotStartAt,
        now: beforeStart,
      }),
    ).toThrow(ConflictError);
    expect(() =>
      assertCancellationAllowed({
        role: 'DOCTOR',
        status: 'CANCELLED',
        slotStartAt,
        now: beforeStart,
      }),
    ).toThrow(ConflictError);
  });

  it('maps PostgreSQL exclusion constraint errors to approved 409 codes', () => {
    const patientErr = new Prisma.PrismaClientKnownRequestError(
      'ERROR: conflicting key value violates exclusion constraint "appointments_patient_no_active_overlap"',
      { code: 'P2004', clientVersion: '6.19.3' },
    );
    const mappedPatient = mapAppointmentDbError(patientErr);
    expect(mappedPatient).toBeInstanceOf(ConflictError);
    expect(mappedPatient?.statusCode).toBe(409);
    expect(mappedPatient?.code).toBe('PATIENT_APPOINTMENT_OVERLAP');

    const doctorErr = new Error(
      '23P01: conflicting key value violates exclusion constraint "appointments_doctor_no_active_overlap"',
    );
    const mappedDoctor = mapAppointmentDbError(doctorErr);
    expect(mappedDoctor).toBeInstanceOf(ConflictError);
    expect(mappedDoctor?.statusCode).toBe(409);
    expect(mappedDoctor?.code).toBe('SLOT_CONFLICT');

    // PrismaClientUnknownRequestError wrapping Quaint ConnectorError 23P01
    const unknownPatientErr = new Prisma.PrismaClientUnknownRequestError(
      'ConnectorError(QueryError(PostgresError { code: "23P01", message: "conflicting key value violates exclusion constraint \\"appointments_patient_no_active_overlap\\"" }))',
      { clientVersion: '6.19.3' },
    );
    const mappedUnknownPatient = mapAppointmentDbError(unknownPatientErr);
    expect(mappedUnknownPatient?.statusCode).toBe(409);
    expect(mappedUnknownPatient?.code).toBe('PATIENT_APPOINTMENT_OVERLAP');

    expect(mapAppointmentDbError(new Error('unrelated error'))).toBeNull();
  });

  it('validates booking boundaries (role, Sunday, 30-day horizon, 30-min notice, slot alignment) before touching DB', async () => {
    const fakePrisma = {} as PrismaClient;
    const doctorAuth: AuthenticatedContext = {
      userId: 'u-doc',
      role: 'DOCTOR',
      sessionFamilyId: 'fam',
      patientProfileId: null,
      doctorProfileId: '11111111-1111-1111-1111-111111111111',
    };
    const patientAuth: AuthenticatedContext = {
      userId: 'u-pat',
      role: 'PATIENT',
      sessionFamilyId: 'fam',
      patientProfileId: '22222222-2222-2222-2222-222222222222',
      doctorProfileId: null,
    };

    await expect(
      bookAppointment(
        fakePrisma,
        doctorAuth,
        {
          doctorId: '11111111-1111-1111-1111-111111111111',
          slotStartAt: istDateTimeToUtc('2026-12-14', '10:00').toISOString(),
        },
        {},
      ),
    ).rejects.toThrow(ForbiddenError);

    // Non-30m aligned slot (10:15 IST)
    await expect(
      bookAppointment(
        fakePrisma,
        patientAuth,
        {
          doctorId: '11111111-1111-1111-1111-111111111111',
          slotStartAt: istDateTimeToUtc('2026-12-14', '10:15').toISOString(),
        },
        {},
        () => istDateTimeToUtc('2026-12-14', '09:00'),
      ),
    ).rejects.toThrow(UnprocessableEntityError);

    // Sunday rejected
    await expect(
      bookAppointment(
        fakePrisma,
        patientAuth,
        {
          doctorId: '11111111-1111-1111-1111-111111111111',
          slotStartAt: istDateTimeToUtc('2026-12-20', '10:00').toISOString(),
        },
        {},
        () => istDateTimeToUtc('2026-12-14', '09:00'),
      ),
    ).rejects.toThrow(UnprocessableEntityError);

    // Day +31 rejected
    await expect(
      bookAppointment(
        fakePrisma,
        patientAuth,
        {
          doctorId: '11111111-1111-1111-1111-111111111111',
          slotStartAt: istDateTimeToUtc('2027-01-14', '10:00').toISOString(),
        },
        {},
        () => istDateTimeToUtc('2026-12-14', '09:00'),
      ),
    ).rejects.toThrow(UnprocessableEntityError);

    // Insufficient notice (+29m) rejected
    await expect(
      bookAppointment(
        fakePrisma,
        patientAuth,
        {
          doctorId: '11111111-1111-1111-1111-111111111111',
          slotStartAt: istDateTimeToUtc('2026-12-14', '10:00').toISOString(),
        },
        {},
        () => istDateTimeToUtc('2026-12-14', '09:31'),
      ),
    ).rejects.toThrow(UnprocessableEntityError);
  });
});
