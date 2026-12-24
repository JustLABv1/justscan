'use client';

import { StatusTag } from '@/components/ui/status-dot';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowDown, ArrowUp, ChevronRight, Container } from 'lucide-react';
import { Button } from '@/components/ui';
import { StatusBadge } from '@/components/ui/badges';
import { DashboardPanel } from '@/components/dashboard/dashboard-panel';
import { ShareBar } from '@/components/ui/share-bars';
import { StatusAlert } from '@/components/ui/form-alert';
import { useWorkScope } from '@/hooks/use-work-scope';
import { useConditionalInterval } from '@/hooks/use-conditional-interval';
import { listScanImages, type ImageOverview } from '@/lib/api';
import { isAbortError } from '@/lib/utils';
import { timeAgo } from '@/lib/time';
import { splitImageRef } from '@/lib/labels';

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
    <DashboardPanel aria-label="Images by risk" className="p-5">
      <div className="flex h-8 items-center justify-between gap-2">
        <h2 className="text-base font-medium">Images by risk</h2>
        <Button asChild size="sm" variant="ghost">
          <Link href="/scans?sort=risk_desc">
            {total > 0 ? `View all ${total.toLocaleString()}` : 'View all'}
            <ChevronRight className="size-3.5" />
          </Link>
        </Button>
      </div>
      {error ? (
        <div className="mt-3">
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
        <ul className="mt-3 grid gap-2 border-t pt-4" aria-busy>
          {Array.from({ length: 6 }, (_, i) => (
            <li key={i} className="h-10 animate-pulse rounded-xl bg-muted" />
          ))}
        </ul>
      ) : error && images.length === 0 ? (
        <p className="mt-3 border-t py-10 text-center text-sm text-muted-foreground">
          Image health is unavailable. Retry above to reload.
        </p>
      ) : images.length === 0 ? (
        <div className="flex flex-col items-center gap-2 mt-3 border-t py-12 text-center">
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
    </DashboardPanel>
  );
}

function total(image: ImageOverview) {
  return (
    image.health_critical_count +
    image.health_high_count +
    image.health_medium_count +
    image.health_low_count +
    (image.health_unknown_count ?? 0)
  );
}

function SeverityMix({ image }: { image: ImageOverview }) {
  return (
    <ShareBar
      parts={[
        {
          key: 'critical',
          value: image.health_critical_count,
          color: 'var(--severity-critical)',
        },
        { key: 'high', value: image.health_high_count, color: 'var(--severity-high)' },
        { key: 'medium', value: image.health_medium_count, color: 'var(--severity-medium)' },
        {
          key: 'low',
          value: image.health_low_count + (image.health_unknown_count ?? 0),
          color: 'var(--severity-low)',
        },
      ]}
    />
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
        <div className="mt-3 overflow-x-auto border-t">
          <table
            className="w-full text-right text-sm tabular-nums"
            aria-label="Dashboard image health"
          >
            <thead className="border-b text-xs text-muted-foreground">
              <tr>
                <th className="text-left font-medium">Image</th>
                <th className="w-48 px-6 text-left font-medium max-md:hidden">Severity mix</th>
                {columns.map(({ label }, index) => (
                  <th
                    key={label}
                    aria-sort={
                      index === sort.index ? (sort.descending ? 'descending' : 'ascending') : 'none'
                    }
                    className="px-2 last:pr-0 max-sm:last:hidden md:px-4 md:last:pr-0"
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
                <tr key={image.image_name} className="transition-colors hover:bg-foreground/3">
                  <td className="min-w-40 max-w-0 py-3 text-left">
                    <ImageLink image={image} />
                  </td>
                  <td className="px-6 max-md:hidden">
                    <SeverityMix image={image} />
                  </td>
                  <td
                    className={
                      image.health_critical_count
                        ? 'px-2 font-medium text-severity-critical md:px-4'
                        : 'px-2 text-muted-foreground md:px-4'
                    }
                  >
                    {image.health_critical_count}
                  </td>
                  <td
                    className={
                      image.health_high_count
                        ? 'px-2 font-medium md:px-4'
                        : 'px-2 text-muted-foreground md:px-4'
                    }
                  >
                    {image.health_high_count}
                  </td>
                  <td className="px-2 md:px-4">{total(image).toLocaleString()}</td>
                  <td className="pl-2 text-xs max-sm:hidden whitespace-nowrap text-muted-foreground">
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
          <summary className="cursor-pointer py-3 text-sm text-muted-foreground hover:text-foreground">
            Failed scans ({failed.length})
          </summary>
          <ul className="divide-y">
            {failed.map((image) => (
              <li key={image.image_name} className="flex items-center justify-between gap-3 py-2">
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
      href={`/scans/details/${image.health_scan_id}`}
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
