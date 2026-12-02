import {
  NotFound as PanelNotFound,
  NotFoundActions,
  NotFoundCode,
  NotFoundDescription,
  NotFoundTitle,
} from '@/components/panelui/not-found';
import { Button } from '@/components/ui';
import Link from 'next/link';

/** Inside the app shell, so the rail stays to get somewhere else. */
export default function AppNotFound() {
  return (
    <div className="flex min-h-[70dvh] items-center justify-center px-4 py-10">
      <PanelNotFound>
        <NotFoundCode code="404" color="primary" />
        <NotFoundTitle>Nothing here</NotFoundTitle>
        <NotFoundDescription>
          This scan, image or page does not exist in the current workspace, or it was removed.
        </NotFoundDescription>
        <NotFoundActions>
          <Button asChild>
            <Link href="/dashboard">Back to dashboard</Link>
          </Button>
          <Button asChild variant="secondary">
            <Link href="/scans">All scans</Link>
          </Button>
        </NotFoundActions>
      </PanelNotFound>
    </div>
  );
}
