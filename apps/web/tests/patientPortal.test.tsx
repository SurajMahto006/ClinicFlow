import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AppointmentDto, PublicDoctorDto } from '@clinicflow/shared';
import { describe, expect, it, vi } from 'vitest';
import { addDaysToIstDate, getIstDayOfWeek, getTodayIstDateString } from '../src/lib/timezone';
import {
  errorResponse,
  jsonResponse,
  makePatientUser,
  renderAppAt,
} from './testUtils';

const DOCTORS: PublicDoctorDto[] = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    fullName: 'Dr. Ananya Kulkarni',
    specialization: 'General Medicine',
    qualifications: 'MBBS, MD',
    bio: 'Adult primary care.',
    isAcceptingBookings: true,
  },
  {
    id: '22222222-2222-4222-8222-222222222222',
    fullName: 'Dr. Vikram Sethi',
    specialization: 'Cardiology',
    qualifications: 'MD, DM',
    bio: 'Preventive cardiac clinic.',
    isAcceptingBookings: true,
  },
];

function getNextOpenDateIst(): string {
  const today = getTodayIstDateString();
  const tomorrow = addDaysToIstDate(today, 1);
  return getIstDayOfWeek(tomorrow) === 0 ? addDaysToIstDate(tomorrow, 1) : tomorrow;
}

describe('Patient Portal workflows', () => {
  it('renders doctor directory and filters doctors with empty-state recovery', async () => {
    const user = userEvent.setup();
    const patient = makePatientUser();

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/v1/auth/me')) {
          return jsonResponse({ user: patient });
        }
        if (url.endsWith('/api/v1/doctors')) {
          return jsonResponse({ doctors: DOCTORS });
        }
        return jsonResponse({}, 404);
      }),
    );

    renderAppAt(['/patient/doctors']);

    expect(await screen.findByText('Dr. Ananya Kulkarni')).toBeInTheDocument();
    expect(screen.getByText('Dr. Vikram Sethi')).toBeInTheDocument();

    const searchInput = screen.getByPlaceholderText(/search by name or specialization/i);
    await user.type(searchInput, 'Cardiology');

    expect(screen.queryByText('Dr. Ananya Kulkarni')).not.toBeInTheDocument();
    expect(screen.getByText('Dr. Vikram Sethi')).toBeInTheDocument();

    await user.clear(searchInput);
    await user.type(searchInput, 'Orthopedics');
    expect(
      await screen.findByRole('heading', { name: /no doctors match your search/i }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /clear search/i }));
    expect(screen.getByText('Dr. Ananya Kulkarni')).toBeInTheDocument();
  });

  it('displays IST slots, handles 409 conflict by refreshing slots, and completes booking', async () => {
    const user = userEvent.setup();
    const patient = makePatientUser();
    const openDate = getNextOpenDateIst();
    const doctor = DOCTORS[0]!;
    Object.defineProperty(document, 'cookie', {
      configurable: true,
      value: 'cf_csrf=csrf-patient-book',
    });

    let slotFetchCount = 0;
    let bookingAttempt = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/v1/auth/me')) {
          return jsonResponse({ user: patient });
        }
        if (url.endsWith('/api/v1/doctors')) {
          return jsonResponse({ doctors: DOCTORS });
        }
        if (url.endsWith(`/api/v1/doctors/${doctor.id}`)) {
          return jsonResponse({ doctor });
        }
        if (url.includes(`/api/v1/doctors/${doctor.id}/slots`)) {
          slotFetchCount += 1;
          return jsonResponse({
            doctorId: doctor.id,
            dateIst: openDate,
            clinicTimezone: 'Asia/Kolkata',
            availabilityStatus: 'live',
            availabilityNotice: 'Real-time availability in Asia/Kolkata.',
            isHoliday: false,
            holidayScope: null,
            slots: [
              {
                slotStartAt: `${openDate}T09:00:00+05:30`,
                slotEndAt: `${openDate}T09:30:00+05:30`,
                startTimeIst: '09:00',
                endTimeIst: '09:30',
                available: false,
              },
              {
                slotStartAt: `${openDate}T10:30:00+05:30`,
                slotEndAt: `${openDate}T11:00:00+05:30`,
                startTimeIst: '10:30',
                endTimeIst: '11:00',
                available: slotFetchCount === 1,
              },
              {
                slotStartAt: `${openDate}T11:00:00+05:30`,
                slotEndAt: `${openDate}T11:30:00+05:30`,
                startTimeIst: '11:00',
                endTimeIst: '11:30',
                available: true,
              },
            ],
          });
        }
        if (url.endsWith('/api/v1/appointments') && init?.method === 'POST') {
          bookingAttempt += 1;
          if (bookingAttempt === 1) {
            return errorResponse(
              409,
              'SLOT_CONFLICT',
              'The requested appointment slot is no longer available.',
            );
          }
          const created: AppointmentDto = {
            id: 'aaaa1111-1111-4111-8111-111111111111',
            patientId: patient.patientProfile!.id,
            doctorId: doctor.id,
            slotStartAt: `${openDate}T11:00:00+05:30`,
            slotEndAt: `${openDate}T11:30:00+05:30`,
            dateIst: openDate,
            startTimeIst: '11:00',
            endTimeIst: '11:30',
            status: 'BOOKED',
            checkedInAt: null,
            startedAt: null,
            completedAt: null,
            cancelledAt: null,
            cancellationReason: null,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            doctor: {
              id: doctor.id,
              fullName: doctor.fullName,
              specialization: doctor.specialization,
            },
          };
          return jsonResponse({ appointment: created }, 201);
        }
        return jsonResponse({}, 404);
      }),
    );

    renderAppAt([`/patient/doctors/${doctor.id}`]);

    const slot1030 = await screen.findByRole('button', { name: '10:30 AM' });
    expect(screen.getByRole('button', { name: '09:00 AM' })).toBeDisabled();

    await user.click(slot1030);
    await user.click(screen.getByRole('button', { name: /continue booking/i }));

    expect(
      await screen.findByRole('heading', { name: /confirm your appointment/i }),
    ).toBeInTheDocument();

    // First submit returns 409 -> redirects back to slots & refreshes availability
    await user.click(screen.getByRole('button', { name: /confirm booking/i }));

    expect(
      await screen.findByText(/requested appointment slot is no longer available/i),
    ).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByRole('button', { name: '10:30 AM' })).toBeDisabled();
    });

    // Book next open slot 11:00 AM
    await user.click(screen.getByRole('button', { name: '11:00 AM' }));
    await user.click(screen.getByRole('button', { name: /continue booking/i }));
    await user.click(screen.getByRole('button', { name: /confirm booking/i }));

    expect(
      await screen.findByRole('heading', { name: /appointment confirmed/i }),
    ).toBeInTheDocument();
  });

  it('lists patient appointments, restricts cancellation to eligible BOOKED visits, and cancels with confirmation', async () => {
    const user = userEvent.setup();
    const patient = makePatientUser();
    const futureDate = addDaysToIstDate(getTodayIstDateString(), 3);
    Object.defineProperty(document, 'cookie', {
      configurable: true,
      value: 'cf_csrf=csrf-patient-cancel',
    });

    let cancelled = false;

    const upcomingAppointments = (): AppointmentDto[] => {
      const list: AppointmentDto[] = [
        {
          id: 'appt-booked-1',
          patientId: patient.patientProfile!.id,
          doctorId: DOCTORS[0]!.id,
          slotStartAt: `${futureDate}T10:30:00+05:30`,
          slotEndAt: `${futureDate}T11:00:00+05:30`,
          dateIst: futureDate,
          startTimeIst: '10:30',
          endTimeIst: '11:00',
          status: cancelled ? 'CANCELLED' : 'BOOKED',
          checkedInAt: null,
          startedAt: null,
          completedAt: null,
          cancelledAt: cancelled ? new Date().toISOString() : null,
          cancellationReason: cancelled ? 'Schedule conflict' : null,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          doctor: {
            id: DOCTORS[0]!.id,
            fullName: 'Dr. Ananya Kulkarni',
            specialization: 'General Medicine',
          },
        },
        {
          id: 'appt-checked-in-2',
          patientId: patient.patientProfile!.id,
          doctorId: DOCTORS[1]!.id,
          slotStartAt: `${futureDate}T11:30:00+05:30`,
          slotEndAt: `${futureDate}T12:00:00+05:30`,
          dateIst: futureDate,
          startTimeIst: '11:30',
          endTimeIst: '12:00',
          status: 'CHECKED_IN',
          checkedInAt: new Date().toISOString(),
          startedAt: null,
          completedAt: null,
          cancelledAt: null,
          cancellationReason: null,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          doctor: {
            id: DOCTORS[1]!.id,
            fullName: 'Dr. Vikram Sethi',
            specialization: 'Cardiology',
          },
        },
      ];
      return cancelled ? list.filter((a) => a.status !== 'CANCELLED') : list;
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/v1/auth/me')) {
          return jsonResponse({ user: patient });
        }
        if (url.includes('/api/v1/appointments/me')) {
          return jsonResponse({
            appointments: upcomingAppointments(),
            pagination: { page: 1, pageSize: 10, total: 2, totalPages: 1 },
          });
        }
        if (
          url.endsWith('/api/v1/appointments/appt-booked-1/cancel') &&
          init?.method === 'PATCH'
        ) {
          cancelled = true;
          return jsonResponse({
            appointment: {
              ...upcomingAppointments()[0],
              id: 'appt-booked-1',
              status: 'CANCELLED',
              doctor: {
                id: DOCTORS[0]!.id,
                fullName: 'Dr. Ananya Kulkarni',
                specialization: 'General Medicine',
              },
              dateIst: futureDate,
              startTimeIst: '10:30',
            },
          });
        }
        return jsonResponse({}, 404);
      }),
    );

    renderAppAt(['/patient/appointments']);

    expect(await screen.findByText('Dr. Ananya Kulkarni')).toBeInTheDocument();
    expect(screen.getByText('Not cancellable')).toBeInTheDocument();

    const cancelButtons = screen.getAllByRole('button', { name: /^cancel$/i });
    expect(cancelButtons).toHaveLength(1);
    await user.click(cancelButtons[0]!);

    const dialog = await screen.findByRole('alertdialog');
    await user.type(
      within(dialog).getByLabelText(/cancellation reason/i),
      'Schedule conflict',
    );
    await user.click(
      within(dialog).getByRole('button', { name: /confirm cancellation/i }),
    );

    expect(await screen.findByText(/has been cancelled/i)).toBeInTheDocument();
  });

  it('displays clinic holiday notice when selected doctor date is a holiday', async () => {
    const patient = makePatientUser();
    const doctor = DOCTORS[0]!;
    const openDate = getNextOpenDateIst();

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/v1/auth/me')) {
          return jsonResponse({ user: patient });
        }
        if (url.endsWith('/api/v1/doctors')) {
          return jsonResponse({ doctors: DOCTORS });
        }
        if (url.endsWith(`/api/v1/doctors/${doctor.id}`)) {
          return jsonResponse({ doctor });
        }
        if (url.includes(`/api/v1/doctors/${doctor.id}/slots`)) {
          return jsonResponse({
            doctorId: doctor.id,
            dateIst: openDate,
            clinicTimezone: 'Asia/Kolkata',
            availabilityStatus: 'live',
            availabilityNotice: 'Clinic holiday',
            isHoliday: true,
            holidayScope: 'CLINIC',
            slots: [],
          });
        }
        return jsonResponse({}, 404);
      }),
    );

    renderAppAt([`/patient/doctors/${doctor.id}`]);

    expect(
      await screen.findByText(/clinic closed for holiday/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/clinic-wide holiday scheduled on this date/i),
    ).toBeInTheDocument();
  });

  it('links dashboard appointments, exposes retry actions on error, and keeps Book appointment visible on mobile', async () => {
    const user = userEvent.setup();
    const patient = makePatientUser();
    const futureDate = getNextOpenDateIst();
    let failUpcoming = true;

    const upcomingAppt: AppointmentDto = {
      id: 'appt-dash-1',
      patientId: patient.patientProfile!.id,
      doctorId: DOCTORS[0]!.id,
      slotStartAt: `${futureDate}T10:00:00+05:30`,
      slotEndAt: `${futureDate}T10:30:00+05:30`,
      dateIst: futureDate,
      startTimeIst: '10:00',
      endTimeIst: '10:30',
      status: 'BOOKED',
      checkedInAt: null,
      startedAt: null,
      completedAt: null,
      cancelledAt: null,
      cancellationReason: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      doctor: {
        id: DOCTORS[0]!.id,
        fullName: 'Dr. Ananya Kulkarni',
        specialization: 'General Medicine',
      },
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/v1/auth/me')) {
          return jsonResponse({ user: patient });
        }
        if (url.includes('/api/v1/appointments/me') && url.includes('scope=upcoming')) {
          if (failUpcoming) {
            return errorResponse(503, 'DATABASE_UNAVAILABLE', 'Temporary error');
          }
          return jsonResponse({
            appointments: [upcomingAppt],
            pagination: { page: 1, pageSize: 5, total: 1, totalPages: 1 },
          });
        }
        if (url.includes('/api/v1/appointments/me') && url.includes('scope=history')) {
          return jsonResponse({
            appointments: [],
            pagination: { page: 1, pageSize: 3, total: 0, totalPages: 1 },
          });
        }
        return jsonResponse({}, 404);
      }),
    );

    renderAppAt(['/patient']);

    expect(
      await screen.findByText(/unable to load upcoming appointments/i),
    ).toBeInTheDocument();

    failUpcoming = false;
    await user.click(screen.getByRole('button', { name: /^retry$/i }));

    const apptLink = await screen.findByRole('link', { name: /dr\. ananya kulkarni/i });
    expect(apptLink).toHaveAttribute('href', '/patient/appointments');

    await user.click(apptLink);
    await screen.findByRole('heading', { name: /my appointments/i });
    const bookLink = within(screen.getByRole('main')).getByRole('link', {
      name: /book appointment/i,
    });
    expect(bookLink).not.toHaveClass('hidden');
  });
});
