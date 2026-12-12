import * as React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import type { AuthenticatedUserDto } from '@clinicflow/shared';
import { appRoutes, AppProvidersWrapper } from '../src/app/router';

export function makePatientUser(
  overrides: Partial<AuthenticatedUserDto> = {},
): AuthenticatedUserDto {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    email: 'patient.demo@example.com',
    role: 'PATIENT',
    isActive: true,
    emailVerifiedAt: null,
    patientProfile: {
      id: '00000000-0000-4000-8000-000000000011',
      fullName: 'Aarav Patel',
      phone: '+91 98000 11223',
    },
    doctorProfile: null,
    ...overrides,
  };
}

export function makeDoctorUser(
  overrides: Partial<AuthenticatedUserDto> = {},
): AuthenticatedUserDto {
  return {
    id: '00000000-0000-4000-8000-000000000002',
    email: 'dr.kulkarni@example.com',
    role: 'DOCTOR',
    isActive: true,
    emailVerifiedAt: null,
    patientProfile: null,
    doctorProfile: {
      id: '00000000-0000-4000-8000-000000000022',
      fullName: 'Dr. Ananya Kulkarni',
      specialization: 'General Medicine',
      qualifications: 'MBBS, MD',
      bio: 'Primary care physician.',
      isAcceptingBookings: true,
    },
    ...overrides,
  };
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export function errorResponse(
  status: number,
  code: string,
  message: string,
  requestId = 'req-test-1',
): Response {
  return jsonResponse(
    {
      error: {
        code,
        message,
        requestId,
      },
    },
    status,
  );
}

export function renderAppAt(initialEntries: string[]): {
  queryClient: QueryClient;
} {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        gcTime: 0,
      },
      mutations: {
        retry: false,
      },
    },
  });

  const memoryRouter = createMemoryRouter(appRoutes, {
    initialEntries,
  });

  render(
    React.createElement(
      QueryClientProvider,
      { client: queryClient },
      React.createElement(
        AppProvidersWrapper,
        null,
        React.createElement(RouterProvider, { router: memoryRouter }),
      ),
    ),
  );

  return { queryClient };
}
