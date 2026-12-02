import { cookies } from 'next/headers';

import { AppShell } from '@/components/app-shell';
import { requireServerSession } from '@/lib/server-auth';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await requireServerSession();
  const initialCollapsed = (await cookies()).get('sidebar_collapsed')?.value === 'true';

  return (
    <AppShell initialUser={session.user} initialCollapsed={initialCollapsed}>
      {children}
    </AppShell>
  );
}
