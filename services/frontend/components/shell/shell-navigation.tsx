'use client';

import { NavRail, useNavRail } from '@/components/panelui/nav-rail';
import { WorkspaceSwitcher } from '@/components/workspace-switcher';
import { BackgroundProcessCenter } from '@/components/background-process-center';
import { Logo } from '@/components/logo';
import { Button, Tooltip } from '@/components/ui';
import type { Org, OrgInvite, WorkScope } from '@/lib/api';
import { cn } from '@/lib/utils';
import {
  AiContentGenerator01Icon,
  DashboardSquare01Icon,
  Search01Icon,
  Shield01Icon,
  SidebarLeft01Icon,
  SidebarRight01Icon,
} from 'hugeicons-react';
import { ChevronsUpDown, MoreHorizontal } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Fragment, useEffect, useState, type ReactNode } from 'react';

import { isActiveRoute, type NavGroup, type NavItem } from './nav-config';
import { UserMenu } from './user-menu';

export type ShellUser = { id?: string; username?: string; email?: string; role?: string } | null;

export function accountInitial(user: ShellUser) {
  return (user?.username ?? user?.email ?? 'U')[0]?.toUpperCase() ?? 'U';
}

export function ShellTooltip({
  label,
  enabled = true,
  children,
}: {
  label: string;
  enabled?: boolean;
  children: ReactNode;
}) {
  return (
    <Tooltip isDisabled={!enabled} delay={250}>
      <Tooltip.Trigger className="block min-w-0">{children}</Tooltip.Trigger>
      <Tooltip.Content placement="right">{label}</Tooltip.Content>
    </Tooltip>
  );
}

/** ⌘ on Apple platforms, Ctrl elsewhere. Resolved after mount to keep SSR stable. */
function useModifierKeyLabel() {
  const [label, setLabel] = useState('⌘');
  useEffect(() => {
    if (!/Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent)) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setLabel('Ctrl');
    }
  }, []);
  return label;
}

export function ShellActivityCenter({
  triggerContainer,
  collapsed,
}: {
  triggerContainer: HTMLDivElement | null;
  collapsed: boolean;
}) {
  const { isMobile, setMobileOpen } = useNavRail();
  return (
    <BackgroundProcessCenter
      collapsed={collapsed && !isMobile}
      triggerContainer={triggerContainer}
      onOpen={() => setMobileOpen(false)}
    />
  );
}

export type ShellNavigationProps = {
  user: ShellUser;
  pathname: string;
  navigationGroups: NavGroup[];
  isAdminRoute: boolean;
  aiEnabled: boolean;
  scopeLabel: string;
  workspaceTitle: string;
  workScope: WorkScope;
  orgs: Org[];
  pendingInvites: OrgInvite[];
  pendingInviteCount: number;
  manageOpen: boolean;
  onManageChange: (open: boolean) => void;
  onScopeChange: (value: string) => void;
  onSearch: () => void;
  onLogout: () => void;
  onRetakeTour: () => void;
  activityRef: (node: HTMLDivElement | null) => void;
};

export function ShellNavigation({
  user,
  pathname,
  navigationGroups,
  isAdminRoute,
  aiEnabled,
  scopeLabel,
  workspaceTitle,
  workScope,
  orgs,
  pendingInvites,
  pendingInviteCount,
  manageOpen,
  onManageChange,
  onScopeChange,
  onSearch,
  onLogout,
  onRetakeTour,
  activityRef,
}: ShellNavigationProps) {
  const router = useRouter();
  const { collapsed: desktopCollapsed, isMobile, setMobileOpen } = useNavRail();
  const folded = desktopCollapsed && !isMobile;
  const modifierKey = useModifierKeyLabel();
  const accountName = user?.username ?? user?.email ?? 'Account';
  const accountDetail = user?.email && user.email !== accountName ? user.email : '';

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname, setMobileOpen]);

  const openSearch = () => {
    setMobileOpen(false);
    onSearch();
  };

  const navItem = ({ href, label, Icon }: NavItem) => (
    <NavRail.Item
      key={href}
      href={href}
      render={<Link href={href} />}
      label={label}
      active={isActiveRoute(pathname, href)}
      icon={<Icon size={18} aria-hidden />}
    >
      {label}
      {href === '/orgs' && pendingInviteCount > 0 ? (
        <NavRail.Badge>{pendingInviteCount}</NavRail.Badge>
      ) : null}
    </NavRail.Item>
  );

  const groups: NavGroup[] =
    !isAdminRoute && aiEnabled
      ? [
          {
            id: 'assistant',
            items: [{ href: '/assistant', label: 'Assistant', Icon: AiContentGenerator01Icon }],
          },
          ...navigationGroups,
        ]
      : navigationGroups;

  return (
    <NavRail
      aria-label={isAdminRoute ? 'Administration sidebar' : 'Workspace sidebar'}
      expandedWidth="16rem"
      collapsedWidth="4rem"
      variant="tonal"
      className="md:my-2 md:ml-2 md:h-auto"
    >
      <NavRail.Header className="min-h-12">
        <NavRail.Brand
          href={isAdminRoute ? '/admin' : '/dashboard'}
          render={<Link href={isAdminRoute ? '/admin' : '/dashboard'} />}
          icon={<Logo size={32} />}
          label={isAdminRoute ? 'JustScan administration' : 'JustScan dashboard'}
        >
          {isAdminRoute ? 'Administration' : 'JustScan'}
        </NavRail.Brand>
        {folded ? (
          <ShellTooltip label={`Search · ${modifierKey}K`}>
            <Button
              isIconOnly
              size="sm"
              variant="ghost"
              aria-label="Open command palette"
              onPress={openSearch}
            >
              <Search01Icon size={17} aria-hidden />
            </Button>
          </ShellTooltip>
        ) : null}
        {isMobile ? (
          <NavRail.Trigger
            expandLabel="Open navigation menu"
            collapseLabel="Close navigation menu"
          />
        ) : null}
      </NavRail.Header>

      {!folded ? (
        <button
          type="button"
          aria-label="Open command palette"
          onClick={openSearch}
          className="mb-2 flex h-9 w-full shrink-0 items-center gap-2 rounded-[10px] bg-background/70 px-2.5 text-sm text-muted-foreground ring-1 ring-foreground/[0.06] outline-none ring-inset transition-colors hover:bg-background hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring dark:bg-foreground/[0.04] dark:ring-foreground/[0.08] dark:hover:bg-foreground/[0.07]"
        >
          <Search01Icon size={16} aria-hidden />
          <span className="flex-1 text-left">Search…</span>
          <kbd className="rounded border border-border bg-muted px-1.5 font-sans text-xs text-muted-foreground">
            {modifierKey}K
          </kbd>
        </button>
      ) : null}

      {isAdminRoute ? (
        <div
          className={cn(
            'mb-2 rounded-lg bg-muted/50',
            folded ? 'flex justify-center p-2' : 'px-3 py-2.5'
          )}
          aria-label="System scope: Platform control plane"
        >
          {folded ? (
            <Shield01Icon size={18} aria-hidden />
          ) : (
            <>
              <p className="text-xs font-medium text-muted-foreground">System scope</p>
              <p className="mt-0.5 text-sm font-medium">Platform control plane</p>
            </>
          )}
        </div>
      ) : (
        <div id="tour-workspace-section" className="pb-2" aria-label={workspaceTitle}>
          <WorkspaceSwitcher
            id="tour-workspace-switcher"
            collapsed={folded}
            scopeLabel={scopeLabel}
            scopeValue={workScope.kind === 'org' ? workScope.orgId : 'personal'}
            orgs={orgs}
            invites={pendingInvites}
            onScopeChange={(value) => {
              onScopeChange(value);
              setMobileOpen(false);
            }}
            onReviewInvite={() => {
              router.push('/orgs');
              setMobileOpen(false);
            }}
          />
        </div>
      )}

      <NavRail.Content id="tour-primary-navigation" className="flex-1 gap-2">
        {groups.map((group, index) => (
          <Fragment key={group.id}>
            {/* Labelled groups draw their own divider; unlabelled ones need a rule. */}
            {index > 0 && !group.label ? <NavRail.Separator /> : null}
            {group.collapsible ? (
              <NavRail.Group>
                <NavRail.Item
                  icon={<MoreHorizontal size={18} aria-hidden />}
                  label={group.label ?? 'More'}
                >
                  {group.label}
                  <NavRail.Sub
                    // Folded, an open list turns into a pinned flyout that hover
                    // cannot dismiss, so the rail only shows it on hover/focus.
                    open={
                      !folded &&
                      (manageOpen || group.items.some((item) => isActiveRoute(pathname, item.href)))
                    }
                    onOpenChange={onManageChange}
                    heading
                  >
                    {group.items.map(navItem)}
                  </NavRail.Sub>
                  {pendingInviteCount > 0 ? (
                    <NavRail.Badge>{pendingInviteCount}</NavRail.Badge>
                  ) : null}
                </NavRail.Item>
              </NavRail.Group>
            ) : (
              <NavRail.Group label={group.label}>{group.items.map(navItem)}</NavRail.Group>
            )}
          </Fragment>
        ))}
      </NavRail.Content>

      <NavRail.Footer>
        {isAdminRoute
          ? navItem({
              href: '/dashboard',
              label: 'Exit administration',
              Icon: DashboardSquare01Icon,
            })
          : null}
        <div ref={activityRef} />
        <NavRail.Trigger
          className={cn(
            'h-8 w-full text-muted-foreground',
            folded ? 'justify-center' : 'justify-start gap-2.5 px-2.5'
          )}
          expandLabel="Expand sidebar"
          collapseLabel={isMobile ? 'Close navigation menu' : 'Collapse sidebar'}
        >
          {folded ? (
            <SidebarRight01Icon size={18} />
          ) : (
            <>
              <SidebarLeft01Icon size={18} />
              <span className="text-sm">{isMobile ? 'Close navigation' : 'Collapse'}</span>
            </>
          )}
        </NavRail.Trigger>
        <div className="mt-1 shrink-0 border-t border-border pt-2">
          <ShellTooltip label={`Account: ${accountName}`} enabled={folded}>
            <UserMenu
              placement="right bottom"
              onLogout={onLogout}
              onRetakeTour={onRetakeTour}
              onNavigate={() => setMobileOpen(false)}
              triggerClassName={cn(
                'flex h-12 w-full min-w-0 items-center gap-2.5 rounded-[10px] text-start outline-none transition-colors duration-150',
                'hover:bg-foreground/[0.05] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
                folded ? 'justify-center px-0' : 'px-1.5'
              )}
            >
              <span
                aria-hidden
                className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-sm font-semibold text-primary"
              >
                {accountInitial(user)}
              </span>
              {!folded ? (
                <>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-foreground">
                      {accountName}
                    </span>
                    {accountDetail ? (
                      <span className="block truncate text-xs text-muted-foreground">
                        {accountDetail}
                      </span>
                    ) : null}
                  </span>
                  <ChevronsUpDown aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                </>
              ) : null}
            </UserMenu>
          </ShellTooltip>
        </div>
      </NavRail.Footer>
      <NavRail.Rail />
    </NavRail>
  );
}
