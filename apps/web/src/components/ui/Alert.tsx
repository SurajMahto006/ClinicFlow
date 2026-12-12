import * as React from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Info } from 'lucide-react';
import { cn } from '../../lib/cn';

export type AlertTone = 'error' | 'warning' | 'success' | 'info';

const toneStyles: Record<AlertTone, { container: string; icon: React.ComponentType<{ className?: string }> }> = {
  error: {
    container: 'border-error/30 bg-error-container text-on-error-container',
    icon: AlertCircle,
  },
  warning: {
    container: 'border-warning/30 bg-warning-container text-on-warning-container',
    icon: AlertTriangle,
  },
  success: {
    container: 'border-success/30 bg-success-container text-on-success-container',
    icon: CheckCircle2,
  },
  info: {
    container: 'border-secondary/25 bg-primary-soft text-on-primary-soft',
    icon: Info,
  },
};

export interface AlertProps {
  tone?: AlertTone;
  title?: string;
  children: React.ReactNode;
  className?: string;
  role?: 'alert' | 'status';
}

export function Alert({
  tone = 'info',
  title,
  children,
  className,
  role,
}: AlertProps): React.ReactElement {
  const config = toneStyles[tone];
  const Icon = config.icon;
  const effectiveRole = role ?? (tone === 'error' || tone === 'warning' ? 'alert' : 'status');

  return (
    <div
      role={effectiveRole}
      className={cn(
        'rounded-[12px] border px-4 py-3 flex items-start gap-3 text-body-sm',
        config.container,
        className,
      )}
    >
      <Icon className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
      <div className="flex flex-col gap-0.5 min-w-0">
        {title ? <p className="font-label text-label-md">{title}</p> : null}
        <div>{children}</div>
      </div>
    </div>
  );
}
