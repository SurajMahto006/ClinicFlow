import { describe, expect, it } from 'vitest';
import {
  addIstDays,
  diffIstDays,
  generateHalfOpenSlotsForWindow,
  getIstIsoWeekday,
  intervalsOverlap,
  istDateTimeToUtc,
  utcToIstDateString,
  utcToIstTimeString,
} from '../src/lib/timezone.js';

describe('Asia/Kolkata timezone helpers', () => {
  it('converts IST date/time to UTC TIMESTAMPTZ instants and back across UTC midnight', () => {
    // 2026-12-14 00:00 IST == 2026-12-13 18:30:00.000Z
    const midnightIst = istDateTimeToUtc('2026-12-14', '00:00');
    expect(midnightIst.toISOString()).toBe('2026-12-13T18:30:00.000Z');
    expect(utcToIstDateString(midnightIst)).toBe('2026-12-14');
    expect(utcToIstTimeString(midnightIst)).toBe('00:00');

    // 2026-12-14 09:00 IST == 2026-12-14 03:30:00.000Z
    const openIst = istDateTimeToUtc('2026-12-14', '09:00');
    expect(openIst.toISOString()).toBe('2026-12-14T03:30:00.000Z');
    expect(utcToIstTimeString(openIst)).toBe('09:00');

    // 2026-12-14 17:00 IST == 2026-12-14 11:30:00.000Z
    const closeIst = istDateTimeToUtc('2026-12-14', '17:00');
    expect(closeIst.toISOString()).toBe('2026-12-14T11:30:00.000Z');
  });

  it('computes ISO weekdays correctly including Sunday = 7', () => {
    expect(getIstIsoWeekday('2026-12-14')).toBe(1); // Monday
    expect(getIstIsoWeekday('2026-12-19')).toBe(6); // Saturday
    expect(getIstIsoWeekday('2026-12-20')).toBe(7); // Sunday
  });

  it('performs calendar day arithmetic without DST drift', () => {
    expect(addIstDays('2026-12-10', 30)).toBe('2027-01-09');
    expect(diffIstDays('2026-12-10', '2027-01-09')).toBe(30);
    expect(diffIstDays('2026-12-10', '2026-12-09')).toBe(-1);
  });

  it('generates 16 half-open 30-minute slots for a full 09:00-17:00 window', () => {
    const slots = generateHalfOpenSlotsForWindow('2026-12-14', '09:00', '17:00');
    expect(slots).toHaveLength(16);
    expect(slots[0]?.startTimeIst).toBe('09:00');
    expect(slots[0]?.endTimeIst).toBe('09:30');
    expect(slots[15]?.startTimeIst).toBe('16:30');
    expect(slots[15]?.endTimeIst).toBe('17:00');
  });

  it('treats half-open intervals [) as non-overlapping when adjacent', () => {
    const s1Start = istDateTimeToUtc('2026-12-14', '10:00');
    const s1End = istDateTimeToUtc('2026-12-14', '10:30');
    const s2Start = istDateTimeToUtc('2026-12-14', '10:30');
    const s2End = istDateTimeToUtc('2026-12-14', '11:00');
    const overlapStart = istDateTimeToUtc('2026-12-14', '10:15');
    const overlapEnd = istDateTimeToUtc('2026-12-14', '10:45');

    expect(intervalsOverlap(s1Start, s1End, s2Start, s2End)).toBe(false);
    expect(intervalsOverlap(s1Start, s1End, overlapStart, overlapEnd)).toBe(true);
  });
});
