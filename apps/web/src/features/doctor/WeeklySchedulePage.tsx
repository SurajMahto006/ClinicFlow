import * as React from 'react';
import { replaceWeeklyScheduleSchema } from '@clinicflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Save } from 'lucide-react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { Skeleton } from '../../components/ui/Feedback';
import { Select } from '../../components/ui/Input';
import { ApiClientError } from '../../lib/apiClient';
import {
  CLINIC_BOUNDARY_TIMES,
  CLINIC_WEEKDAYS,
  countSlotsInWindow,
  formatIstTime12h,
  timeStringToMinutes,
} from '../../lib/timezone';
import {
  doctorKeys,
  getDoctorSchedule,
  replaceWeeklyScheduleRequest,
} from './doctorApi';

interface DayScheduleRowState {
  dayOfWeek: number;
  label: string;
  isActive: boolean;
  startTimeIst: string;
  endTimeIst: string;
}

function buildDefaultRows(): DayScheduleRowState[] {
  return CLINIC_WEEKDAYS.map((day) => ({
    dayOfWeek: day.dayOfWeek,
    label: day.label,
    isActive: true,
    startTimeIst: '09:00',
    endTimeIst: '17:00',
  }));
}

export function WeeklySchedulePage(): React.ReactElement {
  const queryClient = useQueryClient();
  const [rows, setRows] = React.useState<DayScheduleRowState[]>(buildDefaultRows);
  const [feedback, setFeedback] = React.useState<{
    tone: 'success' | 'error';
    message: string;
  } | null>(null);

  const scheduleQuery = useQuery({
    queryKey: doctorKeys.schedule,
    queryFn: ({ signal }) => getDoctorSchedule(signal),
  });

  React.useEffect(() => {
    if (!scheduleQuery.data) {
      return;
    }
    const existingByDay = new Map(
      scheduleQuery.data.weeklySchedules.map((w) => [w.dayOfWeek, w]),
    );
    setRows(
      CLINIC_WEEKDAYS.map((day) => {
        const match = existingByDay.get(day.dayOfWeek);
        if (!match) {
          return {
            dayOfWeek: day.dayOfWeek,
            label: day.label,
            isActive: false,
            startTimeIst: '09:00',
            endTimeIst: '17:00',
          };
        }
        return {
          dayOfWeek: day.dayOfWeek,
          label: day.label,
          isActive: match.isActive,
          startTimeIst: match.startTimeIst,
          endTimeIst: match.endTimeIst,
        };
      }),
    );
  }, [scheduleQuery.data]);

  const saveMutation = useMutation({
    mutationFn: replaceWeeklyScheduleRequest,
    onSuccess: () => {
      setFeedback({
        tone: 'success',
        message: 'Weekly schedule saved. Available 30-minute slots have been updated.',
      });
      void queryClient.invalidateQueries({ queryKey: doctorKeys.schedule });
    },
    onError: (err) => {
      setFeedback({
        tone: 'error',
        message:
          err instanceof ApiClientError
            ? err.message
            : 'Unable to save weekly schedule.',
      });
    },
  });

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    setFeedback(null);

    const payload = {
      windows: rows
        .filter((row) => row.isActive)
        .map((row) => ({
          dayOfWeek: row.dayOfWeek,
          startTimeIst: row.startTimeIst,
          endTimeIst: row.endTimeIst,
          isActive: true,
        })),
    };

    const parsed = replaceWeeklyScheduleSchema.safeParse(payload);
    if (!parsed.success) {
      setFeedback({
        tone: 'error',
        message: parsed.error.issues[0]?.message ?? 'Invalid weekly schedule hours.',
      });
      return;
    }

    saveMutation.mutate(parsed.data);
  };

  if (scheduleQuery.isLoading) {
    return (
      <Card className="p-6 flex flex-col gap-3">
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-14 w-full" />
      </Card>
    );
  }

  if (scheduleQuery.isError) {
    return (
      <Alert tone="error" title="Unable to load weekly schedule">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span>
            {scheduleQuery.error instanceof ApiClientError
              ? scheduleQuery.error.message
              : 'Please try again.'}
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              void scheduleQuery.refetch();
            }}
          >
            Retry
          </Button>
        </div>
      </Alert>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      {feedback ? <Alert tone={feedback.tone}>{feedback.message}</Alert> : null}

      <Card as="div" className="overflow-hidden">
        <form onSubmit={handleSubmit} className="divide-y divide-outline-variant">
          {rows.map((row) => {
            const slotCount = row.isActive
              ? countSlotsInWindow(row.startTimeIst, row.endTimeIst)
              : 0;

            return (
              <div
                key={row.dayOfWeek}
                className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <label className="inline-flex items-center gap-3 min-w-[140px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={row.isActive}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setRows((prev) =>
                        prev.map((item) =>
                          item.dayOfWeek === row.dayOfWeek
                            ? { ...item, isActive: checked }
                            : item,
                        ),
                      );
                    }}
                    className="w-4 h-4 rounded-sm border-outline-variant text-primary focus:ring-primary/30"
                  />
                  <span className="font-title text-title-md text-on-surface">
                    {row.label}
                  </span>
                </label>

                <div className="flex items-center gap-3">
                  <Select
                    aria-label={`${row.label} start time`}
                    disabled={!row.isActive}
                    value={row.startTimeIst}
                    onChange={(event) => {
                      const nextStart = event.target.value;
                      setRows((prev) =>
                        prev.map((item) => {
                          if (item.dayOfWeek !== row.dayOfWeek) {
                            return item;
                          }
                          const needsEndBump =
                            timeStringToMinutes(item.endTimeIst) <= timeStringToMinutes(nextStart);
                          const nextEnd = needsEndBump
                            ? CLINIC_BOUNDARY_TIMES.find(
                                (time) => timeStringToMinutes(time) > timeStringToMinutes(nextStart),
                              ) ?? item.endTimeIst
                            : item.endTimeIst;
                          return { ...item, startTimeIst: nextStart, endTimeIst: nextEnd };
                        }),
                      );
                    }}
                    className="w-auto font-mono text-mono-md py-2"
                  >
                    {CLINIC_BOUNDARY_TIMES.slice(0, -1).map((time) => (
                      <option key={time} value={time}>
                        {formatIstTime12h(time)}
                      </option>
                    ))}
                  </Select>

                  <span className="text-body-sm text-outline">to</span>

                  <Select
                    aria-label={`${row.label} end time`}
                    disabled={!row.isActive}
                    value={row.endTimeIst}
                    onChange={(event) => {
                      const nextEnd = event.target.value;
                      setRows((prev) =>
                        prev.map((item) =>
                          item.dayOfWeek === row.dayOfWeek
                            ? { ...item, endTimeIst: nextEnd }
                            : item,
                        ),
                      );
                    }}
                    className="w-auto font-mono text-mono-md py-2"
                  >
                    {CLINIC_BOUNDARY_TIMES.slice(1)
                      .filter(
                        (time) => timeStringToMinutes(time) > timeStringToMinutes(row.startTimeIst),
                      )
                      .map((time) => (
                        <option key={time} value={time}>
                          {formatIstTime12h(time)}
                        </option>
                      ))}
                  </Select>
                </div>

                <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums min-w-[72px] sm:text-right">
                  {row.isActive ? `${slotCount} slots` : 'Day off'}
                </span>
              </div>
            );
          })}

          <div className="p-5 bg-surface-container-low flex items-center justify-end">
            <Button type="submit" size="md" disabled={saveMutation.isPending}>
              <Save className="w-4 h-4" aria-hidden="true" />
              <span>{saveMutation.isPending ? 'Saving...' : 'Save schedule'}</span>
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
