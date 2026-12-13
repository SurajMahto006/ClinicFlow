import * as React from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { changePasswordSchema } from '@clinicflow/shared';
import { useMutation } from '@tanstack/react-query';
import { Eye, EyeOff, KeyRound, LogOut, ShieldCheck } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Avatar } from '../../components/clinic/Avatar';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { FieldError, Input, Label } from '../../components/ui/Input';
import { ApiClientError } from '../../lib/apiClient';
import { changePasswordRequest, getDisplayName } from './authApi';
import { useAuth } from './AuthContext';

const changePasswordFormSchema = changePasswordSchema
  .extend({
    confirmNewPassword: z.string().min(1, 'Please confirm your new password'),
  })
  .refine((data) => data.newPassword === data.confirmNewPassword, {
    message: 'New passwords do not match',
    path: ['confirmNewPassword'],
  });

type ChangePasswordFormValues = z.infer<typeof changePasswordFormSchema>;

export function ProfilePage(): React.ReactElement {
  const { user, signOut, isSigningOut, completePasswordChange } = useAuth();
  const [showCurrentPassword, setShowCurrentPassword] = React.useState(false);
  const [showNewPassword, setShowNewPassword] = React.useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = React.useState(false);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<ChangePasswordFormValues>({
    resolver: zodResolver(changePasswordFormSchema),
    defaultValues: {
      currentPassword: '',
      newPassword: '',
      confirmNewPassword: '',
    },
  });

  const passwordMutation = useMutation({
    mutationFn: (values: ChangePasswordFormValues) =>
      changePasswordRequest({
        currentPassword: values.currentPassword,
        newPassword: values.newPassword,
      }),
    onSuccess: () => {
      reset();
      completePasswordChange();
    },
  });

  if (!user) {
    return <></>;
  }

  const displayName = getDisplayName(user);
  const isDoctor = user.role === 'DOCTOR';

  const errorMessage =
    passwordMutation.error instanceof ApiClientError
      ? passwordMutation.error.message
      : passwordMutation.error
        ? 'Unable to update password right now.'
        : null;

  return (
    <main className="flex-1 max-w-3xl w-full mx-auto px-4 lg:px-8 py-8 flex flex-col gap-6">
      <Card className="p-6 flex flex-col gap-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <Avatar name={displayName} size="lg" tone="blue" />
            <div className="flex flex-col gap-0.5">
              <h1 className="font-headline text-headline-md text-on-surface">
                {displayName}
              </h1>
              <p className="text-body-sm text-on-surface-variant">
                {isDoctor
                  ? `${user.doctorProfile?.specialization ?? 'Clinic Physician'} • Doctor Workspace`
                  : 'Patient Account • Clinic Timezone: Asia/Kolkata (IST)'}
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-primary-soft text-on-primary-soft font-label text-label-md">
            <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{isDoctor ? 'Verified Physician' : 'Patient'}</span>
          </span>
        </div>

        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4 border-t border-outline-variant">
          <div className="flex flex-col gap-1">
            <dt className="font-label text-label-md text-outline">Full name</dt>
            <dd className="text-body-md text-on-surface">{displayName}</dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="font-label text-label-md text-outline">Email address</dt>
            <dd className="text-body-md text-on-surface">{user.email}</dd>
          </div>
          {!isDoctor ? (
            <div className="flex flex-col gap-1">
              <dt className="font-label text-label-md text-outline">Phone number</dt>
              <dd className="font-mono text-mono-md text-on-surface tabular-nums">
                {user.patientProfile?.phone ?? 'Not provided'}
              </dd>
            </div>
          ) : (
            <>
              <div className="flex flex-col gap-1">
                <dt className="font-label text-label-md text-outline">Specialization</dt>
                <dd className="text-body-md text-on-surface">
                  {user.doctorProfile?.specialization ?? '—'}
                </dd>
              </div>
              <div className="flex flex-col gap-1">
                <dt className="font-label text-label-md text-outline">Qualifications</dt>
                <dd className="text-body-md text-on-surface">
                  {user.doctorProfile?.qualifications ?? 'Not listed'}
                </dd>
              </div>
              <div className="flex flex-col gap-1 sm:col-span-2">
                <dt className="font-label text-label-md text-outline">Accepting bookings</dt>
                <dd className="text-body-md text-on-surface">
                  {user.doctorProfile?.isAcceptingBookings ? 'Yes' : 'Paused'}
                </dd>
              </div>
            </>
          )}
        </dl>
      </Card>

      <Card className="p-6 flex flex-col gap-5">
        <div className="flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-on-surface" aria-hidden="true" />
          <h2 className="font-headline text-headline-sm text-on-surface">
            Change password
          </h2>
        </div>

        {errorMessage ? <Alert tone="error">{errorMessage}</Alert> : null}

        <form
          onSubmit={handleSubmit((values) => {
            passwordMutation.mutate(values);
          })}
          className="grid grid-cols-1 sm:grid-cols-2 gap-4"
          noValidate
        >
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <Label htmlFor="current-password">Current password</Label>
            <div className="relative flex items-center">
              <Input
                id="current-password"
                type={showCurrentPassword ? 'text' : 'password'}
                autoComplete="current-password"
                className="pr-11"
                hasError={Boolean(errors.currentPassword)}
                aria-describedby={
                  errors.currentPassword ? 'current-password-error' : undefined
                }
                {...register('currentPassword')}
              />
              <button
                type="button"
                aria-label={
                  showCurrentPassword ? 'Hide current password' : 'Show current password'
                }
                onClick={() => setShowCurrentPassword((prev) => !prev)}
                className="absolute right-2 inline-flex items-center justify-center w-8 h-8 rounded-[8px] text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary cursor-pointer"
              >
                {showCurrentPassword ? (
                  <EyeOff className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Eye className="w-4 h-4" aria-hidden="true" />
                )}
              </button>
            </div>
            <FieldError
              id="current-password-error"
              message={errors.currentPassword?.message}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="new-password">New password</Label>
            <div className="relative flex items-center">
              <Input
                id="new-password"
                type={showNewPassword ? 'text' : 'password'}
                autoComplete="new-password"
                placeholder="At least 10 characters"
                className="pr-11"
                hasError={Boolean(errors.newPassword)}
                aria-describedby={errors.newPassword ? 'new-password-error' : undefined}
                {...register('newPassword')}
              />
              <button
                type="button"
                aria-label={showNewPassword ? 'Hide new password' : 'Show new password'}
                onClick={() => setShowNewPassword((prev) => !prev)}
                className="absolute right-2 inline-flex items-center justify-center w-8 h-8 rounded-[8px] text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary cursor-pointer"
              >
                {showNewPassword ? (
                  <EyeOff className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Eye className="w-4 h-4" aria-hidden="true" />
                )}
              </button>
            </div>
            <FieldError id="new-password-error" message={errors.newPassword?.message} />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="confirm-new-password">Confirm new password</Label>
            <div className="relative flex items-center">
              <Input
                id="confirm-new-password"
                type={showConfirmPassword ? 'text' : 'password'}
                autoComplete="new-password"
                placeholder="Re-enter your new password"
                className="pr-11"
                hasError={Boolean(errors.confirmNewPassword)}
                aria-describedby={
                  errors.confirmNewPassword ? 'confirm-new-password-error' : undefined
                }
                {...register('confirmNewPassword')}
              />
              <button
                type="button"
                aria-label={
                  showConfirmPassword
                    ? 'Hide confirm new password'
                    : 'Show confirm new password'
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
              id="confirm-new-password-error"
              message={errors.confirmNewPassword?.message}
            />
          </div>

          <div className="sm:col-span-2 flex justify-end pt-1">
            <Button type="submit" disabled={passwordMutation.isPending}>
              {passwordMutation.isPending ? 'Updating...' : 'Update password'}
            </Button>
          </div>
        </form>
      </Card>

      <Card className="p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex flex-col gap-0.5">
          <h2 className="font-headline text-headline-sm text-on-surface">Session</h2>
          <p className="text-body-sm text-on-surface-variant">
            Sign out of your ClinicFlow session on this browser.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={isSigningOut}
          onClick={() => {
            void signOut();
          }}
          className="border-error/40 text-error hover:bg-error-container/40 self-start sm:self-auto"
        >
          <LogOut className="w-4 h-4" aria-hidden="true" />
          <span>{isSigningOut ? 'Signing out...' : 'Sign out'}</span>
        </Button>
      </Card>
    </main>
  );
}
