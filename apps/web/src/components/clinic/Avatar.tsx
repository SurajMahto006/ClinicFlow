import * as React from 'react';
import { cn } from '../../lib/cn';

function getInitials(name: string): string {
  const cleaned = name
    .replace(/^Dr\.?\s+/i, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (cleaned.length === 0) {
    return 'CF';
  }
  const first = cleaned[0]?.[0] ?? '';
  const last = cleaned.length > 1 ? cleaned[cleaned.length - 1]?.[0] ?? '' : '';
  return `${first}${last}`.toUpperCase() || 'CF';
}

const sizeMap = {
  sm: 'w-7 h-7 text-label-sm',
  md: 'w-10 h-10 text-label-md',
  lg: 'w-14 h-14 text-headline-sm',
  xl: 'w-16 h-16 text-headline-md',
} as const;

export function Avatar({
  name,
  size = 'md',
  tone = 'cream',
  className,
}: {
  name: string;
  size?: keyof typeof sizeMap;
  tone?: 'cream' | 'blue';
  className?: string;
}): React.ReactElement {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'rounded-full border border-outline-variant flex items-center justify-center font-headline font-semibold shrink-0 select-none',
        tone === 'blue'
          ? 'bg-primary-soft text-on-primary-soft'
          : 'bg-surface-container-low text-on-surface',
        sizeMap[size],
        className,
      )}
    >
      {getInitials(name)}
    </span>
  );
}
