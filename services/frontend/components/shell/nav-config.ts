import { ADMIN_AREAS, type AdminTab } from '@/app/(app)/admin/_components/admin-tabs';
import {
  Activity01Icon,
  AiContentGenerator01Icon,
  BookOpen01Icon,
  Building04Icon,
  Clock01Icon,
  DashboardSquare01Icon,
  DatabaseSyncIcon,
  EyeIcon,
  FileExportIcon,
  GitBranchIcon,
  GridTableIcon,
  Key01Icon,
  LinkSquare02Icon,
  PackageIcon,
  ServerStack01Icon,
  Settings01Icon,
  Shield01Icon,
  ShieldKeyIcon,
  Tag01Icon,
  UserIcon,
} from 'hugeicons-react';
import type { ComponentType, CSSProperties } from 'react';

export type SidebarIcon = ComponentType<{
  size?: number;
  className?: string;
  style?: CSSProperties;
  'aria-hidden'?: boolean;
}>;

export type NavItem = { href: string; label: string; Icon: SidebarIcon };

export type NavGroup = {
  id: string;
  /** Section heading. Omit for an unlabelled list. */
  label?: string;
  items: NavItem[];
};

/** The pages people work in every day. Everything that is set up once lives in the settings area. */
export const primaryNav: NavItem[] = [
  { href: '/dashboard', label: 'Dashboard', Icon: DashboardSquare01Icon },
  { href: '/scans', label: 'Scans', Icon: Shield01Icon },
  { href: '/watchlist', label: 'Watchlist', Icon: Clock01Icon },
  { href: '/git-repositories', label: 'Repositories', Icon: GitBranchIcon },
  { href: '/helm', label: 'Helm charts', Icon: PackageIcon },
  { href: '/vulnkb', label: 'Vulnerabilities', Icon: BookOpen01Icon },
];

export const assistantNavItem: NavItem = {
  href: '/assistant',
  label: 'Assistant',
  Icon: AiContentGenerator01Icon,
};

export const SETTINGS_HOME = '/registries';

export const settingsNavGroups: NavGroup[] = [
  {
    id: 'workspace',
    label: 'Workspace',
    items: [
      { href: '/registries', label: 'Registries', Icon: ServerStack01Icon },
      { href: '/helm-registry-credentials', label: 'Helm credentials', Icon: Key01Icon },
      { href: '/suppressions', label: 'Suppressions', Icon: GridTableIcon },
      { href: '/tags', label: 'Tags', Icon: Tag01Icon },
      { href: '/status', label: 'Status pages', Icon: EyeIcon },
      { href: '/orgs', label: 'Organizations', Icon: Building04Icon },
    ],
  },
  {
    id: 'account',
    label: 'Your account',
    items: [
      { href: '/profile', label: 'Profile', Icon: UserIcon },
      { href: '/profile/tokens', label: 'API tokens', Icon: ShieldKeyIcon },
      { href: '/profile/notifications', label: 'Notifications', Icon: LinkSquare02Icon },
    ],
  },
];

export const adminEntryGroup: NavGroup = {
  id: 'admin',
  label: 'Platform',
  items: [{ href: '/admin', label: 'Administration', Icon: Settings01Icon }],
};

const adminItemIcons: Record<AdminTab, SidebarIcon> = {
  overview: DashboardSquare01Icon,
  scans: Shield01Icon,
  scanner: ServerStack01Icon,
  'vulnerability-intelligence': DatabaseSyncIcon,
  autotags: Tag01Icon,
  users: Building04Icon,
  organizations: Building04Icon,
  tokens: ShieldKeyIcon,
  identity: Key01Icon,
  notifications: LinkSquare02Icon,
  registries: ServerStack01Icon,
  ai: AiContentGenerator01Icon,
  audit: FileExportIcon,
  insights: EyeIcon,
  mcp: Activity01Icon,
  settings: Settings01Icon,
};

export const adminNavGroups: NavGroup[] = ADMIN_AREAS.map((area) => ({
  id: area.label,
  label: area.value === 'overview' ? undefined : area.label,
  items: area.tabs.map((tab) => ({
    href: tab.href,
    label: tab.label,
    Icon: adminItemIcons[tab.value],
  })),
}));

export function isActiveRoute(pathname: string, href: string) {
  return pathname === href || (href !== '/admin' && pathname.startsWith(href + '/'));
}

/** The deepest nav item that matches the current route, so nested pages mark only themselves. */
export function currentNavItem(items: NavItem[], pathname: string): NavItem | undefined {
  return items
    .filter((item) => isActiveRoute(pathname, item.href))
    .sort((a, b) => b.href.length - a.href.length)[0];
}

export function isAdminRoute(pathname: string) {
  return pathname === '/admin' || pathname.startsWith('/admin/');
}

export function isSettingsRoute(pathname: string) {
  return (
    isAdminRoute(pathname) ||
    settingsNavGroups.some((group) => currentNavItem(group.items, pathname) !== undefined)
  );
}
