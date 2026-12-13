import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  CalendarCheck,
  CalendarDays,
  CalendarPlus,
  Clock,
  Stethoscope,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { Avatar } from '../../components/clinic/Avatar';
import { StatusBadge } from '../../components/clinic/StatusBadge';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { EmptyState, Skeleton } from '../../components/ui/Feedback';
import { formatIstDate, formatIstShortDayMonth, formatIstTime12h } from '../../lib/timezone';
import { getDisplayName } from '../auth/authApi';
import { useAuth } from '../auth/AuthContext';
import { listPatientAppointments, patientKeys } from './patientApi';

export function PatientDashboardPage(): React.ReactElement {
  const { user } = useAuth();
  const displayName = user ? getDisplayName(user) : 'Patient';
  const firstName = displayName.split(' ')[0] || displayName;

  const upcomingQuery = useQuery({
    queryKey: patientKeys.appointments({ scope: 'upcoming', page: 1, pageSize: 5 }),
    queryFn: ({ signal }) =>
      listPatientAppointments({ scope: 'upcoming', page: 1, pageSize: 5 }, signal),
  });

  const historyQuery = useQuery({
    queryKey: patientKeys.appointments({ scope: 'history', page: 1, pageSize: 3 }),
    queryFn: ({ signal }) =>
      listPatientAppointments({ scope: 'history', page: 1, pageSize: 3 }, signal),
  });

  const upcomingAppointments = upcomingQuery.data?.appointments ?? [];
  const recentHistory = historyQuery.data?.appointments ?? [];
  const nextAppointment = upcomingAppointments[0] ?? null;

  return (
    <main className="flex-1 max-w-[1380px] w-full mx-auto px-4 lg:px-8 py-6 grid grid-cols-1 lg:grid-cols-[320px_minmax(0,1fr)_320px] gap-6 items-start">
      {/* LEFT COLUMN: Upcoming & Recent Appointments (Stitch Layout) */}
      <Card tone="cream" className="p-5 flex flex-col gap-5">
        <div className="flex items-center justify-between">
          <h2 className="font-headline text-headline-sm text-on-surface">
            Appointments
          </h2>
          <Link
            to="/patient/appointments"
            className="font-label text-label-md text-on-surface-variant hover:text-on-surface underline"
          >
            See all
          </Link>
        </div>

        <div className="flex flex-col gap-2.5">
          <span className="font-label text-label-md text-outline">Upcoming</span>
          {upcomingQuery.isLoading ? (
            <>
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
            </>
          ) : upcomingQuery.isError ? (
            <Alert tone="error">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>Unable to load upcoming appointments.</span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    void upcomingQuery.refetch();
                  }}
                >
                  Retry
                </Button>
              </div>
            </Alert>
          ) : upcomingAppointments.length === 0 ? (
            <p className="text-body-sm text-on-surface-variant py-2">
              No upcoming appointments scheduled.
            </p>
          ) : (
            upcomingAppointments.slice(0, 3).map((appt) => {
              const docName = appt.doctor?.fullName ?? 'Clinic Physician';
              return (
                <Link
                  key={appt.id}
                  to="/patient/appointments"
                  className="p-3 rounded-[12px] bg-surface border border-outline-variant flex items-center justify-between gap-3 hover:bg-surface-container-low transition-colors duration-120 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar name={docName} size="md" />
                    <div className="min-w-0">
                      <p className="font-title text-title-md text-on-surface truncate">
                        {docName}
                      </p>
                      <p className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                        {formatIstShortDayMonth(appt.dateIst)} • {formatIstTime12h(appt.startTimeIst)}
                      </p>
                    </div>
                  </div>
                  <StatusBadge status={appt.status} size="sm" />
                </Link>
              );
            })
          )}
        </div>

        <div className="flex flex-col gap-2.5 pt-3 border-t border-outline-variant">
          <span className="font-label text-label-md text-outline">Recent history</span>
          {historyQuery.isLoading ? (
            <Skeleton className="h-14 w-full" />
          ) : historyQuery.isError ? (
            <Alert tone="error">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>Unable to load appointment history.</span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    void historyQuery.refetch();
                  }}
                >
                  Retry
                </Button>
              </div>
            </Alert>
          ) : recentHistory.length === 0 ? (
            <p className="text-body-sm text-on-surface-variant py-1">
              No past consultations yet.
            </p>
          ) : (
            recentHistory.map((appt) => {
              const docName = appt.doctor?.fullName ?? 'Clinic Physician';
              return (
                <Link
                  key={appt.id}
                  to="/patient/appointments?scope=history"
                  className="p-3 rounded-[12px] bg-surface/70 border border-outline-variant flex items-center justify-between gap-3 hover:bg-surface-container-low transition-colors duration-120 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar name={docName} size="md" />
                    <div className="min-w-0">
                      <p className="font-label text-label-md text-on-surface truncate">
                        {docName}
                      </p>
                      <p className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                        {formatIstShortDayMonth(appt.dateIst)} • {formatIstTime12h(appt.startTimeIst)}
                      </p>
                    </div>
                  </div>
                  <StatusBadge status={appt.status} size="sm" />
                </Link>
              );
            })
          )}
        </div>
      </Card>

      {/* CENTER COLUMN: Welcome & Next Appointment Highlight */}
      <section aria-label="Welcome and Next Appointment" className="flex flex-col gap-6">
        <Card as="article" className="p-6 flex flex-col gap-6">
          <div className="flex flex-col gap-1">
            <h1 className="font-headline text-headline-lg text-on-surface">
              Welcome, {firstName}
            </h1>
            <p className="text-body-md text-on-surface-variant">
              Manage your upcoming clinic visits or schedule a new 30-minute consultation.
            </p>
          </div>

          {upcomingQuery.isLoading ? (
            <Skeleton className="h-44 w-full rounded-md" />
          ) : nextAppointment ? (
            <div className="rounded-md bg-surface-container-low border border-outline-variant p-5 flex flex-col gap-4">
              <div className="flex items-center justify-between gap-2">
                <span className="font-label text-label-md text-on-surface-variant uppercase tracking-wide">
                  Next appointment
                </span>
                <StatusBadge status={nextAppointment.status} />
              </div>

              <div className="flex items-center gap-4">
                <Avatar
                  name={nextAppointment.doctor?.fullName ?? 'Doctor'}
                  size="lg"
                  tone="blue"
                />
                <div className="flex flex-col gap-0.5 min-w-0">
                  <h2 className="font-title text-title-md text-on-surface truncate">
                    {nextAppointment.doctor?.fullName ?? 'Clinic Physician'}
                  </h2>
                  <p className="text-body-sm text-on-surface-variant">
                    {nextAppointment.doctor?.specialization ?? 'Consultation'}
                  </p>
                  <p className="font-mono text-mono-sm text-on-surface tabular-nums mt-1">
                    {formatIstDate(nextAppointment.dateIst)} •{' '}
                    {formatIstTime12h(nextAppointment.startTimeIst)} –{' '}
                    {formatIstTime12h(nextAppointment.endTimeIst)} IST
                  </p>
                </div>
              </div>

              <div className="pt-3 border-t border-outline-variant flex flex-wrap items-center justify-between gap-3">
                <Link
                  to="/patient/appointments"
                  className="font-label text-label-md text-on-surface hover:underline"
                >
                  Manage or cancel
                </Link>
                <span className="font-mono text-mono-sm text-outline">Asia/Kolkata</span>
              </div>
            </div>
          ) : (
            <EmptyState
              icon={CalendarCheck}
              title="No upcoming visits"
              description="Browse clinic physicians to view available 30-minute slots in Asia/Kolkata (IST)."
              className="bg-surface-container-low"
            />
          )}

          <div className="flex flex-wrap items-center gap-3">
            <Button asChild size="lg">
              <Link to="/patient/doctors">
                <CalendarPlus className="w-4 h-4" aria-hidden="true" />
                <span>Book appointment</span>
              </Link>
            </Button>
            <Button asChild variant="outline" size="lg">
              <Link to="/patient/appointments">
                <CalendarDays className="w-4 h-4" aria-hidden="true" />
                <span>My appointments</span>
              </Link>
            </Button>
          </div>
        </Card>
      </section>

      {/* RIGHT COLUMN: Quick Booking, Clinic Guidance & Account */}
      <aside aria-label="Quick Actions and Account" className="flex flex-col gap-6">
        <Card as="article" className="p-6 flex flex-col gap-4">
          <h3 className="font-headline text-headline-sm text-on-surface">Quick booking</h3>
          <div className="flex flex-col gap-2.5">
            <Link
              to="/patient/doctors"
              className="p-3.5 rounded-[12px] bg-surface-container-low hover:bg-surface-container border border-outline-variant flex items-center justify-between gap-3 transition-colors duration-120"
            >
              <div className="flex items-center gap-3">
                <span className="w-9 h-9 rounded-full bg-surface flex items-center justify-center text-on-surface">
                  <Stethoscope className="w-4 h-4" aria-hidden="true" />
                </span>
                <span className="font-label text-label-md text-on-surface">
                  Browse clinic doctors
                </span>
              </div>
              <ArrowRight className="w-4 h-4 text-outline" aria-hidden="true" />
            </Link>

            <Link
              to="/patient/book"
              className="p-3.5 rounded-[12px] bg-surface-container-low hover:bg-surface-container border border-outline-variant flex items-center justify-between gap-3 transition-colors duration-120"
            >
              <div className="flex items-center gap-3">
                <span className="w-9 h-9 rounded-full bg-surface flex items-center justify-center text-on-surface">
                  <Clock className="w-4 h-4" aria-hidden="true" />
                </span>
                <span className="font-label text-label-md text-on-surface">
                  Check 30-min availability
                </span>
              </div>
              <ArrowRight className="w-4 h-4 text-outline" aria-hidden="true" />
            </Link>
          </div>
        </Card>

        <Card as="article" tone="cream" className="p-6 flex flex-col gap-2.5">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-on-surface" aria-hidden="true" />
            <h3 className="font-headline text-headline-sm text-on-surface">
              Clinic hours
            </h3>
          </div>
          <p className="text-body-sm text-on-surface-variant">
            {nextAppointment
              ? `Please arrive 10 minutes before your ${formatIstTime12h(nextAppointment.startTimeIst)} IST appointment with ${nextAppointment.doctor?.fullName ?? 'your doctor'}.`
              : 'Consultations are booked in 30-minute intervals, Monday through Saturday from 09:00 AM to 05:00 PM IST (30-day advance horizon).'}
          </p>
        </Card>

        <Card as="article" className="p-6 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h3 className="font-headline text-headline-sm text-on-surface">Account</h3>
            <Link
              to="/patient/profile"
              className="font-label text-label-md text-on-surface-variant hover:text-on-surface underline"
            >
              View profile
            </Link>
          </div>
          <div className="flex flex-col gap-1 text-body-sm text-on-surface-variant">
            <span className="font-label text-label-md text-on-surface">{displayName}</span>
            <span>{user?.email}</span>
            {user?.patientProfile?.phone ? (
              <span className="font-mono text-mono-sm tabular-nums">
                {user.patientProfile.phone}
              </span>
            ) : null}
          </div>
        </Card>
      </aside>
    </main>
  );
}
