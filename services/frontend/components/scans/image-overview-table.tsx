'use client';

import { Fragment, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ChevronDown, ChevronRight, Tag, History } from 'lucide-react';
import { IntelligenceSummaryChip } from '@/components/vulnerability-intelligence-status';
import { StatusBadge } from '@/components/ui/badges';
import { EmptyState } from '@/components/ui/empty-state';
import { RowActionsMenu } from '@/components/ui/row-actions-menu';
import { Button, Chip, Spinner } from '@/components/ui';
import { TagHistory } from './scan-history';
import { useWorkScope } from '@/hooks/use-work-scope';
import { listScanArtifacts, type ArtifactSummary, type ImageOverview } from '@/lib/api';
import { fullDate, timeAgo } from '@/lib/time';
import { pluralize, splitImageRef } from '@/lib/labels';
import { Delete01Icon, Shield01Icon } from 'hugeicons-react';

/** The list filters, applied to expanded tags so they match their image row. */
export type ScanTreeFilters = {
  query?: string;
  status?: string;
  critical?: '' | 'yes' | 'no';
  policy?: '' | 'fail';
  intelligence?: 'changed' | 'confirmation_pending' | '';
  from?: string;
  to?: string;
};

type Props = {
  filters?: ScanTreeFilters;
  toolbar?: ReactNode;
  /** Bumps whenever the list is refreshed, so expanded branches reload with it. */
  revision?: number;
  images: ImageOverview[];
  loading: boolean;
  hasActiveFilters: boolean;
  onDeleteImage: (image: ImageOverview) => void;
  queuedImageNames?: ReadonlySet<string>;
};
type Target = { image: string; tag: string };
type Row = { kind: 'image'; image: ImageOverview } | { kind: 'tag'; tag: ArtifactSummary };
type OpenHistory = (target: Target) => void;

export function ImageOverviewTable(props: Props) {
  const scope = useWorkScope();
  return <ScanTreeTable key={scope.kind === 'org' ? scope.orgId : 'personal'} {...props} />;
}

function ImageTags({
  image,
  filters = {},
  revision,
  onHistory,
}: {
  image: string;
  filters?: ScanTreeFilters;
  revision: number;
  onHistory: OpenHistory;
}) {
  const [page, setPage] = useState(1);
  const [tags, setTags] = useState<ArtifactSummary[]>([]);
  const [total, setTotal] = useState<number>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const { query, status, critical, policy, from, to, intelligence } = filters;
  useEffect(() => {
    const controller = new AbortController();
    async function fetchTags() {
      const result = await listScanArtifacts(
        page,
        20,
        query || undefined,
        status || undefined,
        critical,
        policy,
        image,
        from,
        to,
        intelligence || undefined,
        { signal: controller.signal }
      );
      if (controller.signal.aborted) return;
      setTags((current) => [...current.slice(0, (page - 1) * 20), ...(result.data ?? [])]);
      setTotal(result.total);
      setError('');
    }
    void fetchTags().catch((reason) => {
      if (!controller.signal.aborted)
        setError(reason instanceof Error ? reason.message : 'Could not load tags');
    });
    return () => controller.abort();
  }, [image, page, revision, retry, query, status, critical, policy, from, to, intelligence]);
  return (
    <>
      {tags.map((tag) => (
        <ResultRow key={tag.image_tag} row={{ kind: 'tag', tag }} onHistory={onHistory} />
      ))}
      {error || total === undefined || !total || tags.length < total ? (
        <li className="flex items-center gap-2 py-2 pl-12 text-xs text-muted-foreground">
          {error ? (
            <>
              <span role="alert">{error}</span>
              <Button variant="ghost" size="sm" onPress={() => setRetry((x) => x + 1)}>
                Retry
              </Button>
            </>
          ) : total === undefined || tags.length < Math.min(page * 20, total) ? (
            <>
              <Spinner size="sm" />
              Loading tags…
            </>
          ) : !total ? (
            'No matching tags'
          ) : (
            <Button variant="ghost" size="sm" onPress={() => setPage((n) => n + 1)}>
              Show more tags ({tags.length} of {total})
            </Button>
          )}
        </li>
      ) : null}
    </>
  );
}

const COLUMNS = 'lg:grid-cols-[minmax(0,1fr)_10rem_19.5rem_6rem_4.5rem] lg:gap-4';
const ROW_GRID = `grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 px-4 py-2.5 ${COLUMNS}`;
const FINDING_LABELS = ['Critical', 'High', 'Medium', 'Low', 'Rated'];

function ScanTreeTable({
  filters,
  toolbar,
  revision = 0,
  images,
  loading,
  hasActiveFilters,
  onDeleteImage,
  queuedImageNames,
}: Props) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [history, setHistory] = useState<Target | null>(null);
  function toggle(name: string) {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }
  return (
    <div>
      <div className="z-10 bg-card lg:sticky lg:top-0">
        {toolbar}
        <div
          className={`${expanded.size ? 'grid' : 'hidden lg:grid'} items-center border-b bg-muted/30 px-4 text-xs font-medium text-muted-foreground ${COLUMNS}`}
        >
          <div className="flex min-h-9 items-center justify-between gap-2">
            <span className={expanded.size ? '' : 'hidden lg:inline'}>Image</span>
            {expanded.size > 0 && (
              <Button size="sm" variant="ghost" onPress={() => setExpanded(new Set())}>
                Collapse all
              </Button>
            )}
          </div>
          <span className="hidden lg:block">Status</span>
          <div className="hidden grid-cols-5 text-right lg:grid">
            {FINDING_LABELS.map((label) => (
              <span
                key={label}
                title={label === 'Rated' ? 'Total findings with known severity' : undefined}
              >
                {label}
              </span>
            ))}
          </div>
          <span className="hidden text-right lg:block">Last scan</span>
        </div>
      </div>
      {loading ? (
        <ul className="divide-y divide-border" aria-busy>
          {Array.from({ length: 5 }, (_, i) => (
            <li key={i} className="px-4 py-3">
              <div className="h-10 animate-pulse rounded bg-muted" />
            </li>
          ))}
        </ul>
      ) : images.length === 0 ? (
        <div className="py-8">
          <EmptyState
            icon={<Shield01Icon size={28} />}
            title={hasActiveFilters ? 'No images match your filters' : 'No scans yet'}
            description={
              hasActiveFilters
                ? 'Adjust or clear the filters to widen the results.'
                : 'Run a scan to start tracking image health.'
            }
          />
        </div>
      ) : (
        <ul aria-label="Scanned images and tags" className="divide-y divide-border">
          {images.map((image) => (
            <Fragment key={image.image_name}>
              <ResultRow
                row={{ kind: 'image', image }}
                isExpanded={expanded.has(image.image_name)}
                toggle={toggle}
                onHistory={setHistory}
                queued={queuedImageNames?.has(image.image_name)}
                onDeleteImage={onDeleteImage}
              />
              {image.tag_count > 1 && expanded.has(image.image_name) && (
                <ImageTags
                  key={JSON.stringify([
                    filters,
                    image.latest_scan_id,
                    image.latest_status,
                    image.tag_count,
                  ])}
                  image={image.image_name}
                  revision={revision}
                  filters={filters}
                  onHistory={setHistory}
                />
              )}
            </Fragment>
          ))}
        </ul>
      )}
      {history && <TagHistory {...history} onClose={() => setHistory(null)} />}
    </div>
  );
}

function ResultRow({
  row,
  onHistory,
  isExpanded,
  queued,
  toggle,
  onDeleteImage,
}: {
  row: Row;
  onHistory: OpenHistory;
  isExpanded?: boolean;
  queued?: boolean;
  toggle?: (name: string) => void;
  onDeleteImage?: Props['onDeleteImage'];
}) {
  const image = row.kind === 'image' ? row.image : undefined;
  const tag = row.kind === 'tag' ? row.tag : undefined;
  const fullName = image?.image_name ?? tag!.image_name;
  const parts = splitImageRef(fullName);
  const date = image?.latest_scan_at ?? tag!.latest_scan_at;
  const status = image?.health_status ?? tag!.latest_status;
  const single = image?.tag_count === 1;
  const tagName = tag?.image_tag ?? image?.latest_tag;
  const latestHref = `/scans/details/${image?.latest_scan_id ?? tag!.latest_scan_id}`;
  const imageHref = `/scans/images/${fullName.split('/').map(encodeURIComponent).join('/')}`;
  const counts = [
    image?.health_critical_count ?? tag!.critical_count,
    image?.health_high_count ?? tag!.high_count,
    image?.health_medium_count ?? tag!.medium_count,
    image?.health_low_count ?? tag!.low_count,
  ];
  const total = counts.reduce((sum, count) => sum + count, 0);
  const subtitle = image
    ? [
        single ? null : pluralize(image.tag_count, 'tag'),
        pluralize(image.scan_count, 'scan'),
        parts.host,
      ]
        .filter(Boolean)
        .join(' · ')
    : pluralize(tag!.scan_count, 'scan');
  const findingsFailed = status === 'failed';
  return (
    <li
      className={`${ROW_GRID} ${image ? (isExpanded ? 'bg-accent/50' : '') : 'bg-muted/25'} hover:bg-muted/50`}
    >
      <div className={`flex min-w-0 items-center gap-2 ${tag ? 'pl-10' : ''}`}>
        {image ? (
          single ? (
            <span className="w-7 shrink-0" />
          ) : (
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${fullName}`}
              aria-expanded={isExpanded}
              onPress={() => toggle?.(fullName)}
            >
              {isExpanded ? (
                <ChevronDown className="size-4" />
              ) : (
                <ChevronRight className="size-4" />
              )}
            </Button>
          )
        ) : (
          <Tag className="size-3.5 shrink-0 text-muted-foreground" />
        )}
        <div className="min-w-0">
          <Link
            className="block truncate text-sm font-medium hover:underline"
            title={image ? fullName : `Open latest scan for ${fullName}:${tagName}`}
            href={image ? imageHref : latestHref}
          >
            {image ? parts.name : tagName}
          </Link>
          {queued ? (
            <Chip color="warning" size="sm" variant="soft">
              Deletion queued
            </Chip>
          ) : (
            <span className="block truncate text-xs text-muted-foreground" title={subtitle}>
              {image && !single && image.health_tag && (
                <>
                  <Link
                    className="font-medium text-foreground hover:underline"
                    href={`/scans/details/${image.health_scan_id}`}
                    title="Open the scan used for these counts"
                  >
                    Risk: {image.health_tag}
                  </Link>{' '}
                  ·{' '}
                </>
              )}
              {single && (
                <>
                  <Link
                    href={latestHref}
                    title={`Open latest scan for ${fullName}:${tagName}`}
                    className="font-medium text-foreground hover:underline"
                  >
                    {tagName}
                  </Link>{' '}
                  ·{' '}
                </>
              )}
              {subtitle}
            </span>
          )}
        </div>
      </div>
      <div className="col-span-2 flex flex-wrap items-center gap-1 pl-9 lg:col-span-1 lg:pl-0">
        {image && (image.active_tags ?? 0) > 0 ? (
          <Chip color="info" size="sm" variant="soft" className="gap-1.5 text-xs font-medium">
            <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-current" />
            {image.active_tags} in progress
          </Chip>
        ) : null}
        <StatusBadge
          status={status}
          externalStatus={image?.health_external_status ?? tag?.latest_external_status}
        />
        <IntelligenceSummaryChip
          compact
          summary={image?.intelligence_summary ?? tag?.intelligence_summary}
        />
        {image?.health_policy_failed || tag?.compliance_summary?.failed_policy_names?.length ? (
          <Chip color="danger" size="sm" variant="soft">
            Policy failed
          </Chip>
        ) : null}
      </div>
      <div className="col-span-2 sm:pl-9 lg:col-span-1 lg:pl-0">
        {findingsFailed && !total ? (
          <span className="block text-xs text-muted-foreground lg:text-right">No results</span>
        ) : (
          <div className="flex justify-between text-right text-sm tabular-nums lg:grid lg:grid-cols-5">
            {[...counts, total].map((count, index) => (
              <span
                key={FINDING_LABELS[index]}
                className={
                  !count
                    ? 'text-muted-foreground'
                    : index === 0
                      ? 'font-semibold text-severity-critical'
                      : index === 1
                        ? 'font-semibold text-severity-high'
                        : index === 4
                          ? 'font-medium'
                          : 'text-foreground'
                }
              >
                <span className="block text-xs font-normal text-muted-foreground lg:sr-only">
                  {FINDING_LABELS[index]}{' '}
                </span>
                {count.toLocaleString()}
              </span>
            ))}
          </div>
        )}
      </div>
      <span
        className="col-span-2 whitespace-nowrap pl-9 text-xs text-muted-foreground lg:col-span-1 lg:pl-0 lg:text-right"
        title={fullDate(date)}
      >
        {timeAgo(date)}
      </span>
      <div className="col-start-2 row-start-1 flex justify-end lg:col-auto lg:row-auto">
        {(single || tag) && tagName && (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Scan history for ${fullName}:${tagName}`}
            title="Scan history"
            onPress={() => onHistory({ image: fullName, tag: tagName })}
          >
            <History className="size-4" />
          </Button>
        )}
        {image ? (
          <RowActionsMenu
            label={`Actions for ${fullName}`}
            items={[
              {
                id: 'delete',
                label: queued ? 'Deletion queued' : 'Delete image and its scans',
                icon: <Delete01Icon size={14} />,
                variant: 'danger',
                disabled: Boolean(queued),
                onAction: () => onDeleteImage?.(image),
              },
            ]}
          />
        ) : (
          <Link
            aria-label={`Open latest scan for ${fullName}:${tagName}`}
            href={latestHref}
            className="inline-flex rounded p-1 text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ChevronRight className="size-4" />
          </Link>
        )}
      </div>
    </li>
  );
}
