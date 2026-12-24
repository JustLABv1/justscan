import type { ReactNode } from 'react';

import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';

/**
 * The frame of every overview page: one surface that holds the toolbar, the
 * list or table, and its pager. Put a `ListToolbar` first.
 */
export function ListPanel({ children, className }: { children: ReactNode; className?: string }) {
  return <Card className={cn('gap-0 overflow-hidden py-0', className)}>{children}</Card>;
}

/** Search on the left, quick filters next to it, everything else on the right. */
export function ListToolbar({
  search,
  filters,
  children,
}: {
  search?: ReactNode;
  /** Usually `FilterChips`. */
  filters?: ReactNode;
  /** Selects, a sort order, or a "Clear" button. */
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border p-3">
      {search ? <div className="w-full sm:w-72 [&>*]:w-full">{search}</div> : null}
      {filters}
      {children ? (
        <div className="flex flex-wrap items-center gap-2 sm:ml-auto">{children}</div>
      ) : null}
    </div>
  );
}
