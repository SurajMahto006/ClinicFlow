import type { AppointmentStatus, Prisma, PrismaClient } from '@prisma/client';
import {
  ALLOWED_FORWARD_TRANSITIONS,
  APPOINTMENT_DURATION_MINUTES,
  CLINIC_TIMEZONE,
  MAX_BOOKING_HORIZON_DAYS,
  MIN_BOOKING_NOTICE_MINUTES,
  bookAppointmentSchema,
  cancelAppointmentSchema,
  doctorQueueQuerySchema,
  isValidClinicSlotBoundaryTime,
  patientAppointmentsQuerySchema,
  timeStringToMinutes,
  updateAppointmentStatusSchema,
  type AppointmentDto,
  type DoctorTransitionTargetStatus,
  type PaginatedAppointmentsResponseDto,
  type UserRole,
} from '@clinicflow/shared';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnprocessableEntityError,
} from '../../lib/errors.js';
import {
  diffIstDays,
  getIstIsoWeekday,
  istDateTimeToUtc,
  istDateToPrismaDate,
  prismaTimeToString,
  utcToIstDateString,
  utcToIstTimeString,
} from '../../lib/timezone.js';
import type { AuthenticatedContext } from '../../types/express.js';
import { recordAuditEvent } from '../audit/audit.service.js';
import {
  assertDoctorOwnership,
  assertPatientOwnership,
} from '../auth/authorization.js';
import type { RequestMetadata } from '../auth/auth.service.js';
import type { OccupiedIntervalLookup } from '../scheduling/availability.service.js';
import { mapAppointmentDbError } from './appointmentErrors.js';

const SLOT_DURATION_MS = APPOINTMENT_DURATION_MINUTES * 60_000;

type AppointmentWithRelations = Prisma.AppointmentGetPayload<{
  include: {
    doctor: { select: { id: true; fullName: true; specialization: true } };
    patient: { select: { id: true; fullName: true; phone: true } };
  };
}>;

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

function toAppointmentDto(
  row: AppointmentWithRelations,
  options: { includePatient: boolean; includeDoctor: boolean },
): AppointmentDto {
  return {
    id: row.id,
    patientId: row.patientId,
    doctorId: row.doctorId,
    slotStartAt: row.slotStartAt.toISOString(),
    slotEndAt: row.slotEndAt.toISOString(),
    dateIst: utcToIstDateString(row.slotStartAt),
    startTimeIst: utcToIstTimeString(row.slotStartAt),
    endTimeIst: utcToIstTimeString(row.slotEndAt),
    status: row.status,
    checkedInAt: row.checkedInAt ? row.checkedInAt.toISOString() : null,
    startedAt: row.startedAt ? row.startedAt.toISOString() : null,
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
    cancelledAt: row.cancelledAt ? row.cancelledAt.toISOString() : null,
    cancellationReason: row.cancellationReason,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    ...(options.includeDoctor ? { doctor: row.doctor } : {}),
    ...(options.includePatient ? { patient: row.patient } : {}),
  };
}

export function validateAppointmentForwardTransition(
  currentStatus: AppointmentStatus,
  targetStatus: DoctorTransitionTargetStatus,
): void {
  const expectedNext = ALLOWED_FORWARD_TRANSITIONS[currentStatus];
  if (expectedNext !== targetStatus) {
    throw new ConflictError(
      `Cannot transition appointment from ${currentStatus} to ${targetStatus}.`,
      'INVALID_STATUS_TRANSITION',
    );
  }
}

export function assertCancellationAllowed(params: {
  role: UserRole;
  status: AppointmentStatus;
  slotStartAt: Date;
  now: Date;
}): void {
  if (params.status === 'CANCELLED') {
    throw new ConflictError(
      'Appointment is already cancelled.',
      'INVALID_STATUS_TRANSITION',
    );
  }
  if (params.status === 'COMPLETED' || params.status === 'IN_PROGRESS') {
    throw new ConflictError(
      `Cannot cancel an appointment in ${params.status} status.`,
      'INVALID_STATUS_TRANSITION',
    );
  }

  if (params.role === 'PATIENT') {
    if (params.status !== 'BOOKED') {
      throw new ConflictError(
        'Checked-in appointments can only be cancelled by the doctor.',
        'INVALID_STATUS_TRANSITION',
      );
    }
    if (params.now.getTime() >= params.slotStartAt.getTime()) {
      throw new UnprocessableEntityError(
        'Patients can cancel appointments only before the appointment start time.',
        'CANCELLATION_WINDOW_CLOSED',
      );
    }
    return;
  }

  // Doctors can cancel BOOKED and CHECKED_IN appointments
  if (params.status !== 'BOOKED' && params.status !== 'CHECKED_IN') {
    throw new ConflictError(
      `Doctors cannot cancel an appointment in ${params.status} status.`,
      'INVALID_STATUS_TRANSITION',
    );
  }
}

export function getActiveDoctorAppointmentIntervals(
  prisma: PrismaClient,
): OccupiedIntervalLookup {
  return async (doctorId, rangeStartUtc, rangeEndUtc) => {
    const active = await prisma.appointment.findMany({
      where: {
        doctorId,
        status: { not: 'CANCELLED' },
        slotStartAt: { lt: rangeEndUtc },
        slotEndAt: { gt: rangeStartUtc },
      },
      select: {
        slotStartAt: true,
        slotEndAt: true,
      },
    });

    return active.map((a) => ({
      startAt: a.slotStartAt,
      endAt: a.slotEndAt,
    }));
  };
}

export async function bookAppointment(
  prisma: PrismaClient,
  auth: AuthenticatedContext,
  rawInput: unknown,
  meta: RequestMetadata,
  nowProvider: () => Date = () => new Date(),
): Promise<AppointmentDto> {
  if (auth.role !== 'PATIENT' || !auth.patientProfileId) {
    throw new ForbiddenError('Only authenticated patients can book appointments.');
  }
  const patientId = auth.patientProfileId;
  const input = parseOrThrowBadRequest(bookAppointmentSchema, rawInput);
  const now = nowProvider();

  const slotStartAt = new Date(input.slotStartAt);
  if (Number.isNaN(slotStartAt.getTime())) {
    throw new BadRequestError('Invalid slotStartAt timestamp.');
  }

  // Enforce exact 30-minute boundary in Asia/Kolkata (09:00..16:30 start)
  if (slotStartAt.getUTCSeconds() !== 0 || slotStartAt.getUTCMilliseconds() !== 0) {
    throw new UnprocessableEntityError(
      'slotStartAt must align exactly to a 30-minute boundary.',
      'INVALID_SLOT_BOUNDARY',
    );
  }

  const dateIst = utcToIstDateString(slotStartAt);
  const startTimeIst = utcToIstTimeString(slotStartAt);
  if (!isValidClinicSlotBoundaryTime(startTimeIst) || startTimeIst === '17:00') {
    throw new UnprocessableEntityError(
      `Appointment slot must start on a 30-minute boundary between 09:00 and 16:30 ${CLINIC_TIMEZONE}.`,
      'OUTSIDE_CLINIC_HOURS',
    );
  }

  const slotEndAt = new Date(slotStartAt.getTime() + SLOT_DURATION_MS);
  const endTimeIst = utcToIstTimeString(slotEndAt);

  if (getIstIsoWeekday(dateIst) === 7) {
    throw new UnprocessableEntityError(
      'Clinic is closed on Sundays.',
      'CLINIC_CLOSED',
    );
  }

  const todayIst = utcToIstDateString(now);
  const daysAhead = diffIstDays(todayIst, dateIst);
  if (daysAhead < 0 || daysAhead > MAX_BOOKING_HORIZON_DAYS) {
    throw new UnprocessableEntityError(
      `Appointment date must be within today and ${MAX_BOOKING_HORIZON_DAYS} days ahead in ${CLINIC_TIMEZONE}.`,
      'BOOKING_HORIZON_EXCEEDED',
    );
  }

  const minNoticeMs = now.getTime() + MIN_BOOKING_NOTICE_MINUTES * 60_000;
  if (slotStartAt.getTime() < minNoticeMs) {
    throw new UnprocessableEntityError(
      `Appointments require at least ${MIN_BOOKING_NOTICE_MINUTES} minutes advance notice.`,
      'INSUFFICIENT_BOOKING_NOTICE',
    );
  }

  const dateCol = istDateToPrismaDate(dateIst);
  const weekday = getIstIsoWeekday(dateIst);
  const startMinutes = timeStringToMinutes(startTimeIst);
  const endMinutes = timeStringToMinutes(endTimeIst);

  let created: AppointmentWithRelations;
  try {
    created = await prisma.$transaction(async (tx) => {
      // Acquire a shared row lock on doctor_profiles so schedule/block FOR UPDATE edits serialize cleanly
      // without blocking concurrent bookings for different slots or preventing GiST 23P01 races.
      await tx.$queryRaw`SELECT id FROM "doctor_profiles" WHERE id = ${input.doctorId}::uuid FOR SHARE`;

      const doctor = await tx.doctorProfile.findFirst({
        where: {
          id: input.doctorId,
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
      if (!doctor.isAcceptingBookings) {
        throw new UnprocessableEntityError(
          'Doctor is not currently accepting bookings.',
          'DOCTOR_NOT_ACCEPTING_BOOKINGS',
        );
      }

      // Revalidate all scheduling precedence rules inside the booking transaction
      const holiday = await tx.holiday.findFirst({
        where: {
          holidayDateIst: dateCol,
          OR: [{ doctorId: null }, { doctorId: doctor.id }],
        },
        select: { doctorId: true },
      });
      if (holiday) {
        throw new UnprocessableEntityError(
          'Doctor is unavailable on a clinic or doctor holiday.',
          'SLOT_UNAVAILABLE',
        );
      }

      const exception = await tx.scheduleException.findUnique({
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
      });

      let withinDoctorHours = false;
      if (exception) {
        if (exception.isAvailable && exception.startTimeIst && exception.endTimeIst) {
          const excStart = timeStringToMinutes(prismaTimeToString(exception.startTimeIst));
          const excEnd = timeStringToMinutes(prismaTimeToString(exception.endTimeIst));
          withinDoctorHours = startMinutes >= excStart && endMinutes <= excEnd;
        }
      } else {
        const weeklyWindows = await tx.doctorWeeklySchedule.findMany({
          where: {
            doctorId: doctor.id,
            dayOfWeek: weekday,
            isActive: true,
          },
          select: {
            startTimeIst: true,
            endTimeIst: true,
          },
        });

        withinDoctorHours = weeklyWindows.some((w) => {
          const winStart = timeStringToMinutes(prismaTimeToString(w.startTimeIst));
          const winEnd = timeStringToMinutes(prismaTimeToString(w.endTimeIst));
          return startMinutes >= winStart && endMinutes <= winEnd;
        });
      }

      if (!withinDoctorHours) {
        throw new UnprocessableEntityError(
          'Requested slot is outside the doctor’s available schedule.',
          'SLOT_UNAVAILABLE',
        );
      }

      const overlappingBlock = await tx.blockedSlot.findFirst({
        where: {
          doctorId: doctor.id,
          startAt: { lt: slotEndAt },
          endAt: { gt: slotStartAt },
        },
        select: { id: true },
      });
      if (overlappingBlock) {
        throw new ConflictError(
          'The requested appointment slot is blocked.',
          'SLOT_CONFLICT',
        );
      }

      // PostgreSQL GiST exclusion constraints are the final concurrency authority
      const appointment = await tx.appointment.create({
        data: {
          patientId,
          doctorId: doctor.id,
          slotStartAt,
          slotEndAt,
          status: 'BOOKED',
        },
        include: {
          doctor: { select: { id: true, fullName: true, specialization: true } },
          patient: { select: { id: true, fullName: true, phone: true } },
        },
      });

      await recordAuditEvent(tx, {
        actorUserId: auth.userId,
        actorRole: auth.role,
        action: 'APPOINTMENT_BOOKED',
        resourceType: 'appointment',
        resourceId: appointment.id,
        metadata: {
          doctorId: doctor.id,
          slotStartAt: slotStartAt.toISOString(),
          slotEndAt: slotEndAt.toISOString(),
        },
        ipAddress: meta.ipAddress,
        requestId: meta.requestId,
      });

      return appointment;
    });
  } catch (error) {
    const mappedConflict = mapAppointmentDbError(error);
    if (mappedConflict) {
      throw mappedConflict;
    }
    throw error;
  }

  return toAppointmentDto(created, { includeDoctor: true, includePatient: false });
}

export async function listPatientAppointments(
  prisma: PrismaClient,
  auth: AuthenticatedContext,
  rawQuery: unknown,
  nowProvider: () => Date = () => new Date(),
): Promise<PaginatedAppointmentsResponseDto> {
  if (auth.role !== 'PATIENT' || !auth.patientProfileId) {
    throw new ForbiddenError('Patient access required.');
  }

  const query = parseOrThrowBadRequest(patientAppointmentsQuerySchema, rawQuery);
  const now = nowProvider();

  const where: Prisma.AppointmentWhereInput = {
    patientId: auth.patientProfileId,
    ...(query.status ? { status: query.status } : {}),
  };

  if (query.scope === 'upcoming') {
    where.slotEndAt = { gt: now };
    if (!query.status) {
      where.status = { in: ['BOOKED', 'CHECKED_IN', 'IN_PROGRESS'] };
    }
  } else if (query.scope === 'history') {
    if (!query.status) {
      where.OR = [
        { slotEndAt: { lte: now } },
        { status: { in: ['COMPLETED', 'CANCELLED'] } },
      ];
    } else {
      where.slotEndAt = { lte: now };
    }
  }

  const skip = (query.page - 1) * query.pageSize;
  const orderBy: Prisma.AppointmentOrderByWithRelationInput = {
    slotStartAt: query.scope === 'upcoming' ? 'asc' : 'desc',
  };

  const [total, rows] = await Promise.all([
    prisma.appointment.count({ where }),
    prisma.appointment.findMany({
      where,
      orderBy,
      skip,
      take: query.pageSize,
      include: {
        doctor: { select: { id: true, fullName: true, specialization: true } },
        patient: { select: { id: true, fullName: true, phone: true } },
      },
    }),
  ]);

  return {
    appointments: rows.map((r) =>
      toAppointmentDto(r, { includeDoctor: true, includePatient: false }),
    ),
    pagination: {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    },
  };
}

export async function getAppointmentById(
  prisma: PrismaClient,
  auth: AuthenticatedContext,
  appointmentId: string,
): Promise<AppointmentDto> {
  const row = await prisma.appointment.findUnique({
    where: { id: appointmentId },
    include: {
      doctor: { select: { id: true, fullName: true, specialization: true } },
      patient: { select: { id: true, fullName: true, phone: true } },
    },
  });

  if (!row) {
    throw new NotFoundError('Appointment not found.');
  }

  if (auth.role === 'PATIENT') {
    assertPatientOwnership(auth, row.patientId);
    return toAppointmentDto(row, { includeDoctor: true, includePatient: false });
  }

  assertDoctorOwnership(auth, row.doctorId);
  return toAppointmentDto(row, { includeDoctor: false, includePatient: true });
}

export async function cancelAppointment(
  prisma: PrismaClient,
  auth: AuthenticatedContext,
  appointmentId: string,
  rawInput: unknown,
  meta: RequestMetadata,
  nowProvider: () => Date = () => new Date(),
): Promise<AppointmentDto> {
  const input = parseOrThrowBadRequest(cancelAppointmentSchema, rawInput ?? {});
  const now = nowProvider();

  const existing = await prisma.appointment.findUnique({
    where: { id: appointmentId },
    select: {
      id: true,
      patientId: true,
      doctorId: true,
      status: true,
      slotStartAt: true,
    },
  });

  if (!existing) {
    throw new NotFoundError('Appointment not found.');
  }

  if (auth.role === 'PATIENT') {
    assertPatientOwnership(auth, existing.patientId);
  } else {
    assertDoctorOwnership(auth, existing.doctorId);
  }

  assertCancellationAllowed({
    role: auth.role,
    status: existing.status,
    slotStartAt: existing.slotStartAt,
    now,
  });

  const updated = await prisma.$transaction(async (tx) => {
    const result = await tx.appointment.updateMany({
      where: {
        id: existing.id,
        status: existing.status,
      },
      data: {
        status: 'CANCELLED',
        cancelledAt: now,
        cancelledByUserId: auth.userId,
        cancellationReason: input.reason ?? null,
      },
    });

    if (result.count === 0) {
      throw new ConflictError(
        'Appointment status changed concurrently; cancellation could not be completed.',
        'INVALID_STATUS_TRANSITION',
      );
    }

    await recordAuditEvent(tx, {
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'APPOINTMENT_CANCELLED',
      resourceType: 'appointment',
      resourceId: existing.id,
      metadata: {
        previousStatus: existing.status,
        cancelledByRole: auth.role,
        hasReason: Boolean(input.reason),
      },
      ipAddress: meta.ipAddress,
      requestId: meta.requestId,
    });

    return tx.appointment.findUniqueOrThrow({
      where: { id: existing.id },
      include: {
        doctor: { select: { id: true, fullName: true, specialization: true } },
        patient: { select: { id: true, fullName: true, phone: true } },
      },
    });
  });

  return toAppointmentDto(updated, {
    includeDoctor: auth.role === 'PATIENT',
    includePatient: auth.role === 'DOCTOR',
  });
}

export async function listDoctorQueue(
  prisma: PrismaClient,
  auth: AuthenticatedContext,
  rawQuery: unknown,
  nowProvider: () => Date = () => new Date(),
): Promise<PaginatedAppointmentsResponseDto> {
  if (auth.role !== 'DOCTOR' || !auth.doctorProfileId) {
    throw new ForbiddenError('Doctor access required.');
  }
  assertDoctorOwnership(auth, auth.doctorProfileId);

  const query = parseOrThrowBadRequest(doctorQueueQuerySchema, rawQuery);
  const dateIst = query.date ?? utcToIstDateString(nowProvider());
  const dayStartUtc = istDateTimeToUtc(dateIst, '00:00');
  const dayEndUtc = istDateTimeToUtc(dateIst, '24:00');

  const where: Prisma.AppointmentWhereInput = {
    doctorId: auth.doctorProfileId,
    slotStartAt: {
      gte: dayStartUtc,
      lt: dayEndUtc,
    },
    ...(query.status ? { status: query.status } : {}),
  };

  const skip = (query.page - 1) * query.pageSize;

  const [total, rows] = await Promise.all([
    prisma.appointment.count({ where }),
    prisma.appointment.findMany({
      where,
      orderBy: { slotStartAt: 'asc' },
      skip,
      take: query.pageSize,
      include: {
        doctor: { select: { id: true, fullName: true, specialization: true } },
        patient: { select: { id: true, fullName: true, phone: true } },
      },
    }),
  ]);

  return {
    appointments: rows.map((r) =>
      toAppointmentDto(r, { includeDoctor: false, includePatient: true }),
    ),
    pagination: {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    },
  };
}

export async function updateDoctorAppointmentStatus(
  prisma: PrismaClient,
  auth: AuthenticatedContext,
  appointmentId: string,
  rawInput: unknown,
  meta: RequestMetadata,
  nowProvider: () => Date = () => new Date(),
): Promise<AppointmentDto> {
  if (auth.role !== 'DOCTOR' || !auth.doctorProfileId) {
    throw new ForbiddenError('Doctor access required.');
  }

  const input = parseOrThrowBadRequest(updateAppointmentStatusSchema, rawInput);
  const now = nowProvider();

  const existing = await prisma.appointment.findUnique({
    where: { id: appointmentId },
    select: {
      id: true,
      doctorId: true,
      status: true,
    },
  });

  if (!existing) {
    throw new NotFoundError('Appointment not found.');
  }

  assertDoctorOwnership(auth, existing.doctorId);
  validateAppointmentForwardTransition(existing.status, input.status);

  const timestampPatch: Prisma.AppointmentUpdateManyMutationInput = {
    status: input.status,
    ...(input.status === 'CHECKED_IN' ? { checkedInAt: now } : {}),
    ...(input.status === 'IN_PROGRESS' ? { startedAt: now } : {}),
    ...(input.status === 'COMPLETED' ? { completedAt: now } : {}),
  };

  const updated = await prisma.$transaction(async (tx) => {
    const result = await tx.appointment.updateMany({
      where: {
        id: existing.id,
        status: existing.status,
      },
      data: timestampPatch,
    });

    if (result.count === 0) {
      throw new ConflictError(
        'Appointment status changed concurrently; transition rejected.',
        'INVALID_STATUS_TRANSITION',
      );
    }

    await recordAuditEvent(tx, {
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'APPOINTMENT_STATUS_UPDATED',
      resourceType: 'appointment',
      resourceId: existing.id,
      metadata: {
        previousStatus: existing.status,
        nextStatus: input.status,
      },
      ipAddress: meta.ipAddress,
      requestId: meta.requestId,
    });

    return tx.appointment.findUniqueOrThrow({
      where: { id: existing.id },
      include: {
        doctor: { select: { id: true, fullName: true, specialization: true } },
        patient: { select: { id: true, fullName: true, phone: true } },
      },
    });
  });

  return toAppointmentDto(updated, { includeDoctor: false, includePatient: true });
}
