'use client';

import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useState, type MouseEvent } from 'react';
import { History, ScanSearch } from 'lucide-react';
import type { ArtifactSummary, Scan } from '@/lib/api';
import { fullDate, timeAgo } from '@/lib/time';
import { pluralize, splitImageRef } from '@/lib/labels';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui';
import { EmptyState } from '@/components/ui/empty-state';
import { resolveDisplayStatus, StatusBadge } from '@/components/ui/badges';
import { StatusTag } from '@/components/ui/status-dot';
import { RowActionsMenu, type RowActionItem } from '@/components/ui/row-actions-menu';
import { IntelligenceSummaryChip } from '@/components/vulnerability-intelligence-status';
import { ScanTagBadgeList } from './scan-tag-badge-list';
import { TagHistory, useComparison } from './scan-history';

export function artifactKey(imageName: string, imageTag: string) {
  return JSON.stringify([imageName, imageTag]);
}

export function imagePageHref(imageName: string) {
  return `/scans/images/${imageName.split('/').map(encodeURIComponent).join('/')}`;
}

type Props = {
  artifacts: ArtifactSummary[];
  loading: boolean;
  hasActiveFilters: boolean;
  /** Keys from `artifactKey` whose deletion is still running. */
  queuedArtifactKeys: ReadonlySet<string>;
  onDeleteArtifact: (artifact: ArtifactSummary) => void;
  onDeleteHistoryScan?: (scan: Scan) => void;
  revision: number;
  /** `image` names every row in full; `tag` is for a page that is already about one image. */
  subject?: 'image' | 'tag';
  /** Adds a checkbox per row to compare two results. */
  comparable?: boolean;
};

const SEVERITIES = [
  { key: 'critical_count', label: 'Critical', tone: 'font-semibold text-severity-critical' },
  { key: 'high_count', label: 'High', tone: 'font-semibold text-severity-high' },
  { key: 'medium_count', label: 'Medium', tone: 'text-foreground' },
  { key: 'low_count', label: 'Low', tone: 'text-foreground' },
] as const;

/**
 * One flat row per image and tag, showing its latest result. A row opens that
 * result; older scans of the same tag are one click away in the history panel.
 */
export function ScanResultsTable({
  artifacts,
  loading,
  hasActiveFilters,
  queuedArtifactKeys,
  onDeleteArtifact,
  onDeleteHistoryScan,
  revision,
  subject = 'image',
  comparable = false,
}: Props) {
  const [history, setHistory] = useState<ArtifactSummary | null>(null);
  const comparison = useComparison();
  const router = useRouter();

  function openRow(event: MouseEvent<HTMLTableRowElement>, href: string) {
    // Links and controls in the row keep their own behaviour, and so does selecting text.
    if ((event.target as Element).closest('a, button, input, label, [role="menu"]')) return;
    if (window.getSelection()?.toString()) return;
    if (event.metaKey || event.ctrlKey) window.open(href, '_blank', 'noopener,noreferrer');
    else router.push(href);
  }

  if (loading)
    return (
      <ul role="status" aria-label="Loading results" aria-busy className="divide-y divide-border">
        {Array.from({ length: 8 }, (_, index) => (
          <li key={index} className="flex h-14 items-center gap-8 px-4">
            <span className="h-4 w-1/3 animate-pulse rounded bg-muted" />
            <span className="ml-auto h-4 w-1/4 animate-pulse rounded bg-muted" />
          </li>
        ))}
      </ul>
    );
  if (!artifacts.length)
    return (
      <EmptyState
        icon={<ScanSearch />}
        title={hasActiveFilters ? 'No matching results' : 'No scans yet'}
        description={
          hasActiveFilters
            ? 'Change or clear the filters to see more.'
            : 'Enter an image such as nginx:latest above to get its first result.'
        }
      />
    );

  return (
    <>
      {comparable && comparison.selected.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2">
          <span className="text-xs text-muted-foreground">
            {comparison.selected.map((item) => item.image_tag).join(' / ')}
          </span>
          {comparison.actions}
        </div>
      )}
      <div className="@container">
        <table
          className="w-full text-left text-sm @max-3xl:block"
          aria-label={subject === 'image' ? 'Latest result per image tag' : 'Latest result per tag'}
        >
          <thead className="border-b text-xs text-muted-foreground @max-3xl:sr-only [&_th]:px-3 [&_th]:py-2.5 [&_th]:font-medium [&_th:first-child]:pl-4">
            <tr>
              {comparable && (
                <th className="w-10">
                  <span className="sr-only">Compare latest scans</span>
                </th>
              )}
              <th>{subject === 'image' ? 'Image' : 'Tag'}</th>
              {SEVERITIES.map(({ label }) => (
                <th className="w-20 min-w-20 text-right" key={label}>
                  {label}
                </th>
              ))}
              <th
                className="w-20 min-w-20 text-right"
                title="All findings, including unknown severity"
              >
                Total
              </th>
              <th className="w-32 min-w-32 text-right whitespace-nowrap">Last scan</th>
              <th className="w-24">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y @max-3xl:block">
            {artifacts.map((artifact) => {
              const {
                image_name: image,
                image_tag: tag,
                latest_scan_id: id,
                latest_status: status,
                latest_scan_at: date,
              } = artifact;
              const href = `/scans/details/${id}`;
              const reference = `${image}:${tag}`;
              const { host, name } = splitImageRef(image);
              const queued = queuedArtifactKeys.has(artifactKey(image, tag));
              const total =
                SEVERITIES.reduce((sum, { key }) => sum + artifact[key], 0) +
                (artifact.unknown_count ?? 0);
              const hasResult = status === 'completed' || total > 0;
              const policyFailures = artifact.compliance_summary?.failed_policy_names ?? [];
              const actions: RowActionItem[] = [
                {
                  id: 'new-tab',
                  label: 'Open in new tab',
                  onAction: () => window.open(href, '_blank', 'noopener,noreferrer'),
                },
                ...(subject === 'image'
                  ? [
                      {
                        id: 'image',
                        label: 'All tags of this image',
                        onAction: () => router.push(imagePageHref(image)),
                      },
                    ]
                  : []),
                {
                  id: 'delete',
                  label: queued ? 'Deletion queued' : 'Delete tag and its scans',
                  variant: 'danger',
                  disabled: queued,
                  onAction: () => onDeleteArtifact(artifact),
                },
              ];
              return (
                <tr
                  key={reference}
                  onClick={(event) => openRow(event, href)}
                  className="cursor-pointer transition-colors hover:bg-muted/50 @max-3xl:flex @max-3xl:flex-wrap @max-3xl:items-center @max-3xl:gap-x-4 @max-3xl:gap-y-2 @max-3xl:px-4 @max-3xl:py-3 @3xl:[&_td]:px-3 @3xl:[&_td]:py-2.5 @3xl:[&_td:first-child]:pl-4"
                >
                  {comparable && (
                    <td>
                      {comparison.checkbox({
                        id,
                        image_name: image,
                        image_tag: tag,
                        status,
                        created_at: date,
                      })}
                    </td>
                  )}
                  <td className="min-w-0 @max-3xl:flex-[1_1_calc(100%-8rem)] @3xl:w-full @3xl:max-w-0">
                    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                      <Link
                        title={reference}
                        className="flex min-w-0 max-w-full rounded-sm font-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                        href={href}
                      >
                        {subject === 'image' ? (
                          <>
                            <span className="truncate">{name}</span>
                            <span className="shrink-0 truncate font-normal text-muted-foreground @max-3xl:max-w-[45cqw]">
                              :{tag}
                            </span>
                          </>
                        ) : (
                          <span className="truncate">{tag}</span>
                        )}
                      </Link>
                      {/* Finished without a problem is the normal case; only exceptions are marked. */}
                      {resolveDisplayStatus(status, artifact.latest_external_status) !==
                      'completed' ? (
                        <StatusBadge
                          status={status}
                          externalStatus={artifact.latest_external_status}
                          currentStep={artifact.latest_current_step}
                        />
                      ) : null}
                      {(artifact.policy_failed || policyFailures.length > 0) &&
                      !artifact.latest_external_status?.startsWith('blocked') ? (
                        <StatusTag tone="danger">
                          <span title={policyFailures.join(', ') || undefined}>Policy failed</span>
                        </StatusTag>
                      ) : null}
                      <IntelligenceSummaryChip compact summary={artifact.intelligence_summary} />
                      {queued ? <StatusTag tone="warning">Deletion queued</StatusTag> : null}
                    </div>
                    <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                      <span className="truncate">
                        {[subject === 'image' ? host : '', pluralize(artifact.scan_count, 'scan')]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                      {artifact.tags?.length ? <ScanTagBadgeList tags={artifact.tags} /> : null}
                    </div>
                  </td>
                  {hasResult ? (
                    <>
                      {SEVERITIES.map(({ key, label, tone }) => (
                        <SeverityCell key={key} label={label} count={artifact[key]} tone={tone} />
                      ))}
                      <SeverityCell label="Total" count={total} tone="text-muted-foreground" />
                    </>
                  ) : (
                    <td
                      colSpan={SEVERITIES.length + 1}
                      className="text-xs text-muted-foreground @max-3xl:order-1 @3xl:text-right"
                    >
                      {status === 'failed' || status === 'cancelled'
                        ? 'No result'
                        : 'Waiting for the result'}
                    </td>
                  )}
                  <td className="text-xs whitespace-nowrap text-muted-foreground @max-3xl:order-1 @max-3xl:ml-auto @3xl:text-right">
                    <span title={fullDate(date)}>{timeAgo(date)}</span>
                  </td>
                  <td>
                    <div className="flex items-center justify-end">
                      <Button
                        isIconOnly
                        variant="ghost"
                        title="Scan history"
                        aria-label={`Scan history for ${reference}`}
                        onPress={() => setHistory(artifact)}
                      >
                        <History className="size-4 text-muted-foreground" />
                      </Button>
                      <RowActionsMenu label={`Actions for ${reference}`} items={actions} />
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {history && (
        <TagHistory
          image={history.image_name}
          tag={history.image_tag}
          onClose={() => setHistory(null)}
          comparison={comparable ? comparison : undefined}
          onDelete={onDeleteHistoryScan}
          revision={revision}
        />
      )}
    </>
  );
}

function SeverityCell({ label, count, tone }: { label: string; count: number; tone: string }) {
  return (
    <td className="tabular-nums @max-3xl:order-1 @3xl:text-right">
      <span className="mr-1 text-xs text-muted-foreground @3xl:hidden">{label}</span>
      <span className={cn(count ? tone : 'text-muted-foreground/60')}>
        {count.toLocaleString()}
      </span>
    </td>
  );
}
