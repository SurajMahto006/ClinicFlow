import * as React from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { loginSchema, type LoginInput } from '@clinicflow/shared';
import { useMutation } from '@tanstack/react-query';
import { Activity, Eye, EyeOff, ShieldCheck } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { FieldError, Input, Label } from '../../components/ui/Input';
import { ApiClientError } from '../../lib/apiClient';
import { loginRequest } from './authApi';
import { useAuth } from './AuthContext';
import { getHomeRouteForRole } from './RouteGuards';

export interface LoginPageProps {
  portalMode?: 'PATIENT' | 'DOCTOR';
}

export function LoginPage({
  portalMode = 'PATIENT',
}: LoginPageProps): React.ReactElement {
  const isDoctorMode = portalMode === 'DOCTOR';
  const navigate = useNavigate();
  const location = useLocation();
  const {
    setAuthenticatedUser,
    sessionExpired,
    passwordUpdated,
    clearSessionExpired,
    clearPasswordUpdated,
  } = useAuth();
  const [showPassword, setShowPassword] = React.useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: {
      email: '',
      password: '',
    },
  });

  const loginMutation = useMutation({
    mutationFn: loginRequest,
    onSuccess: (user) => {
      clearSessionExpired();
      clearPasswordUpdated();
      setAuthenticatedUser(user);
      const from = (location.state as { from?: string } | null)?.from;
      const defaultHome = getHomeRouteForRole(user.role);
      const isFromAllowed =
        from &&
        ((user.role === 'DOCTOR' && from.startsWith('/doctor') && from !== '/doctor/login') ||
          (user.role === 'PATIENT' && from.startsWith('/patient')));
      navigate(isFromAllowed ? from : defaultHome, { replace: true });
    },
  });

  const serverErrorMessage = React.useMemo(() => {
    if (!loginMutation.error) {
      return null;
    }
    if (loginMutation.error instanceof ApiClientError) {
      return loginMutation.error.message;
    }
    return 'Unable to sign in right now. Please try again.';
  }, [loginMutation.error]);

  const onSubmit = (values: LoginInput): void => {
    loginMutation.mutate(values);
  };

  return (
    <div className="min-h-screen bg-background text-on-surface font-body flex flex-col justify-between">
      <main className="flex-1 flex items-center justify-center px-4 py-12">
        <div className="w-full max-w-md flex flex-col gap-7">
          {/* Brand Header (Stitch Login Layout) */}
          <div className="flex flex-col items-center text-center gap-3">
            <Link
              to={isDoctorMode ? '/doctor/login' : '/login'}
              className="inline-flex items-center gap-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-[12px]"
            >
              <span className="w-10 h-10 rounded-[12px] bg-primary text-on-primary flex items-center justify-center">
                <Activity className="w-5 h-5" aria-hidden="true" />
              </span>
              {isDoctorMode ? (
                <div className="text-left">
                  <span className="font-headline text-headline-md text-on-surface block leading-none">
                    ClinicFlow
                  </span>
                  <span className="font-label text-label-sm text-primary uppercase tracking-wider">
                    Doctor Workspace
                  </span>
                </div>
              ) : (
                <span className="font-headline text-headline-md text-on-surface">
                  ClinicFlow
                </span>
              )}
            </Link>

            <div className="flex flex-col gap-1">
              <h1 className="font-headline text-headline-lg text-on-surface">
                {isDoctorMode ? 'Clinical sign in' : 'Welcome back'}
              </h1>
              <p className="text-body-md text-on-surface-variant">
                {isDoctorMode
                  ? 'Access your daily patient queue, consultation status, and clinic schedule.'
                  : 'Sign in to manage your clinic appointments and availability.'}
              </p>
            </div>
          </div>

          <Card className="p-6 sm:p-8 flex flex-col gap-6">
            {passwordUpdated ? (
              <Alert tone="success" title="Password updated">
                Your password has been updated and active sessions were signed out. Please sign in with your new password.
              </Alert>
            ) : null}

            {sessionExpired ? (
              <Alert tone="warning" title="Session expired">
                Your session expired or was signed out. Please sign in again to continue.
              </Alert>
            ) : null}

            {serverErrorMessage ? (
              <Alert tone="error">{serverErrorMessage}</Alert>
            ) : null}

            <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-5" noValidate>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="login-email">
                  {isDoctorMode ? 'Clinic email' : 'Email address'}
                </Label>
                <Input
                  id="login-email"
                  type="email"
                  autoComplete="email"
                  placeholder={isDoctorMode ? 'doctor@clinicflow.in' : 'name@domain.com'}
                  hasError={Boolean(errors.email)}
                  aria-describedby={errors.email ? 'login-email-error' : undefined}
                  {...register('email')}
                />
                <FieldError id="login-email-error" message={errors.email?.message} />
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="login-password">Password</Label>
                <div className="relative flex items-center">
                  <Input
                    id="login-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    placeholder="Enter your password"
                    className="pr-11"
                    hasError={Boolean(errors.password)}
                    aria-describedby={errors.password ? 'login-password-error' : undefined}
                    {...register('password')}
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-2 inline-flex items-center justify-center w-8 h-8 rounded-[8px] text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary cursor-pointer"
                  >
                    {showPassword ? (
                      <EyeOff className="w-4 h-4" aria-hidden="true" />
                    ) : (
                      <Eye className="w-4 h-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
                <FieldError id="login-password-error" message={errors.password?.message} />
              </div>

              <Button
                type="submit"
                size="lg"
                shape="rounded"
                className="w-full"
                disabled={loginMutation.isPending}
              >
                {isDoctorMode ? (
                  <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                ) : null}
                <span>
                  {loginMutation.isPending
                    ? 'Signing in...'
                    : isDoctorMode
                      ? 'Sign in to workspace'
                      : 'Sign in'}
                </span>
              </Button>
            </form>

            {!isDoctorMode ? (
              <div className="pt-4 border-t border-outline-variant text-center">
                <p className="text-body-sm text-on-surface-variant">
                  New to ClinicFlow?{' '}
                  <Link
                    to="/register"
                    className="font-label text-label-md text-primary hover:underline ml-1"
                  >
                    Create a patient account
                  </Link>
                </p>
              </div>
            ) : null}
          </Card>

          <p className="text-center text-body-sm text-outline">
            {isDoctorMode ? (
              <>
                Looking to book an appointment as a patient?{' '}
                <Link
                  to="/login"
                  className="font-label text-label-md text-on-surface-variant hover:text-primary underline ml-1"
                >
                  Go to Patient Login
                </Link>
              </>
            ) : (
              <>
                Are you a clinic physician?{' '}
                <Link
                  to="/doctor/login"
                  className="font-label text-label-md text-on-surface-variant hover:text-primary underline ml-1"
                >
                  Go to Doctor Login
                </Link>
              </>
            )}
          </p>
        </div>
      </main>

      <footer className="py-5 px-4 text-center">
        <p className="text-body-sm text-outline">
          {isDoctorMode
            ? 'ClinicFlow Clinical Operations • Timezone: Asia/Kolkata (IST)'
            : 'ClinicFlow Healthcare Platform • Clinic Timezone: Asia/Kolkata (IST)'}
        </p>
      </footer>
    </div>
  );
}
