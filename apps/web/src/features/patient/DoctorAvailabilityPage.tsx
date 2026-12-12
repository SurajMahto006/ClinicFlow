import * as React from 'react';
import type {
  AppointmentDto,
  DoctorSlotDto,
  PublicDoctorDto,
} from '@clinicflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  ArrowRight,
  CalendarOff,
  Check,
  CheckCircle2,
  Clock,
} from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Avatar } from '../../components/clinic/Avatar';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { EmptyState, Skeleton } from '../../components/ui/Feedback';
import { Select } from '../../components/ui/Input';
import { ApiClientError } from '../../lib/apiClient';
import { cn } from '../../lib/cn';
import {
  formatIstDate,
  formatIstTime12h,
  listBookingHorizonDates,
} from '../../lib/timezone';
import { getDisplayName } from '../auth/authApi';
import { useAuth } from '../auth/AuthContext';
import {
  bookAppointmentRequest,
  getActiveDoctor,
  getDoctorSlots,
  listActiveDoctors,
  patientKeys,
} from './patientApi';

export function DoctorAvailabilityPage(): React.ReactElement {
  const { doctorId: routeDoctorId } = useParams<{ doctorId?: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuth();

  const horizonDates = React.useMemo(() => listBookingHorizonDates(), []);
  const firstOpenDate = React.useMemo(
    () => horizonDates.find((d) => !d.isSunday)?.dateIst ?? horizonDates[0]?.dateIst ?? '',
    [horizonDates],
  );

  const [selectedDateIst, setSelectedDateIst] = React.useState<string>(firstOpenDate);
  const [selectedSlot, setSelectedSlot] = React.useState<DoctorSlotDto | null>(null);
  const [step, setStep] = React.useState<'select' | 'confirm' | 'success'>('select');
  const [bookedAppointment, setBookedAppointment] = React.useState<AppointmentDto | null>(null);
  const [bookingConflictMessage, setBookingConflictMessage] = React.useState<string | null>(null);

  const doctorsListQuery = useQuery({
    queryKey: patientKeys.doctors,
    queryFn: ({ signal }) => listActiveDoctors(signal),
  });

  const activeDoctors = React.useMemo(
    () => (doctorsListQuery.data ?? []).filter((doc) => doc.isAcceptingBookings),
    [doctorsListQuery.data],
  );

  const effectiveDoctorId = routeDoctorId ?? activeDoctors[0]?.id ?? '';

  const doctorDetailQuery = useQuery({
    queryKey: patientKeys.doctor(effectiveDoctorId),
    queryFn: ({ signal }) => getActiveDoctor(effectiveDoctorId, signal),
    enabled: Boolean(effectiveDoctorId),
  });

  const slotsQuery = useQuery({
    queryKey: patientKeys.slots(effectiveDoctorId, selectedDateIst),
    queryFn: ({ signal }) => getDoctorSlots(effectiveDoctorId, selectedDateIst, signal),
    enabled: Boolean(effectiveDoctorId) && Boolean(selectedDateIst),
  });

  React.useEffect(() => {
    setSelectedSlot(null);
    setBookingConflictMessage(null);
    setStep('select');
  }, [effectiveDoctorId, selectedDateIst]);

  const bookingMutation = useMutation({
    mutationFn: (slotStartAt: string) =>
      bookAppointmentRequest({
        doctorId: effectiveDoctorId,
        slotStartAt,
      }),
    onSuccess: (appointment) => {
      setBookedAppointment(appointment);
      setBookingConflictMessage(null);
      setStep('success');
      void queryClient.invalidateQueries({
        queryKey: patientKeys.slots(effectiveDoctorId, selectedDateIst),
      });
      void queryClient.invalidateQueries({
        queryKey: patientKeys.appointmentsAll,
      });
    },
    onError: (err) => {
      if (err instanceof ApiClientError && (err.status === 409 || err.status === 400)) {
        setBookingConflictMessage(err.message);
        setSelectedSlot(null);
        setStep('select');
        void queryClient.invalidateQueries({
          queryKey: patientKeys.slots(effectiveDoctorId, selectedDateIst),
        });
      }
    },
  });

  const doctor: PublicDoctorDto | undefined = doctorDetailQuery.data;
  const slotsData = slotsQuery.data;

  if (!routeDoctorId && doctorsListQuery.isLoading) {
    return (
      <main className="flex-1 max-w-[1200px] w-full mx-auto px-4 lg:px-8 py-8">
        <Card className="p-6 flex flex-col gap-4">
          <Skeleton className="h-8 w-64" />
          <Skeleton className="h-40 w-full" />
        </Card>
      </main>
    );
  }

  if (!effectiveDoctorId) {
    return (
      <main className="flex-1 max-w-[1200px] w-full mx-auto px-4 lg:px-8 py-8">
        <EmptyState
          icon={CalendarOff}
          title="No doctors accepting bookings"
          description="There are currently no clinic physicians open for online booking."
          action={
            <Button asChild variant="outline">
              <Link to="/patient/doctors">Back to Doctor Directory</Link>
            </Button>
          }
        />
      </main>
    );
  }

  if (step === 'success' && bookedAppointment) {
    return (
      <main className="flex-1 max-w-2xl w-full mx-auto px-4 py-10 flex flex-col gap-6">
        <Card className="border-success/40 p-6 sm:p-8 flex flex-col items-center text-center gap-5">
          <span className="w-12 h-12 rounded-full bg-success-container text-on-success-container flex items-center justify-center">
            <CheckCircle2 className="w-6 h-6" aria-hidden="true" />
          </span>
          <div className="flex flex-col gap-1.5 max-w-md">
            <h1 className="font-headline text-headline-lg text-on-surface">
              Appointment confirmed
            </h1>
            <p className="text-body-md text-on-surface-variant">
              Your 30-minute consultation with{' '}
              <span className="font-label text-on-surface">
                {doctor?.fullName ?? 'your doctor'}
              </span>{' '}
              on{' '}
              <span className="font-mono text-mono-md text-on-surface tabular-nums">
                {formatIstDate(bookedAppointment.dateIst)} at{' '}
                {formatIstTime12h(bookedAppointment.startTimeIst)} IST
              </span>{' '}
              is booked.
            </p>
          </div>
          <div className="px-4 py-2 rounded-full bg-surface-container-low border border-outline-variant font-mono text-mono-sm text-on-surface-variant">
            Reference: {bookedAppointment.id.slice(0, 8).toUpperCase()}
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <Button asChild size="lg">
              <Link to="/patient/appointments">View My Appointments</Link>
            </Button>
            <Button asChild variant="outline" size="lg">
              <Link to="/patient">Return to Overview</Link>
            </Button>
          </div>
        </Card>
      </main>
    );
  }

  if (step === 'confirm' && selectedSlot) {
    const patientName = user ? getDisplayName(user) : 'Patient';
    return (
      <main className="flex-1 max-w-2xl w-full mx-auto px-4 py-10 flex flex-col gap-6">
        <Card className="p-6 sm:p-8 flex flex-col gap-6">
          <div className="flex flex-col gap-1">
            <h1 className="font-headline text-headline-lg text-on-surface">
              Confirm your appointment
            </h1>
            <p className="text-body-md text-on-surface-variant">
              Review your selected doctor, date, and 30-minute time slot before submitting.
            </p>
          </div>

          {bookingMutation.isError &&
          !(bookingMutation.error instanceof ApiClientError && bookingMutation.error.status === 409) ? (
            <Alert tone="error">
              {bookingMutation.error instanceof ApiClientError
                ? bookingMutation.error.message
                : 'Unable to complete booking right now. Please try again.'}
            </Alert>
          ) : null}

          <div className="rounded-[12px] bg-surface-container-low border border-outline-variant p-5 flex items-center gap-4">
            <Avatar name={doctor?.fullName ?? 'Doctor'} size="lg" tone="blue" />
            <div className="flex flex-col">
              <span className="font-title text-title-md text-on-surface">
                {doctor?.fullName ?? 'Clinic Physician'}
              </span>
              <span className="text-body-sm text-on-surface-variant">
                {doctor?.specialization ?? 'Consultation'}
              </span>
            </div>
          </div>

          <dl className="divide-y divide-outline-variant border-y border-outline-variant">
            <div className="py-3.5 flex items-center justify-between gap-4">
              <dt className="text-body-md text-on-surface-variant">Appointment date</dt>
              <dd className="font-mono text-mono-md text-on-surface tabular-nums">
                {formatIstDate(selectedDateIst)}
              </dd>
            </div>
            <div className="py-3.5 flex items-center justify-between gap-4">
              <dt className="text-body-md text-on-surface-variant">Time slot (30 min)</dt>
              <dd className="font-mono text-mono-md text-on-surface tabular-nums">
                {formatIstTime12h(selectedSlot.startTimeIst)} –{' '}
                {formatIstTime12h(selectedSlot.endTimeIst)}
              </dd>
            </div>
            <div className="py-3.5 flex items-center justify-between gap-4">
              <dt className="text-body-md text-on-surface-variant">Clinic timezone</dt>
              <dd className="font-mono text-mono-md text-on-surface">
                Asia/Kolkata (IST)
              </dd>
            </div>
            <div className="py-3.5 flex items-center justify-between gap-4">
              <dt className="text-body-md text-on-surface-variant">Patient</dt>
              <dd className="text-body-md font-label text-on-surface">{patientName}</dd>
            </div>
          </dl>

          <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-3 pt-2">
            <Button
              type="button"
              variant="outline"
              size="lg"
              disabled={bookingMutation.isPending}
              onClick={() => setStep('select')}
            >
              Back / edit selection
            </Button>
            <Button
              type="button"
              size="lg"
              disabled={bookingMutation.isPending}
              onClick={() => bookingMutation.mutate(selectedSlot.slotStartAt)}
            >
              <Check className="w-4 h-4" aria-hidden="true" />
              <span>
                {bookingMutation.isPending ? 'Confirming...' : 'Confirm booking'}
              </span>
            </Button>
          </div>
        </Card>
      </main>
    );
  }

  return (
    <main className="flex-1 max-w-[1200px] w-full mx-auto px-4 lg:px-8 py-8 flex flex-col gap-6">
      {/* Doctor Summary Card (Stitch Layout) */}
      <Card className="p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        {doctorDetailQuery.isLoading ? (
          <div className="flex items-center gap-4">
            <Skeleton className="w-16 h-16 rounded-full" />
            <div className="flex flex-col gap-2">
              <Skeleton className="h-6 w-48" />
              <Skeleton className="h-4 w-36" />
            </div>
          </div>
        ) : doctorDetailQuery.isError ? (
          <Alert tone="error" className="w-full">
            {doctorDetailQuery.error instanceof ApiClientError
              ? doctorDetailQuery.error.message
              : 'Unable to load doctor details.'}
          </Alert>
        ) : (
          <div className="flex items-center gap-4">
            <Avatar name={doctor?.fullName ?? 'Doctor'} size="xl" tone="blue" />
            <div className="flex flex-col gap-0.5">
              <h1 className="font-headline text-headline-md text-on-surface">
                {doctor?.fullName ?? 'Select Doctor'}
              </h1>
              <p className="text-body-md text-on-surface-variant">
                {doctor?.specialization ?? 'Clinic Physician'} • 30-minute slots • Asia/Kolkata (IST)
              </p>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3 self-start sm:self-auto">
          {!routeDoctorId && activeDoctors.length > 1 ? (
            <label className="flex items-center gap-2">
              <span className="sr-only">Choose doctor</span>
              <Select
                aria-label="Choose doctor"
                value={effectiveDoctorId}
                onChange={(event) => navigate(`/patient/doctors/${event.target.value}`)}
                className="min-w-[200px]"
              >
                {activeDoctors.map((doc) => (
                  <option key={doc.id} value={doc.id}>
                    {doc.fullName} ({doc.specialization})
                  </option>
                ))}
              </Select>
            </label>
          ) : null}

          <Button asChild variant="subtle" size="md">
            <Link to="/patient/doctors">
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              <span>Change doctor</span>
            </Link>
          </Button>
        </div>
      </Card>

      {bookingConflictMessage ? (
        <Alert tone="warning" title="Selected slot could not be booked">
          {bookingConflictMessage} Availability has been refreshed below—please choose another open slot.
        </Alert>
      ) : null}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Date Selector (Left 4 Columns, 30-day IST Horizon) */}
        <Card tone="cream" className="lg:col-span-4 p-6 flex flex-col gap-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-headline text-headline-sm text-on-surface">
              Select date
            </h2>
            <span className="font-label text-label-md text-on-surface-variant">
              30-day horizon
            </span>
          </div>

          <div
            role="radiogroup"
            aria-label="Available booking dates"
            className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-2 gap-2.5 max-h-[360px] overflow-y-auto pr-1"
          >
            {horizonDates.map((option) => {
              const isSelected = option.dateIst === selectedDateIst;
              return (
                <button
                  key={option.dateIst}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  disabled={option.isSunday}
                  onClick={() => setSelectedDateIst(option.dateIst)}
                  className={cn(
                    'px-3.5 py-2.5 rounded-[12px] border text-left flex flex-col gap-0.5 transition-colors duration-120',
                    option.isSunday
                      ? 'border-outline-variant bg-surface-container text-outline cursor-not-allowed opacity-70'
                      : isSelected
                        ? 'border-primary bg-primary text-on-primary cursor-pointer'
                        : 'border-outline-variant bg-surface text-on-surface hover:bg-surface-container cursor-pointer',
                  )}
                >
                  <span
                    className={cn(
                      'font-label text-label-md',
                      option.isSunday
                        ? 'text-outline'
                        : isSelected
                          ? 'text-on-primary/85'
                          : 'text-on-surface-variant',
                    )}
                  >
                    {option.isSunday ? `${option.weekdayShort} (Closed)` : option.weekdayShort}
                  </span>
                  <span className="font-mono text-mono-md tabular-nums">
                    {option.dayMonthLabel}
                  </span>
                </button>
              );
            })}
          </div>
        </Card>

        {/* Time Slots (Right 8 Columns) */}
        <Card className="lg:col-span-8 p-6 flex flex-col gap-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-headline text-headline-sm text-on-surface">
                Available 30-minute slots
              </h2>
              <p className="text-body-sm text-on-surface-variant">
                {formatIstDate(selectedDateIst)} • Asia/Kolkata (IST)
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-body-sm text-on-surface-variant">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-3 rounded-full border border-outline-variant bg-surface inline-block" />
                Available
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-3 rounded-full bg-primary inline-block" />
                Selected
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-3 rounded-full bg-surface-container inline-block" />
                Unavailable
              </span>
            </div>
          </div>

          {slotsQuery.isLoading ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
              {Array.from({ length: 8 }).map((_, idx) => (
                <Skeleton key={idx} className="h-11 rounded-full" />
              ))}
            </div>
          ) : slotsQuery.isError ? (
            <Alert tone="error" title="Unable to load availability">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span>
                  {slotsQuery.error instanceof ApiClientError
                    ? slotsQuery.error.message
                    : 'Please try again.'}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    void slotsQuery.refetch();
                  }}
                >
                  Retry
                </Button>
              </div>
            </Alert>
          ) : slotsData?.isHoliday ? (
            <Alert tone="warning" title="Clinic closed for holiday">
              {slotsData.holidayScope === 'CLINIC'
                ? 'Clinic-wide holiday scheduled on this date. Please select another day.'
                : 'This physician has marked a holiday on this date. Please select another day.'}
            </Alert>
          ) : !slotsData || slotsData.slots.length === 0 ? (
            <EmptyState
              icon={Clock}
              title="No appointment slots published"
              description={
                slotsData?.availabilityNotice ||
                'No consulting hours are scheduled on this date. Please choose another working day.'
              }
              className="bg-surface-container-low"
            />
          ) : (
            <>
              {slotsData.availabilityNotice ? (
                <p className="text-body-sm text-on-surface-variant">
                  {slotsData.availabilityNotice}
                </p>
              ) : null}

              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                {slotsData.slots.map((slot) => {
                  const isSelected = selectedSlot?.slotStartAt === slot.slotStartAt;
                  const timeLabel = formatIstTime12h(slot.startTimeIst);
                  return (
                    <button
                      key={slot.slotStartAt}
                      type="button"
                      disabled={!slot.available}
                      aria-pressed={isSelected}
                      onClick={() => setSelectedSlot(slot)}
                      className={cn(
                        'px-3 py-2.5 rounded-full border font-mono text-mono-md tabular-nums transition-colors duration-120',
                        !slot.available
                          ? 'border-outline-variant bg-surface-container text-on-surface-variant line-through cursor-not-allowed opacity-70'
                          : isSelected
                            ? 'border-primary bg-primary text-on-primary cursor-pointer'
                            : 'border-outline-variant bg-surface text-on-surface hover:border-primary cursor-pointer',
                      )}
                    >
                      {timeLabel}
                    </button>
                  );
                })}
              </div>
            </>
          )}

          <div className="pt-4 border-t border-outline-variant flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <p className="text-body-md text-on-surface">
              {selectedSlot ? (
                <>
                  Selected:{' '}
                  <strong className="font-mono text-mono-md tabular-nums">
                    {formatIstDate(selectedDateIst)} •{' '}
                    {formatIstTime12h(selectedSlot.startTimeIst)} IST
                  </strong>
                </>
              ) : (
                <span className="text-on-surface-variant">
                  Choose an available 30-minute slot to continue.
                </span>
              )}
            </p>
            <Button
              type="button"
              size="md"
              disabled={!selectedSlot}
              onClick={() => setStep('confirm')}
              className="shrink-0"
            >
              <span>Continue booking</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </Button>
          </div>
        </Card>
      </div>
    </main>
  );
}
