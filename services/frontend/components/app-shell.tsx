'use client';

import { NavRail } from '@/components/panelui/nav-rail';
import {
  clearToken,
  clearUser,
  getAISettings,
  getUser,
  getWorkScope,
  getWorkspaceTourState,
  listMyOrgInvites,
  listOrgs,
  Org,
  OrgInvite,
  setWorkScope,
  updateWorkspaceTourState,
  WorkScope,
} from '@/lib/api';
import { usePathname, useRouter } from 'next/navigation';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';

import {
  AIContextBridgeProvider,
  useAIContextBridge,
} from '@/components/assistant/ai-context-bridge';
import { PageHeaderSlotsProvider, SectionIconContext } from '@/components/ui/page-header-slots';
import { ToastProvider } from '@/components/toast';
import {
  adminEntryGroup,
  adminNavGroups,
  currentSectionItem,
  currentSectionLabel,
  workspaceNavGroups,
  type NavGroup,
} from '@/components/shell/nav-config';
import {
  ShellActivityCenter,
  ShellNavigation,
  type ShellUser,
} from '@/components/shell/shell-navigation';
import { ShellTopbar } from '@/components/shell/shell-topbar';

const LazyWorkspaceTourProvider = lazy(() =>
  import('@/components/workspace-tour').then((module) => ({
    default: module.WorkspaceTourProvider,
  }))
);
const LazyFloatingAIChat = lazy(() =>
  import('@/components/assistant/floating-ai-chat').then((module) => ({
    default: module.FloatingAIChat,
  }))
);
const LazySearchModal = lazy(() =>
  import('@/components/search').then((module) => ({ default: module.SearchModal }))
);

type WorkspaceTourProviderProps = {
  children: React.ReactNode;
  includeAssistant: boolean;
  startSignal: number;
  onFinish: () => void;
};

function DeferredWorkspaceTourProvider(props: WorkspaceTourProviderProps) {
  return (
    <Suspense fallback={props.children}>
      <LazyWorkspaceTourProvider {...props} />
    </Suspense>
  );
}

interface AppShellProps {
  children: React.ReactNode;
  initialUser: ShellUser;
  /** Read from the `sidebar_collapsed` cookie on the server, so the rail renders folded from the first paint. */
  initialCollapsed?: boolean;
}

const SIDEBAR_COOKIE = 'sidebar_collapsed';

function persistCollapsed(next: boolean) {
  localStorage.setItem(SIDEBAR_COOKIE, String(next));
  document.cookie = `${SIDEBAR_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
}

export function AppShell({ children, initialUser, initialCollapsed = false }: AppShellProps) {
  return (
    <AIContextBridgeProvider>
      <PageHeaderSlotsProvider>
        <AppShellInner initialUser={initialUser} initialCollapsed={initialCollapsed}>
          {children}
        </AppShellInner>
      </PageHeaderSlotsProvider>
    </AIContextBridgeProvider>
  );
}

function AppShellInner({ children, initialUser, initialCollapsed = false }: AppShellProps) {
  const router = useRouter();
  const pathname = usePathname();
  const { setRouteContext } = useAIContextBridge();
  const isAdminRoute = pathname === '/admin' || pathname.startsWith('/admin/');
  const isAssistantRoute = pathname.startsWith('/assistant');
  const [user, setUser] = useState(initialUser);
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  const [manageOpen, setManageOpen] = useState(false);
  const collapsedRef = useRef(initialCollapsed);
  const [mounted, setMounted] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [contentScrolled, setContentScrolled] = useState(false);
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [pendingInvites, setPendingInvites] = useState<OrgInvite[]>([]);
  const [pendingInviteCount, setPendingInviteCount] = useState(0);
  const [workScope, setWorkScopeState] = useState<WorkScope>(() => getWorkScope());
  const [workspaceTourCompleted, setWorkspaceTourCompleted] = useState(true);
  const [workspaceTourPendingStart, setWorkspaceTourPendingStart] = useState(false);
  const [workspaceTourStartSignal, setWorkspaceTourStartSignal] = useState(0);
  const workspaceTourStateSavedRef = useRef(false);
  const sidebarExpandedForTourRef = useRef(false);
  const [activityTriggerContainer, setActivityTriggerContainer] = useState<HTMLDivElement | null>(
    null
  );
  const [orgRefreshVersion, setOrgRefreshVersion] = useState(0);
  const [aiEnabled, setAIEnabled] = useState<boolean | null>(null);

  useEffect(() => {
    const scanMatch = pathname.match(/^\/scans\/([^/]+)/);
    if (scanMatch?.[1]) {
      setRouteContext({
        scopeType: 'scan',
        scopeRef: decodeURIComponent(scanMatch[1]),
        title: 'Scan scope',
        description: 'Current scan details',
      });
      return;
    }

    setRouteContext({
      scopeType: 'global',
      scopeRef: '',
      title: 'Global workspace context',
      description: 'General JustScan routes and workflows.',
    });
  }, [pathname, setRouteContext]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setUser(getUser() ?? initialUser);
  }, [initialUser, pathname]);

  useEffect(() => {
    if (localStorage.getItem('sidebar_manage_open') === 'true') {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setManageOpen(true);
    }
  }, []);

  useEffect(() => {
    // One-time migration for sessions that only stored the choice in localStorage.
    if (!initialCollapsed && localStorage.getItem(SIDEBAR_COOKIE) === 'true') {
      collapsedRef.current = true;
      persistCollapsed(true);
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setCollapsed(true);
    }
  }, [initialCollapsed]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!mounted) {
      return;
    }

    let cancelled = false;
    workspaceTourStateSavedRef.current = false;

    void getWorkspaceTourState()
      .then((state) => {
        if (cancelled) {
          return;
        }
        setWorkspaceTourCompleted(state.completed);
        if (!state.completed) {
          if (collapsedRef.current) {
            sidebarExpandedForTourRef.current = true;
            collapsedRef.current = false;
            setCollapsed(false);
          }
          setWorkspaceTourPendingStart(true);
        }
      })
      .catch(() => {
        if (cancelled) {
          return;
        }
        // Fall back to not auto-starting when state cannot be resolved.
        setWorkspaceTourCompleted(true);
      });

    return () => {
      cancelled = true;
    };
  }, [mounted, user?.id, user?.email, user?.username]);

  useEffect(() => {
    if (!mounted || workspaceTourCompleted || !workspaceTourPendingStart || aiEnabled === null) {
      return;
    }

    if (pathname !== '/dashboard') {
      router.push('/dashboard');
      return;
    }

    const timeoutId = window.setTimeout(() => {
      setWorkspaceTourPendingStart(false);
      setWorkspaceTourStartSignal((current) => current + 1);
    }, 0);

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [aiEnabled, mounted, pathname, router, workspaceTourCompleted, workspaceTourPendingStart]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key === 'k') {
        event.preventDefault();
        setSearchOpen(true);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    function handleScopeChanged(event: Event) {
      const detail = (event as CustomEvent<WorkScope>).detail;
      setWorkScopeState(detail ?? getWorkScope());
    }

    window.addEventListener('justscan-work-scope-changed', handleScopeChanged as EventListener);
    return () =>
      window.removeEventListener(
        'justscan-work-scope-changed',
        handleScopeChanged as EventListener
      );
  }, []);

  useEffect(() => {
    function handleOrgMembershipChanged() {
      setOrgRefreshVersion((current) => current + 1);
    }

    window.addEventListener('justscan-org-membership-changed', handleOrgMembershipChanged);
    return () =>
      window.removeEventListener('justscan-org-membership-changed', handleOrgMembershipChanged);
  }, []);

  useEffect(() => {
    let cancelled = false;

    void getAISettings()
      .then((settings) => {
        if (cancelled) {
          return;
        }
        setAIEnabled(settings.enabled);
      })
      .catch(() => {
        if (cancelled) {
          return;
        }
        setAIEnabled(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    Promise.allSettled([listOrgs(), listMyOrgInvites()])
      .then(([orgsResult, invitesResult]) => {
        const nextOrgs = orgsResult.status === 'fulfilled' ? orgsResult.value : [];
        const nextInvites = invitesResult.status === 'fulfilled' ? invitesResult.value : [];
        setOrgs(nextOrgs);
        setPendingInvites(nextInvites);
        setPendingInviteCount(nextInvites.length);
        const current = getWorkScope();
        if (current.kind !== 'org') {
          return;
        }
        const match = nextOrgs.find((org) => org.id === current.orgId);
        if (!match) {
          setWorkScope({ kind: 'personal' });
          return;
        }
        if (current.orgName !== match.name) {
          setWorkScope({ kind: 'org', orgId: match.id, orgName: match.name });
        }
      })
      .catch(() => {
        setOrgs([]);
        setPendingInvites([]);
        setPendingInviteCount(0);
      });
  }, [orgRefreshVersion, pathname]);

  function handleCollapsedChange(next: boolean) {
    collapsedRef.current = next;
    setCollapsed(next);
    persistCollapsed(next);
  }

  function handleLogout() {
    clearToken();
    clearUser();
    router.replace('/login');
  }

  function handleScopeChange(value: string) {
    if (value === 'personal') {
      const nextScope: WorkScope = { kind: 'personal' };
      setWorkScopeState(nextScope);
      setWorkScope(nextScope);
      return;
    }

    const matchedOrg = orgs.find((org) => org.id === value);
    if (!matchedOrg) return;

    const nextScope: WorkScope = { kind: 'org', orgId: matchedOrg.id, orgName: matchedOrg.name };
    setWorkScopeState(nextScope);
    setWorkScope(nextScope);
  }

  function handleWorkspaceTourFinished() {
    if (workspaceTourStateSavedRef.current) {
      return;
    }

    if (sidebarExpandedForTourRef.current) {
      sidebarExpandedForTourRef.current = false;
      collapsedRef.current = true;
      setCollapsed(true);
    }

    workspaceTourStateSavedRef.current = true;
    setWorkspaceTourCompleted(true);
    void updateWorkspaceTourState(true).catch(() => {
      // Ignore save failures so normal navigation is not interrupted.
    });
  }

  function handleRetakeWorkspaceTour() {
    workspaceTourStateSavedRef.current = false;
    if (collapsedRef.current) {
      sidebarExpandedForTourRef.current = true;
      collapsedRef.current = false;
      setCollapsed(false);
    }
    setWorkspaceTourCompleted(false);
    setWorkspaceTourPendingStart(true);
    void updateWorkspaceTourState(false).catch(() => {
      // Ignore save failures and still allow in-session retake.
    });
  }

  const scopeLabel =
    workScope.kind === 'org' ? (workScope.orgName ?? 'Organization') : 'Personal workspace';
  const workspaceTitle = `Workspace: ${scopeLabel}`;
  const navigationGroups: NavGroup[] = isAdminRoute
    ? adminNavGroups
    : [...workspaceNavGroups, ...(user?.role === 'admin' ? [adminEntryGroup] : [])];
  const SectionIcon = currentSectionItem(navigationGroups, pathname)?.Icon;

  return (
    <DeferredWorkspaceTourProvider
      includeAssistant={aiEnabled === true}
      startSignal={workspaceTourCompleted ? 0 : workspaceTourStartSignal}
      onFinish={handleWorkspaceTourFinished}
    >
      <ToastProvider>
        {searchOpen ? (
          <Suspense fallback={null}>
            <LazySearchModal onClose={() => setSearchOpen(false)} />
          </Suspense>
        ) : null}
        <NavRail.Provider
          collapsed={collapsed}
          onCollapsedChange={handleCollapsedChange}
          mobileBreakpoint="48rem"
          className="h-dvh min-h-0"
        >
          <div
            id="tour-main-shell"
            data-collapsed={collapsed}
            className="app-shell relative flex h-dvh w-full overflow-hidden"
          >
            <ShellNavigation
              user={user}
              pathname={pathname}
              navigationGroups={navigationGroups}
              isAdminRoute={isAdminRoute}
              aiEnabled={aiEnabled === true}
              scopeLabel={scopeLabel}
              workspaceTitle={workspaceTitle}
              workScope={workScope}
              orgs={orgs}
              pendingInvites={pendingInvites}
              pendingInviteCount={pendingInviteCount}
              manageOpen={manageOpen}
              onManageChange={(open) => {
                setManageOpen(open);
                localStorage.setItem('sidebar_manage_open', String(open));
              }}
              onScopeChange={handleScopeChange}
              onSearch={() => setSearchOpen(true)}
              onLogout={handleLogout}
              onRetakeTour={handleRetakeWorkspaceTour}
              activityRef={setActivityTriggerContainer}
            />

            <NavRail.Inset
              render={<div />}
              className="shell-content min-h-0 overflow-hidden rounded-none ring-0 md:m-2 md:rounded-xl"
            >
              <ShellTopbar
                user={user}
                section={currentSectionLabel(navigationGroups, pathname)}
                scrolled={contentScrolled}
                onSearch={() => setSearchOpen(true)}
                onLogout={handleLogout}
                onRetakeTour={handleRetakeWorkspaceTour}
              />
              <main
                onScroll={(event) => setContentScrolled(event.currentTarget.scrollTop > 0)}
                className={`min-h-0 flex-1 overflow-x-hidden ${
                  isAssistantRoute ? 'flex flex-col overflow-hidden' : 'overflow-y-auto'
                }`}
              >
                <div className={isAssistantRoute ? 'min-h-0 flex-1 overflow-hidden' : ''}>
                  <SectionIconContext.Provider
                    value={SectionIcon ? <SectionIcon size={20} aria-hidden /> : null}
                  >
                    {children}
                  </SectionIconContext.Provider>
                </div>
              </main>
            </NavRail.Inset>
          </div>
          <ShellActivityCenter triggerContainer={activityTriggerContainer} collapsed={collapsed} />
        </NavRail.Provider>
        {!isAssistantRoute && !isAdminRoute && aiEnabled === true ? (
          <Suspense fallback={null}>
            <LazyFloatingAIChat />
          </Suspense>
        ) : null}
      </ToastProvider>
    </DeferredWorkspaceTourProvider>
  );
}
