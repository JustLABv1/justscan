import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

/** One area of the dashboard. */
export function DashboardPanel({ className, ...props }: ComponentProps<'section'>) {
  return (
    <section
      className={cn('relative min-w-0 overflow-hidden rounded-xl border bg-card', className)}
      {...props}
    />
  );
}
