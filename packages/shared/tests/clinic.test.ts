import { describe, expect, it } from 'vitest';
import {
  ACTIVE_APPOINTMENT_STATUSES,
  APPOINTMENT_DURATION_MINUTES,
  APPOINTMENT_STATUSES,
  CANCELLED_APPOINTMENT_STATUS,
  CLINIC_CLOSE_HOUR,
  CLINIC_OPEN_HOUR,
  CLINIC_OPERATING_DAYS,
  CLINIC_TIMEZONE,
} from '../src/index.js';

describe('clinic domain constants', () => {
  it('matches confirmed operating hours and timezone', () => {
    expect(CLINIC_TIMEZONE).toBe('Asia/Kolkata');
    expect(CLINIC_OPEN_HOUR).toBe(9);
    expect(CLINIC_CLOSE_HOUR).toBe(17);
    expect(APPOINTMENT_DURATION_MINUTES).toBe(30);
    expect(CLINIC_OPERATING_DAYS).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('keeps active appointment statuses separate from cancelled transition', () => {
    expect(ACTIVE_APPOINTMENT_STATUSES).toEqual([
      'BOOKED',
      'CHECKED_IN',
      'IN_PROGRESS',
      'COMPLETED',
    ]);
    expect(CANCELLED_APPOINTMENT_STATUS).toBe('CANCELLED');
    expect(APPOINTMENT_STATUSES).toContain(CANCELLED_APPOINTMENT_STATUS);
  });
});
