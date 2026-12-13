import * as React from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { registerPatientSchema } from '@clinicflow/shared';
import { useMutation } from '@tanstack/react-query';
import { Activity, Eye, EyeOff } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { Link, useNavigate } from 'react-router-dom';
import { z } from 'zod';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { FieldError, Input, Label } from '../../components/ui/Input';
import { ApiClientError } from '../../lib/apiClient';
import { registerPatientRequest } from './authApi';
import { useAuth } from './AuthContext';

const registerFormSchema = registerPatientSchema
  .extend({
    confirmPassword: z.string().min(1, 'Please confirm your password'),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

type RegisterFormValues = z.infer<typeof registerFormSchema>;

export function RegisterPage(): React.ReactElement {
  const navigate = useNavigate();
  const { setAuthenticatedUser, clearSessionExpired } = useAuth();
  const [showPassword, setShowPassword] = React.useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = React.useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<RegisterFormValues>({
    resolver: zodResolver(registerFormSchema),
    defaultValues: {
      fullName: '',
      email: '',
      phone: '',
      password: '',
      confirmPassword: '',
    },
  });

  const registerMutation = useMutation({
    mutationFn: (values: RegisterFormValues) => {
      const normalizedPhone = values.phone?.trim() ? values.phone.trim() : undefined;
      return registerPatientRequest({
        fullName: values.fullName.trim(),
        email: values.email.trim(),
        password: values.password,
        ...(normalizedPhone ? { phone: normalizedPhone } : {}),
      });
    },
    onSuccess: (user) => {
      clearSessionExpired();
      setAuthenticatedUser(user);
      navigate('/patient', { replace: true });
    },
  });

  const serverErrorMessage = React.useMemo(() => {
    if (!registerMutation.error) {
      return null;
    }
    if (registerMutation.error instanceof ApiClientError) {
      return registerMutation.error.message;
    }
    return 'Unable to create your account right now. Please try again.';
  }, [registerMutation.error]);

  const onSubmit = (values: RegisterFormValues): void => {
    registerMutation.mutate(values);
  };

  return (
    <div className="min-h-screen bg-background text-on-surface font-body flex flex-col justify-between">
      <main className="flex-1 flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-md flex flex-col gap-7">
          <div className="flex flex-col items-center text-center gap-3">
            <Link
              to="/login"
              className="inline-flex items-center gap-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-[12px]"
            >
              <span className="w-10 h-10 rounded-[12px] bg-primary text-on-primary flex items-center justify-center">
                <Activity className="w-5 h-5" aria-hidden="true" />
              </span>
              <span className="font-headline text-headline-md text-on-surface">
                ClinicFlow
              </span>
            </Link>
            <div className="flex flex-col gap-1">
              <h1 className="font-headline text-headline-lg text-on-surface">
                Create your patient account
              </h1>
              <p className="text-body-md text-on-surface-variant">
                Register to browse clinic doctors and book 30-minute appointments.
              </p>
            </div>
          </div>

          <Card className="p-6 sm:p-8 flex flex-col gap-6">
            {serverErrorMessage ? (
              <Alert tone="error">{serverErrorMessage}</Alert>
            ) : null}

            <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4" noValidate>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="reg-name">Full name</Label>
                <Input
                  id="reg-name"
                  type="text"
                  autoComplete="name"
                  placeholder="Enter your full name"
                  hasError={Boolean(errors.fullName)}
                  aria-describedby={errors.fullName ? 'reg-name-error' : undefined}
                  {...register('fullName')}
                />
                <FieldError id="reg-name-error" message={errors.fullName?.message} />
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="reg-email">Email address</Label>
                <Input
                  id="reg-email"
                  type="email"
                  autoComplete="email"
                  placeholder="name@domain.com"
                  hasError={Boolean(errors.email)}
                  aria-describedby={errors.email ? 'reg-email-error' : undefined}
                  {...register('email')}
                />
                <FieldError id="reg-email-error" message={errors.email?.message} />
              </div>

              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <Label htmlFor="reg-phone">Phone number</Label>
                  <span className="text-body-sm text-outline">Optional</span>
                </div>
                <Input
                  id="reg-phone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  placeholder="+91 98000 00000"
                  hasError={Boolean(errors.phone)}
                  aria-describedby={errors.phone ? 'reg-phone-error' : undefined}
                  {...register('phone', {
                    setValueAs: (value: unknown) =>
                      typeof value === 'string' && value.trim() === '' ? undefined : value,
                  })}
                />
                <FieldError id="reg-phone-error" message={errors.phone?.message} />
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="reg-password">Password</Label>
                <div className="relative flex items-center">
                  <Input
                    id="reg-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    placeholder="At least 10 characters"
                    className="pr-11"
                    hasError={Boolean(errors.password)}
                    aria-describedby={errors.password ? 'reg-password-error' : undefined}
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
                <FieldError id="reg-password-error" message={errors.password?.message} />
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="reg-confirm">Confirm password</Label>
                <div className="relative flex items-center">
                  <Input
                    id="reg-confirm"
                    type={showConfirmPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    placeholder="Re-enter your password"
                    className="pr-11"
                    hasError={Boolean(errors.confirmPassword)}
                    aria-describedby={errors.confirmPassword ? 'reg-confirm-error' : undefined}
                    {...register('confirmPassword')}
                  />
                  <button
                    type="button"
                    aria-label={
                      showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'
                    }
                    onClick={() => setShowConfirmPassword((prev) => !prev)}
                    className="absolute right-2 inline-flex items-center justify-center w-8 h-8 rounded-[8px] text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary cursor-pointer"
                  >
                    {showConfirmPassword ? (
                      <EyeOff className="w-4 h-4" aria-hidden="true" />
                    ) : (
                      <Eye className="w-4 h-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
                <FieldError
                  id="reg-confirm-error"
                  message={errors.confirmPassword?.message}
                />
              </div>

              <Button
                type="submit"
                size="lg"
                shape="rounded"
                className="mt-2 w-full"
                disabled={registerMutation.isPending}
              >
                {registerMutation.isPending ? 'Creating account...' : 'Create account'}
              </Button>
            </form>

            <div className="pt-4 border-t border-outline-variant text-center">
              <p className="text-body-sm text-on-surface-variant">
                Already have a patient account?{' '}
                <Link
                  to="/login"
                  className="font-label text-label-md text-primary hover:underline ml-1"
                >
                  Sign in
                </Link>
              </p>
            </div>
          </Card>
        </div>
      </main>

      <footer className="py-5 px-4 text-center">
        <p className="text-body-sm text-outline">
          ClinicFlow Healthcare Platform • Clinic Timezone: Asia/Kolkata (IST)
        </p>
      </footer>
    </div>
  );
}
