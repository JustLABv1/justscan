'use client';

import Link from 'next/link';
import * as React from 'react';

import { cn } from '@/lib/utils';

/**
 * Cards for collections where each item is a configured thing with its own
 * identity and health (registries, repositories, status pages), rather than a
 * row of comparable values. Use `ResourceList` when people scan many rows by
 * column; use this when there are a handful of items worth a glance each.
 */
function ResourceGridRoot({
  className,
  children,
  ...props
}: React.ComponentProps<'ul'> & { 'aria-label': string }) {
  return (
    <ul
      data-slot="resource-grid"
      className={cn('grid grid-cols-1 gap-3 md:grid-cols-2 2xl:grid-cols-3', className)}
      {...props}
    >
      {children}
    </ul>
  );
}

export type ResourceCardProps = {
  /** Leading icon tile, usually a `SurfaceIcon`. */
  media?: React.ReactNode;
  title: React.ReactNode;
  /** Full text for the title tooltip when `title` is not a plain string. */
  titleTooltip?: string;
  /** One muted line under the title, e.g. a URL. */
  description?: React.ReactNode;
  /** Chips and short facts between the header and the footer. */
  children?: React.ReactNode;
  /** A RowActionsMenu or a status tag, pinned to the top-right corner. */
  actions?: React.ReactNode;
  /** The card's bottom strip: configuration on the left, live status on the right. */
  footer?: React.ReactNode;
  href?: string;
  onClick?: () => void;
  /** Marks a card that needs attention with a coloured ring; the icon and status carry the rest. */
  tone?: 'default' | 'danger' | 'warning' | 'success';
  className?: string;
};

const TONE: Record<NonNullable<ResourceCardProps['tone']>, string> = {
  default: '',
  danger: 'ring-destructive/30',
  warning: 'ring-warning/30',
  success: '',
};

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
  tone = 'default',
  className,
}: ResourceCardProps) {
  const tooltip = titleTooltip ?? (typeof title === 'string' ? title : undefined);
  const pressable = Boolean(href || onClick);
  // The title carries the whole-card hit area (`after:inset-0`), so the card
  // stays one link or button while the actions above it keep their own target.
  const headingClass =
    'truncate text-left font-medium text-foreground outline-none after:absolute after:inset-0 after:rounded-xl hover:underline focus-visible:underline';

  const heading = href ? (
    <Link href={href} className={headingClass} title={tooltip}>
      {title}
    </Link>
  ) : onClick ? (
    <button type="button" onClick={onClick} className={headingClass} title={tooltip}>
      {title}
    </button>
  ) : (
    <span className="truncate font-medium text-foreground" title={tooltip}>
      {title}
    </span>
  );

  return (
    <li
      data-slot="resource-card"
      className={cn(
        'relative flex min-w-0 flex-col overflow-hidden rounded-xl bg-card text-sm text-card-foreground ring-1 ring-foreground/10',
        pressable &&
          'transition-[box-shadow,background-color] hover:bg-muted/30 hover:ring-foreground/20 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
        TONE[tone],
        className
      )}
    >
      <div className="flex items-start gap-3 p-4">
        {media ? <div className="shrink-0">{media}</div> : null}
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          {heading}
          {description ? (
            <div className="truncate text-sm text-muted-foreground">{description}</div>
          ) : null}
        </div>
        {actions ? <div className="relative z-10 -my-1 -me-1 shrink-0">{actions}</div> : null}
      </div>
      {children ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2 px-4 pb-4">{children}</div>
      ) : null}
      {footer ? (
        <div className="mt-auto flex min-w-0 items-center justify-between gap-3 border-t border-border bg-muted/30 px-4 py-2.5 text-xs text-muted-foreground">
          {footer}
        </div>
      ) : null}
    </li>
  );
}

export const ResourceGrid = Object.assign(ResourceGridRoot, { Card: ResourceCard });

/** Placeholder cards in the grid's own shape, so loading does not shift the layout. */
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
      className={cn('grid grid-cols-1 gap-3 md:grid-cols-2 2xl:grid-cols-3', className)}
    >
      {Array.from({ length: count }, (_, index) => (
        <li
          key={index}
          className="flex flex-col overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10"
        >
          <div className="flex items-start gap-3 p-4">
            <span className="size-10 shrink-0 animate-pulse rounded-xl bg-muted" />
            <span className="flex min-w-0 flex-1 flex-col gap-2 pt-0.5">
              <span className="h-4 w-1/2 animate-pulse rounded bg-muted" />
              <span className="h-3 w-3/4 animate-pulse rounded bg-muted" />
            </span>
          </div>
          <div className="mt-auto h-10 border-t border-border bg-muted/30" />
        </li>
      ))}
    </ul>
  );
}
