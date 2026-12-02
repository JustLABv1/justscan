'use client';

import { Dropdown, Label, Separator } from '@/components/ui';
import {
  AiContentGenerator01Icon,
  FileExportIcon,
  Logout02Icon,
  Moon02Icon,
  Settings01Icon,
  Sun01Icon,
} from 'hugeicons-react';
import { useTheme } from 'next-themes';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';

type Placement = 'right bottom' | 'bottom end';

export type UserMenuProps = {
  /** The visible trigger content (avatar, name, chevron). */
  children: ReactNode;
  triggerClassName?: string;
  triggerId?: string;
  placement: Placement;
  onLogout: () => void;
  onRetakeTour: () => void;
  /** Runs before any action that navigates away, e.g. to close the mobile drawer. */
  onNavigate?: () => void;
};

/** The account menu, shared by the rail footer and the mobile top bar. */
export function UserMenu({
  children,
  triggerClassName,
  triggerId,
  placement,
  onLogout,
  onRetakeTour,
  onNavigate,
}: UserMenuProps) {
  const router = useRouter();
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMounted(true);
  }, []);
  const isDark = resolvedTheme === 'dark';
  const themeLabel = !mounted
    ? 'Toggle theme'
    : isDark
      ? 'Switch to light mode'
      : 'Switch to dark mode';
  const iconClass = 'text-muted-foreground';

  return (
    <Dropdown>
      <Dropdown.Trigger id={triggerId} aria-label="Open user menu" className={triggerClassName}>
        {children}
      </Dropdown.Trigger>
      <Dropdown.Popover className="min-w-[220px]" placement={placement}>
        <Dropdown.Menu
          onAction={(key) => {
            if (key !== 'theme') onNavigate?.();
            if (key === 'profile') router.push('/profile');
            if (key === 'documentation') window.open('/docs', '_blank', 'noopener,noreferrer');
            if (key === 'theme') setTheme(isDark ? 'light' : 'dark');
            if (key === 'retake-tour') onRetakeTour();
            if (key === 'signout') onLogout();
          }}
        >
          <Dropdown.Item id="profile" textValue="Profile">
            <div className="flex items-center gap-2">
              <Settings01Icon size={14} className={iconClass} />
              <Label>Profile</Label>
            </div>
          </Dropdown.Item>
          <Dropdown.Item id="theme" textValue={themeLabel}>
            <div className="flex items-center gap-2">
              {!mounted ? (
                <span aria-hidden className="block size-[14px]" />
              ) : isDark ? (
                <Sun01Icon size={14} className={iconClass} />
              ) : (
                <Moon02Icon size={14} className={iconClass} />
              )}
              <Label>{themeLabel}</Label>
            </div>
          </Dropdown.Item>
          <Dropdown.Item id="documentation" textValue="Documentation">
            <div className="flex items-center gap-2">
              <FileExportIcon size={14} className={iconClass} />
              <Label>Documentation</Label>
            </div>
          </Dropdown.Item>
          <Dropdown.Item id="retake-tour" textValue="Retake tour">
            <div className="flex items-center gap-2">
              <AiContentGenerator01Icon size={14} className={iconClass} />
              <Label>Retake tour</Label>
            </div>
          </Dropdown.Item>
          <Dropdown.Section>
            <Separator className="my-1" />
            <Dropdown.Item id="signout" textValue="Sign out" variant="danger">
              <div className="flex items-center gap-2">
                <Logout02Icon size={14} />
                <Label>Sign out</Label>
              </div>
            </Dropdown.Item>
          </Dropdown.Section>
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}
