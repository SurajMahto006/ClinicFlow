import { describe, expect, it } from 'vitest';
import { UnprocessableEntityError } from '../src/lib/errors.js';
import { istDateTimeToUtc } from '../src/lib/timezone.js';
import {
  LIVE_AVAILABILITY_NOTICE,
  computeSlotAvailability,
  type ComputeAvailabilityInput,
} from '../src/modules/scheduling/availability.service.js';

function baseInput(
  overrides: Partial<ComputeAvailabilityInput> = {},
): ComputeAvailabilityInput {
  return {
    doctorId: '11111111-1111-1111-1111-111111111111',
    dateIst: '2026-12-14', // Monday
    now: istDateTimeToUtc('2026-12-14', '00:00'),
    isAcceptingBookings: true,
    hasClinicHoliday: false,
    hasDoctorHoliday: false,
    exception: null,
    weeklyWindows: [
      { dayOfWeek: 1, startTimeIst: '09:00', endTimeIst: '12:00', isActive: true },
    ],
    blockedSlots: [],
    occupiedIntervals: [],
    ...overrides,
  };
}

describe('live slot availability engine', () => {
  it('marks availability as live with concurrency notice', () => {
    const res = computeSlotAvailability(baseInput());
    expect(res.availabilityStatus).toBe('live');
    expect(res.availabilityNotice).toBe(LIVE_AVAILABILITY_NOTICE);
    expect(res.clinicTimezone).toBe('Asia/Kolkata');
    expect(res.slots).toHaveLength(6);
    expect(res.slots.every((s) => s.available)).toBe(true);
  });

  it('respects Asia/Kolkata midnight boundary for booking horizon (0..30 days)', () => {
    // 2026-12-13T18:30:00.000Z is 2026-12-14 00:00 IST
    const nowAtIstMidnight = new Date('2026-12-13T18:30:00.000Z');

    expect(() =>
      computeSlotAvailability(
        baseInput({ dateIst: '2026-12-13', now: nowAtIstMidnight }),
      ),
    ).toThrow(UnprocessableEntityError);

    const day30 = computeSlotAvailability(
      baseInput({
        dateIst: '2027-01-13',
        now: nowAtIstMidnight,
        weeklyWindows: [
          { dayOfWeek: 3, startTimeIst: '09:00', endTimeIst: '10:00', isActive: true },
        ],
      }),
    );
    expect(day30.slots).toHaveLength(2);

    expect(() =>
      computeSlotAvailability(
        baseInput({ dateIst: '2027-01-14', now: nowAtIstMidnight }),
      ),
    ).toThrow(UnprocessableEntityError);
  });

  it('returns empty slots on Sunday even if windows exist', () => {
    const res = computeSlotAvailability(
      baseInput({
        dateIst: '2026-12-20',
        weeklyWindows: [
          { dayOfWeek: 7, startTimeIst: '09:00', endTimeIst: '12:00', isActive: true },
        ],
      }),
    );
    expect(res.isHoliday).toBe(false);
    expect(res.slots).toEqual([]);
  });

  it('enforces holiday precedence: clinic-wide and doctor holidays override exceptions and weekly schedules', () => {
    const clinicOverride = computeSlotAvailability(
      baseInput({
        hasClinicHoliday: true,
        hasDoctorHoliday: true,
        exception: {
          isAvailable: true,
          startTimeIst: '09:00',
          endTimeIst: '17:00',
        },
      }),
    );
    expect(clinicOverride.isHoliday).toBe(true);
    expect(clinicOverride.holidayScope).toBe('CLINIC');
    expect(clinicOverride.slots).toEqual([]);

    const doctorOverride = computeSlotAvailability(
      baseInput({
        hasClinicHoliday: false,
        hasDoctorHoliday: true,
        exception: {
          isAvailable: true,
          startTimeIst: '09:00',
          endTimeIst: '17:00',
        },
      }),
    );
    expect(doctorOverride.isHoliday).toBe(true);
    expect(doctorOverride.holidayScope).toBe('DOCTOR');
    expect(doctorOverride.slots).toEqual([]);
  });

  it('applies schedule exceptions over weekly schedules', () => {
    const dayOffException = computeSlotAvailability(
      baseInput({
        exception: {
          isAvailable: false,
          startTimeIst: null,
          endTimeIst: null,
        },
      }),
    );
    expect(dayOffException.slots).toEqual([]);

    const customHoursException = computeSlotAvailability(
      baseInput({
        exception: {
          isAvailable: true,
          startTimeIst: '14:00',
          endTimeIst: '16:00',
        },
      }),
    );
    expect(customHoursException.slots.map((s) => s.startTimeIst)).toEqual([
      '14:00',
      '14:30',
      '15:00',
      '15:30',
    ]);
  });

  it('enforces 30-minute minimum booking notice and removes blocked and occupied overlapping intervals', () => {
    const now = new Date(istDateTimeToUtc('2026-12-14', '09:00').getTime() + 1_000);

    const res = computeSlotAvailability(
      baseInput({
        now,
        blockedSlots: [
          {
            startAt: istDateTimeToUtc('2026-12-14', '10:30'),
            endAt: istDateTimeToUtc('2026-12-14', '11:00'),
          },
        ],
        occupiedIntervals: [
          {
            startAt: istDateTimeToUtc('2026-12-14', '11:30'),
            endAt: istDateTimeToUtc('2026-12-14', '12:00'),
          },
        ],
      }),
    );

    expect(
      res.slots.map((s) => ({ time: s.startTimeIst, available: s.available })),
    ).toEqual([
      { time: '09:00', available: false },
      { time: '09:30', available: false },
      { time: '10:00', available: true },
      { time: '10:30', available: false },
      { time: '11:00', available: true },
      { time: '11:30', available: false },
    ]);

    const exactCutoff = istDateTimeToUtc('2026-12-14', '09:30');
    const cutoffRes = computeSlotAvailability(
      baseInput({ now: exactCutoff }),
    );
    expect(cutoffRes.slots.find((s) => s.startTimeIst === '10:00')?.available).toBe(true);
  });
});
