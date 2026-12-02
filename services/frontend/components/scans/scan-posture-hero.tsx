'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

import { Button, Card } from '@/components/ui';
import { SeverityCounts } from '@/components/ui/badges';
import { listScans, type Scan } from '@/lib/api';
import { timeAgo } from '@/lib/time';
import { cn, isAbortError } from '@/lib/utils';

const LEVELS = [
  ['critical_count', 'Critical'],
  ['high_count', 'High'],
  ['medium_count', 'Medium'],
  ['low_count', 'Low'],
] as const;

/**
 * The newest completed scan of the same image and tag that ran before this
 * one, or null when this is the first. Undefined while loading.
 */
function usePreviousScan(scan: Scan) {
  const [previous, setPrevious] = useState<Scan | null | undefined>(undefined);
  useEffect(() => {
    const controller = new AbortController();
    const current = Date.parse(scan.created_at);
    listScans(
      1,
      10,
      scan.image_name,
      'completed',
      true,
      undefined,
      undefined,
      undefined,
      undefined,
      scan.image_tag
    )
      .then((result) => {
        if (controller.signal.aborted) return;
        const earlier = (result.data ?? [])
          .filter(
            (candidate) => candidate.id !== scan.id && Date.parse(candidate.created_at) < current
          )
          .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
        setPrevious(earlier[0] ?? null);
      })
      .catch((reason) => {
        if (!isAbortError(reason) && !controller.signal.aborted) setPrevious(null);
      });
    return () => controller.abort();
  }, [scan.id, scan.image_name, scan.image_tag, scan.created_at]);
  return previous;
}

function Section({
  label,
  children,
  className,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-2.5 bg-card p-4', className)}>
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

/**
 * The top of a finished scan: where the image stands, how much of it an
 * update would fix, and what changed since the previous scan of this tag.
 */
export function ScanPostureHero({
  scan,
  totalFindings,
  fixableFindings,
  policyBlockers,
  onShowFixable,
}: {
  scan: Scan;
  totalFindings: number;
  fixableFindings: number;
  policyBlockers: number;
  onShowFixable: () => void;
}) {
  const previous = usePreviousScan(scan);
  const fixShare = totalFindings > 0 ? Math.round((fixableFindings / totalFindings) * 100) : 0;
  const deltas = previous
    ? LEVELS.map(([key, label]) => ({ label, change: scan[key] - previous[key] })).filter(
        (delta) => delta.change !== 0
      )
    : [];

  return (
    <Card className="gap-0 overflow-hidden py-0">
      <div className="grid gap-px bg-border md:grid-cols-3">
        <Section label="Posture">
          <SeverityCounts
            critical={scan.critical_count}
            high={scan.high_count}
            medium={scan.medium_count}
            low={scan.low_count}
            unknown={scan.unknown_count}
          />
          <p className="text-sm">
            {policyBlockers > 0 ? (
              <span className="font-medium text-destructive">
                {policyBlockers} policy {policyBlockers === 1 ? 'blocker' : 'blockers'}
              </span>
            ) : (
              <span className="font-medium text-success">No policy blockers</span>
            )}
            {scan.suppressed_count > 0 ? (
              <span className="text-muted-foreground"> · {scan.suppressed_count} suppressed</span>
            ) : null}
          </p>
        </Section>

        <Section label="Fix available">
          {totalFindings === 0 ? (
            <p className="text-sm font-medium text-success">Nothing to fix</p>
          ) : (
            <>
              <p className="text-sm">
                <span className="text-lg font-semibold tabular-nums">
                  {fixableFindings.toLocaleString()}
                </span>
                <span className="text-muted-foreground">
                  {' '}
                  of {totalFindings.toLocaleString()} findings have a fixed version
                </span>
              </p>
              <span aria-hidden className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                <span
                  className="block h-full rounded-full bg-brand"
                  style={{ width: `${fixShare}%` }}
                />
              </span>
              {fixableFindings > 0 ? (
                <Button
                  className="self-start"
                  size="sm"
                  variant="secondary"
                  onPress={onShowFixable}
                >
                  Show fixable findings
                </Button>
              ) : null}
            </>
          )}
        </Section>

        <Section label="Since previous scan">
          {previous === undefined ? (
            <span className="h-5 w-40 animate-pulse rounded bg-muted" aria-busy />
          ) : previous === null ? (
            <p className="text-sm text-muted-foreground">First completed scan of this tag.</p>
          ) : (
            <>
              {deltas.length === 0 ? (
                <p className="text-sm font-medium">No change in findings</p>
              ) : (
                <ul
                  className="flex flex-wrap gap-x-3 gap-y-1 text-sm"
                  aria-label="Change in findings"
                >
                  {deltas.map(({ label, change }) => (
                    <li
                      key={label}
                      className={cn(
                        'font-medium tabular-nums',
                        change > 0 ? 'text-destructive' : 'text-success'
                      )}
                    >
                      {change > 0 ? '+' : '−'}
                      {Math.abs(change)} {label}
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-xs text-muted-foreground">
                Compared with the scan from {timeAgo(previous.completed_at ?? previous.created_at)}.{' '}
                <Link
                  href={`/scans/compare?a=${previous.id}&b=${scan.id}`}
                  className="font-medium text-foreground underline-offset-4 hover:underline"
                >
                  Compare in detail
                </Link>
              </p>
            </>
          )}
        </Section>
      </div>
    </Card>
  );
}
