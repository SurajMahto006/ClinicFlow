import { z } from 'zod';
import {
  ACTIVE_APPOINTMENT_STATUSES,
  APPOINTMENT_STATUSES,
  type AppointmentStatus,
} from '../constants/clinic.js';
import { istDateSchema } from './scheduling.js';

export const APPOINTMENT_STATUS_ENUM = z.enum(APPOINTMENT_STATUSES);

/**
 * Valid forward lifecycle transitions for doctors (BOOKED -> CHECKED_IN -> IN_PROGRESS -> COMPLETED).
 * Cancellation is handled as a separate transition to CANCELLED.
 */
export const DOCTOR_TRANSITION_TARGET_STATUSES = [
  'CHECKED_IN',
  'IN_PROGRESS',
  'COMPLETED',
] as const;

export type DoctorTransitionTargetStatus =
  (typeof DOCTOR_TRANSITION_TARGET_STATUSES)[number];

export const ALLOWED_FORWARD_TRANSITIONS: Record<
  AppointmentStatus,
  DoctorTransitionTargetStatus | null
> = {
  BOOKED: 'CHECKED_IN',
  CHECKED_IN: 'IN_PROGRESS',
  IN_PROGRESS: 'COMPLETED',
  COMPLETED: null,
  CANCELLED: null,
};

export const bookAppointmentSchema = z
  .object({
    doctorId: z.string().uuid('doctorId must be a valid UUID'),
    slotStartAt: z
      .string()
      .datetime({ offset: true, message: 'slotStartAt must be an ISO-8601 datetime with offset/Z' }),
  })
  .strict();

export type BookAppointmentInput = z.infer<typeof bookAppointmentSchema>;

export const cancelAppointmentSchema = z
  .object({
    reason: z.string().trim().max(255).nullable().optional(),
  })
  .strict();

export type CancelAppointmentInput = z.infer<typeof cancelAppointmentSchema>;

export const updateAppointmentStatusSchema = z
  .object({
    status: z.enum(DOCTOR_TRANSITION_TARGET_STATUSES),
  })
  .strict();

export type UpdateAppointmentStatusInput = z.infer<
  typeof updateAppointmentStatusSchema
>;

export const patientAppointmentsQuerySchema = z
  .object({
    scope: z.enum(['upcoming', 'history', 'all']).default('all'),
    status: APPOINTMENT_STATUS_ENUM.optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

export type PatientAppointmentsQuery = z.infer<
  typeof patientAppointmentsQuerySchema
>;

export const doctorQueueQuerySchema = z
  .object({
    date: istDateSchema.optional(),
    status: APPOINTMENT_STATUS_ENUM.optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();

export type DoctorQueueQuery = z.infer<typeof doctorQueueQuerySchema>;

export interface AppointmentDoctorSummaryDto {
  id: string;
  fullName: string;
  specialization: string;
}

export interface AppointmentPatientSummaryDto {
  id: string;
  fullName: string;
  phone: string | null;
}

export interface AppointmentDto {
  id: string;
  patientId: string;
  doctorId: string;
  slotStartAt: string;
  slotEndAt: string;
  dateIst: string;
  startTimeIst: string;
  endTimeIst: string;
  status: AppointmentStatus;
  checkedInAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  cancellationReason: string | null;
  createdAt: string;
  updatedAt: string;
  doctor?: AppointmentDoctorSummaryDto;
  patient?: AppointmentPatientSummaryDto;
}

export interface PaginatedAppointmentsResponseDto {
  appointments: AppointmentDto[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

export { ACTIVE_APPOINTMENT_STATUSES };
