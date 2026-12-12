import type {
  AuthenticatedUserDto,
  ChangePasswordInput,
  LoginInput,
  RegisterPatientInput,
} from '@clinicflow/shared';
import { apiRequest } from '../../lib/apiClient';

export const authKeys = {
  me: ['auth', 'me'] as const,
};

export async function fetchCurrentUser(
  signal?: AbortSignal,
): Promise<AuthenticatedUserDto> {
  const response = await apiRequest<{ user: AuthenticatedUserDto }>('/api/v1/auth/me', {
    signal,
  });
  return response.user;
}

export async function loginRequest(
  input: LoginInput,
): Promise<AuthenticatedUserDto> {
  const response = await apiRequest<{ user: AuthenticatedUserDto }>('/api/v1/auth/login', {
    method: 'POST',
    body: input,
    skipRefresh: true,
  });
  return response.user;
}

export async function registerPatientRequest(
  input: RegisterPatientInput,
): Promise<AuthenticatedUserDto> {
  const response = await apiRequest<{ user: AuthenticatedUserDto }>(
    '/api/v1/auth/register',
    {
      method: 'POST',
      body: input,
      skipRefresh: true,
    },
  );
  return response.user;
}

export async function logoutRequest(): Promise<void> {
  await apiRequest<{ status: string }>('/api/v1/auth/logout', {
    method: 'POST',
  });
}

export async function changePasswordRequest(
  input: ChangePasswordInput,
): Promise<void> {
  await apiRequest<{ status: string }>('/api/v1/auth/change-password', {
    method: 'POST',
    body: input,
  });
}

export function getDisplayName(user: AuthenticatedUserDto): string {
  if (user.role === 'DOCTOR') {
    return user.doctorProfile?.fullName ?? user.email;
  }
  return user.patientProfile?.fullName ?? user.email;
}
