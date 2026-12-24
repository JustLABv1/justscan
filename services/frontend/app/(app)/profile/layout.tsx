'use client';

import { PageContainer, PageHeader } from '@/components/ui/page-header';
import { usePathname } from 'next/navigation';

const SECTIONS: Record<string, { title: string; description: string }> = {
  '/profile': { title: 'Profile', description: 'Your name, account details, and password.' },
  '/profile/tokens': {
    title: 'API tokens',
    description: 'Personal access for scripts and the JustScan CLI.',
  },
  '/profile/notifications': {
    title: 'Notifications',
    description: 'Where JustScan sends your alerts, and which ones.',
  },
};

export default function ProfileLayout({ children }: { children: React.ReactNode }) {
  const section = SECTIONS[usePathname()] ?? SECTIONS['/profile'];

  return (
    <PageContainer size="narrow">
      <PageHeader title={section.title} description={section.description} />
      <div className="min-w-0">{children}</div>
    </PageContainer>
  );
}
