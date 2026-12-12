import type {
  AppointmentDto,
  AppointmentStatus,
  BookAppointmentInput,
  DoctorSlotsResponseDto,
  PaginatedAppointmentsResponseDto,
  PublicDoctorDto,
} from '@clinicflow/shared';
import { apiRequest } from '../../lib/apiClient';

export const patientKeys = {
  doctors: ['doctors'] as const,
  doctor: (doctorId: string) => ['doctors', doctorId] as const,
  slotsAll: ['doctor-slots'] as const,
  slots: (doctorId: string, dateIst: string) =>
    ['doctor-slots', doctorId, dateIst] as const,
  appointmentsAll: ['patient', 'appointments'] as const,
  appointments: (params: {
    scope: 'upcoming' | 'history' | 'all';
    status?: AppointmentStatus;
    page: number;
    pageSize: number;
  }) => ['patient', 'appointments', params] as const,
};

export async function listActiveDoctors(signal?: AbortSignal): Promise<PublicDoctorDto[]> {
  const response = await apiRequest<{ doctors: PublicDoctorDto[] }>('/api/v1/doctors', {
    signal,
  });
  return response.doctors;
}

export async function getActiveDoctor(
  doctorId: string,
  signal?: AbortSignal,
): Promise<PublicDoctorDto> {
  const response = await apiRequest<{ doctor: PublicDoctorDto }>(
    `/api/v1/doctors/${encodeURIComponent(doctorId)}`,
    { signal },
  );
  return response.doctor;
}

export async function getDoctorSlots(
  doctorId: string,
  dateIst: string,
  signal?: AbortSignal,
): Promise<DoctorSlotsResponseDto> {
  const query = new URLSearchParams({ date: dateIst });
  return apiRequest<DoctorSlotsResponseDto>(
    `/api/v1/doctors/${encodeURIComponent(doctorId)}/slots?${query.toString()}`,
    { signal },
  );
}

export async function listPatientAppointments(
  params: {
    scope?: 'upcoming' | 'history' | 'all';
    status?: AppointmentStatus;
    page?: number;
    pageSize?: number;
  },
  signal?: AbortSignal,
): Promise<PaginatedAppointmentsResponseDto> {
  const query = new URLSearchParams();
  if (params.scope) {
    query.set('scope', params.scope);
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
    `/api/v1/appointments/me?${query.toString()}`,
    { signal },
  );
}

export async function bookAppointmentRequest(
  input: BookAppointmentInput,
): Promise<AppointmentDto> {
  const response = await apiRequest<{ appointment: AppointmentDto }>('/api/v1/appointments', {
    method: 'POST',
    body: input,
  });
  return response.appointment;
}

export async function cancelAppointmentRequest(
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

export function canPatientCancelAppointment(
  appointment: Pick<AppointmentDto, 'status' | 'slotStartAt'>,
  now: Date = new Date(),
): boolean {
  if (appointment.status !== 'BOOKED') {
    return false;
  }
  return new Date(appointment.slotStartAt).getTime() > now.getTime();
}
