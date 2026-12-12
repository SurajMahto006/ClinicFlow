import * as React from 'react';
import { cn } from '../../lib/cn';

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  hasError?: boolean;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, hasError = false, ...props }, ref) => (
    <input
      ref={ref}
      aria-invalid={hasError ? 'true' : props['aria-invalid']}
      className={cn(
        'w-full rounded-[12px] border bg-surface px-3.5 py-2.5 text-body-md text-on-surface placeholder:text-outline focus:outline-none focus:ring-2 transition-colors duration-120 disabled:bg-surface-container-low disabled:text-on-surface-variant disabled:cursor-not-allowed',
        hasError
          ? 'border-error focus:border-error focus:ring-error/20'
          : 'border-outline-variant focus:border-primary focus:ring-primary/20',
        className,
      )}
      {...props}
    />
  ),
);

Input.displayName = 'Input';

export interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  hasError?: boolean;
}

export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  ({ className, hasError = false, children, ...props }, ref) => (
    <select
      ref={ref}
      aria-invalid={hasError ? 'true' : props['aria-invalid']}
      className={cn(
        'w-full rounded-[12px] border bg-surface px-3.5 py-2.5 text-body-md text-on-surface focus:outline-none focus:ring-2 transition-colors duration-120 disabled:bg-surface-container-low disabled:text-on-surface-variant disabled:cursor-not-allowed',
        hasError
          ? 'border-error focus:border-error focus:ring-error/20'
          : 'border-outline-variant focus:border-primary focus:ring-primary/20',
        className,
      )}
      {...props}
    >
      {children}
    </select>
  ),
);

Select.displayName = 'Select';

export function Label({
  className,
  ...props
}: React.LabelHTMLAttributes<HTMLLabelElement>): React.ReactElement {
  return (
    <label
      className={cn('font-label text-label-md text-on-surface', className)}
      {...props}
    />
  );
}

export function FieldError({
  id,
  message,
}: {
  id?: string;
  message?: string;
}): React.ReactElement | null {
  if (!message) {
    return null;
  }
  return (
    <span id={id} role="alert" className="text-body-sm text-error">
      {message}
    </span>
  );
}
