import * as React from 'react';
import {
  ALLOWED_FORWARD_TRANSITIONS,
  type AppointmentDto,
  type AppointmentStatus,
  type DoctorTransitionTargetStatus,
} from '@clinicflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Play, Search, UserCheck, Users } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Avatar } from '../../components/clinic/Avatar';
import { ConfirmDialog } from '../../components/clinic/ConfirmDialog';
import { StatusBadge } from '../../components/clinic/StatusBadge';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { EmptyState, Skeleton } from '../../components/ui/Feedback';
import { Input, Label, Select } from '../../components/ui/Input';
import { ApiClientError } from '../../lib/apiClient';
import { formatIstDate, formatIstTime12h, getTodayIstDateString } from '../../lib/timezone';
import {
  canDoctorCancelAppointment,
  cancelDoctorAppointment,
  doctorKeys,
  getForwardActionLabel,
  listDoctorQueue,
  updateDoctorAppointmentStatus,
} from './doctorApi';

export function DailyQueuePage(): React.ReactElement {
  const queryClient = useQueryClient();
  const todayIst = React.useMemo(() => getTodayIstDateString(), []);
  const [dateIst, setDateIst] = React.useState<string>(todayIst);
  const [statusFilter, setStatusFilter] = React.useState<AppointmentStatus | ''>('');
  const [searchTerm, setSearchTerm] = React.useState('');
  const [page, setPage] = React.useState(1);
  const [cancelTarget, setCancelTarget] = React.useState<AppointmentDto | null>(null);
  const [cancelReason, setCancelReason] = React.useState('');
  const [feedback, setFeedback] = React.useState<{
    tone: 'success' | 'error';
    message: string;
  } | null>(null);

  const queryParams = {
    date: dateIst || undefined,
    ...(statusFilter ? { status: statusFilter } : {}),
    page,
    pageSize: 50,
  };

  const queueQuery = useQuery({
    queryKey: doctorKeys.queue(queryParams),
    queryFn: ({ signal }) => listDoctorQueue(queryParams, signal),
  });

  const transitionMutation = useMutation({
    mutationFn: ({
      appointmentId,
      targetStatus,
    }: {
      appointmentId: string;
      targetStatus: DoctorTransitionTargetStatus;
    }) => updateDoctorAppointmentStatus(appointmentId, targetStatus),
    onSuccess: (updated) => {
      setFeedback({
        tone: 'success',
        message: `${updated.patient?.fullName ?? 'Patient'} marked ${updated.status.replace('_', ' ').toLowerCase()}.`,
      });
      void queryClient.invalidateQueries({ queryKey: doctorKeys.queueAll });
      void queryClient.invalidateQueries({ queryKey: doctorKeys.appointment(updated.id) });
    },
    onError: (err) => {
      setFeedback({
        tone: 'error',
        message:
          err instanceof ApiClientError
            ? err.message
            : 'Unable to update appointment status.',
      });
    },
  });

  const cancelMutation = useMutation({
    mutationFn: ({ appointmentId, reason }: { appointmentId: string; reason: string }) =>
      cancelDoctorAppointment(appointmentId, reason),
    onSuccess: (updated) => {
      setCancelTarget(null);
      setCancelReason('');
      setFeedback({
        tone: 'success',
        message: `Appointment for ${updated.patient?.fullName ?? 'patient'} has been cancelled.`,
      });
      void queryClient.invalidateQueries({ queryKey: doctorKeys.queueAll });
      void queryClient.invalidateQueries({ queryKey: doctorKeys.appointment(updated.id) });
    },
    onError: (err) => {
      setCancelTarget(null);
      setFeedback({
        tone: 'error',
        message:
          err instanceof ApiClientError
            ? err.message
            : 'Unable to cancel this appointment.',
      });
    },
  });

  const allAppointments = queueQuery.data?.appointments ?? [];
  const pagination = queueQuery.data?.pagination;
  const normalizedSearch = searchTerm.trim().toLowerCase();

  const filteredAppointments = React.useMemo(() => {
    if (!normalizedSearch) {
      return allAppointments;
    }
    return allAppointments.filter((appt) => {
      const hay = `${appt.patient?.fullName ?? ''} ${appt.patient?.phone ?? ''}`.toLowerCase();
      return hay.includes(normalizedSearch);
    });
  }, [allAppointments, normalizedSearch]);

  const renderForwardIcon = (target: DoctorTransitionTargetStatus): React.ReactElement => {
    switch (target) {
      case 'CHECKED_IN':
        return <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />;
      case 'IN_PROGRESS':
        return <Play className="w-3.5 h-3.5" aria-hidden="true" />;
      case 'COMPLETED':
        return <Check className="w-3.5 h-3.5" aria-hidden="true" />;
    }
  };

  return (
    <main className="flex-1 max-w-[1200px] w-full mx-auto px-4 lg:px-8 py-8 flex flex-col gap-6">
      <section className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="font-headline text-headline-lg text-on-surface">
            Daily Patient Queue
          </h1>
          <span className="px-3 py-1 rounded-full bg-surface-container-low border border-outline-variant text-on-surface font-mono text-mono-sm tabular-nums">
            {allAppointments.length} {allAppointments.length === 1 ? 'visit' : 'visits'} •{' '}
            {formatIstDate(dateIst)}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-2">
              <span className="sr-only">Queue date (IST)</span>
              <Input
                type="date"
                required
                aria-label="Queue date"
                value={dateIst}
                onChange={(event) => {
                  const nextDate = event.target.value || todayIst;
                  setDateIst(nextDate);
                  setPage(1);
                }}
                className="w-auto font-mono text-mono-sm rounded-full py-2"
              />
            </label>
            {dateIst !== todayIst ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setDateIst(todayIst);
                  setPage(1);
                }}
              >
                Today
              </Button>
            ) : null}
          </div>

          <Select
            aria-label="Filter queue status"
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

          <label className="w-full sm:w-64">
            <span className="sr-only">Search patient in queue</span>
            <div className="relative flex items-center">
              <span
                aria-hidden="true"
                className="absolute left-4 text-outline pointer-events-none"
              >
                <Search className="w-4 h-4" />
              </span>
              <Input
                type="search"
                value={searchTerm}
                onChange={(event) => setSearchTerm(event.target.value)}
                placeholder="Search patient or phone..."
                className="rounded-full pl-10 pr-4 py-2"
              />
            </div>
          </label>
        </div>
      </section>

      {feedback ? <Alert tone={feedback.tone}>{feedback.message}</Alert> : null}

      {queueQuery.isLoading ? (
        <Card className="p-6 flex flex-col gap-3">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </Card>
      ) : queueQuery.isError ? (
        <Alert tone="error" title="Unable to load patient queue">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>
              {queueQuery.error instanceof ApiClientError
                ? queueQuery.error.message
                : 'Please try again.'}
            </span>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                void queueQuery.refetch();
              }}
            >
              Retry
            </Button>
          </div>
        </Alert>
      ) : filteredAppointments.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No matching appointments in queue"
          description={
            searchTerm
              ? 'Try clearing your patient search filter.'
              : `No appointments scheduled for ${dateIst ? formatIstDate(dateIst) : 'the selected filters'}.`
          }
          action={
            searchTerm ? (
              <Button variant="outline" onClick={() => setSearchTerm('')}>
                Clear search
              </Button>
            ) : undefined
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
                    Time (IST)
                  </th>
                  <th
                    scope="col"
                    className="px-5 py-3.5 font-label text-label-md text-on-surface-variant"
                  >
                    Patient
                  </th>
                  <th
                    scope="col"
                    className="px-5 py-3.5 font-label text-label-md text-on-surface-variant"
                  >
                    Contact
                  </th>
                  <th
                    scope="col"
                    className="px-5 py-3.5 font-label text-label-md text-on-surface-variant"
                  >
                    Status
                  </th>
                  <th
                    scope="col"
                    className="px-5 py-3.5 font-label text-label-md text-on-surface-variant text-right"
                  >
                    Action
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant">
                {filteredAppointments.map((appt) => {
                  const nextStatus = ALLOWED_FORWARD_TRANSITIONS[appt.status];
                  const cancellable = canDoctorCancelAppointment(appt.status);
                  const patientName = appt.patient?.fullName ?? 'Patient';
                  return (
                    <tr
                      key={appt.id}
                      className="hover:bg-surface-container-low/50 transition-colors duration-120"
                    >
                      <td className="px-5 py-4 font-mono text-mono-md text-on-surface tabular-nums whitespace-nowrap">
                        {formatIstTime12h(appt.startTimeIst)}
                      </td>
                      <td className="px-5 py-4">
                        <Link
                          to={`/doctor/appointments/${appt.id}`}
                          className="inline-flex items-center gap-3 font-label text-label-lg text-on-surface hover:underline"
                        >
                          <Avatar name={patientName} size="md" />
                          <span>{patientName}</span>
                        </Link>
                      </td>
                      <td className="px-5 py-4 font-mono text-mono-sm text-on-surface-variant tabular-nums whitespace-nowrap">
                        {appt.patient?.phone ?? 'Not provided'}
                      </td>
                      <td className="px-5 py-4">
                        <StatusBadge status={appt.status} />
                      </td>
                      <td className="px-5 py-4">
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          {nextStatus ? (
                            <Button
                              type="button"
                              size="sm"
                              variant={
                                nextStatus === 'COMPLETED'
                                  ? 'success'
                                  : nextStatus === 'IN_PROGRESS'
                                    ? 'primary'
                                    : 'outline'
                              }
                              disabled={
                                transitionMutation.isPending || cancelMutation.isPending
                              }
                              onClick={() =>
                                transitionMutation.mutate({
                                  appointmentId: appt.id,
                                  targetStatus: nextStatus,
                                })
                              }
                            >
                              {renderForwardIcon(nextStatus)}
                              <span>{getForwardActionLabel(nextStatus)}</span>
                            </Button>
                          ) : null}

                          {cancellable ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={
                                transitionMutation.isPending || cancelMutation.isPending
                              }
                              onClick={() => {
                                setCancelReason('');
                                setCancelTarget(appt);
                              }}
                              className="text-error hover:bg-error-container/50"
                            >
                              Cancel
                            </Button>
                          ) : null}

                          <Button asChild size="sm" variant="ghost">
                            <Link to={`/doctor/appointments/${appt.id}`}>Details</Link>
                          </Button>
                        </div>
                      </td>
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
        title="Cancel patient appointment?"
        description={
          cancelTarget
            ? `Cancel ${cancelTarget.patient?.fullName ?? 'patient'}'s appointment on ${formatIstDate(cancelTarget.dateIst)} at ${formatIstTime12h(cancelTarget.startTimeIst)} IST?`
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
          <Label htmlFor="doctor-cancel-reason">Cancellation reason (optional)</Label>
          <Input
            id="doctor-cancel-reason"
            type="text"
            maxLength={255}
            value={cancelReason}
            onChange={(event) => setCancelReason(event.target.value)}
            placeholder="e.g. Rescheduled at clinic request"
          />
        </div>
      </ConfirmDialog>
    </main>
  );
}
