import * as React from 'react';
import { cn } from '../../lib/cn';

export interface CardProps extends React.HTMLAttributes<HTMLElement> {
  tone?: 'white' | 'cream';
  as?: 'section' | 'article' | 'div';
}

export function Card({
  className,
  tone = 'white',
  as = 'section',
  ...props
}: CardProps): React.ReactElement {
  const Component = as;
  return (
    <Component
      className={cn(
        'border border-outline-variant rounded-md',
        tone === 'cream' ? 'bg-surface-container-low' : 'bg-surface shadow-[0_2px_12px_rgba(22,22,22,0.04)]',
        className,
      )}
      {...props}
    />
  );
}
