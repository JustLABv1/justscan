'use client';

import { BackgroundProcessCenter } from '@/components/background-process-center';
import { Logo } from '@/components/logo';
import { Avatar } from '@/components/panelui/avatar';
import { Sheet } from '@/components/panelui/sheet';
import { Button } from '@/components/ui';
import { WorkspaceSwitcher } from '@/components/workspace-switcher';
import type { Org, OrgInvite, WorkScope } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Menu01Icon, Search01Icon, Settings01Icon } from 'hugeicons-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import {
  assistantNavItem,
  currentNavItem,
  isSettingsRoute,
  primaryNav,
  SETTINGS_HOME,
  type NavGroup,
} from './nav-config';
import { SettingsNavigation } from './settings-navigation';
import { UserMenu } from './user-menu';

export type ShellUser = { id?: string; username?: string; email?: string; role?: string } | null;

/** ⌘ on Apple platforms, Ctrl elsewhere. Resolved after mount to keep SSR stable. */
function useModifierKeyLabel() {
  const [label, setLabel] = useState('⌘');
  useEffect(() => {
    if (!/Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent)) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setLabel('Ctrl ');
    }
  }, []);
  return label;
}

const NAV_LINK =
  'relative flex h-14 items-center whitespace-nowrap px-2.5 text-sm outline-none transition-colors focus-visible:text-foreground focus-visible:underline xl:px-3';

export type ShellHeaderProps = {
  user: ShellUser;
  pathname: string;
  aiEnabled: boolean;
  settingsGroups: NavGroup[];
  scopeLabel: string;
  workScope: WorkScope;
  orgs: Org[];
  pendingInvites: OrgInvite[];
  onScopeChange: (value: string) => void;
  onSearch: () => void;
  onLogout: () => void;
  onRetakeTour: () => void;
};

export function ShellHeader({
  user,
  pathname,
  aiEnabled,
  settingsGroups,
  scopeLabel,
  workScope,
  orgs,
  pendingInvites,
  onScopeChange,
  onSearch,
  onLogout,
  onRetakeTour,
}: ShellHeaderProps) {
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const modifierKey = useModifierKeyLabel();
  const items = aiEnabled ? [...primaryNav, assistantNavItem] : primaryNav;
  const active = currentNavItem(items, pathname)?.href;
  const inSettings = isSettingsRoute(pathname);
  const inviteCount = pendingInvites.length;

  return (
    <header className="z-30 shrink-0 border-b border-border bg-card">
      <div className="mx-auto flex h-14 w-full max-w-[110rem] items-center gap-2 px-4 md:px-6">
        <Button
          isIconOnly
          variant="ghost"
          className="-ml-2 lg:hidden"
          aria-label="Open navigation menu"
          onPress={() => setMenuOpen(true)}
        >
          <Menu01Icon size={20} aria-hidden />
        </Button>
        <Link
          href="/dashboard"
          aria-label="JustScan dashboard"
          className="flex shrink-0 items-center gap-2 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Logo size={28} />
          <span className="hidden text-sm font-semibold tracking-tight xl:inline">JustScan</span>
        </Link>
        <span aria-hidden className="hidden h-5 w-px rotate-12 bg-border sm:block" />
        <div id="tour-workspace-section" className="min-w-0">
          <WorkspaceSwitcher
            id="tour-workspace-switcher"
            scopeLabel={scopeLabel}
            scopeValue={workScope.kind === 'org' ? workScope.orgId : 'personal'}
            orgs={orgs}
            invites={pendingInvites}
            onScopeChange={onScopeChange}
            onReviewInvite={() => router.push('/orgs')}
          />
        </div>

        <nav
          id="tour-primary-navigation"
          aria-label="Main"
          className="ml-2 hidden min-w-0 items-center lg:flex"
        >
          {items.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              aria-current={item.href === active ? 'page' : undefined}
              className={cn(
                NAV_LINK,
                item.href === active
                  ? 'font-medium text-foreground after:absolute after:inset-x-2.5 after:-bottom-px after:h-0.5 after:bg-brand xl:after:inset-x-3'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {item.label}
            </Link>
          ))}
        </nav>

        <div className="ml-auto flex shrink-0 items-center gap-1">
          <button
            type="button"
            aria-label="Open command palette"
            onClick={onSearch}
            className="hidden h-8 w-48 items-center gap-2 rounded-md border border-border bg-background px-2.5 text-sm text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring 2xl:flex"
          >
            <Search01Icon size={15} aria-hidden />
            <span className="flex-1 text-left">Search</span>
            <kbd className="font-sans text-xs">{modifierKey}K</kbd>
          </button>
          <Button
            isIconOnly
            variant="ghost"
            aria-label="Open command palette"
            className="2xl:hidden"
            onPress={onSearch}
          >
            <Search01Icon size={18} aria-hidden />
          </Button>
          <BackgroundProcessCenter />
          <Link
            href={SETTINGS_HOME}
            aria-label={inviteCount > 0 ? `Settings, ${inviteCount} pending invites` : 'Settings'}
            aria-current={inSettings ? 'true' : undefined}
            className={cn(
              'relative hidden h-8 items-center gap-1.5 rounded-md px-2 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring lg:flex',
              inSettings
                ? 'bg-muted font-medium text-foreground'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground'
            )}
          >
            <Settings01Icon size={18} aria-hidden />
            <span className="hidden xl:inline">Settings</span>
            {inviteCount > 0 ? (
              <span className="rounded-full bg-brand px-1.5 text-xs font-medium tabular-nums text-brand-foreground">
                {inviteCount}
              </span>
            ) : null}
          </Link>
          <UserMenu
            triggerId="tour-user-menu"
            placement="bottom end"
            onLogout={onLogout}
            onRetakeTour={onRetakeTour}
            triggerClassName="ml-1 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Avatar name={user?.username ?? user?.email ?? 'Account'} size="sm" />
          </UserMenu>
        </div>
      </div>

      <Sheet open={menuOpen} onOpenChange={setMenuOpen} side="left">
        <Sheet.Content className="max-w-72">
          <Sheet.Header title="Menu" />
          <Sheet.Body>
            <SettingsNavigation
              label="All pages"
              groups={[{ id: 'main', items }, ...settingsGroups]}
              pathname={pathname}
              pendingInviteCount={inviteCount}
              onNavigate={() => setMenuOpen(false)}
            />
          </Sheet.Body>
        </Sheet.Content>
      </Sheet>
    </header>
  );
}
