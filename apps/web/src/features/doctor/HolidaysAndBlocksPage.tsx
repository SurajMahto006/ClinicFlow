import * as React from 'react';
import { createBlockedSlotSchema, createHolidaySchema } from '@clinicflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarOff, CalendarPlus } from 'lucide-react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { EmptyState, Skeleton } from '../../components/ui/Feedback';
import { Input, Label, Select } from '../../components/ui/Input';
import { ApiClientError } from '../../lib/apiClient';
import {
  CLINIC_BOUNDARY_TIMES,
  formatInstantInIst,
  formatIstDate,
  formatIstTime12h,
  getTodayIstDateString,
  istDateTimeToIso,
  timeStringToMinutes,
} from '../../lib/timezone';
import {
  createBlockedSlotRequest,
  createDoctorHolidayRequest,
  deleteBlockedSlotRequest,
  deleteDoctorHolidayRequest,
  doctorKeys,
  getDoctorSchedule,
} from './doctorApi';

export function HolidaysAndBlocksPage(): React.ReactElement {
  const queryClient = useQueryClient();
  const todayIst = React.useMemo(() => getTodayIstDateString(), []);

  const [holidayDateIst, setHolidayDateIst] = React.useState(todayIst);
  const [holidayReason, setHolidayReason] = React.useState('');

  const [blockDateIst, setBlockDateIst] = React.useState(todayIst);
  const [blockStartTime, setBlockStartTime] = React.useState('13:00');
  const [blockEndTime, setBlockEndTime] = React.useState('15:00');
  const [blockReason, setBlockReason] = React.useState('');

  const [feedback, setFeedback] = React.useState<{
    tone: 'success' | 'error';
    message: string;
  } | null>(null);

  const scheduleQuery = useQuery({
    queryKey: doctorKeys.schedule,
    queryFn: ({ signal }) => getDoctorSchedule(signal),
  });

  const createHolidayMutation = useMutation({
    mutationFn: createDoctorHolidayRequest,
    onSuccess: (holiday) => {
      setHolidayReason('');
      setFeedback({
        tone: 'success',
        message: `Doctor holiday added for ${formatIstDate(holiday.holidayDateIst)}.`,
      });
      void queryClient.invalidateQueries({ queryKey: doctorKeys.schedule });
    },
    onError: (err) => {
      setFeedback({
        tone: 'error',
        message:
          err instanceof ApiClientError ? err.message : 'Unable to add doctor holiday.',
      });
    },
  });

  const deleteHolidayMutation = useMutation({
    mutationFn: deleteDoctorHolidayRequest,
    onSuccess: () => {
      setFeedback({ tone: 'success', message: 'Doctor holiday removed.' });
      void queryClient.invalidateQueries({ queryKey: doctorKeys.schedule });
    },
    onError: (err) => {
      setFeedback({
        tone: 'error',
        message:
          err instanceof ApiClientError ? err.message : 'Unable to remove doctor holiday.',
      });
    },
  });

  const createBlockMutation = useMutation({
    mutationFn: createBlockedSlotRequest,
    onSuccess: () => {
      setBlockReason('');
      setFeedback({ tone: 'success', message: 'Blocked time window added.' });
      void queryClient.invalidateQueries({ queryKey: doctorKeys.schedule });
    },
    onError: (err) => {
      setFeedback({
        tone: 'error',
        message:
          err instanceof ApiClientError ? err.message : 'Unable to add blocked period.',
      });
    },
  });

  const deleteBlockMutation = useMutation({
    mutationFn: deleteBlockedSlotRequest,
    onSuccess: () => {
      setFeedback({ tone: 'success', message: 'Blocked period removed.' });
      void queryClient.invalidateQueries({ queryKey: doctorKeys.schedule });
    },
    onError: (err) => {
      setFeedback({
        tone: 'error',
        message:
          err instanceof ApiClientError ? err.message : 'Unable to remove blocked period.',
      });
    },
  });

  const handleAddHoliday = (event: React.FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    setFeedback(null);

    const normalizedDate = holidayDateIst.trim();
    if (!normalizedDate) {
      setFeedback({
        tone: 'error',
        message: 'Please select a valid holiday date.',
      });
      return;
    }

    const parsed = createHolidaySchema.safeParse({
      holidayDateIst: normalizedDate,
      reason: holidayReason.trim() || undefined,
    });
    if (!parsed.success) {
      setFeedback({
        tone: 'error',
        message: parsed.error.issues[0]?.message ?? 'Invalid holiday date.',
      });
      return;
    }

    createHolidayMutation.mutate(parsed.data);
  };

  const handleAddBlock = (event: React.FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    setFeedback(null);

    const normalizedDate = blockDateIst.trim();
    if (!normalizedDate) {
      setFeedback({
        tone: 'error',
        message: 'Please select a valid date for the blocked period.',
      });
      return;
    }

    if (timeStringToMinutes(blockEndTime) <= timeStringToMinutes(blockStartTime)) {
      setFeedback({
        tone: 'error',
        message: 'End time must be later than start time.',
      });
      return;
    }

    const parsed = createBlockedSlotSchema.safeParse({
      startAt: istDateTimeToIso(normalizedDate, blockStartTime),
      endAt: istDateTimeToIso(normalizedDate, blockEndTime),
      reason: blockReason.trim() || undefined,
    });
    if (!parsed.success) {
      setFeedback({
        tone: 'error',
        message:
          parsed.error.issues[0]?.message ?? 'End time must be later than start time.',
      });
      return;
    }

    createBlockMutation.mutate(parsed.data);
  };

  const clinicHolidays = scheduleQuery.data?.clinicHolidays ?? [];
  const doctorHolidays = scheduleQuery.data?.doctorHolidays ?? [];
  const blockedSlots = scheduleQuery.data?.blockedSlots ?? [];

  return (
    <div className="flex flex-col gap-5">
      {feedback ? <Alert tone={feedback.tone}>{feedback.message}</Alert> : null}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-5 flex flex-col gap-6">
          <Card className="p-6 flex flex-col gap-5">
            <h2 className="font-headline text-headline-sm text-on-surface">
              Add doctor holiday
            </h2>
            <form onSubmit={handleAddHoliday} className="flex flex-col gap-4" noValidate>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="hol-date">Holiday date (IST)</Label>
                <Input
                  id="hol-date"
                  type="date"
                  required
                  value={holidayDateIst}
                  onChange={(event) => setHolidayDateIst(event.target.value)}
                  className="font-mono text-mono-md"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="hol-reason">Reason (optional)</Label>
                <Input
                  id="hol-reason"
                  type="text"
                  maxLength={255}
                  value={holidayReason}
                  onChange={(event) => setHolidayReason(event.target.value)}
                  placeholder="e.g. Personal leave"
                />
              </div>
              <Button type="submit" disabled={createHolidayMutation.isPending}>
                <CalendarPlus className="w-4 h-4" aria-hidden="true" />
                <span>
                  {createHolidayMutation.isPending ? 'Adding...' : 'Add doctor holiday'}
                </span>
              </Button>
            </form>
          </Card>

          <Card className="p-6 flex flex-col gap-5">
            <h2 className="font-headline text-headline-sm text-on-surface">
              Add blocked period
            </h2>
            <form onSubmit={handleAddBlock} className="flex flex-col gap-4" noValidate>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="blk-date">Date (IST)</Label>
                <Input
                  id="blk-date"
                  type="date"
                  required
                  value={blockDateIst}
                  onChange={(event) => setBlockDateIst(event.target.value)}
                  className="font-mono text-mono-md"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="blk-start">From (IST)</Label>
                  <Select
                    id="blk-start"
                    value={blockStartTime}
                    onChange={(event) => {
                      const nextStart = event.target.value;
                      setBlockStartTime(nextStart);
                      if (timeStringToMinutes(blockEndTime) <= timeStringToMinutes(nextStart)) {
                        const nextValidEnd = CLINIC_BOUNDARY_TIMES.find(
                          (time) => timeStringToMinutes(time) > timeStringToMinutes(nextStart),
                        );
                        if (nextValidEnd) {
                          setBlockEndTime(nextValidEnd);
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
                  <Label htmlFor="blk-end">To (IST)</Label>
                  <Select
                    id="blk-end"
                    value={blockEndTime}
                    onChange={(event) => setBlockEndTime(event.target.value)}
                    className="font-mono text-mono-md"
                  >
                    {CLINIC_BOUNDARY_TIMES.slice(1)
                      .filter(
                        (time) => timeStringToMinutes(time) > timeStringToMinutes(blockStartTime),
                      )
                      .map((time) => (
                        <option key={time} value={time}>
                          {formatIstTime12h(time)}
                        </option>
                      ))}
                  </Select>
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="blk-reason">Reason / label (optional)</Label>
                <Input
                  id="blk-reason"
                  type="text"
                  maxLength={255}
                  value={blockReason}
                  onChange={(event) => setBlockReason(event.target.value)}
                  placeholder="e.g. Department meeting"
                />
              </div>

              <Button type="submit" disabled={createBlockMutation.isPending}>
                <CalendarOff className="w-4 h-4" aria-hidden="true" />
                <span>
                  {createBlockMutation.isPending ? 'Blocking...' : 'Add blocked period'}
                </span>
              </Button>
            </form>
          </Card>
        </div>

        <Card className="lg:col-span-7 overflow-hidden">
          <div className="p-6 border-b border-outline-variant flex items-center justify-between">
            <h2 className="font-headline text-headline-sm text-on-surface">
              Scheduled holidays &amp; blocks
            </h2>
            <span className="px-2.5 py-1 rounded-full bg-error-container text-on-error-container font-label text-label-md">
              Unavailable
            </span>
          </div>

          {scheduleQuery.isLoading ? (
            <div className="p-6 flex flex-col gap-3">
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-14 w-full" />
            </div>
          ) : clinicHolidays.length === 0 &&
            doctorHolidays.length === 0 &&
            blockedSlots.length === 0 ? (
            <EmptyState
              icon={CalendarOff}
              title="No holidays or blocked periods"
              description="No clinic holidays, doctor holidays, or blocked time windows are currently scheduled."
              className="border-0 rounded-none"
            />
          ) : (
            <div className="divide-y divide-outline-variant">
              {clinicHolidays.map((hol) => (
                <div
                  key={hol.id}
                  className="p-5 bg-surface-container-low/70 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="flex flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="font-title text-title-md text-on-surface">
                        {hol.reason || 'Clinic Holiday'}
                      </span>
                      <span className="px-2.5 py-0.5 rounded-full bg-surface-container text-on-surface-variant font-label text-label-md">
                        Clinic-wide • Read-only
                      </span>
                    </div>
                    <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                      {formatIstDate(hol.holidayDateIst)} • All day (Asia/Kolkata)
                    </span>
                  </div>
                </div>
              ))}

              {doctorHolidays.map((hol) => (
                <div
                  key={hol.id}
                  className="p-5 bg-error-container/15 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="flex flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="font-title text-title-md text-on-surface">
                        {hol.reason || 'Doctor Holiday'}
                      </span>
                      <span className="px-2.5 py-0.5 rounded-full bg-error-container text-on-error-container font-label text-label-md">
                        Full Day Blocked
                      </span>
                    </div>
                    <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                      {formatIstDate(hol.holidayDateIst)} • All day (Asia/Kolkata)
                    </span>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={deleteHolidayMutation.isPending}
                    onClick={() => deleteHolidayMutation.mutate(hol.id)}
                    className="text-error hover:bg-error-container/50 self-start sm:self-auto"
                  >
                    Remove
                  </Button>
                </div>
              ))}

              {blockedSlots.map((blk) => (
                <div
                  key={blk.id}
                  className="p-5 bg-error-container/15 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="flex flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="font-title text-title-md text-on-surface">
                        {blk.reason || 'Blocked Time Window'}
                      </span>
                      <span className="px-2.5 py-0.5 rounded-full bg-error-container text-on-error-container font-label text-label-md">
                        Blocked Window
                      </span>
                    </div>
                    <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                      {formatInstantInIst(blk.startAt)} → {formatInstantInIst(blk.endAt)}
                    </span>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={deleteBlockMutation.isPending}
                    onClick={() => deleteBlockMutation.mutate(blk.id)}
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
