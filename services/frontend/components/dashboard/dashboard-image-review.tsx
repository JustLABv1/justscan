'use client';

import { StatusTag } from '@/components/ui/status-dot';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowDown, ArrowUp, ChevronRight, Container } from 'lucide-react';
import { Button, Card } from '@/components/ui';
import { StatusBadge } from '@/components/ui/badges';
import { StatusAlert } from '@/components/ui/form-alert';
import { useWorkScope } from '@/hooks/use-work-scope';
import { useConditionalInterval } from '@/hooks/use-conditional-interval';
import { listScanImages, type ImageOverview } from '@/lib/api';
import { isAbortError } from '@/lib/utils';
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
            {total > 9 ? 'Latest results for the 9 highest-risk images' : 'Findings by image'}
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
        <ul className="grid gap-2 border-t p-4" aria-busy>
          {Array.from({ length: 6 }, (_, i) => (
            <li key={i} className="h-10 animate-pulse rounded-xl bg-muted" />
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
        <ImageTable images={images} />
      )}
      <div className="border-t border-border px-4 py-3 text-xs text-muted-foreground">
        {error
          ? 'Current image counts unavailable'
          : `Showing ${images.length} of ${pluralize(total, 'image')} · findings from each image’s latest health scan`}
      </div>
    </Card>
  );
}

function total(image: ImageOverview) {
  return (
    image.health_critical_count +
    image.health_high_count +
    image.health_medium_count +
    image.health_low_count
  );
}

const columns = [
  { label: 'Critical', value: (image: ImageOverview) => image.health_critical_count },
  { label: 'High', value: (image: ImageOverview) => image.health_high_count },
  { label: 'Total', value: total },
  { label: 'Last scan', value: (image: ImageOverview) => Date.parse(image.latest_scan_at) },
];

function ImageTable({ images }: { images: ImageOverview[] }) {
  const [sort, setSort] = useState({ index: 0, descending: true });
  const failed = images.filter((image) => image.health_status === 'failed');
  const { value } = columns[sort.index];
  const rows = images
    .filter((image) => image.health_status !== 'failed')
    .sort(
      (a, b) =>
        (value(b) - value(a)) * (sort.descending ? 1 : -1) ||
        b.health_high_count - a.health_high_count ||
        total(b) - total(a)
    );
  const Arrow = sort.descending ? ArrowDown : ArrowUp;
  return (
    <>
      {rows.length > 0 && (
        <div className="overflow-x-auto">
          <table
            className="w-full text-right text-sm tabular-nums"
            aria-label="Dashboard image health"
          >
            <thead className="border-y bg-muted/30 text-xs text-muted-foreground">
              <tr>
                <th className="px-4 text-left font-medium">Image</th>
                {columns.map(({ label }, index) => (
                  <th
                    key={label}
                    aria-sort={
                      index === sort.index ? (sort.descending ? 'descending' : 'ascending') : 'none'
                    }
                    className="px-2 last:pr-4"
                  >
                    <button
                      type="button"
                      className="inline-flex cursor-pointer items-center gap-1 py-2 whitespace-nowrap font-medium hover:text-foreground"
                      onClick={() =>
                        setSort({ index, descending: index !== sort.index || !sort.descending })
                      }
                    >
                      {index === sort.index && <Arrow className="size-3" />}
                      {label}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((image) => (
                <tr key={image.image_name} className="hover:bg-muted/40">
                  <td className="w-full min-w-40 max-w-0 px-4 py-2 text-left">
                    <ImageLink image={image} />
                  </td>
                  <td
                    className={
                      image.health_critical_count
                        ? 'px-2 font-semibold text-severity-critical'
                        : 'px-2 text-muted-foreground'
                    }
                  >
                    {image.health_critical_count}
                  </td>
                  <td
                    className={
                      image.health_high_count
                        ? 'px-2 font-semibold text-severity-high'
                        : 'px-2 text-muted-foreground'
                    }
                  >
                    {image.health_high_count}
                  </td>
                  <td className="px-2">{total(image).toLocaleString()}</td>
                  <td className="pr-4 pl-2 text-xs whitespace-nowrap text-muted-foreground">
                    {timeAgo(image.latest_scan_at)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {failed.length > 0 && (
        <details className="border-t">
          <summary className="cursor-pointer px-4 py-3 text-sm font-medium">
            Failed scans ({failed.length})
          </summary>
          <ul className="divide-y">
            {failed.map((image) => (
              <li
                key={image.image_name}
                className="flex items-center justify-between gap-3 px-4 py-2"
              >
                <ImageLink image={image} />
                <StatusBadge
                  status={image.health_status}
                  externalStatus={image.health_external_status}
                />
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

function ImageLink({ image }: { image: ImageOverview }) {
  const { host, name } = splitImageRef(image.image_name);
  return (
    <Link
      href={`/scans?image=${encodeURIComponent(image.image_name)}`}
      title={image.image_name}
      className="block min-w-0 text-sm hover:underline"
    >
      <span className="flex items-center gap-2 font-medium">
        <span className="truncate">{name}</span>
        {image.health_policy_failed && <StatusTag tone="danger">Policy</StatusTag>}
      </span>
      <span className="block truncate text-xs text-muted-foreground">
        {[image.health_tag, host].filter(Boolean).join(' · ')}
      </span>
    </Link>
  );
}
