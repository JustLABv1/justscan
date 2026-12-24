'use client';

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
import { ToastProvider } from '@/components/toast';
import {
  adminEntryGroup,
  adminNavGroups,
  isAdminRoute as matchesAdminRoute,
  isSettingsRoute,
  SETTINGS_HOME,
  settingsNavGroups,
} from '@/components/shell/nav-config';
import { SettingsNavigation } from '@/components/shell/settings-navigation';
import { ShellHeader, type ShellUser } from '@/components/shell/shell-header';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';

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
}

export function AppShell({ children, initialUser }: AppShellProps) {
  return (
    <AIContextBridgeProvider>
      <AppShellInner initialUser={initialUser}>{children}</AppShellInner>
    </AIContextBridgeProvider>
  );
}

function AppShellInner({ children, initialUser }: AppShellProps) {
  const router = useRouter();
  const pathname = usePathname();
  const { setRouteContext } = useAIContextBridge();
  const isAdminRoute = matchesAdminRoute(pathname);
  const isAssistantRoute = pathname.startsWith('/assistant');
  const [user, setUser] = useState(initialUser);
  const [mounted, setMounted] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [pendingInvites, setPendingInvites] = useState<OrgInvite[]>([]);
  const [workScope, setWorkScopeState] = useState<WorkScope>(() => getWorkScope());
  const [workspaceTourCompleted, setWorkspaceTourCompleted] = useState(true);
  const [workspaceTourPendingStart, setWorkspaceTourPendingStart] = useState(false);
  const [workspaceTourStartSignal, setWorkspaceTourStartSignal] = useState(0);
  const workspaceTourStateSavedRef = useRef(false);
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
      });
  }, [orgRefreshVersion, pathname]);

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

    workspaceTourStateSavedRef.current = true;
    setWorkspaceTourCompleted(true);
    void updateWorkspaceTourState(true).catch(() => {
      // Ignore save failures so normal navigation is not interrupted.
    });
  }

  function handleRetakeWorkspaceTour() {
    workspaceTourStateSavedRef.current = false;
    setWorkspaceTourCompleted(false);
    setWorkspaceTourPendingStart(true);
    void updateWorkspaceTourState(false).catch(() => {
      // Ignore save failures and still allow in-session retake.
    });
  }

  const scopeLabel =
    workScope.kind === 'org' ? (workScope.orgName ?? 'Organization') : 'Personal workspace';
  const settingsRoute = isSettingsRoute(pathname);
  const settingsGroups = isAdminRoute
    ? adminNavGroups
    : [...settingsNavGroups, ...(user?.role === 'admin' ? [adminEntryGroup] : [])];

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
        <div id="tour-main-shell" className="flex h-dvh w-full flex-col overflow-hidden">
          <a
            href="#main-content"
            className="sr-only z-50 rounded-md bg-primary px-3 py-2 text-sm text-primary-foreground focus:not-sr-only focus:absolute focus:left-3 focus:top-3"
          >
            Skip to content
          </a>
          <ShellHeader
            user={user}
            pathname={pathname}
            aiEnabled={aiEnabled === true}
            settingsGroups={settingsGroups}
            scopeLabel={scopeLabel}
            workScope={workScope}
            orgs={orgs}
            pendingInvites={pendingInvites}
            onScopeChange={handleScopeChange}
            onSearch={() => setSearchOpen(true)}
            onLogout={handleLogout}
            onRetakeTour={handleRetakeWorkspaceTour}
          />
          <main
            id="main-content"
            tabIndex={-1}
            className={`min-h-0 flex-1 overflow-x-hidden outline-none ${
              isAssistantRoute ? 'flex flex-col overflow-hidden' : 'overflow-y-auto'
            }`}
          >
            {isAssistantRoute ? (
              <div className="min-h-0 flex-1 overflow-hidden">{children}</div>
            ) : (
              <div className="mx-auto flex w-full max-w-[110rem]">
                {settingsRoute ? (
                  <aside className="sticky top-0 hidden max-h-[calc(100dvh-3.5rem)] w-60 shrink-0 self-start overflow-y-auto py-6 pl-3.5 lg:block">
                    {isAdminRoute ? (
                      <Link
                        href={SETTINGS_HOME}
                        className="mb-4 flex h-8 items-center gap-2 rounded-md px-2.5 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <ArrowLeft aria-hidden className="size-4" />
                        Back to settings
                      </Link>
                    ) : null}
                    <SettingsNavigation
                      label={isAdminRoute ? 'Administration' : 'Settings'}
                      groups={settingsGroups}
                      pathname={pathname}
                      pendingInviteCount={pendingInvites.length}
                    />
                  </aside>
                ) : null}
                <div className="min-w-0 flex-1">{children}</div>
              </div>
            )}
          </main>
        </div>
        {!isAssistantRoute && !isAdminRoute && aiEnabled === true ? (
          <Suspense fallback={null}>
            <LazyFloatingAIChat />
          </Suspense>
        ) : null}
      </ToastProvider>
    </DeferredWorkspaceTourProvider>
  );
}
