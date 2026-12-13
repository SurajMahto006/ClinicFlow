import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AppointmentDto, DoctorScheduleDto } from '@clinicflow/shared';
import { describe, expect, it, vi } from 'vitest';
import { getTodayIstDateString } from '../src/lib/timezone';
import {
  errorResponse,
  jsonResponse,
  makeDoctorUser,
  renderAppAt,
} from './testUtils';

describe('Doctor Portal workflows', () => {
  it('renders chronological daily queue, enforces valid lifecycle transitions without NO_SHOW, and handles mobile nav drawer', async () => {
    const user = userEvent.setup();
    const doctor = makeDoctorUser();
    const todayIst = getTodayIstDateString();
    Object.defineProperty(document, 'cookie', {
      configurable: true,
      value: 'cf_csrf=csrf-doc-queue',
    });

    let siddharthStatus: AppointmentDto['status'] = 'BOOKED';

    const buildQueue = (): AppointmentDto[] => [
      {
        id: 'doc-appt-1',
        patientId: 'p-101',
        doctorId: doctor.doctorProfile!.id,
        slotStartAt: `${todayIst}T10:00:00+05:30`,
        slotEndAt: `${todayIst}T10:30:00+05:30`,
        dateIst: todayIst,
        startTimeIst: '10:00',
        endTimeIst: '10:30',
        status: siddharthStatus,
        checkedInAt: null,
        startedAt: null,
        completedAt: null,
        cancelledAt: null,
        cancellationReason: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        patient: {
          id: 'p-101',
          fullName: 'Siddharth Rao',
          phone: '+91 97654 11820',
        },
      },
      {
        id: 'doc-appt-2',
        patientId: 'p-102',
        doctorId: doctor.doctorProfile!.id,
        slotStartAt: `${todayIst}T10:30:00+05:30`,
        slotEndAt: `${todayIst}T11:00:00+05:30`,
        dateIst: todayIst,
        startTimeIst: '10:30',
        endTimeIst: '11:00',
        status: 'CHECKED_IN',
        checkedInAt: new Date().toISOString(),
        startedAt: null,
        completedAt: null,
        cancelledAt: null,
        cancellationReason: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        patient: {
          id: 'p-102',
          fullName: 'Kavita Iyer',
          phone: null,
        },
      },
    ];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/v1/auth/me')) {
          return jsonResponse({ user: doctor });
        }
        if (url.includes('/api/v1/doctor/appointments?')) {
          return jsonResponse({
            appointments: buildQueue(),
            pagination: { page: 1, pageSize: 50, total: 2, totalPages: 1 },
          });
        }
        if (
          url.endsWith('/api/v1/doctor/appointments/doc-appt-1/status') &&
          init?.method === 'PATCH'
        ) {
          const payload = JSON.parse(String(init.body)) as {
            status: AppointmentDto['status'];
          };
          siddharthStatus = payload.status;
          return jsonResponse({ appointment: buildQueue()[0] });
        }
        if (
          url.endsWith('/api/v1/appointments/doc-appt-2/cancel') &&
          init?.method === 'PATCH'
        ) {
          return jsonResponse({
            appointment: { ...buildQueue()[1], status: 'CANCELLED' },
          });
        }
        return jsonResponse({}, 404);
      }),
    );

    renderAppAt(['/doctor/queue']);

    expect(await screen.findByText('Siddharth Rao')).toBeInTheDocument();
    expect(screen.getByText('Kavita Iyer')).toBeInTheDocument();
    expect(screen.queryByText(/no show|no_show/i)).not.toBeInTheDocument();

    // Forward transition: BOOKED -> CHECKED_IN
    await user.click(screen.getByRole('button', { name: /check in/i }));
    expect(
      await screen.findByText(/siddharth rao marked checked in/i),
    ).toBeInTheDocument();

    // Doctor cancels Kavita's CHECKED_IN appointment with confirmation
    const kavitaRow = screen.getByText('Kavita Iyer').closest('tr')!;
    await user.click(within(kavitaRow).getByRole('button', { name: /^cancel$/i }));

    const dialog = await screen.findByRole('alertdialog');
    await user.click(
      within(dialog).getByRole('button', { name: /confirm cancellation/i }),
    );
    expect(
      await screen.findByText(/appointment for kavita iyer has been cancelled/i),
    ).toBeInTheDocument();

    // Accessible mobile navigation drawer open & close
    await user.click(screen.getByRole('button', { name: /open navigation menu/i }));
    expect(
      await screen.findByRole('dialog', { name: /clinicflow/i }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /close navigation menu/i }));
  });

  it('manages weekly schedule, exceptions, holidays, and surfaces 409 active-appointment conflicts', async () => {
    const user = userEvent.setup();
    const doctor = makeDoctorUser();
    Object.defineProperty(document, 'cookie', {
      configurable: true,
      value: 'cf_csrf=csrf-doc-schedule',
    });

    const scheduleData: DoctorScheduleDto = {
      doctorId: doctor.doctorProfile!.id,
      weeklySchedules: [
        {
          id: 'w-1',
          dayOfWeek: 1,
          startTimeIst: '09:00',
          endTimeIst: '17:00',
          isActive: true,
        },
        {
          id: 'w-2',
          dayOfWeek: 2,
          startTimeIst: '09:00',
          endTimeIst: '17:00',
          isActive: true,
        },
      ],
      exceptions: [],
      doctorHolidays: [
        {
          id: 'dh-1',
          scope: 'DOCTOR',
          doctorId: doctor.doctorProfile!.id,
          holidayDateIst: '2026-12-22',
          reason: 'Conference Leave',
        },
      ],
      clinicHolidays: [
        {
          id: 'ch-1',
          scope: 'CLINIC',
          doctorId: null,
          holidayDateIst: '2026-12-25',
          reason: 'Clinic Holiday',
        },
      ],
      blockedSlots: [],
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/v1/auth/me')) {
          return jsonResponse({ user: doctor });
        }
        if (url.endsWith('/api/v1/doctor/schedule')) {
          return jsonResponse(scheduleData);
        }
        if (
          url.endsWith('/api/v1/doctor/schedule/weekly') &&
          init?.method === 'PUT'
        ) {
          return errorResponse(
            409,
            'SCHEDULE_CONFLICT',
            'Weekly schedule change conflicts with an active booked appointment.',
          );
        }
        if (
          url.endsWith('/api/v1/doctor/schedule/blocks') &&
          init?.method === 'POST'
        ) {
          return errorResponse(
            409,
            'BLOCKED_SLOT_CONFLICT',
            'Blocked period overlaps an existing active appointment.',
          );
        }
        return jsonResponse({}, 404);
      }),
    );

    renderAppAt(['/doctor/schedule']);

    expect(await screen.findByText('Monday')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /save schedule/i }));

    expect(
      await screen.findByText(/conflicts with an active booked appointment/i),
    ).toBeInTheDocument();

    // Navigate to Holidays & Blocks tab
    await user.click(screen.getByRole('link', { name: /holidays & blocks/i }));

    expect(await screen.findByText('Clinic Holiday')).toBeInTheDocument();
    expect(screen.getByText(/clinic-wide • read-only/i)).toBeInTheDocument();
    expect(screen.getByText('Conference Leave')).toBeInTheDocument();

    // Submitting a blocked period that conflicts with active appointment displays 409 error
    await user.click(screen.getByRole('button', { name: /add blocked period/i }));
    expect(
      await screen.findByText(/overlaps an existing active appointment/i),
    ).toBeInTheDocument();
  });

  it('supports consultation notes, manual AI summary trigger, failure resilience, and review approval on AppointmentDetailsPage', async () => {
    const user = userEvent.setup();
    const doctor = makeDoctorUser();
    const todayIst = getTodayIstDateString();
    Object.defineProperty(document, 'cookie', {
      configurable: true,
      value: 'cf_csrf=csrf-doc-consult',
    });

    const apptId = '33333333-3333-4333-8333-333333333333';
    const appointment: AppointmentDto = {
      id: apptId,
      patientId: 'p-303',
      doctorId: doctor.doctorProfile!.id,
      slotStartAt: `${todayIst}T11:00:00+05:30`,
      slotEndAt: `${todayIst}T11:30:00+05:30`,
      dateIst: todayIst,
      startTimeIst: '11:00',
      endTimeIst: '11:30',
      status: 'IN_PROGRESS',
      checkedInAt: new Date().toISOString(),
      startedAt: new Date().toISOString(),
      completedAt: null,
      cancelledAt: null,
      cancellationReason: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      patient: {
        id: 'p-303',
        fullName: 'Neha Kulkarni',
        phone: '+91 98111 22233',
      },
    };

    let savedNotesText = '';
    let aiAttempt = 0;
    let currentAiSummary: Record<string, unknown> | null = null;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/v1/auth/me')) {
          return jsonResponse({ user: doctor });
        }
        if (url.endsWith(`/api/v1/appointments/${apptId}`)) {
          return jsonResponse({ appointment });
        }
        if (url.endsWith(`/api/v1/doctor/appointments/${apptId}/consultation`)) {
          return jsonResponse({
            appointmentId: apptId,
            appointmentStatus: 'IN_PROGRESS',
            consultationNote: savedNotesText
              ? {
                  id: 'note-1',
                  appointmentId: apptId,
                  doctorId: doctor.doctorProfile!.id,
                  patientId: 'p-303',
                  rawNotes: savedNotesText,
                  createdAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                }
              : null,
            aiSummary: currentAiSummary,
          });
        }
        if (
          url.endsWith(`/api/v1/doctor/appointments/${apptId}/notes`) &&
          init?.method === 'PUT'
        ) {
          const body = JSON.parse(String(init.body)) as { rawNotes: string };
          savedNotesText = body.rawNotes;
          return jsonResponse(
            {
              appointmentId: apptId,
              appointmentStatus: 'IN_PROGRESS',
              consultationNote: {
                id: 'note-1',
                appointmentId: apptId,
                doctorId: doctor.doctorProfile!.id,
                patientId: 'p-303',
                rawNotes: savedNotesText,
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              },
              aiSummary: currentAiSummary,
            },
            201,
          );
        }
        if (
          url.endsWith(`/api/v1/doctor/appointments/${apptId}/ai-summary/generate`) &&
          init?.method === 'POST'
        ) {
          aiAttempt += 1;
          if (aiAttempt === 1) {
            currentAiSummary = {
              id: 'ai-1',
              consultationNoteId: 'note-1',
              generatedSummary: null,
              editedSummary: null,
              reviewStatus: 'FAILED',
              providerName: 'mock',
              modelIdentifier: null,
              requestedByDoctorId: doctor.doctorProfile!.id,
              reviewedByDoctorId: null,
              reviewedAt: null,
              failureReason: 'AI provider timed out. Original notes remain saved.',
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            };
            return errorResponse(
              503,
              'AI_PROVIDER_UNAVAILABLE',
              'AI provider timed out. Original notes remain saved.',
            );
          }
          currentAiSummary = {
            id: 'ai-1',
            consultationNoteId: 'note-1',
            generatedSummary: '## Chief Complaint\nSeasonal headache reported.',
            editedSummary: null,
            reviewStatus: 'PENDING_REVIEW',
            providerName: 'mock',
            modelIdentifier: 'mock-summarizer-v1',
            requestedByDoctorId: doctor.doctorProfile!.id,
            reviewedByDoctorId: null,
            reviewedAt: null,
            failureReason: null,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          };
          return jsonResponse({
            appointmentId: apptId,
            appointmentStatus: 'IN_PROGRESS',
            consultationNote: {
              id: 'note-1',
              appointmentId: apptId,
              doctorId: doctor.doctorProfile!.id,
              patientId: 'p-303',
              rawNotes: savedNotesText,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            },
            aiSummary: currentAiSummary,
          });
        }
        if (
          url.endsWith(`/api/v1/doctor/appointments/${apptId}/ai-summary/review`) &&
          init?.method === 'PUT'
        ) {
          const body = JSON.parse(String(init.body)) as { editedSummary: string };
          currentAiSummary = {
            ...(currentAiSummary as object),
            editedSummary: body.editedSummary,
            reviewStatus: 'REVIEWED',
            reviewedByDoctorId: doctor.doctorProfile!.id,
            reviewedAt: new Date().toISOString(),
          };
          return jsonResponse({
            appointmentId: apptId,
            appointmentStatus: 'IN_PROGRESS',
            consultationNote: {
              id: 'note-1',
              appointmentId: apptId,
              doctorId: doctor.doctorProfile!.id,
              patientId: 'p-303',
              rawNotes: savedNotesText,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            },
            aiSummary: currentAiSummary,
          });
        }
        return jsonResponse({}, 404);
      }),
    );

    renderAppAt([`/doctor/appointments/${apptId}`]);

    const notesInput = await screen.findByLabelText(/doctor consultation notes/i);
    await user.type(notesInput, 'Patient describes mild headache for 2 days.');
    await user.click(screen.getByRole('button', { name: /save consultation notes/i }));

    expect(await screen.findByText(/consultation notes saved/i)).toBeInTheDocument();

    // First AI attempt fails (503) -> notes remain intact, retry button appears
    await user.click(screen.getByRole('button', { name: /generate ai summary/i }));
    expect(
      await screen.findByText(/previous ai generation failed/i),
    ).toBeInTheDocument();
    expect(notesInput).toHaveValue('Patient describes mild headache for 2 days.');

    // Retry succeeds -> Pending Review editor appears
    await user.click(screen.getByRole('button', { name: /retry ai summary/i }));
    const editor = await screen.findByLabelText(/review & edit summary before approval/i);
    expect(editor).toHaveValue('## Chief Complaint\nSeasonal headache reported.');

    await user.type(editor, '\nFollow up next week.');
    await user.click(
      screen.getByRole('button', { name: /approve & save reviewed summary/i }),
    );

    expect(
      await screen.findByText(/summary reviewed and approved/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/reviewed & approved/i)).toBeInTheDocument();
  });

  it('displays disabled-in-staging notice and blocks AI summary triggers when api metadata reports aiEnabled=false', async () => {
    const doctor = makeDoctorUser();
    const todayIst = getTodayIstDateString();
    const apptId = '44444444-4444-4444-8444-444444444444';
    const generateCalls: string[] = [];

    const appointment: AppointmentDto = {
      id: apptId,
      patientId: 'p-404',
      doctorId: doctor.doctorProfile!.id,
      slotStartAt: `${todayIst}T12:00:00+05:30`,
      slotEndAt: `${todayIst}T12:30:00+05:30`,
      dateIst: todayIst,
      startTimeIst: '12:00',
      endTimeIst: '12:30',
      status: 'COMPLETED',
      checkedInAt: new Date().toISOString(),
      startedAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
      cancelledAt: null,
      cancellationReason: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      patient: {
        id: 'p-404',
        fullName: 'Rohan Joshi',
        phone: null,
      },
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/v1/auth/me')) {
          return jsonResponse({ user: doctor });
        }
        if (url.endsWith('/api/v1')) {
          return jsonResponse({
            service: 'clinicflow-api',
            version: 'v1',
            status: 'ok',
            clinicTimezone: 'Asia/Kolkata',
            appointmentDurationMinutes: 30,
            aiEnabled: false,
          });
        }
        if (url.endsWith(`/api/v1/appointments/${apptId}`)) {
          return jsonResponse({ appointment });
        }
        if (url.endsWith(`/api/v1/doctor/appointments/${apptId}/consultation`)) {
          return jsonResponse({
            appointmentId: apptId,
            appointmentStatus: 'COMPLETED',
            consultationNote: {
              id: 'note-2',
              appointmentId: apptId,
              doctorId: doctor.doctorProfile!.id,
              patientId: 'p-404',
              rawNotes: 'Routine follow-up observations recorded.',
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            },
            aiSummary: null,
          });
        }
        if (url.endsWith(`/api/v1/doctor/appointments/${apptId}/ai-summary/generate`)) {
          generateCalls.push(url);
          return errorResponse(503, 'AI_PROVIDER_UNAVAILABLE', 'Disabled');
        }
        return jsonResponse({}, 404);
      }),
    );

    renderAppAt([`/doctor/appointments/${apptId}`]);

    expect(
      await screen.findByText(/ai summary generation is disabled in staging/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/^disabled in staging$/i)).toBeInTheDocument();
    const disabledBtn = screen.getByRole('button', { name: /ai generation disabled/i });
    expect(disabledBtn).toBeDisabled();
    expect(generateCalls).toHaveLength(0);
  });

  it('prevents clearing daily queue date into an All-dates state and validates empty blocked-slot date cleanly', async () => {
    const user = userEvent.setup();
    const doctor = makeDoctorUser();
    const todayIst = getTodayIstDateString();

    const emptySchedule: DoctorScheduleDto = {
      doctorId: doctor.doctorProfile!.id,
      weeklySchedules: [],
      exceptions: [],
      doctorHolidays: [],
      clinicHolidays: [],
      blockedSlots: [],
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/v1/auth/me')) {
          return jsonResponse({ user: doctor });
        }
        if (url.includes('/api/v1/doctor/appointments?')) {
          return jsonResponse({
            appointments: [],
            pagination: { page: 1, pageSize: 50, total: 0, totalPages: 1 },
          });
        }
        if (url.endsWith('/api/v1/doctor/schedule')) {
          return jsonResponse(emptySchedule);
        }
        return jsonResponse({}, 404);
      }),
    );

    renderAppAt(['/doctor/queue']);

    const dateInput = await screen.findByLabelText(/queue date/i);
    expect(dateInput).toHaveValue(todayIst);
    await user.clear(dateInput);
    expect(dateInput).toHaveValue(todayIst);
    expect(screen.queryByText(/all dates/i)).not.toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: /my schedule/i }));
    await user.click(await screen.findByRole('link', { name: /holidays & blocks/i }));

    const blockDateInput = await screen.findByLabelText(/^date \(ist\)$/i);
    await user.clear(blockDateInput);
    await user.click(screen.getByRole('button', { name: /add blocked period/i }));

    expect(
      await screen.findByText(/please select a valid date for the blocked period/i),
    ).toBeInTheDocument();
  });
});
