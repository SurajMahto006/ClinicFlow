import type { AiSummary, ConsultationNote, PrismaClient } from '@prisma/client';
import {
  type AiSummaryDto,
  type AppointmentStatus,
  type ConsultationNoteDto,
  type ConsultationWithAiSummaryDto,
  createConsultationNoteSchema,
} from '@clinicflow/shared';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../lib/errors.js';
import type { AuthenticatedContext } from '../../types/express.js';
import { recordAuditEvent } from '../audit/audit.service.js';
import { assertDoctorClinicalRecordAccess } from '../auth/authorization.js';
import type { RequestMetadata } from '../auth/auth.service.js';

export function toConsultationNoteDto(row: ConsultationNote): ConsultationNoteDto {
  return {
    id: row.id,
    appointmentId: row.appointmentId,
    doctorId: row.doctorId,
    patientId: row.patientId,
    rawNotes: row.rawNotes,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toAiSummaryDto(row: AiSummary): AiSummaryDto {
  return {
    id: row.id,
    consultationNoteId: row.consultationNoteId,
    generatedSummary: row.generatedSummary,
    editedSummary: row.editedSummary,
    reviewStatus: row.reviewStatus,
    providerName: row.providerName,
    modelIdentifier: row.modelIdentifier,
    requestedByDoctorId: row.requestedByDoctorId,
    reviewedByDoctorId: row.reviewedByDoctorId,
    reviewedAt: row.reviewedAt ? row.reviewedAt.toISOString() : null,
    failureReason: row.failureReason,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function parseConsultationNoteInput(rawInput: unknown): { rawNotes: string } {
  const parsed = createConsultationNoteSchema.safeParse(rawInput);
  if (!parsed.success) {
    const details: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path.join('.') || 'rawNotes';
      details[key] = issue.message;
    }
    throw new BadRequestError('Validation failed.', details);
  }
  return parsed.data;
}

export async function getConsultationNote(
  prisma: PrismaClient,
  auth: AuthenticatedContext,
  appointmentId: string,
): Promise<ConsultationWithAiSummaryDto> {
  if (auth.role !== 'DOCTOR' || !auth.doctorProfileId) {
    throw new ForbiddenError('Only authenticated doctors can view consultation notes.');
  }

  const appointment = await prisma.appointment.findUnique({
    where: { id: appointmentId },
    select: {
      id: true,
      doctorId: true,
      status: true,
      consultationNote: {
        include: {
          aiSummary: true,
        },
      },
    },
  });

  if (!appointment) {
    throw new NotFoundError('Appointment not found.');
  }

  assertDoctorClinicalRecordAccess(auth, appointment.doctorId);

  return {
    consultationNote: appointment.consultationNote
      ? toConsultationNoteDto(appointment.consultationNote)
      : null,
    aiSummary: appointment.consultationNote?.aiSummary
      ? toAiSummaryDto(appointment.consultationNote.aiSummary)
      : null,
    appointmentId: appointment.id,
    appointmentStatus: appointment.status as AppointmentStatus,
  };
}

export async function saveConsultationNote(
  prisma: PrismaClient,
  auth: AuthenticatedContext,
  appointmentId: string,
  rawInput: unknown,
  meta: RequestMetadata,
  nowProvider: () => Date = () => new Date(),
): Promise<{ created: boolean; consultation: ConsultationWithAiSummaryDto }> {
  if (auth.role !== 'DOCTOR' || !auth.doctorProfileId) {
    throw new ForbiddenError('Only authenticated doctors can record consultation notes.');
  }

  const input = parseConsultationNoteInput(rawInput);
  const doctorId = auth.doctorProfileId;

  const existing = await prisma.appointment.findUnique({
    where: { id: appointmentId },
    select: {
      id: true,
      doctorId: true,
      patientId: true,
      status: true,
      consultationNote: {
        include: {
          aiSummary: true,
        },
      },
    },
  });

  if (!existing) {
    throw new NotFoundError('Appointment not found.');
  }

  assertDoctorClinicalRecordAccess(auth, existing.doctorId);

  if (existing.status !== 'IN_PROGRESS' && existing.status !== 'COMPLETED') {
    throw new ConflictError(
      'Consultation notes can only be recorded for appointments in progress or completed.',
      'INVALID_APPOINTMENT_STATUS',
    );
  }

  const now = nowProvider();
  const existingNote = existing.consultationNote;

  if (existingNote) {
    const updated = await prisma.$transaction(async (tx) => {
      const note = await tx.consultationNote.update({
        where: { id: existingNote.id },
        data: {
          rawNotes: input.rawNotes,
          updatedAt: now,
        },
        include: {
          aiSummary: true,
        },
      });

      await recordAuditEvent(tx, {
        actorUserId: auth.userId,
        actorRole: auth.role,
        action: 'CONSULTATION_NOTE_UPDATED',
        resourceType: 'consultation_note',
        resourceId: note.id,
        metadata: {
          appointmentId: existing.id,
          doctorId,
          updatedAt: now.toISOString(),
        },
        ipAddress: meta.ipAddress,
        requestId: meta.requestId,
      });

      return note;
    });

    return {
      created: false,
      consultation: {
        consultationNote: toConsultationNoteDto(updated),
        aiSummary: updated.aiSummary ? toAiSummaryDto(updated.aiSummary) : null,
        appointmentId: existing.id,
        appointmentStatus: existing.status as AppointmentStatus,
      },
    };
  }

  const created = await prisma.$transaction(async (tx) => {
    const note = await tx.consultationNote.create({
      data: {
        appointmentId: existing.id,
        doctorId,
        patientId: existing.patientId,
        rawNotes: input.rawNotes,
      },
      include: {
        aiSummary: true,
      },
    });

    await recordAuditEvent(tx, {
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'CONSULTATION_NOTE_CREATED',
      resourceType: 'consultation_note',
      resourceId: note.id,
      metadata: {
        appointmentId: existing.id,
        doctorId,
        patientId: existing.patientId,
        createdAt: now.toISOString(),
      },
      ipAddress: meta.ipAddress,
      requestId: meta.requestId,
    });

    return note;
  });

  return {
    created: true,
    consultation: {
      consultationNote: toConsultationNoteDto(created),
      aiSummary: created.aiSummary ? toAiSummaryDto(created.aiSummary) : null,
      appointmentId: existing.id,
      appointmentStatus: existing.status as AppointmentStatus,
    },
  };
}