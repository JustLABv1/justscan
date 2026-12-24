'use client';

import Link from 'next/link';
import * as React from 'react';

import { cn } from '@/lib/utils';

/**
 * One table-like list for configured things (registries, repositories, status
 * pages, tags). Every item is one row with fixed columns: what it is, its
 * facts, its state, and its menu. Use `ResourceList` for lists inside a card.
 */
function ResourceGridRoot({
  className,
  children,
  ...props
}: React.ComponentProps<'ul'> & { 'aria-label': string }) {
  return (
    <ul
      data-slot="resource-grid"
      className={cn('@container divide-y divide-border', className)}
      {...props}
    >
      {children}
    </ul>
  );
}

export type ResourceCardProps = {
  /** Small leading mark: a status dot, a colour swatch, or an icon. */
  media?: React.ReactNode;
  title: React.ReactNode;
  /** Full text for the title tooltip when `title` is not a plain string. */
  titleTooltip?: string;
  /** One muted line under the title, e.g. a URL. */
  description?: React.ReactNode;
  /** Chips and short facts in the middle column. */
  children?: React.ReactNode;
  /** A RowActionsMenu or buttons, always last. */
  actions?: React.ReactNode;
  /** Configuration and live status in the right column. */
  footer?: React.ReactNode;
  href?: string;
  onClick?: () => void;
  className?: string;
};

const ROW_GRID =
  'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 @3xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)_2.25rem]';

function ResourceCard({
  media,
  title,
  titleTooltip,
  description,
  children,
  actions,
  footer,
  href,
  onClick,
  className,
}: ResourceCardProps) {
  const tooltip = titleTooltip ?? (typeof title === 'string' ? title : undefined);
  const pressable = Boolean(href || onClick);
  // The title carries the whole-row hit area (`after:inset-0`), so the row
  // stays one link or button while the controls above it keep their own target.
  const headingClass =
    'block max-w-full truncate text-left font-medium text-foreground outline-none after:absolute after:inset-0 hover:underline focus-visible:underline';

  const heading = href ? (
    <Link href={href} className={headingClass} title={tooltip}>
      {title}
    </Link>
  ) : onClick ? (
    <button type="button" onClick={onClick} className={headingClass} title={tooltip}>
      {title}
    </button>
  ) : (
    <span className="block truncate font-medium text-foreground" title={tooltip}>
      {title}
    </span>
  );

  return (
    <li
      data-slot="resource-card"
      className={cn(
        'relative px-4 py-3 text-sm',
        ROW_GRID,
        pressable && 'transition-colors hover:bg-muted/50 has-[:focus-visible]:bg-muted/50',
        className
      )}
    >
      <div className="flex min-w-0 items-center gap-3">
        {media ? <div className="shrink-0">{media}</div> : null}
        <div className="min-w-0 flex-1">
          {heading}
          {description ? (
            <div className="truncate text-xs text-muted-foreground">{description}</div>
          ) : null}
        </div>
      </div>
      <div className="col-span-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground empty:hidden @3xl:col-span-1 @3xl:empty:flex">
        {children}
      </div>
      <div className="col-span-2 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground empty:hidden @3xl:col-span-1 @3xl:justify-end @3xl:empty:flex">
        {footer}
      </div>
      <div className="relative z-10 col-start-2 row-start-1 flex justify-end @3xl:col-start-4">
        {actions}
      </div>
    </li>
  );
}

export const ResourceGrid = Object.assign(ResourceGridRoot, { Card: ResourceCard });

/** Placeholder rows in the list's own shape, so loading does not shift the layout. */
export function ResourceGridSkeleton({
  count = 6,
  label,
  className,
}: {
  count?: number;
  label: string;
  className?: string;
}) {
  return (
    <ul
      role="status"
      aria-label={label}
      aria-busy
      className={cn(
        'divide-y divide-border overflow-hidden rounded-lg border border-border bg-card',
        className
      )}
    >
      {Array.from({ length: count }, (_, index) => (
        <li key={index} className="flex h-15 items-center gap-8 px-4">
          <span className="h-4 w-1/3 animate-pulse rounded bg-muted" />
          <span className="h-3 w-1/5 animate-pulse rounded bg-muted" />
          <span className="ml-auto h-3 w-1/6 animate-pulse rounded bg-muted" />
        </li>
      ))}
    </ul>
  );
}
