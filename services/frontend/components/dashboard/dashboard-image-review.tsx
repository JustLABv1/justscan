'use client';

import { StatusTag } from '@/components/ui/status-dot';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronRight, Container } from 'lucide-react';
import { Button, Card } from '@/components/ui';
import { SeverityCounts, StatusBadge } from '@/components/ui/badges';
import { StatusAlert } from '@/components/ui/form-alert';
import { useWorkScope } from '@/hooks/use-work-scope';
import { useConditionalInterval } from '@/hooks/use-conditional-interval';
import { listScanImages, type ImageOverview } from '@/lib/api';
import { cn, isAbortError } from '@/lib/utils';
import { timeAgo } from '@/lib/time';
import { pluralize, splitImageRef } from '@/lib/labels';

/** Current image posture, deliberately separate from historical dashboard totals. */
export function DashboardImageReview({
  refreshKey,
  activeScans,
}: {
  refreshKey: number;
  activeScans: number;
}) {
  const scope = useWorkScope();
  return (
    <ImageReview
      key={scope.kind === 'org' ? scope.orgId : 'personal'}
      refreshKey={refreshKey}
      activeScans={activeScans}
    />
  );
}

function ImageReview({ refreshKey, activeScans }: { refreshKey: number; activeScans: number }) {
  const [images, setImages] = useState<ImageOverview[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useConditionalInterval(() => setRevision((value) => value + 1), activeScans > 0, 5000);
  useEffect(() => {
    const controller = new AbortController();
    listScanImages(
      1,
      9,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      'risk_desc',
      undefined,
      { signal: controller.signal }
    )
      .then((result) => {
        if (!controller.signal.aborted) {
          setImages(result.data ?? []);
          setTotal(result.total);
          setError('');
        }
      })
      .catch((reason) => {
        if (!isAbortError(reason) && !controller.signal.aborted)
          setError('Image health could not be loaded.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [refreshKey, revision]);
  return (
    <Card className="min-w-0 overflow-hidden gap-0 py-0">
      <div className="flex flex-wrap items-center justify-between gap-2 p-4">
        <div>
          <h2 className="text-sm font-medium">Image health</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Current image posture, highest risk first
          </p>
        </div>
        <Button asChild size="sm" variant="ghost">
          <Link href="/scans?sort=risk_desc">
            {loading || error ? 'View images' : `${total.toLocaleString()} images`}
            <ChevronRight className="size-3.5" />
          </Link>
        </Button>
      </div>
      {error ? (
        <div className="p-4 pt-0">
          <StatusAlert
            status="danger"
            title="Image health unavailable"
            description={error}
            action={
              <Button size="sm" variant="outline" onPress={() => setRevision((value) => value + 1)}>
                Retry
              </Button>
            }
          />
        </div>
      ) : null}
      {loading ? (
        <ul
          className="grid grid-cols-1 gap-2 border-t border-border p-4 sm:grid-cols-2 2xl:grid-cols-3"
          aria-busy
        >
          {Array.from({ length: 6 }, (_, i) => (
            <li key={i} className="h-[5.5rem] animate-pulse rounded-xl bg-muted" />
          ))}
        </ul>
      ) : error && images.length === 0 ? (
        <p className="border-t border-border py-10 text-center text-sm text-muted-foreground">
          Image health is unavailable. Retry above to reload.
        </p>
      ) : images.length === 0 ? (
        <div className="flex flex-col items-center gap-2 border-t border-border py-12 text-center">
          <Container className="size-6 text-muted-foreground" />
          <p className="text-sm font-medium">No scanned images yet</p>
          <p className="text-xs text-muted-foreground">
            Run a scan to start tracking image health.
          </p>
          <Button asChild size="sm" variant="outline">
            <Link href="/scans/new">Start a scan</Link>
          </Button>
        </div>
      ) : (
        <ul
          className="grid grid-cols-1 gap-2 border-t border-border p-4 sm:grid-cols-2 2xl:grid-cols-3"
          aria-label="Dashboard image health"
        >
          {/* Keep the server's risk order, but move images without results to the end. */}
          {[...images]
            .sort((a, b) => Number(postureOf(a) === 'failed') - Number(postureOf(b) === 'failed'))
            .map((image) => (
              <ImageHealthTile key={image.image_name} image={image} />
            ))}
        </ul>
      )}
      <div className="border-t border-border px-4 py-3 text-xs text-muted-foreground">
        {error
          ? 'Current image counts unavailable'
          : `Showing ${images.length} of ${pluralize(total, 'image')} · findings from each image’s latest health scan`}
      </div>
    </Card>
  );
}

type Posture = 'critical' | 'high' | 'medium' | 'low' | 'clean' | 'failed';

function postureOf(image: ImageOverview): Posture {
  if (image.health_status === 'failed') return 'failed';
  if (image.health_critical_count > 0) return 'critical';
  if (image.health_high_count > 0) return 'high';
  if (image.health_medium_count > 0) return 'medium';
  if (image.health_low_count > 0) return 'low';
  return 'clean';
}

const POSTURE_COLOR: Record<Exclude<Posture, 'failed'>, string> = {
  critical: 'var(--severity-critical)',
  high: 'var(--severity-high)',
  medium: 'var(--severity-medium)',
  low: 'var(--severity-low)',
  clean: 'var(--success)',
};

/**
 * One image as a tile tinted by its worst open finding, so the grid reads as
 * a posture map at a glance: red and orange first, green when clean.
 */
function ImageHealthTile({ image }: { image: ImageOverview }) {
  const { host, name } = splitImageRef(image.image_name);
  const posture = postureOf(image);
  const color = posture === 'failed' ? null : POSTURE_COLOR[posture];
  return (
    <li className="min-w-0">
      <Link
        href={`/scans?image=${encodeURIComponent(image.image_name)}`}
        title={image.image_name}
        className={cn(
          'flex h-full min-w-0 flex-col justify-between gap-3 rounded-xl p-3 ring-1 ring-inset outline-none transition-[filter,box-shadow] hover:brightness-110 focus-visible:ring-2 focus-visible:ring-ring',
          posture === 'failed' && 'bg-muted/30 ring-border [border-style:dashed]'
        )}
        style={
          color
            ? {
                backgroundColor: `color-mix(in oklab, ${color} 10%, var(--card))`,
                ['--tw-ring-color' as string]: `color-mix(in oklab, ${color} 30%, transparent)`,
              }
            : undefined
        }
      >
        <div className="flex min-w-0 items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-foreground">{name}</p>
            <p className="truncate text-xs text-muted-foreground">
              {[image.health_tag, host, timeAgo(image.latest_scan_at)].filter(Boolean).join(' · ')}
            </p>
          </div>
          {image.health_policy_failed ? (
            <StatusTag tone="danger">Policy</StatusTag>
          ) : posture === 'failed' ? (
            <StatusBadge
              status={image.health_status}
              externalStatus={image.health_external_status}
            />
          ) : null}
        </div>
        {posture === 'clean' ? (
          <span className="text-xs font-medium text-success">No open findings</span>
        ) : posture === 'failed' ? (
          <span className="text-xs text-muted-foreground">No results from the latest scan</span>
        ) : (
          <SeverityCounts
            critical={image.health_critical_count}
            high={image.health_high_count}
            medium={image.health_medium_count}
            low={image.health_low_count}
          />
        )}
      </Link>
    </li>
  );
}
