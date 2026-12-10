import { Prisma } from '@prisma/client';
import { ConflictError } from '../../lib/errors.js';

export const DOCTOR_OVERLAP_CONSTRAINT = 'appointments_doctor_no_active_overlap';
export const PATIENT_OVERLAP_CONSTRAINT = 'appointments_patient_no_active_overlap';
export const DOCTOR_SLOT_UNIQUE_INDEX = 'appointments_doctor_slot_active_uq';

function extractErrorText(error: unknown): string {
  if (!(error instanceof Error)) {
    return '';
  }

  const parts = [error.message];
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.meta) {
    parts.push(JSON.stringify(error.meta));
  }
  const cause = (error as { cause?: unknown }).cause;
  if (cause instanceof Error) {
    parts.push(cause.message);
  } else if (cause !== undefined) {
    try {
      parts.push(JSON.stringify(cause));
    } catch {
      // ignore non-serializable cause
    }
  }

  return parts.join(' ').toLowerCase();
}

/**
 * Maps PostgreSQL exclusion-constraint (`23P01` via `P2004`, `P2010`, or
 * `PrismaClientUnknownRequestError` ConnectorError) and partial-unique
 * (`23505` / `P2002`) violations to approved HTTP 409 conflict codes without
 * leaking raw SQL details.
 */
export function mapAppointmentDbError(error: unknown): ConflictError | null {
  const text = extractErrorText(error);

  if (text.includes(PATIENT_OVERLAP_CONSTRAINT)) {
    return new ConflictError(
      'You already have an overlapping active appointment during this time.',
      'PATIENT_APPOINTMENT_OVERLAP',
    );
  }

  const isPrismaConstraintCode =
    error instanceof Prisma.PrismaClientKnownRequestError &&
    (error.code === 'P2002' || error.code === 'P2004' || error.code === 'P2010');

  if (
    text.includes(DOCTOR_OVERLAP_CONSTRAINT) ||
    text.includes(DOCTOR_SLOT_UNIQUE_INDEX) ||
    text.includes('23p01') ||
    text.includes('exclusion constraint') ||
    isPrismaConstraintCode
  ) {
    return new ConflictError(
      'The requested appointment slot is no longer available.',
      'SLOT_CONFLICT',
    );
  }

  return null;
}
