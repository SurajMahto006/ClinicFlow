import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import {
  errorResponse,
  jsonResponse,
  makeDoctorUser,
  makePatientUser,
  renderAppAt,
} from './testUtils';

describe('Authentication and role-protected routing', () => {
  it('redirects unauthenticated visitors on patient routes to /login', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/v1/auth/me')) {
          return errorResponse(401, 'UNAUTHORIZED', 'Not signed in');
        }
        return jsonResponse({}, 404);
      }),
    );

    renderAppAt(['/patient']);

    expect(
      await screen.findByRole('heading', { name: /welcome back/i }),
    ).toBeInTheDocument();
  });

  it('redirects unauthenticated visitors on doctor routes to /doctor/login', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/v1/auth/me')) {
          return errorResponse(401, 'UNAUTHORIZED', 'Not signed in');
        }
        return jsonResponse({}, 404);
      }),
    );

    renderAppAt(['/doctor/queue']);

    expect(
      await screen.findByRole('heading', { name: /clinical sign in/i }),
    ).toBeInTheDocument();
  });

  it('validates login inputs and submits patient login without storing tokens in web storage', async () => {
    const user = userEvent.setup();
    const patient = makePatientUser();
    Object.defineProperty(document, 'cookie', {
      configurable: true,
      value: 'cf_csrf=test-csrf-token',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/v1/auth/me')) {
          return errorResponse(401, 'UNAUTHORIZED', 'Not authenticated');
        }
        if (url.endsWith('/api/v1/auth/login') && init?.method === 'POST') {
          return jsonResponse({ user: patient });
        }
        if (url.includes('/api/v1/appointments/me')) {
          return jsonResponse({
            appointments: [],
            pagination: { page: 1, pageSize: 5, total: 0, totalPages: 1 },
          });
        }
        return jsonResponse({}, 404);
      }),
    );

    renderAppAt(['/login']);

    const submitButton = await screen.findByRole('button', { name: /^sign in$/i });
    await user.click(submitButton);

    expect(await screen.findByText(/valid email/i)).toBeInTheDocument();

    await user.type(screen.getByLabelText(/email address/i), patient.email);
    const pwdInput = screen.getByLabelText(/^password$/i);
    await user.type(pwdInput, 'StrongPass#123');

    const togglePwd = screen.getByRole('button', { name: /show password/i });
    await user.click(togglePwd);
    expect(pwdInput).toHaveAttribute('type', 'text');

    await user.click(submitButton);

    expect(
      await screen.findByRole('heading', { name: /welcome, aarav/i }),
    ).toBeInTheDocument();
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
  });

  it('validates registration form and navigates to /patient on success', async () => {
    const user = userEvent.setup();
    const patient = makePatientUser({
      email: 'new.patient@example.com',
      patientProfile: { id: 'p-1', fullName: 'Meera Rao', phone: null },
    });
    Object.defineProperty(document, 'cookie', {
      configurable: true,
      value: 'cf_csrf=test-csrf-token',
    });

    const registerBodies: unknown[] = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/v1/auth/me')) {
          return errorResponse(401, 'UNAUTHORIZED', 'Not signed in');
        }
        if (url.endsWith('/api/v1/auth/register') && init?.method === 'POST') {
          registerBodies.push(JSON.parse(String(init.body)));
          return jsonResponse({ user: patient }, 201);
        }
        if (url.includes('/api/v1/appointments/me')) {
          return jsonResponse({
            appointments: [],
            pagination: { page: 1, pageSize: 5, total: 0, totalPages: 1 },
          });
        }
        return jsonResponse({}, 404);
      }),
    );

    renderAppAt(['/register']);

    await user.type(await screen.findByLabelText(/full name/i), 'Meera Rao');
    await user.type(screen.getByLabelText(/email address/i), 'new.patient@example.com');
    const regPasswordInput = screen.getByLabelText(/^password$/i);
    expect(regPasswordInput).toHaveAttribute('placeholder', 'At least 10 characters');
    await user.type(regPasswordInput, 'PatientPass#123');
    await user.type(screen.getByLabelText(/^confirm password$/i), 'DifferentPass#123');
    await user.click(screen.getByRole('button', { name: /create account/i }));

    expect(await screen.findByText(/passwords do not match/i)).toBeInTheDocument();

    const confirmInput = screen.getByLabelText(/^confirm password$/i);
    await user.clear(confirmInput);
    await user.type(confirmInput, 'PatientPass#123');
    await user.click(screen.getByRole('button', { name: /create account/i }));

    expect(
      await screen.findByRole('heading', { name: /welcome, meera/i }),
    ).toBeInTheDocument();
    expect(registerBodies).toHaveLength(1);
    expect(registerBodies[0]).toEqual({
      fullName: 'Meera Rao',
      email: 'new.patient@example.com',
      password: 'PatientPass#123',
    });
  });

  it('prevents patients from entering doctor routes', async () => {
    const patient = makePatientUser();

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/v1/auth/me')) {
          return jsonResponse({ user: patient });
        }
        return jsonResponse({}, 404);
      }),
    );

    renderAppAt(['/doctor/queue']);

    expect(
      await screen.findByRole('heading', { name: /access restricted/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /go to patient portal/i }),
    ).toHaveAttribute('href', '/patient');
  });

  it('prevents doctors from entering patient routes', async () => {
    const doctor = makeDoctorUser();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/v1/auth/me')) {
          return jsonResponse({ user: doctor });
        }
        return jsonResponse({}, 404);
      }),
    );

    renderAppAt(['/patient/doctors']);

    expect(
      await screen.findByRole('heading', { name: /access restricted/i }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole('link', { name: /go to doctor workspace/i }),
    ).toHaveAttribute('href', '/doctor');
  });

  it('shows session-expired notice when a mid-session refresh fails', async () => {
    const user = userEvent.setup();
    const patient = makePatientUser();
    Object.defineProperty(document, 'cookie', {
      configurable: true,
      value: 'cf_csrf=test-csrf-expired',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/v1/auth/me')) {
          return jsonResponse({ user: patient });
        }
        if (url.includes('/api/v1/appointments/me')) {
          return jsonResponse({
            appointments: [],
            pagination: { page: 1, pageSize: 5, total: 0, totalPages: 1 },
          });
        }
        if (url.endsWith('/api/v1/doctors')) {
          return errorResponse(401, 'UNAUTHORIZED', 'Access token expired');
        }
        if (url.endsWith('/api/v1/auth/refresh')) {
          return errorResponse(401, 'AUTH_SESSION_REVOKED', 'Session expired');
        }
        return jsonResponse({}, 404);
      }),
    );

    const { queryClient } = renderAppAt(['/patient']);

    expect(
      await screen.findByRole('heading', { name: /welcome, aarav/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /skip to main content/i }),
    ).toHaveAttribute('href', '#main-content');
    expect(
      queryClient.getQueryCache().findAll({ predicate: (q) => q.queryKey[0] !== 'auth' }).length,
    ).toBeGreaterThan(0);

    await user.click(screen.getByRole('link', { name: /find doctors/i }));

    expect(await screen.findByText(/^session expired$/i)).toBeInTheDocument();
    expect(
      await screen.findByRole('heading', { name: /welcome back/i }),
    ).toBeInTheDocument();
    expect(
      queryClient.getQueryCache().findAll({ predicate: (q) => q.queryKey[0] !== 'auth' }),
    ).toHaveLength(0);
  });

  it('redirects to /login with success notice after changing password on profile', async () => {
    const user = userEvent.setup();
    const patient = makePatientUser();
    Object.defineProperty(document, 'cookie', {
      configurable: true,
      value: 'cf_csrf=test-csrf-pwd',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/v1/auth/me')) {
          return jsonResponse({ user: patient });
        }
        if (url.endsWith('/api/v1/auth/change-password') && init?.method === 'POST') {
          return jsonResponse({ status: 'password_changed' });
        }
        return jsonResponse({}, 404);
      }),
    );

    renderAppAt(['/patient/profile']);

    const currentPasswordInput = await screen.findByLabelText(/^current password$/i);
    const newPasswordInput = screen.getByLabelText(/^new password$/i);
    const confirmNewPasswordInput = screen.getByLabelText(/^confirm new password$/i);
    expect(newPasswordInput).toHaveAttribute('placeholder', 'At least 10 characters');

    // Submit empty form to check aria-describedby error linkage
    await user.click(screen.getByRole('button', { name: /update password/i }));
    expect(await screen.findByText(/current password is required/i)).toBeInTheDocument();
    expect(newPasswordInput).toHaveAttribute('aria-describedby', 'new-password-error');

    await user.click(screen.getByRole('button', { name: /show new password/i }));
    expect(newPasswordInput).toHaveAttribute('type', 'text');

    await user.type(currentPasswordInput, 'OldPass#1234');
    await user.type(newPasswordInput, 'NewPass#1234');
    await user.type(confirmNewPasswordInput, 'NewPass#1234');
    await user.click(screen.getByRole('button', { name: /update password/i }));

    expect(await screen.findByText(/^password updated$/i)).toBeInTheDocument();
    expect(
      await screen.findByRole('heading', { name: /welcome back/i }),
    ).toBeInTheDocument();
  });
});
