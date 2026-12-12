import * as React from 'react';
import type { AppointmentStatus } from '@clinicflow/shared';
import {
  CalendarCheck,
  CheckCircle2,
  Clock,
  Stethoscope,
  XCircle,
} from 'lucide-react';
import { cn } from '../../lib/cn';

const STATUS_CONFIG: Record<
  AppointmentStatus,
  {
    label: string;
    classes: string;
    Icon: React.ComponentType<{ className?: string }>;
  }
> = {
  BOOKED: {
    label: 'Booked',
    classes: 'bg-primary-soft text-on-primary-soft',
    Icon: CalendarCheck,
  },
  CHECKED_IN: {
    label: 'Checked In',
    classes: 'bg-warning-container text-on-warning-container',
    Icon: Clock,
  },
  IN_PROGRESS: {
    label: 'In Progress',
    classes: 'bg-secondary-container text-on-secondary-container',
    Icon: Stethoscope,
  },
  COMPLETED: {
    label: 'Completed',
    classes: 'bg-success-container text-on-success-container',
    Icon: CheckCircle2,
  },
  CANCELLED: {
    label: 'Cancelled',
    classes: 'bg-error-container text-on-error-container',
    Icon: XCircle,
  },
};

export function StatusBadge({
  status,
  size = 'md',
  className,
}: {
  status: AppointmentStatus;
  size?: 'sm' | 'md';
  className?: string;
}): React.ReactElement {
  const cfg = STATUS_CONFIG[status];
  const Icon = cfg.Icon;

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full font-label shrink-0',
        size === 'sm' ? 'px-2 py-0.5 text-label-sm' : 'px-2.5 py-1 text-label-md',
        cfg.classes,
        className,
      )}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{cfg.label}</span>
    </span>
  );
}
