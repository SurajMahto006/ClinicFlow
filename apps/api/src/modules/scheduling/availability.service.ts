import type { PrismaClient } from '@prisma/client';
import {
  CLINIC_TIMEZONE,
  MAX_BOOKING_HORIZON_DAYS,
  MIN_BOOKING_NOTICE_MINUTES,
  type DoctorSlotDto,
  type DoctorSlotsResponseDto,
} from '@clinicflow/shared';
import { NotFoundError, UnprocessableEntityError } from '../../lib/errors.js';
import {
  diffIstDays,
  generateHalfOpenSlotsForWindow,
  getIstIsoWeekday,
  intervalsOverlap,
  istDateTimeToUtc,
  istDateToPrismaDate,
  prismaTimeToString,
  utcToIstDateString,
  type GeneratedSlotInterval,
} from '../../lib/timezone.js';

export const LIVE_AVAILABILITY_NOTICE =
  'Displayed availability reflects current schedules, blocks, and active appointments, but slots are confirmed only upon booking.' as const;

export interface IntervalRange {
  startAt: Date;
  endAt: Date;
}

/**
 * Lookup port returning active (non-cancelled) appointment intervals for a doctor.
 */
export type OccupiedIntervalLookup = (
  doctorId: string,
  rangeStartUtc: Date,
  rangeEndUtc: Date,
) => Promise<IntervalRange[]>;

export const emptyOccupiedIntervalLookup: OccupiedIntervalLookup = async () => [];

export interface ComputeAvailabilityInput {
  doctorId: string;
  dateIst: string;
  now: Date;
  isAcceptingBookings: boolean;
  hasClinicHoliday: boolean;
  hasDoctorHoliday: boolean;
  exception: {
    isAvailable: boolean;
    startTimeIst: string | null;
    endTimeIst: string | null;
  } | null;
  weeklyWindows: Array<{
    dayOfWeek: number;
    startTimeIst: string;
    endTimeIst: string;
    isActive: boolean;
  }>;
  blockedSlots: IntervalRange[];
  occupiedIntervals: IntervalRange[];
}

/**
 * Computes provisional slot availability for one doctor on one Asia/Kolkata date.
 * Precedence:
 * 1. Booking horizon (0..30 days)
 * 2. Sunday closure
 * 3. Clinic-wide holiday (overrides everything)
 * 4. Doctor-specific holiday (overrides exceptions/weekly schedules)
 * 5. Schedule exception (overrides weekly schedule)
 * 6. Weekly schedule windows
 * 7. Subtract blocked periods, occupied intervals, and slots < now + 30 min notice
 */
export function computeSlotAvailability(
  input: ComputeAvailabilityInput,
): DoctorSlotsResponseDto {
  const todayIst = utcToIstDateString(input.now);
  const daysAhead = diffIstDays(todayIst, input.dateIst);

  if (daysAhead < 0 || daysAhead > MAX_BOOKING_HORIZON_DAYS) {
    throw new UnprocessableEntityError(
      `Date must be within today and ${MAX_BOOKING_HORIZON_DAYS} days ahead in ${CLINIC_TIMEZONE}.`,
      'BOOKING_HORIZON_EXCEEDED',
    );
  }

  const baseResponse: Omit<
    DoctorSlotsResponseDto,
    'isHoliday' | 'holidayScope' | 'slots'
  > = {
    doctorId: input.doctorId,
    dateIst: input.dateIst,
    clinicTimezone: CLINIC_TIMEZONE,
    availabilityStatus: 'live',
    availabilityNotice: LIVE_AVAILABILITY_NOTICE,
  };

  const weekday = getIstIsoWeekday(input.dateIst);
  if (weekday === 7) {
    return {
      ...baseResponse,
      isHoliday: false,
      holidayScope: null,
      slots: [],
    };
  }

  if (input.hasClinicHoliday) {
    return {
      ...baseResponse,
      isHoliday: true,
      holidayScope: 'CLINIC',
      slots: [],
    };
  }

  if (input.hasDoctorHoliday) {
    return {
      ...baseResponse,
      isHoliday: true,
      holidayScope: 'DOCTOR',
      slots: [],
    };
  }

  if (!input.isAcceptingBookings) {
    return {
      ...baseResponse,
      isHoliday: false,
      holidayScope: null,
      slots: [],
    };
  }

  let candidateSlots: GeneratedSlotInterval[] = [];

  if (input.exception) {
    if (
      input.exception.isAvailable &&
      input.exception.startTimeIst &&
      input.exception.endTimeIst
    ) {
      candidateSlots = generateHalfOpenSlotsForWindow(
        input.dateIst,
        input.exception.startTimeIst,
        input.exception.endTimeIst,
      );
    }
  } else {
    const dayWindows = input.weeklyWindows
      .filter((w) => w.isActive && w.dayOfWeek === weekday)
      .sort((a, b) => a.startTimeIst.localeCompare(b.startTimeIst));

    for (const win of dayWindows) {
      candidateSlots.push(
        ...generateHalfOpenSlotsForWindow(
          input.dateIst,
          win.startTimeIst,
          win.endTimeIst,
        ),
      );
    }
  }

  const minNoticeCutoffMs =
    input.now.getTime() + MIN_BOOKING_NOTICE_MINUTES * 60_000;

  const unavailableIntervals = [...input.blockedSlots, ...input.occupiedIntervals];

  const slots: DoctorSlotDto[] = candidateSlots.map((slot) => {
    const meetsNotice = slot.slotStartAt.getTime() >= minNoticeCutoffMs;
    const blockedOrOccupied = unavailableIntervals.some((interval) =>
      intervalsOverlap(
        slot.slotStartAt,
        slot.slotEndAt,
        interval.startAt,
        interval.endAt,
      ),
    );

    return {
      slotStartAt: slot.slotStartAt.toISOString(),
      slotEndAt: slot.slotEndAt.toISOString(),
      startTimeIst: slot.startTimeIst,
      endTimeIst: slot.endTimeIst,
      available: meetsNotice && !blockedOrOccupied,
    };
  });

  return {
    ...baseResponse,
    isHoliday: false,
    holidayScope: null,
    slots,
  };
}

export async function getDoctorSlots(
  prisma: PrismaClient,
  doctorId: string,
  dateIst: string,
  options: {
    now?: Date;
    occupiedIntervalLookup?: OccupiedIntervalLookup;
  } = {},
): Promise<DoctorSlotsResponseDto> {
  const now = options.now ?? new Date();
  const occupiedIntervalLookup =
    options.occupiedIntervalLookup ?? emptyOccupiedIntervalLookup;

  const doctor = await prisma.doctorProfile.findFirst({
    where: {
      id: doctorId,
      user: { isActive: true },
    },
    select: {
      id: true,
      isAcceptingBookings: true,
    },
  });

  if (!doctor) {
    throw new NotFoundError('Doctor not found.');
  }

  const todayIst = utcToIstDateString(now);
  const daysAhead = diffIstDays(todayIst, dateIst);
  if (daysAhead < 0 || daysAhead > MAX_BOOKING_HORIZON_DAYS) {
    throw new UnprocessableEntityError(
      `Date must be within today and ${MAX_BOOKING_HORIZON_DAYS} days ahead in ${CLINIC_TIMEZONE}.`,
      'BOOKING_HORIZON_EXCEEDED',
    );
  }

  const dateCol = istDateToPrismaDate(dateIst);
  const dayStartUtc = istDateTimeToUtc(dateIst, '00:00');
  const dayEndUtc = istDateTimeToUtc(dateIst, '24:00');
  const weekday = getIstIsoWeekday(dateIst);

  const [holidays, exception, weeklyRows, blockedRows, occupiedIntervals] =
    await Promise.all([
      prisma.holiday.findMany({
        where: {
          holidayDateIst: dateCol,
          OR: [{ doctorId: null }, { doctorId: doctor.id }],
        },
        select: { doctorId: true },
      }),
      prisma.scheduleException.findUnique({
        where: {
          doctorId_exceptionDateIst: {
            doctorId: doctor.id,
            exceptionDateIst: dateCol,
          },
        },
        select: {
          isAvailable: true,
          startTimeIst: true,
          endTimeIst: true,
        },
      }),
      weekday >= 1 && weekday <= 6
        ? prisma.doctorWeeklySchedule.findMany({
            where: {
              doctorId: doctor.id,
              dayOfWeek: weekday,
              isActive: true,
            },
            select: {
              dayOfWeek: true,
              startTimeIst: true,
              endTimeIst: true,
              isActive: true,
            },
          })
        : Promise.resolve([]),
      prisma.blockedSlot.findMany({
        where: {
          doctorId: doctor.id,
          startAt: { lt: dayEndUtc },
          endAt: { gt: dayStartUtc },
        },
        select: {
          startAt: true,
          endAt: true,
        },
      }),
      occupiedIntervalLookup(doctor.id, dayStartUtc, dayEndUtc),
    ]);

  const hasClinicHoliday = holidays.some((h) => h.doctorId === null);
  const hasDoctorHoliday = holidays.some((h) => h.doctorId === doctor.id);

  return computeSlotAvailability({
    doctorId: doctor.id,
    dateIst,
    now,
    isAcceptingBookings: doctor.isAcceptingBookings,
    hasClinicHoliday,
    hasDoctorHoliday,
    exception: exception
      ? {
          isAvailable: exception.isAvailable,
          startTimeIst: exception.startTimeIst
            ? prismaTimeToString(exception.startTimeIst)
            : null,
          endTimeIst: exception.endTimeIst
            ? prismaTimeToString(exception.endTimeIst)
            : null,
        }
      : null,
    weeklyWindows: weeklyRows.map((w) => ({
      dayOfWeek: w.dayOfWeek,
      startTimeIst: prismaTimeToString(w.startTimeIst),
      endTimeIst: prismaTimeToString(w.endTimeIst),
      isActive: w.isActive,
    })),
    blockedSlots: blockedRows,
    occupiedIntervals,
  });
}
