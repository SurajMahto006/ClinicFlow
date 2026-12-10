/**
 * Confirmed clinic operating constants and appointment lifecycle values.
 * Source of truth: docs/requirements.md (BR-01 through BR-14).
 */

export const CLINIC_TIMEZONE = 'Asia/Kolkata' as const;

export const CLINIC_OPEN_HOUR = 9 as const;
export const CLINIC_CLOSE_HOUR = 17 as const;
export const CLINIC_OPEN_TIME_IST = '09:00' as const;
export const CLINIC_CLOSE_TIME_IST = '17:00' as const;
export const APPOINTMENT_DURATION_MINUTES = 30 as const;

/** Resolved UQ-03: 30-day advance booking horizon and 30-minute minimum notice. */
export const MAX_BOOKING_HORIZON_DAYS = 30 as const;
export const MIN_BOOKING_NOTICE_MINUTES = 30 as const;

/** ISO weekday numbers (1 = Monday ... 6 = Saturday). Sunday (7) is closed. */
export const CLINIC_OPERATING_DAYS = [1, 2, 3, 4, 5, 6] as const;

export const ACTIVE_APPOINTMENT_STATUSES = [
  'BOOKED',
  'CHECKED_IN',
  'IN_PROGRESS',
  'COMPLETED',
] as const;

export const CANCELLED_APPOINTMENT_STATUS = 'CANCELLED' as const;

export const APPOINTMENT_STATUSES = [
  ...ACTIVE_APPOINTMENT_STATUSES,
  CANCELLED_APPOINTMENT_STATUS,
] as const;

export type ActiveAppointmentStatus = (typeof ACTIVE_APPOINTMENT_STATUSES)[number];
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];
