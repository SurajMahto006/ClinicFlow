import { z } from 'zod';
import {
  CLINIC_CLOSE_HOUR,
  CLINIC_OPEN_HOUR,
  type DoctorProfileSummary,
} from '../index.js';

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_PATTERN = /^(\d{2}):(\d{2})$/;

export function isValidCalendarDateString(value: string): boolean {
  const match = DATE_PATTERN.exec(value);
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

export function timeStringToMinutes(timeIst: string): number {
  const match = TIME_PATTERN.exec(timeIst);
  if (!match) {
    return -1;
  }
  return Number(match[1]) * 60 + Number(match[2]);
}

export function isValidClinicSlotBoundaryTime(timeIst: string): boolean {
  const match = TIME_PATTERN.exec(timeIst);
  if (!match) {
    return false;
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (minutes !== 0 && minutes !== 30) {
    return false;
  }
  const total = hours * 60 + minutes;
  return total >= CLINIC_OPEN_HOUR * 60 && total <= CLINIC_CLOSE_HOUR * 60;
}

export const istDateSchema = z
  .string()
  .trim()
  .refine(isValidCalendarDateString, 'Date must be a valid YYYY-MM-DD calendar date');

export const clinicBoundaryTimeSchema = z
  .string()
  .trim()
  .refine(
    isValidClinicSlotBoundaryTime,
    'Time must be on a 30-minute boundary between 09:00 and 17:00 Asia/Kolkata',
  );

export const operatingDayOfWeekSchema = z
  .number()
  .int()
  .min(1, 'Day of week must be between 1 (Monday) and 6 (Saturday)')
  .max(6, 'Clinic is closed on Sundays (allowed: 1=Monday through 6=Saturday)');

export const weeklyScheduleWindowSchema = z
  .object({
    dayOfWeek: operatingDayOfWeekSchema,
    startTimeIst: clinicBoundaryTimeSchema,
    endTimeIst: clinicBoundaryTimeSchema,
    isActive: z.boolean().default(true),
  })
  .strict()
  .refine(
    (w) => timeStringToMinutes(w.endTimeIst) > timeStringToMinutes(w.startTimeIst),
    {
      message: 'endTimeIst must be later than startTimeIst',
      path: ['endTimeIst'],
    },
  );

export const replaceWeeklyScheduleSchema = z
  .object({
    windows: z.array(weeklyScheduleWindowSchema).max(24),
  })
  .strict()
  .superRefine((data, ctx) => {
    const byDay = new Map<number, Array<{ start: number; end: number }>>();

    for (let i = 0; i < data.windows.length; i += 1) {
      const win = data.windows[i];
      if (!win) {
        continue;
      }
      const list = byDay.get(win.dayOfWeek) ?? [];
      const start = timeStringToMinutes(win.startTimeIst);
      const end = timeStringToMinutes(win.endTimeIst);

      for (const existing of list) {
        if (start < existing.end && end > existing.start) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Overlapping weekly schedule windows on dayOfWeek ${win.dayOfWeek}`,
            path: ['windows', i],
          });
          break;
        }
      }

      list.push({ start, end });
      byDay.set(win.dayOfWeek, list);
    }
  });

export type ReplaceWeeklyScheduleInput = z.infer<typeof replaceWeeklyScheduleSchema>;

export const upsertScheduleExceptionSchema = z
  .object({
    exceptionDateIst: istDateSchema,
    isAvailable: z.boolean(),
    startTimeIst: clinicBoundaryTimeSchema.nullable().optional(),
    endTimeIst: clinicBoundaryTimeSchema.nullable().optional(),
    reason: z.string().trim().max(255).nullable().optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (!data.isAvailable) {
      if (data.startTimeIst != null || data.endTimeIst != null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'startTimeIst and endTimeIst must be omitted when isAvailable is false',
          path: ['startTimeIst'],
        });
      }
      return;
    }

    if (!data.startTimeIst || !data.endTimeIst) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'startTimeIst and endTimeIst are required when isAvailable is true',
        path: ['startTimeIst'],
      });
      return;
    }

    if (timeStringToMinutes(data.endTimeIst) <= timeStringToMinutes(data.startTimeIst)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'endTimeIst must be later than startTimeIst',
        path: ['endTimeIst'],
      });
    }
  });

export type UpsertScheduleExceptionInput = z.infer<typeof upsertScheduleExceptionSchema>;

export const createHolidaySchema = z
  .object({
    holidayDateIst: istDateSchema,
    reason: z.string().trim().max(255).nullable().optional(),
  })
  .strict();

export type CreateHolidayInput = z.infer<typeof createHolidaySchema>;

export const createBlockedSlotSchema = z
  .object({
    startAt: z.string().datetime({ offset: true, message: 'startAt must be ISO-8601 datetime with offset/Z' }),
    endAt: z.string().datetime({ offset: true, message: 'endAt must be ISO-8601 datetime with offset/Z' }),
    reason: z.string().trim().max(255).nullable().optional(),
  })
  .strict()
  .refine((data) => new Date(data.endAt).getTime() > new Date(data.startAt).getTime(), {
    message: 'endAt must be later than startAt',
    path: ['endAt'],
  });

export type CreateBlockedSlotInput = z.infer<typeof createBlockedSlotSchema>;

export const doctorSlotsQuerySchema = z
  .object({
    date: istDateSchema,
  })
  .strict();

export const doctorScheduleRangeQuerySchema = z
  .object({
    from: istDateSchema.optional(),
    to: istDateSchema.optional(),
  })
  .strict()
  .refine(
    (q) => !q.from || !q.to || q.to >= q.from,
    { message: 'to date must be on or after from date', path: ['to'] },
  );

export type PublicDoctorDto = DoctorProfileSummary;

export interface WeeklyScheduleWindowDto {
  id: string;
  dayOfWeek: number;
  startTimeIst: string;
  endTimeIst: string;
  isActive: boolean;
}

export interface ScheduleExceptionDto {
  id: string;
  exceptionDateIst: string;
  isAvailable: boolean;
  startTimeIst: string | null;
  endTimeIst: string | null;
  reason: string | null;
}

export interface HolidayDto {
  id: string;
  scope: 'CLINIC' | 'DOCTOR';
  doctorId: string | null;
  holidayDateIst: string;
  reason: string | null;
}

export interface BlockedSlotDto {
  id: string;
  startAt: string;
  endAt: string;
  reason: string | null;
}

export interface DoctorScheduleDto {
  doctorId: string;
  weeklySchedules: WeeklyScheduleWindowDto[];
  exceptions: ScheduleExceptionDto[];
  doctorHolidays: HolidayDto[];
  clinicHolidays: HolidayDto[];
  blockedSlots: BlockedSlotDto[];
}

export interface DoctorSlotDto {
  slotStartAt: string;
  slotEndAt: string;
  startTimeIst: string;
  endTimeIst: string;
  available: boolean;
}

export interface DoctorSlotsResponseDto {
  doctorId: string;
  dateIst: string;
  clinicTimezone: string;
  availabilityStatus: 'live';
  availabilityNotice: string;
  isHoliday: boolean;
  holidayScope: 'CLINIC' | 'DOCTOR' | null;
  slots: DoctorSlotDto[];
}
