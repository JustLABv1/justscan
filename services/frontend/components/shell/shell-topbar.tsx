'use client';

import { NavRail } from '@/components/panelui/nav-rail';
import { Avatar, Button } from '@/components/ui';
import { PageActionsSlot, PageHeadingSlot } from '@/components/ui/page-header-slots';
import { cn } from '@/lib/utils';
import { Search01Icon } from 'hugeicons-react';
import { ChevronRight, Home } from 'lucide-react';
import Link from 'next/link';

import { accountInitial, type ShellUser } from './shell-navigation';
import { UserMenu } from './user-menu';

export const SHELL_GUTTER = 'px-4 md:px-5';

export function ShellTopbar({
  user,
  section,
  scrolled,
  onSearch,
  onLogout,
  onRetakeTour,
}: {
  user: ShellUser;
  section: string;
  /** Whether the content below has scrolled, which shows the bottom rule. */
  scrolled: boolean;
  onSearch: () => void;
  onLogout: () => void;
  onRetakeTour: () => void;
}) {
  return (
    <header
      className={cn(
        'relative z-20 flex min-h-14 shrink-0 flex-wrap items-center gap-2.5 border-b py-2 transition-colors duration-150',
        scrolled ? 'border-border' : 'border-transparent',
        SHELL_GUTTER
      )}
    >
      <NavRail.Trigger
        className="md:hidden"
        expandLabel="Open navigation menu"
        collapseLabel="Close navigation menu"
        render={<Button isIconOnly variant="secondary" />}
      />
      <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-sm">
        <Link
          href="/dashboard"
          aria-label="Dashboard home"
          className="flex shrink-0 items-center gap-1.5 rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Home aria-hidden className="size-4" />
          <span className="hidden sm:inline">Home</span>
        </Link>
        <ChevronRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <PageHeadingSlot fallback={section} />
      </nav>
      {/* Phones: search and account stay on the breadcrumb row. */}
      <div className="ml-auto flex shrink-0 items-center gap-1 md:hidden">
        <Button aria-label="Open command palette" isIconOnly onPress={onSearch} variant="ghost">
          <Search01Icon size={16} />
        </Button>
        <UserMenu
          triggerId="tour-user-menu"
          placement="bottom end"
          onLogout={onLogout}
          onRetakeTour={onRetakeTour}
        >
          <Avatar variant="soft" color="accent" className="size-9">
            <Avatar.Fallback>{accountInitial(user)}</Avatar.Fallback>
          </Avatar>
        </UserMenu>
      </div>
      {/* Page actions: own scrollable row on phones, inline on the right from md up. */}
      <div
        id="tour-topbar-actions"
        className="-mx-4 flex w-[calc(100%+2rem)] min-w-0 items-center gap-2 overflow-x-auto px-4 has-[>div:empty]:hidden md:mx-0 md:ml-auto md:w-auto md:justify-end md:overflow-visible md:px-0 [&>div]:flex-nowrap"
      >
        <PageActionsSlot />
      </div>
    </header>
  );
}
