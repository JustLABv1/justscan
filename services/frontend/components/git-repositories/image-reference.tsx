'use client';

import { Copy } from 'lucide-react';
import { Button } from '@/components/ui';
import { useToast } from '@/components/toast';
import { shortDigest, splitImageRef } from '@/lib/labels';

/** Keep the repository name separate from the version so digests cannot hide it. */
export function ImageReference({ fullRef }: { fullRef: string }) {
  const { success, error } = useToast();
  const { name, host } = splitImageRef(fullRef);
  const at = name.indexOf('@');
  const base = at >= 0 ? name.slice(0, at) : name;
  const colon = base.lastIndexOf(':');
  const tagAt = colon > base.lastIndexOf('/') ? colon : -1;
  const image = tagAt >= 0 ? base.slice(0, tagAt) : base;
  const tag = tagAt >= 0 ? base.slice(tagAt + 1) : '';
  const digest = at >= 0 ? shortDigest(name.slice(at + 1)) : '';
  const version = [tag, digest].filter(Boolean).join(' · ') || 'latest';

  async function copy() {
    try {
      await navigator.clipboard.writeText(fullRef);
      success('Image reference copied.');
    } catch {
      error('Could not copy image reference.');
    }
  }

  return (
    <div className="flex min-w-0 items-center gap-2">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium" title={fullRef}>
          {image}
        </p>
        <p className="mt-0.5 truncate font-mono text-xs text-muted-foreground" title={fullRef}>
          {version}
          <span className="font-sans lg:hidden"> · {host || 'Docker Hub'}</span>
        </p>
      </div>
      <Button
        aria-label={`Copy reference ${fullRef}`}
        title="Copy full image reference"
        isIconOnly
        size="sm"
        variant="tertiary"
        onPress={() => void copy()}
      >
        <Copy size={14} />
      </Button>
    </div>
  );
}
