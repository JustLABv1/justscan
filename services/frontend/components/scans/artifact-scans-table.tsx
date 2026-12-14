'use client';

import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useState } from 'react';
import { History, Tag } from 'lucide-react';
import type { ArtifactSummary, Scan } from '@/lib/api';
import { fullDate, timeAgo } from '@/lib/time';
import { pluralize } from '@/lib/labels';
import { Button, Skeleton } from '@/components/ui';
import { EmptyState } from '@/components/ui/empty-state';
import { StatusBadge } from '@/components/ui/badges';
import { StatusTag } from '@/components/ui/status-dot';
import { RowActionsMenu } from '@/components/ui/row-actions-menu';
import { IntelligenceSummaryChip } from '@/components/vulnerability-intelligence-status';
import { ScanTagBadgeList } from './scan-tag-badge-list';
import { TagHistory, useComparison } from './scan-history';

type Props = {
  artifacts: ArtifactSummary[];
  loading: boolean;
  hasActiveFilters: boolean;
  queuedArtifactKeys: ReadonlySet<string>;
  onDeleteArtifact: (artifact: ArtifactSummary) => void;
  onDeleteHistoryScan: (scan: Scan) => void;
  revision: number;
};

const columns = ['Critical', 'High', 'Medium', 'Low'];
export function ArtifactScansTable({
  artifacts,
  loading,
  hasActiveFilters,
  queuedArtifactKeys,
  onDeleteArtifact,
  onDeleteHistoryScan,
  revision,
}: Props) {
  const [history, setHistory] = useState<ArtifactSummary | null>(null);
  const comparison = useComparison();
  const router = useRouter();
  return (
    <>
      {comparison.selected.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2">
          <span className="text-xs text-muted-foreground">
            {comparison.selected.map((item) => item.image_tag).join(' / ')}
          </span>
          {comparison.actions}
        </div>
      )}
      {loading ? (
        <div className="space-y-2 p-4" aria-busy>
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-12" />
          ))}
        </div>
      ) : !artifacts.length ? (
        <EmptyState
          icon={<Tag />}
          title={hasActiveFilters ? 'No matching tags' : 'No tags yet'}
          description={
            hasActiveFilters
              ? 'Clear your filters to see all tags.'
              : 'Run a scan to see tags here.'
          }
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm max-lg:block" aria-label="Latest scans by tag">
            <thead className="max-lg:sr-only border-b bg-muted/30 text-xs text-muted-foreground [&_th]:px-3 [&_th]:py-2.5 [&_th]:font-medium">
              <tr>
                <th className="w-10">
                  <span className="sr-only">Compare latest scans</span>
                </th>
                <th>Tag</th>
                <th>Status</th>
                {columns.map((label) => (
                  <th className="text-right" key={label}>
                    {label}
                  </th>
                ))}
                <th className="text-right whitespace-nowrap">Last scan</th>
                <th>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y max-lg:block">
              {artifacts.map((artifact) => {
                const {
                  image_name: image,
                  image_tag: tag,
                  latest_scan_id: id,
                  latest_status: status,
                  latest_scan_at: date,
                } = artifact;
                const href = `/scans/details/${id}`;
                const queued = queuedArtifactKeys.has(JSON.stringify([image, tag]));
                const counts = [
                  artifact.critical_count,
                  artifact.high_count,
                  artifact.medium_count,
                  artifact.low_count,
                ];
                return (
                  <tr
                    key={tag}
                    className="hover:bg-muted/40 max-lg:grid max-lg:grid-cols-4 max-lg:items-center max-lg:gap-2 max-lg:p-4 lg:[&_td]:px-3 lg:[&_td]:py-3"
                  >
                    <td className="max-lg:col-start-1 max-lg:row-start-1">
                      {comparison.checkbox({
                        id,
                        image_name: image,
                        image_tag: tag,
                        status,
                        created_at: date,
                      })}
                    </td>
                    <td className="min-w-0 max-w-64 max-lg:col-span-2 max-lg:col-start-1 max-lg:row-start-1 max-lg:ml-7 lg:min-w-32">
                      <Link
                        title={`Open latest scan for ${image}:${tag}`}
                        className="block truncate font-medium hover:underline"
                        href={href}
                      >
                        {tag}
                      </Link>
                      <span className="text-xs text-muted-foreground">
                        {pluralize(artifact.scan_count, 'scan')}
                      </span>
                      {artifact.tags?.length ? <ScanTagBadgeList tags={artifact.tags} /> : null}
                      {queued && <StatusTag tone="warning">Deletion queued</StatusTag>}
                    </td>
                    <td className="max-lg:col-span-4">
                      <div className="flex min-w-36 flex-wrap items-center gap-1">
                        <StatusBadge
                          status={status}
                          externalStatus={artifact.latest_external_status}
                          currentStep={artifact.latest_current_step}
                        />
                        {artifact.compliance_summary?.failed_policy_names?.length ? (
                          <StatusTag tone="danger">Policy failed</StatusTag>
                        ) : null}
                        <IntelligenceSummaryChip compact summary={artifact.intelligence_summary} />
                      </div>
                    </td>
                    {status !== 'completed' && !counts.some(Boolean) ? (
                      <td
                        colSpan={4}
                        className="col-span-4 text-right text-xs text-muted-foreground"
                      >
                        No results
                      </td>
                    ) : (
                      counts.map((count, i) => (
                        <td key={columns[i]} className="tabular-nums lg:text-right">
                          <span className="block text-xs text-muted-foreground lg:hidden">
                            {columns[i]}
                          </span>
                          <Link
                            href={href}
                            aria-label={`${count} ${columns[i]} findings for ${tag}`}
                            className={
                              !count
                                ? 'text-muted-foreground'
                                : i === 0
                                  ? 'font-semibold text-severity-critical'
                                  : i === 1
                                    ? 'font-semibold text-severity-high'
                                    : ''
                            }
                          >
                            {count.toLocaleString()}
                          </Link>
                        </td>
                      ))
                    )}
                    <td className="col-span-4 lg:text-right text-xs whitespace-nowrap text-muted-foreground">
                      <Link href={href} title={fullDate(date)}>
                        {timeAgo(date)}
                      </Link>
                    </td>
                    <td className="max-lg:col-span-2 max-lg:col-start-3 max-lg:row-start-1">
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          title="Scan history"
                          aria-label={`Scan history for ${tag}`}
                          onPress={() => setHistory(artifact)}
                        >
                          <History className="size-4" />
                        </Button>
                        <RowActionsMenu
                          label={`Actions for ${tag}`}
                          items={[
                            {
                              id: 'latest',
                              label: 'Open latest scan',
                              onAction: () => router.push(href),
                            },
                            {
                              id: 'new',
                              label: 'Open in new tab',
                              onAction: () => window.open(href, '_blank', 'noopener,noreferrer'),
                            },
                            {
                              id: 'delete',
                              label: queued ? 'Deletion queued' : 'Delete tag history',
                              variant: 'danger',
                              disabled: queued,
                              onAction: () => onDeleteArtifact(artifact),
                            },
                          ]}
                        />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {history && (
        <TagHistory
          image={history.image_name}
          tag={history.image_tag}
          onClose={() => setHistory(null)}
          comparison={comparison}
          onDelete={onDeleteHistoryScan}
          revision={revision}
        />
      )}
    </>
  );
}
