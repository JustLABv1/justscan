import {
  NotFound as PanelNotFound,
  NotFoundActions,
  NotFoundCode,
  NotFoundDescription,
  NotFoundTitle,
} from '@/components/panelui/not-found';
import { Button } from '@/components/ui';
import { ArrowLeft01Icon } from 'hugeicons-react';
import Link from 'next/link';

/** Outside the signed-in shell: a full-screen 404 with a way back. */
export default function NotFound() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background px-4 py-10 text-foreground sm:px-6">
      <PanelNotFound>
        <NotFoundCode code="404" color="primary" />
        <NotFoundTitle>Page not found</NotFoundTitle>
        <NotFoundDescription>
          The page may have moved, or the link may no longer be available.
        </NotFoundDescription>
        <NotFoundActions>
          <Button asChild>
            <Link href="/">
              <ArrowLeft01Icon size={15} />
              Go home
            </Link>
          </Button>
        </NotFoundActions>
      </PanelNotFound>
    </main>
  );
}
