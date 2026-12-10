import {
  APPOINTMENT_DURATION_MINUTES,
  isValidCalendarDateString,
  timeStringToMinutes,
} from '@clinicflow/shared';

const IST_OFFSET_MS = 330 * 60_000; // Asia/Kolkata is fixed UTC+05:30 (no DST)
const MS_PER_DAY = 86_400_000;
const SLOT_DURATION_MS = APPOINTMENT_DURATION_MINUTES * 60_000;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function parseIstDateParts(dateIst: string): {
  year: number;
  month: number;
  day: number;
} {
  if (!isValidCalendarDateString(dateIst)) {
    throw new Error(`Invalid Asia/Kolkata calendar date: ${dateIst}`);
  }
  const [y, m, d] = dateIst.split('-').map(Number);
  return { year: y as number, month: m as number, day: d as number };
}

export function istDateTimeToUtc(dateIst: string, timeIst: string): Date {
  const { year, month, day } = parseIstDateParts(dateIst);
  const totalMinutes = timeStringToMinutes(timeIst);
  if (totalMinutes < 0 || totalMinutes > 24 * 60) {
    throw new Error(`Invalid Asia/Kolkata time: ${timeIst}`);
  }
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  const utcMs = Date.UTC(year, month - 1, day, hours, minutes, 0, 0) - IST_OFFSET_MS;
  return new Date(utcMs);
}

export function utcToIstDateString(utcDate: Date): string {
  const shifted = new Date(utcDate.getTime() + IST_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = pad2(shifted.getUTCMonth() + 1);
  const day = pad2(shifted.getUTCDate());
  return `${year}-${month}-${day}`;
}

export function utcToIstTimeString(utcDate: Date): string {
  const shifted = new Date(utcDate.getTime() + IST_OFFSET_MS);
  return `${pad2(shifted.getUTCHours())}:${pad2(shifted.getUTCMinutes())}`;
}

/**
 * Returns ISO weekday in Asia/Kolkata: 1 = Monday ... 7 = Sunday.
 */
export function getIstIsoWeekday(dateIst: string): number {
  const { year, month, day } = parseIstDateParts(dateIst);
  const jsDay = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return jsDay === 0 ? 7 : jsDay;
}

export function addIstDays(dateIst: string, days: number): string {
  const { year, month, day } = parseIstDateParts(dateIst);
  const next = new Date(Date.UTC(year, month - 1, day + days));
  return `${next.getUTCFullYear()}-${pad2(next.getUTCMonth() + 1)}-${pad2(next.getUTCDate())}`;
}

export function diffIstDays(fromDateIst: string, toDateIst: string): number {
  const from = parseIstDateParts(fromDateIst);
  const to = parseIstDateParts(toDateIst);
  const fromMs = Date.UTC(from.year, from.month - 1, from.day);
  const toMs = Date.UTC(to.year, to.month - 1, to.day);
  return Math.round((toMs - fromMs) / MS_PER_DAY);
}

export function istDateToPrismaDate(dateIst: string): Date {
  parseIstDateParts(dateIst);
  return new Date(`${dateIst}T00:00:00.000Z`);
}

export function prismaDateToIstString(dbDate: Date): string {
  return dbDate.toISOString().slice(0, 10);
}

export function timeStringToPrismaTime(timeIst: string): Date {
  const minutes = timeStringToMinutes(timeIst);
  if (minutes < 0 || minutes > 24 * 60) {
    throw new Error(`Invalid time string: ${timeIst}`);
  }
  return new Date(`1970-01-01T${timeIst}:00.000Z`);
}

export function prismaTimeToString(dbTime: Date): string {
  return dbTime.toISOString().slice(11, 16);
}

export interface GeneratedSlotInterval {
  slotStartAt: Date;
  slotEndAt: Date;
  startTimeIst: string;
  endTimeIst: string;
}

export function generateHalfOpenSlotsForWindow(
  dateIst: string,
  startTimeIst: string,
  endTimeIst: string,
): GeneratedSlotInterval[] {
  const startUtc = istDateTimeToUtc(dateIst, startTimeIst);
  const endUtc = istDateTimeToUtc(dateIst, endTimeIst);
  const slots: GeneratedSlotInterval[] = [];

  for (
    let cursorMs = startUtc.getTime();
    cursorMs + SLOT_DURATION_MS <= endUtc.getTime();
    cursorMs += SLOT_DURATION_MS
  ) {
    const slotStartAt = new Date(cursorMs);
    const slotEndAt = new Date(cursorMs + SLOT_DURATION_MS);
    slots.push({
      slotStartAt,
      slotEndAt,
      startTimeIst: utcToIstTimeString(slotStartAt),
      endTimeIst: utcToIstTimeString(slotEndAt),
    });
  }

  return slots;
}

/**
 * Half-open interval overlap check: [aStart, aEnd) overlaps [bStart, bEnd).
 * Adjacent intervals (aEnd === bStart or bEnd === aStart) return false.
 */
export function intervalsOverlap(
  aStart: Date,
  aEnd: Date,
  bStart: Date,
  bEnd: Date,
): boolean {
  return aStart.getTime() < bEnd.getTime() && aEnd.getTime() > bStart.getTime();
}
