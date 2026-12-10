import { describe, expect, it } from 'vitest';
import {
  ALLOWED_FORWARD_TRANSITIONS,
  bookAppointmentSchema,
  cancelAppointmentSchema,
  doctorQueueQuerySchema,
  patientAppointmentsQuerySchema,
  updateAppointmentStatusSchema,
} from '../src/index.js';

describe('shared appointment contracts', () => {
  it('validates booking input strictly', () => {
    const valid = bookAppointmentSchema.safeParse({
      doctorId: '11111111-1111-1111-1111-111111111111',
      slotStartAt: '2026-12-14T04:30:00.000Z',
    });
    expect(valid.success).toBe(true);

    // Rejects client-supplied patientId injection
    const injected = bookAppointmentSchema.safeParse({
      doctorId: '11111111-1111-1111-1111-111111111111',
      slotStartAt: '2026-12-14T04:30:00.000Z',
      patientId: '22222222-2222-2222-2222-222222222222',
    });
    expect(injected.success).toBe(false);
  });

  it('enforces approved lifecycle transitions and excludes unapproved statuses', () => {
    expect(ALLOWED_FORWARD_TRANSITIONS).toEqual({
      BOOKED: 'CHECKED_IN',
      CHECKED_IN: 'IN_PROGRESS',
      IN_PROGRESS: 'COMPLETED',
      COMPLETED: null,
      CANCELLED: null,
    });

    expect(
      updateAppointmentStatusSchema.safeParse({ status: 'NO_SHOW' }).success,
    ).toBe(false);
    expect(
      updateAppointmentStatusSchema.safeParse({ status: 'CHECKED_IN' }).success,
    ).toBe(true);
  });

  it('validates cancellation and pagination query schemas', () => {
    expect(cancelAppointmentSchema.safeParse({}).success).toBe(true);
    expect(
      cancelAppointmentSchema.safeParse({ reason: 'Rescheduling' }).success,
    ).toBe(true);

    const patQuery = patientAppointmentsQuerySchema.parse({});
    expect(patQuery).toEqual({ scope: 'all', page: 1, pageSize: 20 });

    const docQuery = doctorQueueQuerySchema.parse({ date: '2026-12-14' });
    expect(docQuery).toEqual({ date: '2026-12-14', page: 1, pageSize: 50 });
  });
});
