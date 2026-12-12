import { z } from 'zod';
import { type AppointmentStatus } from '../constants/clinic.js';

/**
 * Review status lifecycle for AI-generated consultation summaries.
 * PENDING_REVIEW -> REVIEWED (doctor approves) or FAILED (provider error/timeout).
 */
export const REVIEW_STATUSES = ['PENDING_REVIEW', 'REVIEWED', 'FAILED'] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

/**
 * Structured AI consultation summary sections.
 * ADR-009: Chief Complaint / Discussion / Follow-up Plan.
 */
export const AI_SUMMARY_SECTIONS = ['chiefComplaint', 'discussion', 'followUpPlan'] as const;
export type AiSummarySection = (typeof AI_SUMMARY_SECTIONS)[number];

export const createConsultationNoteSchema = z
  .object({
    rawNotes: z.string().trim().min(1, 'Consultation notes are required.').max(10000),
  })
  .strict();

export type CreateConsultationNoteInput = z.infer<typeof createConsultationNoteSchema>;

export const updateConsultationNoteSchema = z
  .object({
    rawNotes: z.string().trim().min(1, 'Consultation notes are required.').max(10000),
  })
  .strict();

export type UpdateConsultationNoteInput = z.infer<typeof updateConsultationNoteSchema>;

export const aiSummaryGenerateSchema = z
  .object({})
  .strict();

export type AiSummaryGenerateInput = z.infer<typeof aiSummaryGenerateSchema>;

export const aiSummaryReviewSchema = z
  .object({
    editedSummary: z
      .string()
      .trim()
      .min(1, 'Reviewed summary is required.')
      .max(10000),
  })
  .strict();

export type AiSummaryReviewInput = z.infer<typeof aiSummaryReviewSchema>;

export interface ConsultationNoteDto {
  id: string;
  appointmentId: string;
  doctorId: string;
  patientId: string;
  rawNotes: string;
  createdAt: string;
  updatedAt: string;
}

export interface AiSummaryDto {
  id: string;
  consultationNoteId: string;
  generatedSummary: string | null;
  editedSummary: string | null;
  reviewStatus: ReviewStatus;
  providerName: string | null;
  modelIdentifier: string | null;
  requestedByDoctorId: string;
  reviewedByDoctorId: string | null;
  reviewedAt: string | null;
  failureReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ConsultationWithAiSummaryDto {
  consultationNote: ConsultationNoteDto | null;
  aiSummary: AiSummaryDto | null;
  appointmentId: string;
  appointmentStatus: AppointmentStatus;
}