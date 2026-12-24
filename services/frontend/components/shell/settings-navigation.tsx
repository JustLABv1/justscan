'use client';

import { cn } from '@/lib/utils';
import Link from 'next/link';

import { currentNavItem, type NavGroup } from './nav-config';

/** The labelled list of pages beside the settings area, also used in the mobile menu. */
export function SettingsNavigation({
  label,
  groups,
  pathname,
  pendingInviteCount = 0,
  onNavigate,
}: {
  label: string;
  groups: NavGroup[];
  pathname: string;
  pendingInviteCount?: number;
  onNavigate?: () => void;
}) {
  const active = currentNavItem(
    groups.flatMap((group) => group.items),
    pathname
  )?.href;
  return (
    <nav aria-label={label} className="flex flex-col gap-5">
      {groups.map((group) => (
        <div key={group.id} className="flex flex-col gap-0.5">
          {group.label ? (
            <p className="px-2.5 pb-1 text-xs font-medium text-muted-foreground">{group.label}</p>
          ) : null}
          {group.items.map(({ href, label: itemLabel, Icon }) => (
            <Link
              key={href}
              href={href}
              onClick={onNavigate}
              aria-current={href === active ? 'page' : undefined}
              className={cn(
                'flex h-8 items-center gap-2.5 rounded-md px-2.5 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
                href === active
                  ? 'bg-muted font-medium text-foreground'
                  : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
              )}
            >
              <Icon size={16} aria-hidden className="shrink-0" />
              <span className="min-w-0 flex-1 truncate">{itemLabel}</span>
              {href === '/orgs' && pendingInviteCount > 0 ? (
                <span className="rounded-full bg-brand px-1.5 text-xs font-medium tabular-nums text-brand-foreground">
                  {pendingInviteCount}
                </span>
              ) : null}
            </Link>
          ))}
        </div>
      ))}
    </nav>
  );
}
