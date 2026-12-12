import * as React from 'react';
import type { UserRole } from '@clinicflow/shared';
import { ShieldAlert } from 'lucide-react';
import { Link, Navigate, Outlet, useLocation } from 'react-router-dom';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { Skeleton } from '../../components/ui/Feedback';
import { useAuth } from './AuthContext';

export function getHomeRouteForRole(role: UserRole): string {
  return role === 'DOCTOR' ? '/doctor' : '/patient';
}

function AuthLoadingScreen(): React.ReactElement {
  return (
    <div
      role="status"
      aria-label="Verifying session"
      className="min-h-screen bg-background flex items-center justify-center px-4"
    >
      <Card className="w-full max-w-md p-6 sm:p-8 flex flex-col gap-4">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </Card>
    </div>
  );
}

export function RequireRole({
  allowedRole,
}: {
  allowedRole: UserRole;
}): React.ReactElement {
  const { user, isLoading } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return <AuthLoadingScreen />;
  }

  if (!user) {
    const loginPath = allowedRole === 'DOCTOR' ? '/doctor/login' : '/login';
    return <Navigate to={loginPath} replace state={{ from: location.pathname }} />;
  }

  if (user.role !== allowedRole) {
    const ownHome = getHomeRouteForRole(user.role);
    const ownLabel = user.role === 'DOCTOR' ? 'Doctor Workspace' : 'Patient Portal';

    return (
      <div className="min-h-screen bg-background flex items-center justify-center px-4 py-12">
        <Card className="max-w-md w-full p-6 sm:p-8 flex flex-col items-center text-center gap-4">
          <span className="w-12 h-12 rounded-full bg-warning-container text-on-warning-container flex items-center justify-center">
            <ShieldAlert className="w-6 h-6" aria-hidden="true" />
          </span>
          <div className="flex flex-col gap-1">
            <h1 className="font-headline text-headline-md text-on-surface">
              Access restricted
            </h1>
            <p className="text-body-md text-on-surface-variant">
              This workspace is reserved for {allowedRole === 'DOCTOR' ? 'clinic doctors' : 'patients'}. You are signed in to the {ownLabel}.
            </p>
          </div>
          <Button asChild className="mt-2">
            <Link to={ownHome}>Go to {ownLabel}</Link>
          </Button>
        </Card>
      </div>
    );
  }

  return <Outlet />;
}

export function PublicOnlyRoute(): React.ReactElement {
  const { user, isLoading } = useAuth();

  if (isLoading) {
    return <AuthLoadingScreen />;
  }

  if (user) {
    return <Navigate to={getHomeRouteForRole(user.role)} replace />;
  }

  return <Outlet />;
}

export function RootRedirect(): React.ReactElement {
  const { user, isLoading } = useAuth();

  if (isLoading) {
    return <AuthLoadingScreen />;
  }

  if (user) {
    return <Navigate to={getHomeRouteForRole(user.role)} replace />;
  }

  return <Navigate to="/login" replace />;
}
