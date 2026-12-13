import * as React from 'react';
import { upsertScheduleExceptionSchema } from '@clinicflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Plus } from 'lucide-react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { EmptyState, Skeleton } from '../../components/ui/Feedback';
import { Input, Label, Select } from '../../components/ui/Input';
import { ApiClientError } from '../../lib/apiClient';
import {
  CLINIC_BOUNDARY_TIMES,
  formatIstDate,
  formatIstTime12h,
  getFirstOpenIstDateString,
  getIstDayOfWeek,
  timeStringToMinutes,
} from '../../lib/timezone';
import {
  deleteScheduleExceptionRequest,
  doctorKeys,
  getDoctorSchedule,
  upsertScheduleExceptionRequest,
} from './doctorApi';

export function ScheduleExceptionsPage(): React.ReactElement {
  const queryClient = useQueryClient();
  const [exceptionDateIst, setExceptionDateIst] = React.useState<string>(() =>
    getFirstOpenIstDateString(),
  );
  const [isAvailable, setIsAvailable] = React.useState<boolean>(true);
  const [startTimeIst, setStartTimeIst] = React.useState<string>('09:00');
  const [endTimeIst, setEndTimeIst] = React.useState<string>('13:00');
  const [reason, setReason] = React.useState<string>('');
  const [feedback, setFeedback] = React.useState<{
    tone: 'success' | 'error';
    message: string;
  } | null>(null);

  const scheduleQuery = useQuery({
    queryKey: doctorKeys.schedule,
    queryFn: ({ signal }) => getDoctorSchedule(signal),
  });

  const createMutation = useMutation({
    mutationFn: upsertScheduleExceptionRequest,
    onSuccess: (created) => {
      setReason('');
      setFeedback({
        tone: 'success',
        message: `Schedule exception saved for ${formatIstDate(created.exceptionDateIst)}.`,
      });
      void queryClient.invalidateQueries({ queryKey: doctorKeys.schedule });
    },
    onError: (err) => {
      setFeedback({
        tone: 'error',
        message:
          err instanceof ApiClientError
            ? err.message
            : 'Unable to save schedule exception.',
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: deleteScheduleExceptionRequest,
    onSuccess: () => {
      setFeedback({
        tone: 'success',
        message: 'Schedule exception removed.',
      });
      void queryClient.invalidateQueries({ queryKey: doctorKeys.schedule });
    },
    onError: (err) => {
      setFeedback({
        tone: 'error',
        message:
          err instanceof ApiClientError
            ? err.message
            : 'Unable to remove schedule exception.',
      });
    },
  });

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    setFeedback(null);

    const normalizedDate = exceptionDateIst.trim();
    if (!normalizedDate) {
      setFeedback({
        tone: 'error',
        message: 'Please select a valid calendar date in Asia/Kolkata.',
      });
      return;
    }

    if (getIstDayOfWeek(normalizedDate) === 0) {
      setFeedback({
        tone: 'error',
        message: 'Clinic is closed on Sundays. Please select Monday through Saturday.',
      });
      return;
    }

    const payload = isAvailable
      ? {
          exceptionDateIst: normalizedDate,
          isAvailable: true,
          startTimeIst,
          endTimeIst,
          reason: reason.trim() || undefined,
        }
      : {
          exceptionDateIst: normalizedDate,
          isAvailable: false,
          reason: reason.trim() || undefined,
        };

    const parsed = upsertScheduleExceptionSchema.safeParse(payload);
    if (!parsed.success) {
      setFeedback({
        tone: 'error',
        message: parsed.error.issues[0]?.message ?? 'Invalid schedule exception input.',
      });
      return;
    }

    createMutation.mutate(parsed.data);
  };

  const exceptions = scheduleQuery.data?.exceptions ?? [];

  return (
    <div className="flex flex-col gap-5">
      {feedback ? <Alert tone={feedback.tone}>{feedback.message}</Alert> : null}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <Card className="lg:col-span-5 p-6 flex flex-col gap-5">
          <h2 className="font-headline text-headline-sm text-on-surface">
            Add schedule exception
          </h2>

          <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="exc-date">Date (IST)</Label>
              <Input
                id="exc-date"
                type="date"
                required
                value={exceptionDateIst}
                onChange={(event) => setExceptionDateIst(event.target.value)}
                className="font-mono text-mono-md"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="exc-mode">Exception mode</Label>
              <Select
                id="exc-mode"
                value={isAvailable ? 'CUSTOM' : 'UNAVAILABLE'}
                onChange={(event) => setIsAvailable(event.target.value === 'CUSTOM')}
              >
                <option value="CUSTOM">Custom availability hours</option>
                <option value="UNAVAILABLE">Mark entire day unavailable</option>
              </Select>
            </div>

            {isAvailable ? (
              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="exc-start">Start time</Label>
                  <Select
                    id="exc-start"
                    value={startTimeIst}
                    onChange={(event) => {
                      const nextStart = event.target.value;
                      setStartTimeIst(nextStart);
                      if (timeStringToMinutes(endTimeIst) <= timeStringToMinutes(nextStart)) {
                        const nextValidEnd = CLINIC_BOUNDARY_TIMES.find(
                          (time) => timeStringToMinutes(time) > timeStringToMinutes(nextStart),
                        );
                        if (nextValidEnd) {
                          setEndTimeIst(nextValidEnd);
                        }
                      }
                    }}
                    className="font-mono text-mono-md"
                  >
                    {CLINIC_BOUNDARY_TIMES.slice(0, -1).map((time) => (
                      <option key={time} value={time}>
                        {formatIstTime12h(time)}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="exc-end">End time</Label>
                  <Select
                    id="exc-end"
                    value={endTimeIst}
                    onChange={(event) => setEndTimeIst(event.target.value)}
                    className="font-mono text-mono-md"
                  >
                    {CLINIC_BOUNDARY_TIMES.slice(1)
                      .filter((time) => timeStringToMinutes(time) > timeStringToMinutes(startTimeIst))
                      .map((time) => (
                        <option key={time} value={time}>
                          {formatIstTime12h(time)}
                        </option>
                      ))}
                  </Select>
                </div>
              </div>
            ) : null}

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="exc-reason">Reason (optional)</Label>
              <Input
                id="exc-reason"
                type="text"
                maxLength={255}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                placeholder="e.g. Afternoon workshop"
              />
            </div>

            <Button type="submit" disabled={createMutation.isPending} className="mt-1">
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>{createMutation.isPending ? 'Saving...' : 'Save exception'}</span>
            </Button>
          </form>
        </Card>

        <Card className="lg:col-span-7 overflow-hidden">
          <div className="p-6 border-b border-outline-variant flex items-center justify-between">
            <h2 className="font-headline text-headline-sm text-on-surface">
              Active schedule exceptions
            </h2>
            <span className="font-mono text-mono-sm text-on-surface-variant">
              Asia/Kolkata
            </span>
          </div>

          {scheduleQuery.isLoading ? (
            <div className="p-6 flex flex-col gap-3">
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-14 w-full" />
            </div>
          ) : exceptions.length === 0 ? (
            <EmptyState
              icon={CalendarClock}
              title="No schedule exceptions"
              description="Your standard weekly hours apply on all non-holiday working days."
              className="border-0 rounded-none"
            />
          ) : (
            <div className="divide-y divide-outline-variant">
              {exceptions.map((exc) => (
                <div
                  key={exc.id}
                  className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="flex flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="font-mono text-mono-md text-on-surface tabular-nums">
                        {formatIstDate(exc.exceptionDateIst)}
                      </span>
                      <span
                        className={
                          exc.isAvailable
                            ? 'px-2.5 py-0.5 rounded-full bg-primary-soft text-on-primary-soft font-label text-label-md'
                            : 'px-2.5 py-0.5 rounded-full bg-warning-container text-on-warning-container font-label text-label-md'
                        }
                      >
                        {exc.isAvailable ? 'Custom Hours' : 'Unavailable'}
                      </span>
                    </div>
                    <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                      {exc.isAvailable && exc.startTimeIst && exc.endTimeIst
                        ? `${formatIstTime12h(exc.startTimeIst)} – ${formatIstTime12h(exc.endTimeIst)} IST`
                        : 'No consulting slots on this date'}
                    </span>
                    {exc.reason ? (
                      <span className="text-body-sm text-outline">{exc.reason}</span>
                    ) : null}
                  </div>

                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={deleteMutation.isPending}
                    onClick={() => deleteMutation.mutate(exc.id)}
                    className="text-error hover:bg-error-container/50 self-start sm:self-auto"
                  >
                    Remove
                  </Button>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
