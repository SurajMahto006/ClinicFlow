import * as React from 'react';
import { createBrowserRouter, Link, type RouteObject } from 'react-router-dom';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { Skeleton } from '../components/ui/Feedback';
import { AuthProvider } from '../features/auth/AuthContext';
import {
  PublicOnlyRoute,
  RequireRole,
  RootRedirect,
} from '../features/auth/RouteGuards';
import { DoctorLayout } from '../features/doctor/DoctorLayout';
import { DoctorScheduleLayout } from '../features/doctor/DoctorScheduleLayout';
import { PatientLayout } from '../features/patient/PatientLayout';

function lazyPage<TModule extends Record<string, unknown>, TKey extends keyof TModule>(
  loader: () => Promise<TModule>,
  exportName: TKey,
): React.LazyExoticComponent<React.ComponentType<Record<string, never>>> {
  return React.lazy(async () => {
    const mod = await loader();
    return {
      default: mod[exportName] as React.ComponentType<Record<string, never>>,
    };
  });
}

const LoginPage = React.lazy(() =>
  import('../features/auth/LoginPage').then((m) => ({ default: m.LoginPage })),
);
const RegisterPage = lazyPage(() => import('../features/auth/RegisterPage'), 'RegisterPage');
const ProfilePage = lazyPage(() => import('../features/auth/ProfilePage'), 'ProfilePage');

const PatientDashboardPage = lazyPage(
  () => import('../features/patient/PatientDashboardPage'),
  'PatientDashboardPage',
);
const DoctorDirectoryPage = lazyPage(
  () => import('../features/patient/DoctorDirectoryPage'),
  'DoctorDirectoryPage',
);
const DoctorAvailabilityPage = lazyPage(
  () => import('../features/patient/DoctorAvailabilityPage'),
  'DoctorAvailabilityPage',
);
const MyAppointmentsPage = lazyPage(
  () => import('../features/patient/MyAppointmentsPage'),
  'MyAppointmentsPage',
);

const DoctorDashboardPage = lazyPage(
  () => import('../features/doctor/DoctorDashboardPage'),
  'DoctorDashboardPage',
);
const DailyQueuePage = lazyPage(() => import('../features/doctor/DailyQueuePage'), 'DailyQueuePage');
const AppointmentDetailsPage = lazyPage(
  () => import('../features/doctor/AppointmentDetailsPage'),
  'AppointmentDetailsPage',
);
const WeeklySchedulePage = lazyPage(
  () => import('../features/doctor/WeeklySchedulePage'),
  'WeeklySchedulePage',
);
const ScheduleExceptionsPage = lazyPage(
  () => import('../features/doctor/ScheduleExceptionsPage'),
  'ScheduleExceptionsPage',
);
const HolidaysAndBlocksPage = lazyPage(
  () => import('../features/doctor/HolidaysAndBlocksPage'),
  'HolidaysAndBlocksPage',
);

function RouteLoadingFallback(): React.ReactElement {
  return (
    <div
      className="min-h-[40vh] w-full max-w-[1200px] mx-auto px-4 lg:px-8 py-10 flex flex-col gap-4"
      aria-label="Loading page"
    >
      <Skeleton className="h-10 w-64" />
      <Skeleton className="h-44 w-full" />
    </div>
  );
}

function withSuspense(element: React.ReactElement): React.ReactElement {
  return <React.Suspense fallback={<RouteLoadingFallback />}>{element}</React.Suspense>;
}

function NotFoundPage(): React.ReactElement {
  return (
    <div className="min-h-screen bg-background flex items-center justify-center px-4 py-12">
      <Card className="max-w-md w-full p-6 sm:p-8 text-center flex flex-col items-center gap-4">
        <span className="px-3 py-1 rounded-full bg-surface-container-low border border-outline-variant font-mono text-mono-sm text-outline">
          404
        </span>
        <h1 className="font-headline text-headline-md text-on-surface">
          Page not found
        </h1>
        <p className="text-body-md text-on-surface-variant">
          The requested ClinicFlow page does not exist or has moved.
        </p>
        <Button asChild className="mt-2">
          <Link to="/">Return to ClinicFlow</Link>
        </Button>
      </Card>
    </div>
  );
}

export function AppProvidersWrapper({
  children,
}: {
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <ErrorBoundary>
      <AuthProvider>{children}</AuthProvider>
    </ErrorBoundary>
  );
}

export const appRoutes: RouteObject[] = [
  {
    path: '/',
    element: <RootRedirect />,
  },
  {
    element: <PublicOnlyRoute />,
    children: [
      {
        path: '/login',
        element: withSuspense(<LoginPage portalMode="PATIENT" />),
      },
      {
        path: '/doctor/login',
        element: withSuspense(<LoginPage portalMode="DOCTOR" />),
      },
      {
        path: '/register',
        element: withSuspense(<RegisterPage />),
      },
    ],
  },
  {
    path: '/patient',
    element: <RequireRole allowedRole="PATIENT" />,
    children: [
      {
        element: <PatientLayout />,
        children: [
          { index: true, element: withSuspense(<PatientDashboardPage />) },
          { path: 'doctors', element: withSuspense(<DoctorDirectoryPage />) },
          { path: 'doctors/:doctorId', element: withSuspense(<DoctorAvailabilityPage />) },
          { path: 'book', element: withSuspense(<DoctorAvailabilityPage />) },
          { path: 'appointments', element: withSuspense(<MyAppointmentsPage />) },
          { path: 'profile', element: withSuspense(<ProfilePage />) },
        ],
      },
    ],
  },
  {
    path: '/doctor',
    element: <RequireRole allowedRole="DOCTOR" />,
    children: [
      {
        element: <DoctorLayout />,
        children: [
          { index: true, element: withSuspense(<DoctorDashboardPage />) },
          { path: 'queue', element: withSuspense(<DailyQueuePage />) },
          { path: 'appointments/:appointmentId', element: withSuspense(<AppointmentDetailsPage />) },
          {
            path: 'schedule',
            element: <DoctorScheduleLayout />,
            children: [
              { index: true, element: withSuspense(<WeeklySchedulePage />) },
              { path: 'exceptions', element: withSuspense(<ScheduleExceptionsPage />) },
              { path: 'holidays', element: withSuspense(<HolidaysAndBlocksPage />) },
            ],
          },
          { path: 'profile', element: withSuspense(<ProfilePage />) },
        ],
      },
    ],
  },
  {
    path: '*',
    element: <NotFoundPage />,
  },
];

export const router = createBrowserRouter(appRoutes);
