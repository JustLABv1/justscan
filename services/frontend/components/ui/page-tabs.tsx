'use client';

import { Tabs as PanelTabs } from '@/components/panelui/tabs';
import Link from 'next/link';

type PageTabItem = {
  href: string;
  label: string;
  description?: string;
};

interface PageTabsProps {
  items: PageTabItem[];
  currentPath: string;
}

function isActivePath(currentPath: string, href: string) {
  return currentPath === href || currentPath.startsWith(`${href}/`);
}

export function PageTabs({ items, currentPath }: PageTabsProps) {
  if (items.length === 0) {
    return null;
  }

  const activeHref = items.reduce<string | undefined>((bestMatch, item) => {
    if (!isActivePath(currentPath, item.href)) return bestMatch;
    if (!bestMatch || item.href.length > bestMatch.length) return item.href;
    return bestMatch;
  }, undefined);

  // Section navigation: each tab is a link, the underline marks the current section.
  return (
    <PanelTabs value={activeHref ?? items[0].href} variant="underline" className="w-full">
      <PanelTabs.List aria-label="Section navigation" className="w-full">
        {items.map((item) => (
          <PanelTabs.Trigger
            key={item.href}
            value={item.href}
            nativeButton={false}
            render={<Link href={item.href} title={item.description ?? item.label} />}
          >
            {item.label}
          </PanelTabs.Trigger>
        ))}
      </PanelTabs.List>
    </PanelTabs>
  );
}
