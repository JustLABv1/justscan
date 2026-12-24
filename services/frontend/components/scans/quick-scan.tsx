'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { ScanSearch } from 'lucide-react';
import { useToast } from '@/components/toast';
import { Button, Input } from '@/components/ui';
import { createScans, getWorkScope, listRegistriesWithCapabilities } from '@/lib/api';
import { matchRegistry } from '@/lib/scan-source';

/**
 * The shortest way to a result: type an image, press Enter. Sources that need a
 * choice (Artifactory Xray, archives, several images) continue in the full form.
 */
export function QuickScan() {
  const router = useRouter();
  const toast = useToast();
  const [image, setImage] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const reference = image.trim();
  const formHref = reference ? `/scans/new?image=${encodeURIComponent(reference)}` : '/scans/new';

  async function start(event: FormEvent) {
    event.preventDefault();
    if (!reference || pending) return;
    if (/[\s,]/.test(reference)) {
      setError('Enter one image here. Use “More options” to scan several at once.');
      return;
    }
    setPending(true);
    setError('');
    try {
      const { data, capabilities } = await listRegistriesWithCapabilities();
      const registry = matchRegistry(reference, data);
      if (!capabilities.enable_trivy || registry?.scan_provider === 'artifactory_xray') {
        router.push(formHref);
        return;
      }
      const scope = getWorkScope();
      const { scans } = await createScans(
        [reference],
        registry?.id,
        undefined,
        undefined,
        scope.kind === 'org' ? scope.orgId : undefined
      );
      toast.success(`Scan of ${reference} started`);
      router.push(scans?.[0] ? `/scans/details/${scans[0].id}` : '/scans');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The scan could not be started.');
      setPending(false);
    }
  }

  return (
    <div className="space-y-2">
      <form className="flex flex-col gap-2 sm:flex-row sm:items-center" onSubmit={start}>
        <label htmlFor="quick-scan-image" className="sr-only">
          Scan an image
        </label>
        <Input
          id="quick-scan-image"
          className="h-10 min-w-0 flex-1 bg-card"
          placeholder="Scan an image, for example nginx:latest"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? 'quick-scan-error' : undefined}
          value={image}
          onChange={(event) => {
            setImage(event.target.value);
            setError('');
          }}
        />
        <div className="flex items-center gap-2">
          <Button type="submit" size="lg" isDisabled={!reference} isPending={pending}>
            {pending ? null : <ScanSearch className="size-4" />}
            {pending ? 'Starting…' : 'Scan'}
          </Button>
          <Button asChild size="lg" variant="ghost">
            <Link href={formHref}>More options</Link>
          </Button>
        </div>
      </form>
      {error ? (
        <p id="quick-scan-error" role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
