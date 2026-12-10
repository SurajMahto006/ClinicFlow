import { Prisma, type PrismaClient } from '@prisma/client';
import {
  createBlockedSlotSchema,
  createHolidaySchema,
  doctorScheduleRangeQuerySchema,
  replaceWeeklyScheduleSchema,
  timeStringToMinutes,
  upsertScheduleExceptionSchema,
  type BlockedSlotDto,
  type DoctorScheduleDto,
  type HolidayDto,
  type ScheduleExceptionDto,
  type WeeklyScheduleWindowDto,
} from '@clinicflow/shared';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnprocessableEntityError,
} from '../../lib/errors.js';
import {
  getIstIsoWeekday,
  istDateTimeToUtc,
  istDateToPrismaDate,
  prismaDateToIstString,
  prismaTimeToString,
  timeStringToPrismaTime,
  utcToIstDateString,
  utcToIstTimeString,
} from '../../lib/timezone.js';
import type { AuthenticatedContext } from '../../types/express.js';
import { recordAuditEvent } from '../audit/audit.service.js';
import { assertDoctorOwnership } from '../auth/authorization.js';
import type { RequestMetadata } from '../auth/auth.service.js';

function parseOrThrowBadRequest<T>(
  schema: {
    safeParse: (
      raw: unknown,
    ) =>
      | { success: true; data: T }
      | {
          success: false;
          error: { issues: Array<{ path: (string | number)[]; message: string }> };
        };
  },
  raw: unknown,
): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const details: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path.join('.') || 'input';
      details[key] = issue.message;
    }
    throw new BadRequestError('Validation failed.', details);
  }
  return parsed.data;
}

function requireDoctorProfileId(auth: AuthenticatedContext): string {
  if (auth.role !== 'DOCTOR' || !auth.doctorProfileId) {
    throw new ForbiddenError('Doctor profile access required.');
  }
  assertDoctorOwnership(auth, auth.doctorProfileId);
  return auth.doctorProfileId;
}

export async function getDoctorSchedule(
  prisma: PrismaClient,
  auth: AuthenticatedContext,
  rawQuery: unknown,
): Promise<DoctorScheduleDto> {
  const doctorId = requireDoctorProfileId(auth);
  const query = parseOrThrowBadRequest(doctorScheduleRangeQuerySchema, rawQuery);

  const fromDate = query.from ? istDateToPrismaDate(query.from) : undefined;
  const toDate = query.to ? istDateToPrismaDate(query.to) : undefined;
  const fromUtc = query.from ? istDateTimeToUtc(query.from, '00:00') : undefined;
  const toUtc = query.to ? istDateTimeToUtc(query.to, '24:00') : undefined;

  const dateFilter =
    fromDate || toDate
      ? {
          ...(fromDate ? { gte: fromDate } : {}),
          ...(toDate ? { lte: toDate } : {}),
        }
      : undefined;

  const [weeklyRows, exceptionRows, holidayRows, blockedRows] = await Promise.all([
    prisma.doctorWeeklySchedule.findMany({
      where: { doctorId },
      orderBy: [{ dayOfWeek: 'asc' }, { startTimeIst: 'asc' }],
    }),
    prisma.scheduleException.findMany({
      where: {
        doctorId,
        ...(dateFilter ? { exceptionDateIst: dateFilter } : {}),
      },
      orderBy: { exceptionDateIst: 'asc' },
    }),
    prisma.holiday.findMany({
      where: {
        OR: [{ doctorId }, { doctorId: null }],
        ...(dateFilter ? { holidayDateIst: dateFilter } : {}),
      },
      orderBy: { holidayDateIst: 'asc' },
    }),
    prisma.blockedSlot.findMany({
      where: {
        doctorId,
        ...(toUtc ? { startAt: { lt: toUtc } } : {}),
        ...(fromUtc ? { endAt: { gt: fromUtc } } : {}),
      },
      orderBy: { startAt: 'asc' },
    }),
  ]);

  const weeklySchedules: WeeklyScheduleWindowDto[] = weeklyRows.map((w) => ({
    id: w.id,
    dayOfWeek: w.dayOfWeek,
    startTimeIst: prismaTimeToString(w.startTimeIst),
    endTimeIst: prismaTimeToString(w.endTimeIst),
    isActive: w.isActive,
  }));

  const exceptions: ScheduleExceptionDto[] = exceptionRows.map((e) => ({
    id: e.id,
    exceptionDateIst: prismaDateToIstString(e.exceptionDateIst),
    isAvailable: e.isAvailable,
    startTimeIst: e.startTimeIst ? prismaTimeToString(e.startTimeIst) : null,
    endTimeIst: e.endTimeIst ? prismaTimeToString(e.endTimeIst) : null,
    reason: e.reason,
  }));

  const mapHoliday = (h: (typeof holidayRows)[number]): HolidayDto => ({
    id: h.id,
    scope: h.doctorId === null ? 'CLINIC' : 'DOCTOR',
    doctorId: h.doctorId,
    holidayDateIst: prismaDateToIstString(h.holidayDateIst),
    reason: h.reason,
  });

  const doctorHolidays = holidayRows
    .filter((h) => h.doctorId === doctorId)
    .map(mapHoliday);
  const clinicHolidays = holidayRows
    .filter((h) => h.doctorId === null)
    .map(mapHoliday);

  const blockedSlots: BlockedSlotDto[] = blockedRows.map((b) => ({
    id: b.id,
    startAt: b.startAt.toISOString(),
    endAt: b.endAt.toISOString(),
    reason: b.reason,
  }));

  return {
    doctorId,
    weeklySchedules,
    exceptions,
    doctorHolidays,
    clinicHolidays,
    blockedSlots,
  };
}

export async function replaceWeeklySchedule(
  prisma: PrismaClient,
  auth: AuthenticatedContext,
  rawInput: unknown,
  meta: RequestMetadata,
  nowProvider: () => Date = () => new Date(),
): Promise<WeeklyScheduleWindowDto[]> {
  const doctorId = requireDoctorProfileId(auth);
  const input = parseOrThrowBadRequest(replaceWeeklyScheduleSchema, rawInput);
  const now = nowProvider();

  const created = await prisma.$transaction(async (tx) => {
    // Serialize concurrent weekly schedule updates and bookings for the same doctor
    await tx.$queryRaw`SELECT id FROM "doctor_profiles" WHERE id = ${doctorId}::uuid FOR UPDATE`;

    const activeFutureAppointments = await tx.appointment.findMany({
      where: {
        doctorId,
        status: { not: 'CANCELLED' },
        slotEndAt: { gt: now },
      },
      select: { slotStartAt: true, slotEndAt: true },
    });

    if (activeFutureAppointments.length > 0) {
      const exceptions = await tx.scheduleException.findMany({
        where: { doctorId },
        select: { exceptionDateIst: true },
      });
      const exceptionDateSet = new Set(
        exceptions.map((e) => prismaDateToIstString(e.exceptionDateIst)),
      );

      for (const appt of activeFutureAppointments) {
        const apptDateIst = utcToIstDateString(appt.slotStartAt);
        if (exceptionDateSet.has(apptDateIst)) {
          continue;
        }
        const weekday = getIstIsoWeekday(apptDateIst);
        const startMin = timeStringToMinutes(utcToIstTimeString(appt.slotStartAt));
        const endMin = timeStringToMinutes(utcToIstTimeString(appt.slotEndAt));

        const covered = input.windows.some(
          (w) =>
            w.isActive &&
            w.dayOfWeek === weekday &&
            startMin >= timeStringToMinutes(w.startTimeIst) &&
            endMin <= timeStringToMinutes(w.endTimeIst),
        );

        if (!covered) {
          throw new ConflictError(
            'Cannot update weekly schedule because active appointments exist outside the new hours.',
            'SCHEDULE_CONFLICTS_WITH_APPOINTMENT',
          );
        }
      }
    }

    await tx.doctorWeeklySchedule.deleteMany({
      where: { doctorId },
    });

    if (input.windows.length > 0) {
      await tx.doctorWeeklySchedule.createMany({
        data: input.windows.map((w) => ({
          doctorId,
          dayOfWeek: w.dayOfWeek,
          startTimeIst: timeStringToPrismaTime(w.startTimeIst),
          endTimeIst: timeStringToPrismaTime(w.endTimeIst),
          isActive: w.isActive,
        })),
      });
    }

    await recordAuditEvent(tx, {
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'DOCTOR_SCHEDULE_UPDATED',
      resourceType: 'doctor_weekly_schedule',
      resourceId: doctorId,
      metadata: { windowCount: input.windows.length },
      ipAddress: meta.ipAddress,
      requestId: meta.requestId,
    });

    return tx.doctorWeeklySchedule.findMany({
      where: { doctorId },
      orderBy: [{ dayOfWeek: 'asc' }, { startTimeIst: 'asc' }],
    });
  });

  return created.map((w) => ({
    id: w.id,
    dayOfWeek: w.dayOfWeek,
    startTimeIst: prismaTimeToString(w.startTimeIst),
    endTimeIst: prismaTimeToString(w.endTimeIst),
    isActive: w.isActive,
  }));
}

export async function upsertScheduleException(
  prisma: PrismaClient,
  auth: AuthenticatedContext,
  rawInput: unknown,
  meta: RequestMetadata,
): Promise<ScheduleExceptionDto> {
  const doctorId = requireDoctorProfileId(auth);
  const input = parseOrThrowBadRequest(upsertScheduleExceptionSchema, rawInput);

  if (getIstIsoWeekday(input.exceptionDateIst) === 7) {
    throw new UnprocessableEntityError(
      'Clinic is closed on Sundays; schedule exceptions are permitted Monday–Saturday only.',
      'SUNDAY_CLOSED',
    );
  }

  const dateCol = istDateToPrismaDate(input.exceptionDateIst);
  const startTime =
    input.isAvailable && input.startTimeIst
      ? timeStringToPrismaTime(input.startTimeIst)
      : null;
  const endTime =
    input.isAvailable && input.endTimeIst
      ? timeStringToPrismaTime(input.endTimeIst)
      : null;

  const dayStartUtc = istDateTimeToUtc(input.exceptionDateIst, '00:00');
  const dayEndUtc = istDateTimeToUtc(input.exceptionDateIst, '24:00');

  const row = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "doctor_profiles" WHERE id = ${doctorId}::uuid FOR UPDATE`;

    const activeAppointments = await tx.appointment.findMany({
      where: {
        doctorId,
        status: { not: 'CANCELLED' },
        slotStartAt: { lt: dayEndUtc },
        slotEndAt: { gt: dayStartUtc },
      },
      select: { slotStartAt: true, slotEndAt: true },
    });

    if (activeAppointments.length > 0) {
      if (!input.isAvailable || !input.startTimeIst || !input.endTimeIst) {
        throw new ConflictError(
          'Cannot mark date unavailable because active appointments exist on this date.',
          'SCHEDULE_CONFLICTS_WITH_APPOINTMENT',
        );
      }

      const excStartMin = timeStringToMinutes(input.startTimeIst);
      const excEndMin = timeStringToMinutes(input.endTimeIst);
      for (const appt of activeAppointments) {
        const apptStartMin = timeStringToMinutes(utcToIstTimeString(appt.slotStartAt));
        const apptEndMin = timeStringToMinutes(utcToIstTimeString(appt.slotEndAt));
        if (apptStartMin < excStartMin || apptEndMin > excEndMin) {
          throw new ConflictError(
            'Cannot narrow schedule hours because active appointments exist outside the exception window.',
            'SCHEDULE_CONFLICTS_WITH_APPOINTMENT',
          );
        }
      }
    }

    const saved = await tx.scheduleException.upsert({
      where: {
        doctorId_exceptionDateIst: {
          doctorId,
          exceptionDateIst: dateCol,
        },
      },
      update: {
        isAvailable: input.isAvailable,
        startTimeIst: startTime,
        endTimeIst: endTime,
        reason: input.reason ?? null,
      },
      create: {
        doctorId,
        exceptionDateIst: dateCol,
        isAvailable: input.isAvailable,
        startTimeIst: startTime,
        endTimeIst: endTime,
        reason: input.reason ?? null,
      },
    });

    await recordAuditEvent(tx, {
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'DOCTOR_EXCEPTION_UPSERTED',
      resourceType: 'schedule_exception',
      resourceId: saved.id,
      metadata: {
        exceptionDateIst: input.exceptionDateIst,
        isAvailable: input.isAvailable,
      },
      ipAddress: meta.ipAddress,
      requestId: meta.requestId,
    });

    return saved;
  });

  return {
    id: row.id,
    exceptionDateIst: prismaDateToIstString(row.exceptionDateIst),
    isAvailable: row.isAvailable,
    startTimeIst: row.startTimeIst ? prismaTimeToString(row.startTimeIst) : null,
    endTimeIst: row.endTimeIst ? prismaTimeToString(row.endTimeIst) : null,
    reason: row.reason,
  };
}

export async function deleteScheduleException(
  prisma: PrismaClient,
  auth: AuthenticatedContext,
  exceptionId: string,
  meta: RequestMetadata,
): Promise<void> {
  requireDoctorProfileId(auth);

  const existing = await prisma.scheduleException.findUnique({
    where: { id: exceptionId },
    select: { id: true, doctorId: true },
  });

  if (!existing) {
    throw new NotFoundError('Schedule exception not found.');
  }

  assertDoctorOwnership(auth, existing.doctorId);

  await prisma.$transaction(async (tx) => {
    await tx.scheduleException.delete({ where: { id: existing.id } });
    await recordAuditEvent(tx, {
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'DOCTOR_EXCEPTION_DELETED',
      resourceType: 'schedule_exception',
      resourceId: existing.id,
      ipAddress: meta.ipAddress,
      requestId: meta.requestId,
    });
  });
}

export async function createDoctorHoliday(
  prisma: PrismaClient,
  auth: AuthenticatedContext,
  rawInput: unknown,
  meta: RequestMetadata,
): Promise<HolidayDto> {
  const doctorId = requireDoctorProfileId(auth);
  const input = parseOrThrowBadRequest(createHolidaySchema, rawInput);
  const dateCol = istDateToPrismaDate(input.holidayDateIst);
  const dayStartUtc = istDateTimeToUtc(input.holidayDateIst, '00:00');
  const dayEndUtc = istDateTimeToUtc(input.holidayDateIst, '24:00');

  try {
    const saved = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "doctor_profiles" WHERE id = ${doctorId}::uuid FOR UPDATE`;

      const activeOnHoliday = await tx.appointment.findFirst({
        where: {
          doctorId,
          status: { not: 'CANCELLED' },
          slotStartAt: { lt: dayEndUtc },
          slotEndAt: { gt: dayStartUtc },
        },
        select: { id: true },
      });

      if (activeOnHoliday) {
        throw new ConflictError(
          'Cannot add a doctor holiday on a date with active appointments.',
          'HOLIDAY_CONFLICTS_WITH_APPOINTMENT',
        );
      }

      const created = await tx.holiday.create({
        data: {
          doctorId,
          holidayDateIst: dateCol,
          reason: input.reason ?? null,
        },
      });

      await recordAuditEvent(tx, {
        actorUserId: auth.userId,
        actorRole: auth.role,
        action: 'DOCTOR_HOLIDAY_CREATED',
        resourceType: 'holiday',
        resourceId: created.id,
        metadata: { holidayDateIst: input.holidayDateIst, scope: 'DOCTOR' },
        ipAddress: meta.ipAddress,
        requestId: meta.requestId,
      });

      return created;
    });

    return {
      id: saved.id,
      scope: 'DOCTOR',
      doctorId: saved.doctorId,
      holidayDateIst: prismaDateToIstString(saved.holidayDateIst),
      reason: saved.reason,
    };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new ConflictError('A holiday already exists for this doctor on that date.');
    }
    throw error;
  }
}

export async function deleteDoctorHoliday(
  prisma: PrismaClient,
  auth: AuthenticatedContext,
  holidayId: string,
  meta: RequestMetadata,
): Promise<void> {
  requireDoctorProfileId(auth);

  const existing = await prisma.holiday.findUnique({
    where: { id: holidayId },
    select: { id: true, doctorId: true },
  });

  if (!existing) {
    throw new NotFoundError('Holiday not found.');
  }

  if (existing.doctorId === null) {
    throw new ForbiddenError('Clinic-wide holidays cannot be modified or deleted by doctors.');
  }

  assertDoctorOwnership(auth, existing.doctorId);

  await prisma.$transaction(async (tx) => {
    await tx.holiday.delete({ where: { id: existing.id } });
    await recordAuditEvent(tx, {
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'DOCTOR_HOLIDAY_DELETED',
      resourceType: 'holiday',
      resourceId: existing.id,
      ipAddress: meta.ipAddress,
      requestId: meta.requestId,
    });
  });
}

export async function createBlockedSlot(
  prisma: PrismaClient,
  auth: AuthenticatedContext,
  rawInput: unknown,
  meta: RequestMetadata,
): Promise<BlockedSlotDto> {
  const doctorId = requireDoctorProfileId(auth);
  const input = parseOrThrowBadRequest(createBlockedSlotSchema, rawInput);
  const startAt = new Date(input.startAt);
  const endAt = new Date(input.endAt);

  const saved = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "doctor_profiles" WHERE id = ${doctorId}::uuid FOR UPDATE`;

    const conflictingAppointment = await tx.appointment.findFirst({
      where: {
        doctorId,
        status: { not: 'CANCELLED' },
        slotStartAt: { lt: endAt },
        slotEndAt: { gt: startAt },
      },
      select: { id: true },
    });

    if (conflictingAppointment) {
      throw new ConflictError(
        'Cannot block a time range that conflicts with an active appointment.',
        'BLOCK_CONFLICTS_WITH_APPOINTMENT',
      );
    }

    const created = await tx.blockedSlot.create({
      data: {
        doctorId,
        startAt,
        endAt,
        reason: input.reason ?? null,
      },
    });

    await recordAuditEvent(tx, {
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'DOCTOR_BLOCK_CREATED',
      resourceType: 'blocked_slot',
      resourceId: created.id,
      metadata: {
        startAt: created.startAt.toISOString(),
        endAt: created.endAt.toISOString(),
      },
      ipAddress: meta.ipAddress,
      requestId: meta.requestId,
    });

    return created;
  });

  return {
    id: saved.id,
    startAt: saved.startAt.toISOString(),
    endAt: saved.endAt.toISOString(),
    reason: saved.reason,
  };
}

export async function deleteBlockedSlot(
  prisma: PrismaClient,
  auth: AuthenticatedContext,
  blockId: string,
  meta: RequestMetadata,
): Promise<void> {
  requireDoctorProfileId(auth);

  const existing = await prisma.blockedSlot.findUnique({
    where: { id: blockId },
    select: { id: true, doctorId: true },
  });

  if (!existing) {
    throw new NotFoundError('Blocked slot not found.');
  }

  assertDoctorOwnership(auth, existing.doctorId);

  await prisma.$transaction(async (tx) => {
    await tx.blockedSlot.delete({ where: { id: existing.id } });
    await recordAuditEvent(tx, {
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'DOCTOR_BLOCK_DELETED',
      resourceType: 'blocked_slot',
      resourceId: existing.id,
      ipAddress: meta.ipAddress,
      requestId: meta.requestId,
    });
  });
}
