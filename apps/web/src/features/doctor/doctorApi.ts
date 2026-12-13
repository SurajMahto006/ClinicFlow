import type {
  AiSummaryReviewInput,
  ApiV1MetadataDto,
  AppointmentDto,
  AppointmentStatus,
  BlockedSlotDto,
  ConsultationWithAiSummaryDto,
  CreateBlockedSlotInput,
  CreateConsultationNoteInput,
  CreateHolidayInput,
  DoctorScheduleDto,
  DoctorTransitionTargetStatus,
  HolidayDto,
  PaginatedAppointmentsResponseDto,
  ReplaceWeeklyScheduleInput,
  ScheduleExceptionDto,
  UpsertScheduleExceptionInput,
  WeeklyScheduleWindowDto,
} from '@clinicflow/shared';
import { apiRequest } from '../../lib/apiClient';

export const doctorKeys = {
  apiMetadata: ['api', 'v1', 'metadata'] as const,
  queueAll: ['doctor', 'queue'] as const,
  queue: (params: {
    date?: string;
    status?: AppointmentStatus;
    page?: number;
    pageSize?: number;
  }) => ['doctor', 'queue', params] as const,
  appointment: (appointmentId: string) => ['doctor', 'appointment', appointmentId] as const,
  consultation: (appointmentId: string) =>
    ['doctor', 'consultation', appointmentId] as const,
  schedule: ['doctor', 'schedule'] as const,
};

export async function listDoctorQueue(
  params: {
    date?: string;
    status?: AppointmentStatus;
    page?: number;
    pageSize?: number;
  },
  signal?: AbortSignal,
): Promise<PaginatedAppointmentsResponseDto> {
  const query = new URLSearchParams();
  if (params.date) {
    query.set('date', params.date);
  }
  if (params.status) {
    query.set('status', params.status);
  }
  if (params.page) {
    query.set('page', String(params.page));
  }
  if (params.pageSize) {
    query.set('pageSize', String(params.pageSize));
  }

  return apiRequest<PaginatedAppointmentsResponseDto>(
    `/api/v1/doctor/appointments?${query.toString()}`,
    { signal },
  );
}

export async function getAppointmentById(
  appointmentId: string,
  signal?: AbortSignal,
): Promise<AppointmentDto> {
  const response = await apiRequest<{ appointment: AppointmentDto }>(
    `/api/v1/appointments/${encodeURIComponent(appointmentId)}`,
    { signal },
  );
  return response.appointment;
}

export async function updateDoctorAppointmentStatus(
  appointmentId: string,
  status: DoctorTransitionTargetStatus,
): Promise<AppointmentDto> {
  const response = await apiRequest<{ appointment: AppointmentDto }>(
    `/api/v1/doctor/appointments/${encodeURIComponent(appointmentId)}/status`,
    {
      method: 'PATCH',
      body: { status },
    },
  );
  return response.appointment;
}

export async function cancelDoctorAppointment(
  appointmentId: string,
  reason?: string,
): Promise<AppointmentDto> {
  const normalizedReason = reason?.trim() ? reason.trim() : undefined;
  const response = await apiRequest<{ appointment: AppointmentDto }>(
    `/api/v1/appointments/${encodeURIComponent(appointmentId)}/cancel`,
    {
      method: 'PATCH',
      body: normalizedReason ? { reason: normalizedReason } : {},
    },
  );
  return response.appointment;
}

export function canDoctorCancelAppointment(status: AppointmentStatus): boolean {
  return status === 'BOOKED' || status === 'CHECKED_IN';
}

export function getForwardActionLabel(target: DoctorTransitionTargetStatus): string {
  switch (target) {
    case 'CHECKED_IN':
      return 'Check in';
    case 'IN_PROGRESS':
      return 'Start consultation';
    case 'COMPLETED':
      return 'Complete appointment';
  }
}

export async function getDoctorSchedule(
  signal?: AbortSignal,
): Promise<DoctorScheduleDto> {
  return apiRequest<DoctorScheduleDto>('/api/v1/doctor/schedule', { signal });
}

export async function replaceWeeklyScheduleRequest(
  input: ReplaceWeeklyScheduleInput,
): Promise<WeeklyScheduleWindowDto[]> {
  const response = await apiRequest<{ weeklySchedules: WeeklyScheduleWindowDto[] }>(
    '/api/v1/doctor/schedule/weekly',
    {
      method: 'PUT',
      body: input,
    },
  );
  return response.weeklySchedules;
}

export async function upsertScheduleExceptionRequest(
  input: UpsertScheduleExceptionInput,
): Promise<ScheduleExceptionDto> {
  const response = await apiRequest<{ exception: ScheduleExceptionDto }>(
    '/api/v1/doctor/schedule/exceptions',
    {
      method: 'POST',
      body: input,
    },
  );
  return response.exception;
}

export async function deleteScheduleExceptionRequest(exceptionId: string): Promise<void> {
  await apiRequest<{ deleted?: boolean }>(
    `/api/v1/doctor/schedule/exceptions/${encodeURIComponent(exceptionId)}`,
    { method: 'DELETE' },
  );
}

export async function createDoctorHolidayRequest(
  input: CreateHolidayInput,
): Promise<HolidayDto> {
  const response = await apiRequest<{ holiday: HolidayDto }>(
    '/api/v1/doctor/schedule/holidays',
    {
      method: 'POST',
      body: input,
    },
  );
  return response.holiday;
}

export async function deleteDoctorHolidayRequest(holidayId: string): Promise<void> {
  await apiRequest<{ deleted?: boolean }>(
    `/api/v1/doctor/schedule/holidays/${encodeURIComponent(holidayId)}`,
    { method: 'DELETE' },
  );
}

export async function createBlockedSlotRequest(
  input: CreateBlockedSlotInput,
): Promise<BlockedSlotDto> {
  const response = await apiRequest<{ block: BlockedSlotDto }>(
    '/api/v1/doctor/schedule/blocks',
    {
      method: 'POST',
      body: input,
    },
  );
  return response.block;
}

export async function deleteBlockedSlotRequest(blockId: string): Promise<void> {
  await apiRequest<{ deleted?: boolean }>(
    `/api/v1/doctor/schedule/blocks/${encodeURIComponent(blockId)}`,
    { method: 'DELETE' },
  );
}

export async function getApiV1Metadata(
  signal?: AbortSignal,
): Promise<ApiV1MetadataDto | null> {
  try {
    const metadata = await apiRequest<ApiV1MetadataDto>('/api/v1', {
      signal,
      skipRefresh: true,
    });
    return typeof metadata?.aiEnabled === 'boolean' ? metadata : null;
  } catch {
    return null;
  }
}

export async function getAppointmentConsultation(
  appointmentId: string,
  signal?: AbortSignal,
): Promise<ConsultationWithAiSummaryDto> {
  return apiRequest<ConsultationWithAiSummaryDto>(
    `/api/v1/doctor/appointments/${encodeURIComponent(appointmentId)}/consultation`,
    { signal },
  );
}

export async function saveConsultationNotesRequest(
  appointmentId: string,
  input: CreateConsultationNoteInput,
): Promise<ConsultationWithAiSummaryDto> {
  return apiRequest<ConsultationWithAiSummaryDto>(
    `/api/v1/doctor/appointments/${encodeURIComponent(appointmentId)}/notes`,
    {
      method: 'PUT',
      body: input,
    },
  );
}

export async function generateAiSummaryRequest(
  appointmentId: string,
): Promise<ConsultationWithAiSummaryDto> {
  return apiRequest<ConsultationWithAiSummaryDto>(
    `/api/v1/doctor/appointments/${encodeURIComponent(appointmentId)}/ai-summary/generate`,
    {
      method: 'POST',
      body: {},
    },
  );
}

export async function reviewAiSummaryRequest(
  appointmentId: string,
  input: AiSummaryReviewInput,
): Promise<ConsultationWithAiSummaryDto> {
  return apiRequest<ConsultationWithAiSummaryDto>(
    `/api/v1/doctor/appointments/${encodeURIComponent(appointmentId)}/ai-summary/review`,
    {
      method: 'PUT',
      body: input,
    },
  );
}
