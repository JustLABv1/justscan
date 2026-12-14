'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { GitCompare, History } from 'lucide-react';
import { RowActionsMenu } from '@/components/ui/row-actions-menu';
import { ScanTagBadgeList } from './scan-tag-badge-list';
import { Sheet } from '@/components/panelui/sheet';
import { Button, Checkbox, Spinner } from '@/components/ui';
import { StatusBadge, SeverityCounts } from '@/components/ui/badges';
import { EmptyState } from '@/components/ui/empty-state';
import { listScans, type Scan } from '@/lib/api';
import { labelFor, SCAN_PROVIDER_LABELS, splitImageRef } from '@/lib/labels';
import { fullDate } from '@/lib/time';

function findings(scan: Scan) {
  return (
    scan.critical_count +
    scan.high_count +
    scan.medium_count +
    scan.low_count +
    (scan.unknown_count ?? 0)
  );
}

type Comparable = Pick<Scan, 'id' | 'created_at' | 'image_name' | 'image_tag' | 'status'>;
export function useComparison() {
  const [selected, setSelected] = useState<Comparable[]>([]);
  const [a, b] = [...selected].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  function checkbox(scan: Comparable) {
    const checked = selected.some((item) => item.id === scan.id);
    return (
      <Checkbox
        aria-label={`Compare ${scan.image_name}:${scan.image_tag} · ${fullDate(scan.created_at)}`}
        isDisabled={scan.status !== 'completed' || (!checked && selected.length === 2)}
        isSelected={checked}
        onChange={(value) =>
          setSelected((current) =>
            value ? [...current, scan] : current.filter((item) => item.id !== scan.id)
          )
        }
      >
        <Checkbox.Control />
      </Checkbox>
    );
  }
  const actions = (
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <span aria-live="polite">
        {selected.length
          ? `${selected.length} of 2 selected`
          : 'Select two completed scans to compare'}
      </span>
      {selected.length > 0 && (
        <Button size="sm" variant="ghost" onPress={() => setSelected([])}>
          Clear
        </Button>
      )}
      {a && b && (
        <Button asChild size="sm">
          <Link href={`/scans/compare?a=${a.id}&b=${b.id}`}>
            <GitCompare className="size-4" />
            Compare
          </Link>
        </Button>
      )}
    </div>
  );
  return { checkbox, actions, selected };
}

export function ScanHistoryTable({
  scans,
  loading,
  filtered,
}: {
  scans: Scan[];
  loading: boolean;
  filtered: boolean;
}) {
  const comparison = useComparison();
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2">
        <span className="text-xs text-muted-foreground">Newest first</span>
        {comparison.actions}
      </div>
      {loading ? (
        <div className="flex justify-center p-8">
          <Spinner aria-label="Loading scans" />
        </div>
      ) : !scans.length ? (
        <EmptyState
          icon={<History />}
          title={filtered ? 'No matching scans' : 'No scans yet'}
          description={
            filtered ? 'Adjust or clear your filters.' : 'Start a scan to see its results here.'
          }
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b bg-muted/30 text-xs text-muted-foreground [&_th]:px-3 [&_th]:py-2 [&_th]:font-medium">
              <tr>
                <th>
                  <span className="sr-only">Compare</span>
                </th>
                <th>Image</th>
                <th>Tag</th>
                <th>Scanner</th>
                <th>Status</th>
                <th>Findings</th>
                <th>Scanned</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {scans.map((scan) => {
                const { host, name } = splitImageRef(scan.image_name);
                const href = `/scans/details/${scan.id}`;
                return (
                  <tr key={scan.id} className="hover:bg-muted/40 [&_td]:px-3 [&_td]:py-3">
                    <td>{comparison.checkbox(scan)}</td>
                    <td className="min-w-40 max-w-64">
                      <Link
                        className="block truncate font-medium hover:underline"
                        title={scan.image_name}
                        href={href}
                      >
                        {name}
                      </Link>
                      <span className="block truncate text-xs text-muted-foreground">{host}</span>
                    </td>
                    <td className="max-w-40">
                      <Link
                        className="block truncate hover:underline"
                        title={scan.image_tag}
                        href={href}
                      >
                        {scan.image_tag}
                      </Link>
                    </td>
                    <td>{labelFor(SCAN_PROVIDER_LABELS, scan.scan_provider)}</td>
                    <td>
                      <StatusBadge status={scan.status} externalStatus={scan.external_status} />
                    </td>
                    <td>
                      {scan.status === 'completed' || findings(scan) > 0 ? (
                        <SeverityCounts
                          critical={scan.critical_count}
                          high={scan.high_count}
                          medium={scan.medium_count}
                          low={scan.low_count}
                          unknown={scan.unknown_count}
                        />
                      ) : (
                        '—'
                      )}
                    </td>
                    <td>
                      <Link
                        className="text-xs whitespace-nowrap text-muted-foreground hover:underline"
                        href={href}
                      >
                        {fullDate(scan.created_at)}
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

const LIMIT = 20;
export function TagHistory({
  image,
  tag,
  onClose,
  comparison: sharedComparison,
  onDelete,
  revision,
}: {
  image: string;
  tag: string;
  onClose: () => void;
  comparison?: ReturnType<typeof useComparison>;
  onDelete?: (scan: Scan) => void;
  revision?: number;
}) {
  const [scans, setScans] = useState<Scan[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const localComparison = useComparison();
  const comparison = sharedComparison ?? localComparison;
  useEffect(() => {
    const controller = new AbortController();
    void listScans(
      page,
      LIMIT,
      image,
      undefined,
      true,
      undefined,
      undefined,
      undefined,
      undefined,
      tag,
      undefined,
      undefined,
      undefined,
      undefined,
      { signal: controller.signal }
    )
      .then((result) => {
        if (controller.signal.aborted) return;
        setTotal(result.total);
        setScans((current) =>
          Array.from(
            new Map([...current, ...(result.data ?? [])].map((scan) => [scan.id, scan])).values()
          )
        );
      })
      .catch((reason) => {
        if (!controller.signal.aborted)
          setError(reason instanceof Error ? reason.message : 'Unable to load scan history');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [page, image, tag, retry, revision]);
  const finished = scans
    .filter((scan) => scan.status === 'completed')
    .slice(0, 20)
    .reverse();
  const max = Math.max(1, ...finished.map(findings));
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      side="right"
    >
      <Sheet.Content className="sm:max-w-lg">
        <Sheet.Header
          title="Scan history"
          description={
            <span className="break-all">
              {image}:{tag}
            </span>
          }
        />
        <Sheet.Body className="min-w-0! overflow-x-hidden p-0">
          {finished.length > 0 && (
            <div className="space-y-3 border-b p-4">
              <div className="flex items-center justify-between text-sm font-medium">
                Findings per scan
                <span className="text-xs font-normal text-muted-foreground">
                  {finished.length} completed
                </span>
              </div>
              <div className="flex h-24 items-end gap-1" aria-label="Completed scans, oldest first">
                {finished.map((scan) => (
                  <Link
                    key={scan.id}
                    href={`/scans/details/${scan.id}`}
                    title={`${fullDate(scan.created_at)} · ${findings(scan)} findings`}
                    aria-label={`${fullDate(scan.created_at)} · ${findings(scan)} findings`}
                    className="flex h-full flex-1 items-end justify-center hover:bg-muted/50"
                  >
                    <span
                      className="w-full max-w-10 rounded-t-sm bg-primary/75"
                      style={{ height: `${Math.max(2, (findings(scan) / max) * 100)}%` }}
                    />
                  </Link>
                ))}
              </div>
              <div className="flex justify-between text-xs text-muted-foreground">
                <span>{fullDate(finished[0].created_at)}</span>
                {finished.length > 1 && (
                  <span>{fullDate(finished[finished.length - 1].created_at)}</span>
                )}
              </div>
            </div>
          )}
          <ul className="divide-y">
            {scans.map((scan, i) => {
              const previous = scans[i + 1];
              const delta =
                previous?.status === 'completed' && scan.status === 'completed'
                  ? findings(scan) - findings(previous)
                  : null;
              return (
                <li key={scan.id} className="flex items-center gap-3 px-4 py-3 hover:bg-muted/40">
                  {comparison.checkbox(scan)}
                  <Link href={`/scans/details/${scan.id}`} className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-1 text-sm font-medium">
                      <span>{fullDate(scan.created_at)}</span>
                      <StatusBadge status={scan.status} externalStatus={scan.external_status} />
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      {labelFor(SCAN_PROVIDER_LABELS, scan.scan_provider)}
                      {scan.status === 'completed' && (
                        <span>
                          {findings(scan)} findings
                          {scan.unknown_count > 0 ? ` (${scan.unknown_count} unknown)` : ''}
                        </span>
                      )}
                      {delta !== null && (
                        <span
                          className={
                            delta > 0 ? 'text-destructive' : delta < 0 ? 'text-success' : ''
                          }
                        >
                          {delta === 0
                            ? 'No change'
                            : `${delta > 0 ? '+' : ''}${delta} vs previous`}
                        </span>
                      )}
                    </div>
                    {scan.tags?.length ? <ScanTagBadgeList tags={scan.tags} /> : null}
                  </Link>
                  {onDelete && (
                    <RowActionsMenu
                      label={`Actions for scan ${fullDate(scan.created_at)}`}
                      items={[
                        {
                          id: 'open',
                          label: 'Open in new tab',
                          onAction: () =>
                            window.open(
                              `/scans/details/${scan.id}`,
                              '_blank',
                              'noopener,noreferrer'
                            ),
                        },
                        {
                          id: 'delete',
                          label: 'Delete scan history item',
                          variant: 'danger',
                          onAction: () => {
                            onClose();
                            onDelete(scan);
                          },
                        },
                      ]}
                    />
                  )}
                </li>
              );
            })}
          </ul>
          <div className="flex flex-col items-center gap-2 p-4">
            {loading ? (
              <Spinner aria-label="Loading history" />
            ) : error ? (
              <>
                <p role="alert">{error}</p>
                <Button
                  variant="outline"
                  onPress={() => {
                    setLoading(true);
                    setError('');
                    setRetry((x) => x + 1);
                  }}
                >
                  Retry
                </Button>
              </>
            ) : !total ? (
              'No scans yet'
            ) : page * LIMIT < total ? (
              <Button
                variant="outline"
                onPress={() => {
                  setLoading(true);
                  setPage((x) => x + 1);
                }}
              >
                Load more ({scans.length} of {total})
              </Button>
            ) : null}
          </div>
        </Sheet.Body>
        <Sheet.Footer>{comparison.actions}</Sheet.Footer>
      </Sheet.Content>
    </Sheet>
  );
}
