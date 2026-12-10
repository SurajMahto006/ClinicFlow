import { describe, expect, it } from 'vitest';
import {
  CLINIC_CLOSE_TIME_IST,
  CLINIC_OPEN_TIME_IST,
  MAX_BOOKING_HORIZON_DAYS,
  MIN_BOOKING_NOTICE_MINUTES,
  createBlockedSlotSchema,
  createHolidaySchema,
  replaceWeeklyScheduleSchema,
  upsertScheduleExceptionSchema,
} from '../src/index.js';

describe('shared scheduling contracts', () => {
  it('exports confirmed booking horizon and notice constants', () => {
    expect(MAX_BOOKING_HORIZON_DAYS).toBe(30);
    expect(MIN_BOOKING_NOTICE_MINUTES).toBe(30);
    expect(CLINIC_OPEN_TIME_IST).toBe('09:00');
    expect(CLINIC_CLOSE_TIME_IST).toBe('17:00');
  });

  it('validates weekly schedule windows and rejects Sunday, out-of-hours, non-30m, and overlapping windows', () => {
    const valid = replaceWeeklyScheduleSchema.safeParse({
      windows: [
        { dayOfWeek: 1, startTimeIst: '09:00', endTimeIst: '13:00', isActive: true },
        { dayOfWeek: 1, startTimeIst: '14:00', endTimeIst: '17:00', isActive: true },
      ],
    });
    expect(valid.success).toBe(true);

    expect(
      replaceWeeklyScheduleSchema.safeParse({
        windows: [{ dayOfWeek: 7, startTimeIst: '09:00', endTimeIst: '12:00' }],
      }).success,
    ).toBe(false);

    expect(
      replaceWeeklyScheduleSchema.safeParse({
        windows: [{ dayOfWeek: 2, startTimeIst: '08:30', endTimeIst: '12:00' }],
      }).success,
    ).toBe(false);

    expect(
      replaceWeeklyScheduleSchema.safeParse({
        windows: [{ dayOfWeek: 2, startTimeIst: '09:15', endTimeIst: '12:00' }],
      }).success,
    ).toBe(false);

    expect(
      replaceWeeklyScheduleSchema.safeParse({
        windows: [
          { dayOfWeek: 3, startTimeIst: '09:00', endTimeIst: '13:00' },
          { dayOfWeek: 3, startTimeIst: '12:30', endTimeIst: '16:00' },
        ],
      }).success,
    ).toBe(false);
  });

  it('validates schedule exceptions, holidays, and blocked slots', () => {
    expect(
      upsertScheduleExceptionSchema.safeParse({
        exceptionDateIst: '2026-12-14',
        isAvailable: false,
        reason: 'Conference',
      }).success,
    ).toBe(true);

    expect(
      upsertScheduleExceptionSchema.safeParse({
        exceptionDateIst: '2026-12-14',
        isAvailable: false,
        startTimeIst: '10:00',
        endTimeIst: '12:00',
      }).success,
    ).toBe(false);

    expect(
      createHolidaySchema.safeParse({ holidayDateIst: '2026-02-30' }).success,
    ).toBe(false);

    expect(
      createBlockedSlotSchema.safeParse({
        startAt: '2026-12-14T05:00:00.000Z',
        endAt: '2026-12-14T06:00:00.000Z',
        reason: 'Department round',
      }).success,
    ).toBe(true);

    expect(
      createBlockedSlotSchema.safeParse({
        startAt: '2026-12-14T06:00:00.000Z',
        endAt: '2026-12-14T05:00:00.000Z',
      }).success,
    ).toBe(false);
  });
});
