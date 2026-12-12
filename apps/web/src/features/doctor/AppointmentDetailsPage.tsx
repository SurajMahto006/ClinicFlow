import * as React from 'react';
import {
  ALLOWED_FORWARD_TRANSITIONS,
  type DoctorTransitionTargetStatus,
} from '@clinicflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  CalendarCheck,
  CheckCircle2,
  Clock,
  Stethoscope,
  XCircle,
} from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { Avatar } from '../../components/clinic/Avatar';
import { ConfirmDialog } from '../../components/clinic/ConfirmDialog';
import { StatusBadge } from '../../components/clinic/StatusBadge';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { Skeleton } from '../../components/ui/Feedback';
import { ApiClientError } from '../../lib/apiClient';
import {
  formatInstantInIst,
  formatIstDate,
  formatIstTime12h,
} from '../../lib/timezone';
import {
  canDoctorCancelAppointment,
  cancelDoctorAppointment,
  doctorKeys,
  getAppointmentById,
  getForwardActionLabel,
  updateDoctorAppointmentStatus,
} from './doctorApi';
import { ConsultationWorkspaceCard } from './ConsultationWorkspaceCard';

export function AppointmentDetailsPage(): React.ReactElement {
  const { appointmentId = '' } = useParams<{ appointmentId: string }>();
  const queryClient = useQueryClient();
  const [cancelOpen, setCancelOpen] = React.useState(false);
  const [feedback, setFeedback] = React.useState<{
    tone: 'success' | 'error';
    message: string;
  } | null>(null);

  const detailQuery = useQuery({
    queryKey: doctorKeys.appointment(appointmentId),
    queryFn: ({ signal }) => getAppointmentById(appointmentId, signal),
    enabled: Boolean(appointmentId),
  });

  const transitionMutation = useMutation({
    mutationFn: (targetStatus: DoctorTransitionTargetStatus) =>
      updateDoctorAppointmentStatus(appointmentId, targetStatus),
    onSuccess: (updated) => {
      setFeedback({
        tone: 'success',
        message: `Appointment updated to ${updated.status.replace('_', ' ').toLowerCase()}.`,
      });
      void queryClient.invalidateQueries({ queryKey: doctorKeys.appointment(appointmentId) });
      void queryClient.invalidateQueries({ queryKey: doctorKeys.consultation(appointmentId) });
      void queryClient.invalidateQueries({ queryKey: doctorKeys.queueAll });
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
    mutationFn: () => cancelDoctorAppointment(appointmentId),
    onSuccess: () => {
      setCancelOpen(false);
      setFeedback({
        tone: 'success',
        message: 'Appointment has been cancelled.',
      });
      void queryClient.invalidateQueries({ queryKey: doctorKeys.appointment(appointmentId) });
      void queryClient.invalidateQueries({ queryKey: doctorKeys.consultation(appointmentId) });
      void queryClient.invalidateQueries({ queryKey: doctorKeys.queueAll });
    },
    onError: (err) => {
      setCancelOpen(false);
      setFeedback({
        tone: 'error',
        message:
          err instanceof ApiClientError
            ? err.message
            : 'Unable to cancel this appointment.',
      });
    },
  });

  if (detailQuery.isLoading) {
    return (
      <main className="flex-1 max-w-3xl w-full mx-auto px-4 lg:px-8 py-8 flex flex-col gap-6">
        <Card className="p-6 flex flex-col gap-4">
          <Skeleton className="h-14 w-64" />
          <Skeleton className="h-24 w-full" />
        </Card>
      </main>
    );
  }

  if (detailQuery.isError || !detailQuery.data) {
    return (
      <main className="flex-1 max-w-3xl w-full mx-auto px-4 lg:px-8 py-8 flex flex-col gap-4">
        <Alert tone="error" title="Appointment unavailable">
          {detailQuery.error instanceof ApiClientError
            ? detailQuery.error.message
            : 'Unable to load appointment details.'}
        </Alert>
        <div>
          <Button asChild variant="outline">
            <Link to="/doctor/queue">
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              <span>Back to queue</span>
            </Link>
          </Button>
        </div>
      </main>
    );
  }

  const appt = detailQuery.data;
  const patientName = appt.patient?.fullName ?? 'Patient';
  const forwardTarget = ALLOWED_FORWARD_TRANSITIONS[appt.status];

  return (
    <main className="flex-1 max-w-3xl w-full mx-auto px-4 lg:px-8 py-8 flex flex-col gap-6">
      {feedback ? <Alert tone={feedback.tone}>{feedback.message}</Alert> : null}

      <Card className="p-6 flex flex-col gap-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-4">
            <Avatar name={patientName} size="lg" tone="blue" />
            <div className="flex flex-col gap-0.5">
              <h1 className="font-headline text-headline-md text-on-surface">
                {patientName}
              </h1>
              <p className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                {appt.patient?.phone ?? 'Phone not provided'} • Reference{' '}
                {appt.id.slice(0, 8).toUpperCase()}
              </p>
            </div>
          </div>

          <StatusBadge status={appt.status} />
        </div>

        <dl className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4 border-t border-outline-variant">
          <div className="flex flex-col gap-1">
            <dt className="font-label text-label-md text-outline">Appointment date</dt>
            <dd className="font-mono text-mono-md text-on-surface tabular-nums">
              {formatIstDate(appt.dateIst)}
            </dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="font-label text-label-md text-outline">Time slot (30 min)</dt>
            <dd className="font-mono text-mono-md text-on-surface tabular-nums">
              {formatIstTime12h(appt.startTimeIst)} – {formatIstTime12h(appt.endTimeIst)}
            </dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="font-label text-label-md text-outline">Clinic timezone</dt>
            <dd className="font-mono text-mono-md text-on-surface">Asia/Kolkata (IST)</dd>
          </div>
        </dl>

        <div className="pt-4 border-t border-outline-variant flex flex-wrap items-center justify-between gap-3">
          <Button asChild variant="outline">
            <Link to="/doctor/queue">
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              <span>Back to queue</span>
            </Link>
          </Button>

          <div className="flex flex-wrap items-center gap-3">
            {canDoctorCancelAppointment(appt.status) ? (
              <Button
                type="button"
                variant="outline"
                disabled={transitionMutation.isPending || cancelMutation.isPending}
                onClick={() => setCancelOpen(true)}
                className="text-error hover:bg-error-container/50"
              >
                <XCircle className="w-4 h-4" aria-hidden="true" />
                <span>Cancel appointment</span>
              </Button>
            ) : null}

            {forwardTarget ? (
              <Button
                type="button"
                variant={forwardTarget === 'COMPLETED' ? 'success' : 'primary'}
                disabled={transitionMutation.isPending || cancelMutation.isPending}
                onClick={() => transitionMutation.mutate(forwardTarget)}
              >
                <span>{getForwardActionLabel(forwardTarget)}</span>
              </Button>
            ) : null}
          </div>
        </div>
      </Card>

      <Card className="p-6 flex flex-col gap-4">
        <h2 className="font-headline text-headline-sm text-on-surface">
          Appointment timeline
        </h2>
        <ol className="flex flex-col gap-4">
          <li className="flex items-start gap-3">
            <span className="w-6 h-6 rounded-full bg-primary-soft text-on-primary-soft flex items-center justify-center shrink-0 mt-0.5">
              <CalendarCheck className="w-3.5 h-3.5" aria-hidden="true" />
            </span>
            <div className="flex flex-col">
              <span className="font-title text-title-md text-on-surface">Booked</span>
              <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                {formatInstantInIst(appt.createdAt)}
              </span>
            </div>
          </li>

          <li className="flex items-start gap-3">
            <span
              className={
                appt.checkedInAt
                  ? 'w-6 h-6 rounded-full bg-warning-container text-on-warning-container flex items-center justify-center shrink-0 mt-0.5'
                  : 'w-6 h-6 rounded-full bg-surface-container text-on-surface-variant flex items-center justify-center shrink-0 mt-0.5'
              }
            >
              <Clock className="w-3.5 h-3.5" aria-hidden="true" />
            </span>
            <div className="flex flex-col">
              <span className="font-title text-title-md text-on-surface">Checked In</span>
              <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                {appt.checkedInAt ? formatInstantInIst(appt.checkedInAt) : 'Not recorded'}
              </span>
            </div>
          </li>

          <li className="flex items-start gap-3">
            <span
              className={
                appt.startedAt
                  ? 'w-6 h-6 rounded-full bg-secondary-container text-on-secondary-container flex items-center justify-center shrink-0 mt-0.5'
                  : 'w-6 h-6 rounded-full bg-surface-container text-on-surface-variant flex items-center justify-center shrink-0 mt-0.5'
              }
            >
              <Stethoscope className="w-3.5 h-3.5" aria-hidden="true" />
            </span>
            <div className="flex flex-col">
              <span className="font-title text-title-md text-on-surface">In Progress</span>
              <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                {appt.startedAt ? formatInstantInIst(appt.startedAt) : 'Not started'}
              </span>
            </div>
          </li>

          <li className="flex items-start gap-3">
            <span
              className={
                appt.completedAt
                  ? 'w-6 h-6 rounded-full bg-success-container text-on-success-container flex items-center justify-center shrink-0 mt-0.5'
                  : 'w-6 h-6 rounded-full bg-surface-container text-on-surface-variant flex items-center justify-center shrink-0 mt-0.5'
              }
            >
              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
            </span>
            <div className="flex flex-col">
              <span className="font-title text-title-md text-on-surface">Completed</span>
              <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                {appt.completedAt ? formatInstantInIst(appt.completedAt) : 'Pending'}
              </span>
            </div>
          </li>

          {appt.cancelledAt ? (
            <li className="flex items-start gap-3">
              <span className="w-6 h-6 rounded-full bg-error-container text-on-error-container flex items-center justify-center shrink-0 mt-0.5">
                <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
              </span>
              <div className="flex flex-col">
                <span className="font-title text-title-md text-on-surface">Cancelled</span>
                <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                  {formatInstantInIst(appt.cancelledAt)}
                </span>
                {appt.cancellationReason ? (
                  <span className="text-body-sm text-on-surface-variant">
                    Reason: {appt.cancellationReason}
                  </span>
                ) : null}
              </div>
            </li>
          ) : null}
        </ol>
      </Card>

      <ConsultationWorkspaceCard
        appointmentId={appt.id}
        appointmentStatus={appt.status}
      />

      <ConfirmDialog
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        title="Cancel appointment?"
        description={`Cancel ${patientName}'s appointment on ${formatIstDate(appt.dateIst)} at ${formatIstTime12h(appt.startTimeIst)} IST?`}
        confirmLabel="Confirm cancellation"
        cancelLabel="Keep appointment"
        confirmVariant="danger"
        isPending={cancelMutation.isPending}
        onConfirm={() => cancelMutation.mutate()}
      />
    </main>
  );
}
