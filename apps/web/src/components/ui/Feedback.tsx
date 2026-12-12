import * as React from 'react';
import { cn } from '../../lib/cn';

export function Skeleton({ className }: { className?: string }): React.ReactElement {
  return (
    <div
      aria-hidden="true"
      className={cn('animate-pulse rounded-[12px] bg-surface-container', className)}
    />
  );
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  className,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  description: string;
  action?: React.ReactNode;
  className?: string;
}): React.ReactElement {
  return (
    <section
      className={cn(
        'bg-surface border border-outline-variant rounded-md p-8 sm:p-10 text-center flex flex-col items-center gap-3',
        className,
      )}
    >
      <span className="w-12 h-12 rounded-full bg-surface-container-low border border-outline-variant flex items-center justify-center text-outline">
        <Icon className="w-5 h-5" aria-hidden="true" />
      </span>
      <div className="flex flex-col gap-1 max-w-md">
        <h3 className="font-headline text-headline-sm text-on-surface">{title}</h3>
        <p className="text-body-md text-on-surface-variant">{description}</p>
      </div>
      {action ? <div className="pt-2">{action}</div> : null}
    </section>
  );
}
