'use client';

import Link from 'next/link';
import { useEffect, type ReactNode } from 'react';

import { APP_NAME } from '@/lib/metadata';
import { cn } from '@/lib/utils';

export type BreadcrumbItem = {
  label: string;
  href?: string;
};

export interface PageTitleProps {
  title: string;
  /** A compact status element, for example a status Chip. */
  status?: ReactNode;
  description?: string;
  meta?: ReactNode;
  actions?: ReactNode;
  breadcrumbs?: BreadcrumbItem[];
}

/** Names the browser tab after what the page shows, e.g. a scan or an image. */
function useDocumentTitle(title: string) {
  useEffect(() => {
    if (!title) return;
    const wanted = `${title} | ${APP_NAME}`;
    const apply = () => {
      if (document.title !== wanted) document.title = wanted;
    };
    apply();
    // Next.js can stream the route's own title in after this effect has run.
    const observer = new MutationObserver(apply);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [title]);
}

/**
 * The one heading every signed-in page uses: an optional trail back, the title
 * with its status, one line of explanation, and the page's actions on the right.
 */
export function PageTitle({
  title,
  status,
  description,
  meta,
  actions,
  breadcrumbs,
}: PageTitleProps) {
  useDocumentTitle(title);
  // The current page is the heading itself, so the trail only lists the way back.
  const trail = (breadcrumbs ?? []).slice(0, -1);
  return (
    <header
      id="tour-page-header"
      className="flex flex-col gap-3 pb-2 sm:flex-row sm:items-start sm:justify-between"
    >
      <div className="min-w-0 flex-1">
        {trail.length > 0 ? (
          <nav aria-label="Breadcrumb" className="mb-1.5">
            <ol className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-sm text-muted-foreground">
              {trail.map((item, index) => (
                <li key={`${item.href ?? ''}:${item.label}`} className="flex min-w-0 gap-1.5">
                  {index > 0 ? <span aria-hidden>/</span> : null}
                  {item.href ? (
                    <Link
                      href={item.href}
                      className="truncate rounded-sm outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {item.label}
                    </Link>
                  ) : (
                    <span className="truncate">{item.label}</span>
                  )}
                </li>
              ))}
            </ol>
          </nav>
        ) : null}
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <h1 className="min-w-0 text-2xl font-semibold tracking-tight [overflow-wrap:anywhere]">
            {title}
          </h1>
          {status}
        </div>
        {description ? (
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{description}</p>
        ) : null}
        {meta ? <div className="mt-2">{meta}</div> : null}
      </div>
      {actions ? (
        // Level with the title, not with the trail above it.
        <div
          className={cn(
            'flex shrink-0 flex-wrap items-center gap-2 sm:justify-end',
            trail.length > 0 && 'sm:mt-6.5'
          )}
        >
          {actions}
        </div>
      ) : null}
    </header>
  );
}

const PAGE_WIDTHS = {
  /** Data-heavy pages (dashboards, findings, logs): use the whole inset. */
  full: 'max-w-none',
  /** Most list and detail pages. */
  default: 'max-w-screen-xl',
  /** Forms, settings, and single-column flows. */
  narrow: 'max-w-4xl',
} as const;

/**
 * The page shell every signed-in route uses: one gutter, one section gap, and
 * one of three widths. Don't hand-roll `p-6 space-y-5` wrappers.
 */
export function PageContainer({
  children,
  className = '',
  size = 'full',
}: {
  children: ReactNode;
  className?: string;
  size?: keyof typeof PAGE_WIDTHS;
}) {
  return (
    <div className={`w-full space-y-4 px-4 py-6 md:px-6 ${PAGE_WIDTHS[size]} ${className}`}>
      {children}
    </div>
  );
}

/** @deprecated Use PageTitle. Kept temporarily so route migrations stay source-compatible. */
export type PageHeaderConfig = PageTitleProps & { titleCom?: ReactNode; hidden?: boolean };

/** @deprecated Use PageTitle. */
export function PageHeader({ titleCom, hidden, ...props }: PageHeaderConfig) {
  if (hidden) return null;
  return <PageTitle {...props} status={props.status ?? titleCom} />;
}
