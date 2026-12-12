import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cn } from '../../lib/cn';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'outline' | 'subtle' | 'danger' | 'success' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
  shape?: 'pill' | 'rounded';
  asChild?: boolean;
}

const variantClasses: Record<NonNullable<ButtonProps['variant']>, string> = {
  primary:
    'bg-primary text-on-primary hover:bg-primary-container focus-visible:ring-primary',
  outline:
    'bg-surface border border-outline-variant text-on-surface hover:bg-surface-container-low focus-visible:ring-primary',
  subtle:
    'bg-surface-container-low border border-outline-variant text-on-surface hover:bg-surface-container focus-visible:ring-primary',
  danger:
    'bg-error text-on-error hover:bg-on-error-container focus-visible:ring-error',
  success:
    'bg-success text-on-success hover:opacity-90 focus-visible:ring-success',
  ghost:
    'bg-transparent text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface focus-visible:ring-primary',
};

const sizeClasses: Record<NonNullable<ButtonProps['size']>, string> = {
  sm: 'px-3.5 py-1.5 min-h-9 text-label-md',
  md: 'px-5 py-2.5 min-h-10 text-label-md',
  lg: 'px-6 py-2.5 min-h-11 text-label-lg',
};

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant = 'primary',
      size = 'md',
      shape = 'pill',
      asChild = false,
      type = 'button',
      ...props
    },
    ref,
  ) => {
    const Comp = asChild ? Slot : 'button';
    return (
      <Comp
        ref={ref}
        type={asChild ? undefined : type}
        className={cn(
          'inline-flex items-center justify-center gap-2 font-label transition-colors duration-120 ease-out cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed',
          shape === 'pill' ? 'rounded-full' : 'rounded-[12px]',
          variantClasses[variant],
          sizeClasses[size],
          className,
        )}
        {...props}
      />
    );
  },
);

Button.displayName = 'Button';
