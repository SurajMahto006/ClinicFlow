import * as React from 'react';
import type { AppointmentDto, AppointmentStatus } from '@clinicflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarDays, CalendarPlus } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { ConfirmDialog } from '../../components/clinic/ConfirmDialog';
import { StatusBadge } from '../../components/clinic/StatusBadge';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { EmptyState, Skeleton } from '../../components/ui/Feedback';
import { Input, Label, Select } from '../../components/ui/Input';
import { ApiClientError } from '../../lib/apiClient';
import { cn } from '../../lib/cn';
import { formatIstDate, formatIstTime12h } from '../../lib/timezone';
import {
  cancelAppointmentRequest,
  canPatientCancelAppointment,
  listPatientAppointments,
  patientKeys,
} from './patientApi';

export function MyAppointmentsPage(): React.ReactElement {
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialScope = searchParams.get('scope') === 'history' ? 'history' : 'upcoming';
  const [scope, setScope] = React.useState<'upcoming' | 'history'>(initialScope);
  const [statusFilter, setStatusFilter] = React.useState<AppointmentStatus | ''>('');
  const [page, setPage] = React.useState(1);
  const [cancelTarget, setCancelTarget] = React.useState<AppointmentDto | null>(null);
  const [cancelReason, setCancelReason] = React.useState('');
  const [feedbackBanner, setFeedbackBanner] = React.useState<{
    tone: 'success' | 'error';
    message: string;
  } | null>(null);

  const queryParams = {
    scope,
    ...(statusFilter ? { status: statusFilter } : {}),
    page,
    pageSize: 10,
  };

  const appointmentsQuery = useQuery({
    queryKey: patientKeys.appointments(queryParams),
    queryFn: ({ signal }) => listPatientAppointments(queryParams, signal),
  });

  const cancelMutation = useMutation({
    mutationFn: ({ appointmentId, reason }: { appointmentId: string; reason: string }) =>
      cancelAppointmentRequest(appointmentId, reason),
    onSuccess: (updated) => {
      setCancelTarget(null);
      setCancelReason('');
      setFeedbackBanner({
        tone: 'success',
        message: `Appointment with ${updated.doctor?.fullName ?? 'your doctor'} on ${formatIstDate(updated.dateIst)} at ${formatIstTime12h(updated.startTimeIst)} IST has been cancelled.`,
      });
      void queryClient.invalidateQueries({ queryKey: patientKeys.appointmentsAll });
      void queryClient.invalidateQueries({ queryKey: patientKeys.slotsAll });
    },
    onError: (err) => {
      setCancelTarget(null);
      setFeedbackBanner({
        tone: 'error',
        message:
          err instanceof ApiClientError
            ? err.message
            : 'Unable to cancel this appointment right now.',
      });
    },
  });

  const appointments = appointmentsQuery.data?.appointments ?? [];
  const pagination = appointmentsQuery.data?.pagination;

  const handleScopeChange = (nextScope: 'upcoming' | 'history'): void => {
    setScope(nextScope);
    setStatusFilter('');
    setPage(1);
    if (nextScope === 'history') {
      setSearchParams({ scope: 'history' }, { replace: true });
    } else if (searchParams.has('scope')) {
      setSearchParams({}, { replace: true });
    }
  };

  return (
    <main className="flex-1 max-w-[1200px] w-full mx-auto px-4 lg:px-8 py-8 flex flex-col gap-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="font-headline text-headline-lg text-on-surface">
            My Appointments
          </h1>
          <p className="text-body-md text-on-surface-variant">
            All times are displayed in Asia/Kolkata (IST). Upcoming booked visits can be cancelled prior to start time.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div
            role="tablist"
            aria-label="Appointment filter"
            className="inline-flex p-1 rounded-full bg-surface-container-low border border-outline-variant"
          >
            <button
              type="button"
              role="tab"
              aria-selected={scope === 'upcoming'}
              onClick={() => handleScopeChange('upcoming')}
              className={cn(
                'px-4 py-1.5 rounded-full font-label text-label-md transition-colors duration-120 cursor-pointer',
                scope === 'upcoming'
                  ? 'bg-primary text-on-primary'
                  : 'text-on-surface-variant hover:text-on-surface',
              )}
            >
              Upcoming
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={scope === 'history'}
              onClick={() => handleScopeChange('history')}
              className={cn(
                'px-4 py-1.5 rounded-full font-label text-label-md transition-colors duration-120 cursor-pointer',
                scope === 'history'
                  ? 'bg-primary text-on-primary'
                  : 'text-on-surface-variant hover:text-on-surface',
              )}
            >
              Past
            </button>
          </div>

          <Select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(event) => {
              setStatusFilter(event.target.value as AppointmentStatus | '');
              setPage(1);
            }}
            className="w-auto min-w-[150px] rounded-full py-2"
          >
            <option value="">All statuses</option>
            <option value="BOOKED">Booked</option>
            <option value="CHECKED_IN">Checked In</option>
            <option value="IN_PROGRESS">In Progress</option>
            <option value="COMPLETED">Completed</option>
            <option value="CANCELLED">Cancelled</option>
          </Select>

          <Button asChild size="md" className="w-full sm:w-auto">
            <Link to="/patient/doctors">
              <CalendarPlus className="w-4 h-4" aria-hidden="true" />
              <span>Book appointment</span>
            </Link>
          </Button>
        </div>
      </div>

      {feedbackBanner ? (
        <Alert tone={feedbackBanner.tone}>{feedbackBanner.message}</Alert>
      ) : null}

      {appointmentsQuery.isLoading ? (
        <Card className="p-6 flex flex-col gap-3">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </Card>
      ) : appointmentsQuery.isError ? (
        <Alert tone="error" title="Unable to load appointments">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>
              {appointmentsQuery.error instanceof ApiClientError
                ? appointmentsQuery.error.message
                : 'Please try again.'}
            </span>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                void appointmentsQuery.refetch();
              }}
            >
              Retry
            </Button>
          </div>
        </Alert>
      ) : appointments.length === 0 ? (
        <EmptyState
          icon={CalendarDays}
          title={
            scope === 'upcoming'
              ? 'No upcoming appointments'
              : 'No past appointments found'
          }
          description={
            scope === 'upcoming'
              ? 'Find a clinic doctor and book your next 30-minute consultation.'
              : 'Completed and cancelled consultations appear here.'
          }
          action={
            <Button asChild>
              <Link to="/patient/doctors">Find Doctors</Link>
            </Button>
          }
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-surface-container-low border-b border-outline-variant">
                <tr>
                  <th
                    scope="col"
                    className="px-5 py-3.5 font-label text-label-md text-on-surface-variant"
                  >
                    Date
                  </th>
                  <th
                    scope="col"
                    className="px-5 py-3.5 font-label text-label-md text-on-surface-variant"
                  >
                    Time (IST)
                  </th>
                  <th
                    scope="col"
                    className="px-5 py-3.5 font-label text-label-md text-on-surface-variant"
                  >
                    Doctor
                  </th>
                  <th
                    scope="col"
                    className="px-5 py-3.5 font-label text-label-md text-on-surface-variant"
                  >
                    Status
                  </th>
                  {scope === 'upcoming' ? (
                    <th
                      scope="col"
                      className="px-5 py-3.5 font-label text-label-md text-on-surface-variant text-right"
                    >
                      Action
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant">
                {appointments.map((appt) => {
                  const cancellable = canPatientCancelAppointment(appt);
                  return (
                    <tr key={appt.id}>
                      <td className="px-5 py-4 font-mono text-mono-md text-on-surface tabular-nums whitespace-nowrap">
                        {formatIstDate(appt.dateIst)}
                      </td>
                      <td className="px-5 py-4 font-mono text-mono-md text-on-surface tabular-nums whitespace-nowrap">
                        {formatIstTime12h(appt.startTimeIst)} –{' '}
                        {formatIstTime12h(appt.endTimeIst)}
                      </td>
                      <td className="px-5 py-4">
                        <div className="flex flex-col">
                          <span className="text-body-md font-label text-on-surface">
                            {appt.doctor?.fullName ?? 'Clinic Physician'}
                          </span>
                          {appt.doctor?.specialization ? (
                            <span className="text-body-sm text-on-surface-variant">
                              {appt.doctor.specialization}
                            </span>
                          ) : null}
                        </div>
                      </td>
                      <td className="px-5 py-4">
                        <StatusBadge status={appt.status} />
                      </td>
                      {scope === 'upcoming' ? (
                        <td className="px-5 py-4 text-right">
                          {cancellable ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                setCancelReason('');
                                setCancelTarget(appt);
                              }}
                              className="text-error hover:bg-error-container/50"
                            >
                              Cancel
                            </Button>
                          ) : (
                            <span className="text-body-sm text-outline">
                              Not cancellable
                            </span>
                          )}
                        </td>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {pagination && pagination.totalPages > 1 ? (
            <div className="px-5 py-3.5 bg-surface-container-low border-t border-outline-variant flex items-center justify-between gap-4">
              <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                Page {pagination.page} of {pagination.totalPages} ({pagination.total} total)
              </span>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={pagination.page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={pagination.page >= pagination.totalPages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                </Button>
              </div>
            </div>
          ) : null}
        </Card>
      )}

      <ConfirmDialog
        open={Boolean(cancelTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setCancelTarget(null);
            setCancelReason('');
          }
        }}
        title="Cancel appointment?"
        description={
          cancelTarget
            ? `Your appointment with ${cancelTarget.doctor?.fullName ?? 'your doctor'} on ${formatIstDate(cancelTarget.dateIst)} at ${formatIstTime12h(cancelTarget.startTimeIst)} IST will be cancelled and the slot will be released.`
            : ''
        }
        confirmLabel="Confirm cancellation"
        cancelLabel="Keep appointment"
        confirmVariant="danger"
        isPending={cancelMutation.isPending}
        onConfirm={() => {
          if (cancelTarget) {
            cancelMutation.mutate({
              appointmentId: cancelTarget.id,
              reason: cancelReason,
            });
          }
        }}
      >
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="cancel-reason-input">Cancellation reason (optional)</Label>
          <Input
            id="cancel-reason-input"
            type="text"
            maxLength={255}
            value={cancelReason}
            onChange={(event) => setCancelReason(event.target.value)}
            placeholder="e.g. Unable to attend at this time"
          />
        </div>
      </ConfirmDialog>
    </main>
  );
}
