import { Prisma, type PrismaClient } from '@prisma/client';
import {
  createHolidaySchema,
  istDateSchema,
  type HolidayDto,
} from '@clinicflow/shared';
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from '../../lib/errors.js';
import {
  istDateTimeToUtc,
  istDateToPrismaDate,
  prismaDateToIstString,
} from '../../lib/timezone.js';
import { recordAuditEvent } from '../audit/audit.service.js';

/**
 * Controlled clinic-wide holiday service (UQ-08).
 * Restricted to administrative CLI/internal workflows; never exposed to
 * public endpoints or individual doctor endpoints.
 */
export async function createClinicHoliday(
  prisma: PrismaClient,
  rawInput: unknown,
  actor: { actorUserId?: string | null; requestId?: string | null } = {},
): Promise<HolidayDto> {
  const parsed = createHolidaySchema.safeParse(rawInput);
  if (!parsed.success) {
    const details: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      details[issue.path.join('.') || 'input'] = issue.message;
    }
    throw new BadRequestError('Invalid clinic holiday input.', details);
  }

  const input = parsed.data;
  const dateCol = istDateToPrismaDate(input.holidayDateIst);
  const dayStartUtc = istDateTimeToUtc(input.holidayDateIst, '00:00');
  const dayEndUtc = istDateTimeToUtc(input.holidayDateIst, '24:00');

  try {
    const saved = await prisma.$transaction(async (tx) => {
      const activeOnDate = await tx.appointment.findFirst({
        where: {
          status: { not: 'CANCELLED' },
          slotStartAt: { lt: dayEndUtc },
          slotEndAt: { gt: dayStartUtc },
        },
        select: { id: true },
      });

      if (activeOnDate) {
        throw new ConflictError(
          'Cannot add a clinic-wide holiday on a date with active appointments.',
          'HOLIDAY_CONFLICTS_WITH_APPOINTMENT',
        );
      }

      const created = await tx.holiday.create({
        data: {
          doctorId: null,
          holidayDateIst: dateCol,
          reason: input.reason ?? null,
        },
      });

      await recordAuditEvent(tx, {
        actorUserId: actor.actorUserId ?? null,
        actorRole: 'ADMIN_CLI',
        action: 'CLINIC_HOLIDAY_CREATED',
        resourceType: 'holiday',
        resourceId: created.id,
        metadata: { holidayDateIst: input.holidayDateIst, scope: 'CLINIC' },
        requestId: actor.requestId ?? null,
      });

      return created;
    });

    return {
      id: saved.id,
      scope: 'CLINIC',
      doctorId: null,
      holidayDateIst: prismaDateToIstString(saved.holidayDateIst),
      reason: saved.reason,
    };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new ConflictError('A clinic-wide holiday already exists for that date.');
    }
    throw error;
  }
}

export async function deleteClinicHolidayByDate(
  prisma: PrismaClient,
  rawDateIst: string,
  actor: { actorUserId?: string | null; requestId?: string | null } = {},
): Promise<void> {
  const parsed = istDateSchema.safeParse(rawDateIst);
  if (!parsed.success) {
    throw new BadRequestError('Date must be a valid YYYY-MM-DD calendar date.');
  }

  const dateCol = istDateToPrismaDate(parsed.data);

  const existing = await prisma.holiday.findFirst({
    where: {
      doctorId: null,
      holidayDateIst: dateCol,
    },
    select: { id: true },
  });

  if (!existing) {
    throw new NotFoundError('Clinic-wide holiday not found for that date.');
  }

  await prisma.$transaction(async (tx) => {
    await tx.holiday.delete({ where: { id: existing.id } });
    await recordAuditEvent(tx, {
      actorUserId: actor.actorUserId ?? null,
      actorRole: 'ADMIN_CLI',
      action: 'CLINIC_HOLIDAY_DELETED',
      resourceType: 'holiday',
      resourceId: existing.id,
      metadata: { holidayDateIst: parsed.data, scope: 'CLINIC' },
      requestId: actor.requestId ?? null,
    });
  });
}
