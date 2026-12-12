import type { PrismaClient } from '@prisma/client';
import {
  aiSummaryGenerateSchema,
  aiSummaryReviewSchema,
  type AppointmentStatus,
  type ConsultationWithAiSummaryDto,
} from '@clinicflow/shared';
import {
  BadGatewayError,
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ServiceUnavailableError,
} from '../../lib/errors.js';
import { utcToIstDateString } from '../../lib/timezone.js';
import type { AuthenticatedContext } from '../../types/express.js';
import { recordAuditEvent } from '../audit/audit.service.js';
import { assertDoctorClinicalRecordAccess } from '../auth/authorization.js';
import type { RequestMetadata } from '../auth/auth.service.js';
import {
  toAiSummaryDto,
  toConsultationNoteDto,
} from '../consultations/consultation.service.js';

export interface ConsultationSummarizerInput {
  consultationNotes: string;
  appointmentContext?: {
    durationMinutes: number;
    visitDateIst: string;
  };
}

export interface ConsultationSummarizerResult {
  summaryText: string;
  modelIdentifier: string;
}

export interface ConsultationSummarizer {
  readonly providerName: string;
  summarize(input: ConsultationSummarizerInput): Promise<ConsultationSummarizerResult>;
}

export class AiTimeoutError extends Error {
  constructor(message = 'AI summarization timed out.') {
    super(message);
    this.name = 'AiTimeoutError';
  }
}

export class AiSafetyViolationError extends Error {
  constructor(message = 'AI output failed clinical safety validation.') {
    super(message);
    this.name = 'AiSafetyViolationError';
  }
}

export class AiInvalidResponseError extends Error {
  constructor(message = 'AI provider returned an invalid or empty response.') {
    super(message);
    this.name = 'AiInvalidResponseError';
  }
}

export class AiProviderDisabledError extends Error {
  constructor(message = 'AI summary generation is currently disabled.') {
    super(message);
    this.name = 'AiProviderDisabledError';
  }
}

const DISALLOWED_AI_OUTPUT_PATTERNS: readonly { pattern: RegExp; reason: string }[] = [
  {
    pattern: /(?<!\bno\s+)(?:\bdefinitive\s+diagnosis\b|\bdiagnosis\s*:|\bdiagnosed\s+with\b)/i,
    reason: 'Generated summary appeared to state a diagnosis.',
  },
  {
    pattern:
      /(?<!\bnot\s+)(?:\bprescribe[ds]?\s+[a-z0-9]+\b|\brx\s*:|\btake\s+\d+(?:\.\d+)?\s*(?:mg|mcg|ml|tablet|tablets|capsule|capsules)\b)/i,
    reason: 'Generated summary appeared to contain a prescription or dosage instruction.',
  },
];

export function validateGeneratedSummaryText(summaryText: string): string {
  const trimmed = summaryText.trim();
  if (!trimmed) {
    throw new AiInvalidResponseError('AI provider returned an empty summary.');
  }
  if (trimmed.length > 10_000) {
    throw new AiInvalidResponseError('AI provider summary exceeded maximum length.');
  }
  for (const rule of DISALLOWED_AI_OUTPUT_PATTERNS) {
    if (rule.pattern.test(trimmed)) {
      throw new AiSafetyViolationError(rule.reason);
    }
  }
  return trimmed;
}

/**
 * Best-effort deterministic scrubbing of obvious contact and ID patterns before
 * sending free-text consultation notes to an AI summarizer. Stored raw_notes in
 * PostgreSQL are never altered. Note: free-text notes may still include typed
 * personal names or contextual identifiers, so legal/DPA review remains required
 * before connecting any external AI provider.
 */
export function redactClinicalIdentifiers(rawNotes: string): {
  redactedText: string;
  redactionApplied: boolean;
} {
  let redacted = rawNotes;
  let redactionApplied = false;

  const emailPattern = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
  if (emailPattern.test(redacted)) {
    redacted = redacted.replace(emailPattern, '[REDACTED_EMAIL]');
    redactionApplied = true;
  }

  const labeledIdPattern =
    /\b(?:patient\s+name|mrn|aadhaar|uhid|national\s+id)\s*:\s*[^\r\n]+/gi;
  if (labeledIdPattern.test(redacted)) {
    redacted = redacted.replace(labeledIdPattern, (match) => {
      const label = match.split(':')[0] ?? 'Identifier';
      return `${label}: [REDACTED]`;
    });
    redactionApplied = true;
  }

  // Scrub 10+ digit phone numbers or national IDs while keeping short vitals/dates untouched
  const longNumberPattern = /(?<!\d)(?:\+?\d[\d\s()-]{8,18}\d)(?!\d)/g;
  redacted = redacted.replace(longNumberPattern, (match) => {
    const digitCount = match.replace(/\D/g, '').length;
    if (digitCount >= 10) {
      redactionApplied = true;
      return '[REDACTED_CONTACT_OR_ID]';
    }
    return match;
  });

  return { redactedText: redacted, redactionApplied };
}

/**
 * Deterministic synthetic/dev mock summarizer that extracts safe observational snippets
 * strictly from the doctor's saved consultation notes without diagnosing, prescribing,
 * or fabricating unrecorded details.
 */
export class MockConsultationSummarizer implements ConsultationSummarizer {
  public readonly providerName = 'mock';

  async summarize(
    input: ConsultationSummarizerInput,
  ): Promise<ConsultationSummarizerResult> {
    const raw = input.consultationNotes?.trim();
    if (!raw) {
      throw new AiInvalidResponseError('No consultation notes provided for summarization.');
    }

    const lines = raw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    const leadObservation = (lines[0] ?? raw).slice(0, 220);
    const discussionBody =
      lines.length > 1 ? lines.slice(1).join(' ').slice(0, 500) : leadObservation;

    const visitMeta = input.appointmentContext
      ? `${input.appointmentContext.visitDateIst} (${input.appointmentContext.durationMinutes} min visit, IST)`
      : 'clinic consultation';

    const summaryText = [
      '## Chief Complaint',
      `Visit recorded (${visitMeta}): ${leadObservation}`,
      '',
      '## Discussion',
      `Physician-recorded observations: ${discussionBody}`,
      '',
      '## Follow-up Plan',
      'Next steps remain at the discretion of the attending physician. Please review and edit before approval.',
    ].join('\n');

    return {
      summaryText,
      modelIdentifier: 'mock-summarizer-v1',
    };
  }
}

export class DisabledConsultationSummarizer implements ConsultationSummarizer {
  public readonly providerName = 'disabled';

  async summarize(): Promise<ConsultationSummarizerResult> {
    throw new AiProviderDisabledError(
      'AI summary generation is disabled in the current environment configuration.',
    );
  }
}

async function callWithTimeout<T>(fn: () => Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const workPromise = fn();
  void workPromise.catch(() => undefined);

  try {
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new AiTimeoutError(`AI provider exceeded ${timeoutMs}ms timeout.`));
      }, timeoutMs);
    });
    return await Promise.race([workPromise, timeoutPromise]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

async function invokeSummarizerSafely(
  summarizer: ConsultationSummarizer,
  input: ConsultationSummarizerInput,
  timeoutMs: number,
  maxRetries: number,
): Promise<ConsultationSummarizerResult> {
  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const raw = await callWithTimeout(() => summarizer.summarize(input), timeoutMs);
      const safeText = validateGeneratedSummaryText(raw.summaryText);
      const modelId = raw.modelIdentifier?.trim();
      if (!modelId) {
        throw new AiInvalidResponseError('AI provider returned no model identifier.');
      }
      return {
        summaryText: safeText,
        modelIdentifier: modelId.slice(0, 200),
      };
    } catch (error) {
      lastError = error;
      if (
        error instanceof AiSafetyViolationError ||
        error instanceof AiInvalidResponseError ||
        error instanceof AiProviderDisabledError
      ) {
        throw error;
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('AI summarization failed after retries.');
}

function sanitizeFailureReason(error: unknown): string {
  if (error instanceof AiTimeoutError) {
    return 'AI provider request timed out. Original notes remain saved.';
  }
  if (error instanceof AiProviderDisabledError) {
    return 'AI summary generation is currently disabled.';
  }
  if (error instanceof AiSafetyViolationError) {
    return 'Generated draft blocked by clinical safety rules. Please write or edit notes manually.';
  }
  if (error instanceof AiInvalidResponseError) {
    return 'AI provider returned an invalid or empty response.';
  }
  return 'AI summary generation failed due to an upstream error. Original notes remain saved.';
}

export interface GenerateAiSummaryOptions {
  timeoutMs?: number;
  maxRetries?: number;
  nowProvider?: () => Date;
}

export async function generateAiSummary(
  prisma: PrismaClient,
  summarizer: ConsultationSummarizer,
  auth: AuthenticatedContext,
  appointmentId: string,
  rawInput: unknown,
  meta: RequestMetadata,
  options: GenerateAiSummaryOptions = {},
): Promise<ConsultationWithAiSummaryDto> {
  if (auth.role !== 'DOCTOR' || !auth.doctorProfileId) {
    throw new ForbiddenError('Only authenticated doctors can request AI summaries.');
  }

  const parsedInput = aiSummaryGenerateSchema.safeParse(rawInput ?? {});
  if (!parsedInput.success) {
    throw new BadRequestError('Invalid AI summary generation request body.');
  }

  const doctorId = auth.doctorProfileId;

  const note = await prisma.consultationNote.findUnique({
    where: { appointmentId },
    include: {
      aiSummary: true,
      appointment: {
        select: {
          id: true,
          doctorId: true,
          status: true,
          slotStartAt: true,
          slotEndAt: true,
        },
      },
    },
  });

  if (!note) {
    throw new NotFoundError(
      'Consultation note not found. Save consultation notes before generating an AI summary.',
    );
  }

  assertDoctorClinicalRecordAccess(auth, note.doctorId);

  if (note.appointment.status !== 'IN_PROGRESS' && note.appointment.status !== 'COMPLETED') {
    throw new ConflictError(
      'AI summary can only be generated for appointments in progress or completed.',
      'INVALID_APPOINTMENT_STATUS',
    );
  }

  if (note.aiSummary?.reviewStatus === 'REVIEWED') {
    throw new ConflictError(
      'AI summary has already been reviewed and approved.',
      'ALREADY_REVIEWED',
    );
  }

  const now = (options.nowProvider ?? (() => new Date()))();
  const durationMinutes = Math.round(
    (note.appointment.slotEndAt.getTime() - note.appointment.slotStartAt.getTime()) /
      60_000,
  );
  const visitDateIst = utcToIstDateString(note.appointment.slotStartAt);
  const timeoutMs = options.timeoutMs ?? 10_000;
  const maxRetries = options.maxRetries ?? 1;

  const scrubbed = redactClinicalIdentifiers(note.rawNotes);

  try {
    // Pass only scrubbed note text + non-identifying visit metadata (never DB patient PII)
    const result = await invokeSummarizerSafely(
      summarizer,
      {
        consultationNotes: scrubbed.redactedText,
        appointmentContext: {
          durationMinutes,
          visitDateIst,
        },
      },
      timeoutMs,
      maxRetries,
    );

    const saved = await prisma.$transaction(async (tx) => {
      const summaryRow = await tx.aiSummary.upsert({
        where: { consultationNoteId: note.id },
        create: {
          consultationNoteId: note.id,
          generatedSummary: result.summaryText,
          editedSummary: null,
          reviewStatus: 'PENDING_REVIEW',
          providerName: summarizer.providerName,
          modelIdentifier: result.modelIdentifier,
          requestedByDoctorId: doctorId,
          failureReason: null,
        },
        update: {
          generatedSummary: result.summaryText,
          editedSummary: null,
          reviewStatus: 'PENDING_REVIEW',
          providerName: summarizer.providerName,
          modelIdentifier: result.modelIdentifier,
          requestedByDoctorId: doctorId,
          reviewedByDoctorId: null,
          reviewedAt: null,
          failureReason: null,
          updatedAt: now,
        },
      });

      await recordAuditEvent(tx, {
        actorUserId: auth.userId,
        actorRole: auth.role,
        action: 'AI_SUMMARY_GENERATED',
        resourceType: 'ai_summary',
        resourceId: summaryRow.id,
        metadata: {
          appointmentId,
          consultationNoteId: note.id,
          doctorId,
          providerName: summarizer.providerName,
          modelIdentifier: result.modelIdentifier,
          generatedAt: now.toISOString(),
        },
        ipAddress: meta.ipAddress,
        requestId: meta.requestId,
      });

      return summaryRow;
    });

    return {
      consultationNote: toConsultationNoteDto(note),
      aiSummary: toAiSummaryDto(saved),
      appointmentId: note.appointment.id,
      appointmentStatus: note.appointment.status as AppointmentStatus,
    };
  } catch (error) {
    const sanitizedReason = sanitizeFailureReason(error);

    // Failure isolation: consultation_notes.raw_notes remains 100% untouched.
    await prisma.$transaction(async (tx) => {
      const failedRow = await tx.aiSummary.upsert({
        where: { consultationNoteId: note.id },
        create: {
          consultationNoteId: note.id,
          generatedSummary: null,
          editedSummary: null,
          reviewStatus: 'FAILED',
          providerName: summarizer.providerName,
          modelIdentifier: null,
          requestedByDoctorId: doctorId,
          failureReason: sanitizedReason,
        },
        update: {
          generatedSummary: null,
          editedSummary: null,
          reviewStatus: 'FAILED',
          providerName: summarizer.providerName,
          modelIdentifier: null,
          requestedByDoctorId: doctorId,
          reviewedByDoctorId: null,
          reviewedAt: null,
          failureReason: sanitizedReason,
          updatedAt: now,
        },
      });

      await recordAuditEvent(tx, {
        actorUserId: auth.userId,
        actorRole: auth.role,
        action: 'AI_SUMMARY_FAILED',
        resourceType: 'ai_summary',
        resourceId: failedRow.id,
        metadata: {
          appointmentId,
          consultationNoteId: note.id,
          doctorId,
          providerName: summarizer.providerName,
          failureReason: sanitizedReason,
          failedAt: now.toISOString(),
        },
        ipAddress: meta.ipAddress,
        requestId: meta.requestId,
      });
    });

    if (error instanceof AiTimeoutError || error instanceof AiProviderDisabledError) {
      throw new ServiceUnavailableError(sanitizedReason, 'AI_PROVIDER_UNAVAILABLE');
    }
    throw new BadGatewayError(sanitizedReason, 'AI_PROVIDER_ERROR');
  }
}

export async function reviewAiSummary(
  prisma: PrismaClient,
  auth: AuthenticatedContext,
  appointmentId: string,
  rawInput: unknown,
  meta: RequestMetadata,
  nowProvider: () => Date = () => new Date(),
): Promise<ConsultationWithAiSummaryDto> {
  if (auth.role !== 'DOCTOR' || !auth.doctorProfileId) {
    throw new ForbiddenError('Only authenticated doctors can review AI summaries.');
  }

  const parsedInput = aiSummaryReviewSchema.safeParse(rawInput);
  if (!parsedInput.success) {
    const details: Record<string, string> = {};
    for (const issue of parsedInput.error.issues) {
      const key = issue.path.join('.') || 'editedSummary';
      details[key] = issue.message;
    }
    throw new BadRequestError('Validation failed.', details);
  }

  const doctorId = auth.doctorProfileId;

  const note = await prisma.consultationNote.findUnique({
    where: { appointmentId },
    include: {
      aiSummary: true,
      appointment: {
        select: {
          id: true,
          doctorId: true,
          status: true,
        },
      },
    },
  });

  if (!note) {
    throw new NotFoundError('Consultation note not found for this appointment.');
  }

  assertDoctorClinicalRecordAccess(auth, note.doctorId);

  if (!note.aiSummary) {
    throw new NotFoundError('No AI summary exists for this consultation note.');
  }

  const aiSummaryId = note.aiSummary.id;

  if (note.aiSummary.reviewStatus === 'REVIEWED') {
    throw new ConflictError(
      'AI summary has already been reviewed and approved.',
      'ALREADY_REVIEWED',
    );
  }

  if (note.aiSummary.reviewStatus === 'FAILED') {
    throw new ConflictError(
      'Cannot approve a failed AI summary. Regenerate the summary first.',
      'SUMMARY_FAILED',
    );
  }

  const now = nowProvider();

  const updated = await prisma.$transaction(async (tx) => {
    const result = await tx.aiSummary.update({
      where: { id: aiSummaryId },
      data: {
        editedSummary: parsedInput.data.editedSummary,
        reviewStatus: 'REVIEWED',
        reviewedByDoctorId: doctorId,
        reviewedAt: now,
        updatedAt: now,
      },
    });

    await recordAuditEvent(tx, {
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'AI_SUMMARY_REVIEWED',
      resourceType: 'ai_summary',
      resourceId: result.id,
      metadata: {
        appointmentId,
        consultationNoteId: note.id,
        doctorId,
        reviewedAt: now.toISOString(),
        editedLength: parsedInput.data.editedSummary.length,
      },
      ipAddress: meta.ipAddress,
      requestId: meta.requestId,
    });

    return result;
  });

  return {
    consultationNote: toConsultationNoteDto(note),
    aiSummary: toAiSummaryDto(updated),
    appointmentId: note.appointment.id,
    appointmentStatus: note.appointment.status as AppointmentStatus,
  };
}
