import * as React from 'react';
import {
  ALLOWED_FORWARD_TRANSITIONS,
  type AppointmentDto,
  type DoctorTransitionTargetStatus,
} from '@clinicflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowUpRight,
  CalendarCheck,
  CheckCircle2,
  Clock,
  Phone,
  Play,
  Stethoscope,
  UserCheck,
  Users,
  XCircle,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { Avatar } from '../../components/clinic/Avatar';
import { ConfirmDialog } from '../../components/clinic/ConfirmDialog';
import { StatusBadge } from '../../components/clinic/StatusBadge';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { EmptyState, Skeleton } from '../../components/ui/Feedback';
import { ApiClientError } from '../../lib/apiClient';
import { cn } from '../../lib/cn';
import {
  addDaysToIstDate,
  formatInstantInIst,
  formatIstDate,
  formatIstTime12h,
  getTodayIstDateString,
} from '../../lib/timezone';
import {
  canDoctorCancelAppointment,
  cancelDoctorAppointment,
  doctorKeys,
  getDoctorSchedule,
  listDoctorQueue,
  updateDoctorAppointmentStatus,
} from './doctorApi';

export function DoctorDashboardPage(): React.ReactElement {
  const queryClient = useQueryClient();
  const todayIst = React.useMemo(() => getTodayIstDateString(), []);
  const tomorrowIst = React.useMemo(() => addDaysToIstDate(todayIst, 1), [todayIst]);

  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [cancelOpen, setCancelOpen] = React.useState(false);
  const [actionFeedback, setActionFeedback] = React.useState<{
    tone: 'error' | 'success';
    message: string;
  } | null>(null);

  const todayQueueQuery = useQuery({
    queryKey: doctorKeys.queue({ date: todayIst, page: 1, pageSize: 50 }),
    queryFn: ({ signal }) =>
      listDoctorQueue({ date: todayIst, page: 1, pageSize: 50 }, signal),
  });

  const tomorrowQueueQuery = useQuery({
    queryKey: doctorKeys.queue({ date: tomorrowIst, page: 1, pageSize: 10 }),
    queryFn: ({ signal }) =>
      listDoctorQueue({ date: tomorrowIst, page: 1, pageSize: 10 }, signal),
  });

  const scheduleQuery = useQuery({
    queryKey: doctorKeys.schedule,
    queryFn: ({ signal }) => getDoctorSchedule(signal),
  });

  const appointments = todayQueueQuery.data?.appointments ?? [];

  React.useEffect(() => {
    if (appointments.length === 0) {
      setSelectedId(null);
      return;
    }
    const stillExists = appointments.some((appt) => appt.id === selectedId);
    if (!stillExists) {
      const priorityAppt =
        appointments.find(
          (a) =>
            a.status === 'IN_PROGRESS' ||
            a.status === 'CHECKED_IN' ||
            a.status === 'BOOKED',
        ) ?? appointments[0];
      setSelectedId(priorityAppt?.id ?? null);
    }
  }, [appointments, selectedId]);

  const selectedAppointment: AppointmentDto | null = React.useMemo(
    () => appointments.find((a) => a.id === selectedId) ?? null,
    [appointments, selectedId],
  );

  const transitionMutation = useMutation({
    mutationFn: ({
      appointmentId,
      targetStatus,
    }: {
      appointmentId: string;
      targetStatus: DoctorTransitionTargetStatus;
    }) => updateDoctorAppointmentStatus(appointmentId, targetStatus),
    onSuccess: (updated) => {
      setActionFeedback({
        tone: 'success',
        message: `${updated.patient?.fullName ?? 'Patient'} updated to ${updated.status.replace('_', ' ').toLowerCase()}.`,
      });
      void queryClient.invalidateQueries({ queryKey: doctorKeys.queueAll });
      void queryClient.invalidateQueries({ queryKey: doctorKeys.appointment(updated.id) });
    },
    onError: (err) => {
      setActionFeedback({
        tone: 'error',
        message:
          err instanceof ApiClientError
            ? err.message
            : 'Unable to update appointment status right now.',
      });
    },
  });

  const cancelMutation = useMutation({
    mutationFn: (appointmentId: string) => cancelDoctorAppointment(appointmentId),
    onSuccess: (updated) => {
      setCancelOpen(false);
      setActionFeedback({
        tone: 'success',
        message: `Appointment for ${updated.patient?.fullName ?? 'patient'} has been cancelled.`,
      });
      void queryClient.invalidateQueries({ queryKey: doctorKeys.queueAll });
      void queryClient.invalidateQueries({ queryKey: doctorKeys.appointment(updated.id) });
    },
    onError: (err) => {
      setCancelOpen(false);
      setActionFeedback({
        tone: 'error',
        message:
          err instanceof ApiClientError
            ? err.message
            : 'Unable to cancel this appointment.',
      });
    },
  });

  const forwardTarget = selectedAppointment
    ? ALLOWED_FORWARD_TRANSITIONS[selectedAppointment.status]
    : null;
  const activeDayCount = (scheduleQuery.data?.weeklySchedules ?? []).filter(
    (w) => w.isActive,
  ).length;
  const tomorrowCount = tomorrowQueueQuery.data?.pagination.total ?? 0;

  return (
    <main className="flex-1 max-w-[1380px] w-full mx-auto px-4 lg:px-8 py-6 grid grid-cols-1 lg:grid-cols-[320px_minmax(0,1fr)_320px] gap-6 items-start">
      {/* LEFT COLUMN: Today's Patient Queue (Stitch Layout) */}
      <Card tone="cream" className="p-5 flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="font-headline text-headline-sm text-on-surface">
              Today&apos;s Queue
            </h1>
            <p className="text-body-sm text-on-surface-variant tabular-nums">
              {appointments.length} {appointments.length === 1 ? 'patient' : 'patients'} today • IST
            </p>
          </div>
          <Link
            to="/doctor/queue"
            aria-label="Open full patient queue"
            className="w-8 h-8 rounded-full bg-surface border border-outline-variant flex items-center justify-center text-on-surface hover:bg-surface-container"
          >
            <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
          </Link>
        </div>

        {todayQueueQuery.isLoading ? (
          <div className="flex flex-col gap-2">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
          </div>
        ) : todayQueueQuery.isError ? (
          <Alert tone="error">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>Unable to load today&apos;s queue.</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  void todayQueueQuery.refetch();
                }}
              >
                Retry
              </Button>
            </div>
          </Alert>
        ) : appointments.length === 0 ? (
          <p className="text-body-sm text-on-surface-variant py-3">
            No appointments scheduled for today ({formatIstDate(todayIst)}).
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {appointments.map((appt) => {
              const patientName = appt.patient?.fullName ?? 'Patient';
              const isSelected = appt.id === selectedAppointment?.id;
              return (
                <button
                  key={appt.id}
                  type="button"
                  onClick={() => {
                    setActionFeedback(null);
                    setSelectedId(appt.id);
                  }}
                  className={cn(
                    'w-full text-left p-3 rounded-[12px] border flex items-center justify-between gap-3 transition-colors duration-120 cursor-pointer',
                    isSelected
                      ? 'bg-surface border-outline-variant shadow-sm'
                      : 'border-transparent hover:bg-surface/70',
                  )}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar name={patientName} size="md" />
                    <div className="min-w-0">
                      <p className="font-title text-title-md text-on-surface truncate">
                        {patientName}
                      </p>
                      <p className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                        {formatIstTime12h(appt.startTimeIst)}
                      </p>
                    </div>
                  </div>
                  <StatusBadge status={appt.status} size="sm" />
                </button>
              );
            })}
          </div>
        )}

        <div className="pt-3 border-t border-outline-variant flex items-center justify-between">
          <span className="text-body-sm text-on-surface-variant tabular-nums">
            Upcoming tomorrow: {tomorrowCount}
          </span>
          <Link
            to="/doctor/queue"
            className="font-label text-label-md text-on-surface hover:underline"
          >
            Manage queue →
          </Link>
        </div>
      </Card>

      {/* CENTER COLUMN: Selected Appointment Workspace + Daily Schedule Timeline */}
      <section aria-label="Active Appointment Workspace" className="flex flex-col gap-6">
        {actionFeedback ? (
          <Alert tone={actionFeedback.tone}>{actionFeedback.message}</Alert>
        ) : null}

        {todayQueueQuery.isLoading ? (
          <Card className="p-6 flex flex-col gap-4">
            <Skeleton className="h-14 w-64" />
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-10 w-80" />
          </Card>
        ) : selectedAppointment ? (
          <Card as="article" className="p-6 flex flex-col gap-6">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-4">
                <Avatar
                  name={selectedAppointment.patient?.fullName ?? 'Patient'}
                  size="lg"
                  tone="blue"
                />
                <div className="flex flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h2 className="font-headline text-headline-md text-on-surface">
                      {selectedAppointment.patient?.fullName ?? 'Patient'}
                    </h2>
                    <StatusBadge status={selectedAppointment.status} />
                  </div>
                  <p className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                    {formatIstDate(selectedAppointment.dateIst)} •{' '}
                    {formatIstTime12h(selectedAppointment.startTimeIst)} –{' '}
                    {formatIstTime12h(selectedAppointment.endTimeIst)} IST
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-4 rounded-[12px] bg-surface-container-low border border-outline-variant">
              <div className="flex items-center gap-2.5">
                <Phone className="w-4 h-4 text-outline shrink-0" aria-hidden="true" />
                <span className="font-mono text-mono-sm text-on-surface tabular-nums">
                  {selectedAppointment.patient?.phone ?? 'Phone not provided'}
                </span>
              </div>
              <div className="flex items-center gap-2.5">
                <Clock className="w-4 h-4 text-outline shrink-0" aria-hidden="true" />
                <span className="font-mono text-mono-sm text-on-surface-variant">
                  30-min consultation • IST
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-outline-variant">
              <Button
                type="button"
                variant={forwardTarget === 'CHECKED_IN' ? 'primary' : 'outline'}
                disabled={
                  transitionMutation.isPending ||
                  cancelMutation.isPending ||
                  forwardTarget !== 'CHECKED_IN'
                }
                onClick={() =>
                  transitionMutation.mutate({
                    appointmentId: selectedAppointment.id,
                    targetStatus: 'CHECKED_IN',
                  })
                }
              >
                <UserCheck className="w-4 h-4" aria-hidden="true" />
                <span>Check In</span>
              </Button>

              <Button
                type="button"
                variant={forwardTarget === 'IN_PROGRESS' ? 'primary' : 'outline'}
                disabled={
                  transitionMutation.isPending ||
                  cancelMutation.isPending ||
                  forwardTarget !== 'IN_PROGRESS'
                }
                onClick={() =>
                  transitionMutation.mutate({
                    appointmentId: selectedAppointment.id,
                    targetStatus: 'IN_PROGRESS',
                  })
                }
              >
                <Play className="w-4 h-4" aria-hidden="true" />
                <span>Start Consultation</span>
              </Button>

              <Button
                type="button"
                variant={forwardTarget === 'COMPLETED' ? 'success' : 'outline'}
                disabled={
                  transitionMutation.isPending ||
                  cancelMutation.isPending ||
                  forwardTarget !== 'COMPLETED'
                }
                onClick={() =>
                  transitionMutation.mutate({
                    appointmentId: selectedAppointment.id,
                    targetStatus: 'COMPLETED',
                  })
                }
              >
                <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                <span>Complete Appointment</span>
              </Button>

              {canDoctorCancelAppointment(selectedAppointment.status) ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={transitionMutation.isPending || cancelMutation.isPending}
                  onClick={() => setCancelOpen(true)}
                  className="text-error hover:bg-error-container/50 ml-auto"
                >
                  <XCircle className="w-4 h-4" aria-hidden="true" />
                  <span>Cancel</span>
                </Button>
              ) : null}

              {selectedAppointment.status === 'IN_PROGRESS' ||
              selectedAppointment.status === 'COMPLETED' ? (
                <Button asChild variant="subtle" className="ml-auto">
                  <Link to={`/doctor/appointments/${selectedAppointment.id}`}>
                    <span>Consultation notes &amp; AI summary</span>
                  </Link>
                </Button>
              ) : null}
            </div>
          </Card>
        ) : (
          <EmptyState
            icon={Users}
            title="Today's queue is empty"
            description="No patients are currently scheduled for today. Use Patient Queue to view other dates or adjust your schedule."
            action={
              <Button asChild variant="outline">
                <Link to="/doctor/queue">View Patient Queue</Link>
              </Button>
            }
          />
        )}

        <Card as="article" className="p-6 flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <h3 className="font-headline text-headline-sm text-on-surface">
              Daily Schedule Timeline
            </h3>
            <span className="font-mono text-mono-sm text-on-surface-variant">
              30-min slots
            </span>
          </div>

          {appointments.length === 0 ? (
            <p className="text-body-sm text-on-surface-variant">
              No appointments listed for {formatIstDate(todayIst)}.
            </p>
          ) : (
            <div className="divide-y divide-outline-variant">
              {appointments.map((appt) => (
                <div
                  key={appt.id}
                  className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-4"
                >
                  <button
                    type="button"
                    onClick={() => setSelectedId(appt.id)}
                    className="flex items-center gap-3 text-left hover:underline cursor-pointer"
                  >
                    <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums w-20">
                      {formatIstTime12h(appt.startTimeIst)}
                    </span>
                    <span className="text-body-md font-label text-on-surface">
                      {appt.patient?.fullName ?? 'Patient'}
                    </span>
                  </button>
                  <StatusBadge status={appt.status} size="sm" />
                </div>
              ))}
            </div>
          )}
        </Card>
      </section>

      {/* RIGHT COLUMN: Appointment Details & Schedule Summary */}
      <aside aria-label="Appointment Details" className="flex flex-col gap-6">
        <Card as="article" className="p-6 flex flex-col gap-5">
          <div className="flex items-center justify-between">
            <h3 className="font-headline text-headline-sm text-on-surface">
              Appointment Details
            </h3>
            {selectedAppointment ? (
              <Link
                to={`/doctor/appointments/${selectedAppointment.id}`}
                className="font-label text-label-md text-on-surface-variant hover:text-on-surface underline"
              >
                Full view
              </Link>
            ) : null}
          </div>

          {selectedAppointment ? (
            <>
              <dl className="divide-y divide-outline-variant border-y border-outline-variant text-body-sm">
                <div className="py-3 flex items-center justify-between gap-3">
                  <dt className="text-on-surface-variant">Reference</dt>
                  <dd className="font-mono text-mono-sm text-on-surface">
                    {selectedAppointment.id.slice(0, 8).toUpperCase()}
                  </dd>
                </div>
                <div className="py-3 flex items-center justify-between gap-3">
                  <dt className="text-on-surface-variant">Duration</dt>
                  <dd className="font-mono text-mono-sm text-on-surface">30 minutes</dd>
                </div>
                <div className="py-3 flex items-center justify-between gap-3">
                  <dt className="text-on-surface-variant">Timezone</dt>
                  <dd className="font-mono text-mono-sm text-on-surface">
                    Asia/Kolkata (IST)
                  </dd>
                </div>
              </dl>

              <div className="flex flex-col gap-3">
                <span className="font-label text-label-md text-on-surface-variant">
                  Lifecycle timeline
                </span>
                <ol className="flex flex-col gap-3">
                  <li className="flex items-start gap-3">
                    <span className="w-6 h-6 rounded-full bg-primary-soft text-on-primary-soft flex items-center justify-center shrink-0">
                      <CalendarCheck className="w-3.5 h-3.5" aria-hidden="true" />
                    </span>
                    <div className="flex flex-col">
                      <span className="font-label text-label-md text-on-surface">Booked</span>
                      <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                        {formatInstantInIst(selectedAppointment.createdAt)}
                      </span>
                    </div>
                  </li>

                  {selectedAppointment.checkedInAt ? (
                    <li className="flex items-start gap-3">
                      <span className="w-6 h-6 rounded-full bg-warning-container text-on-warning-container flex items-center justify-center shrink-0">
                        <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                      </span>
                      <div className="flex flex-col">
                        <span className="font-label text-label-md text-on-surface">
                          Checked In
                        </span>
                        <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                          {formatInstantInIst(selectedAppointment.checkedInAt)}
                        </span>
                      </div>
                    </li>
                  ) : null}

                  {selectedAppointment.startedAt ? (
                    <li className="flex items-start gap-3">
                      <span className="w-6 h-6 rounded-full bg-secondary-container text-on-secondary-container flex items-center justify-center shrink-0">
                        <Stethoscope className="w-3.5 h-3.5" aria-hidden="true" />
                      </span>
                      <div className="flex flex-col">
                        <span className="font-label text-label-md text-on-surface">
                          In Progress
                        </span>
                        <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                          {formatInstantInIst(selectedAppointment.startedAt)}
                        </span>
                      </div>
                    </li>
                  ) : null}

                  {selectedAppointment.completedAt ? (
                    <li className="flex items-start gap-3">
                      <span className="w-6 h-6 rounded-full bg-success-container text-on-success-container flex items-center justify-center shrink-0">
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </span>
                      <div className="flex flex-col">
                        <span className="font-label text-label-md text-on-surface">
                          Completed
                        </span>
                        <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                          {formatInstantInIst(selectedAppointment.completedAt)}
                        </span>
                      </div>
                    </li>
                  ) : null}

                  {selectedAppointment.cancelledAt ? (
                    <li className="flex items-start gap-3">
                      <span className="w-6 h-6 rounded-full bg-error-container text-on-error-container flex items-center justify-center shrink-0">
                        <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                      </span>
                      <div className="flex flex-col">
                        <span className="font-label text-label-md text-on-surface">
                          Cancelled
                        </span>
                        <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                          {formatInstantInIst(selectedAppointment.cancelledAt)}
                        </span>
                      </div>
                    </li>
                  ) : null}
                </ol>
              </div>
            </>
          ) : (
            <p className="text-body-sm text-on-surface-variant">
              Select a patient from Today&apos;s Queue to view appointment timestamps and lifecycle actions.
            </p>
          )}
        </Card>

        <Card as="article" tone="cream" className="p-6 flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <h3 className="font-headline text-headline-sm text-on-surface">
              My Schedule
            </h3>
            <Button asChild size="sm">
              <Link to="/doctor/schedule">Edit hours</Link>
            </Button>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="p-3 rounded-[12px] bg-surface border border-outline-variant">
              <span className="text-label-sm text-on-surface-variant block">
                Active days
              </span>
              <span className="font-title text-title-md text-on-surface tabular-nums">
                {scheduleQuery.isLoading ? '—' : `${activeDayCount} / 6 days`}
              </span>
            </div>
            <div className="p-3 rounded-[12px] bg-surface border border-outline-variant">
              <span className="text-label-sm text-on-surface-variant block">
                Clinic window
              </span>
              <span className="font-mono text-mono-sm text-on-surface tabular-nums">
                09:00 – 17:00
              </span>
            </div>
          </div>
        </Card>
      </aside>

      <ConfirmDialog
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        title="Cancel appointment?"
        description={
          selectedAppointment
            ? `Cancel ${selectedAppointment.patient?.fullName ?? 'this patient'}'s appointment on ${formatIstDate(selectedAppointment.dateIst)} at ${formatIstTime12h(selectedAppointment.startTimeIst)} IST?`
            : ''
        }
        confirmLabel="Confirm cancellation"
        cancelLabel="Keep appointment"
        confirmVariant="danger"
        isPending={cancelMutation.isPending}
        onConfirm={() => {
          if (selectedAppointment) {
            cancelMutation.mutate(selectedAppointment.id);
          }
        }}
      />
    </main>
  );
}
