'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button, Card } from '@/components/ui';
import {
  compareScans,
  getVulnerabilitySummary,
  listScans,
  listVulnerabilities,
  type Scan,
  type ScanComparison,
  type VulnerabilitySummary,
} from '@/lib/api';
import { FindingsGlobe, type FindingsLevel } from '@/components/ui/findings-globe';
import { StatusAlert } from '@/components/ui/form-alert';
import { pluralize } from '@/lib/labels';
import { fullDate } from '@/lib/time';
import { findings } from './scan-findings';

const levels = [
  ['CRITICAL', 'Critical', 'critical_count', 'var(--severity-critical)'],
  ['HIGH', 'High', 'high_count', 'var(--severity-high)'],
  ['MEDIUM', 'Medium', 'medium_count', 'var(--severity-medium)'],
  ['LOW', 'Low', 'low_count', 'var(--severity-low)'],
  ['UNKNOWN', 'Unknown', 'unknown_count', 'var(--muted-foreground)'],
] as const;

// During rolling upgrades older servers return counts without package groups.
async function rankPackages(id: string, signal: AbortSignal) {
  const groups = new Map<string, NonNullable<VulnerabilitySummary['top_packages']>[number]>();
  for (let page = 1; ; page++) {
    const result = await listVulnerabilities(
      id,
      page,
      500,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      { signal }
    );
    for (const item of result.data ?? []) {
      const group = groups.get(item.pkg_name) ?? {
        name: item.pkg_name,
        critical: 0,
        high: 0,
        total: 0,
      };
      group.total++;
      if (item.severity === 'CRITICAL') group.critical++;
      if (item.severity === 'HIGH') group.high++;
      groups.set(item.pkg_name, group);
    }
    if (!result.data?.length || page * 500 >= result.total) break;
  }
  return [...groups.values()]
    .sort(
      (a, b) =>
        b.critical - a.critical ||
        b.high - a.high ||
        b.total - a.total ||
        a.name.localeCompare(b.name)
    )
    .slice(0, 5);
}

/** Findings needed for the picture when the packages are unknown. */
const MIN_FINDING_DOTS = 40;
const LEVEL_KEYS: FindingsLevel[] = ['critical', 'high', 'medium', 'low', 'unknown'];

/** The dot of a package: its place among the packages with the same worst severity. */
function packageDot(
  packages: NonNullable<VulnerabilitySummary['top_packages']>,
  name: string | null
) {
  const severity = packages.find((pkg) => pkg.name === name)?.severity;
  const level = LEVEL_KEYS.find((key) => key === severity?.toLowerCase());
  if (!level) return null;
  const peers = packages.filter((pkg) => pkg.severity === severity);
  return { level, index: peers.findIndex((pkg) => pkg.name === name) };
}

/** What the scan found, above the findings it filters. */
export function ScanSummary({
  scan,
  policy,
  severity,
  onSeverity,
  onPackage,
  onCompliance,
  onRescan,
  hideStaleNotice = false,
}: {
  scan: Scan;
  policy: string;
  /** Active severity filter, comma-separated; empty shows everything. */
  severity: string;
  onSeverity: (severity: string) => void;
  onPackage: (name: string) => void;
  onCompliance: () => void;
  /** Omit when the viewer may not start a scan. */
  onRescan?: () => void;
  /** The policy impact banner above already explains the outdated result. */
  hideStaleNotice?: boolean;
}) {
  const [summary, setSummary] = useState<VulnerabilitySummary | null>();
  const [previous, setPrevious] = useState<Scan | null>();
  const [changes, setChanges] = useState<ScanComparison['summary'] | null>();
  const { id, image_name, image_tag, created_at } = scan;
  const total = findings(scan);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void getVulnerabilitySummary(id, undefined, undefined, undefined, undefined, undefined, {
      signal,
      includePackages: true,
    })
      .then(async (value) => {
        if (!signal.aborted) setSummary(value);
        if (!signal.aborted && total && !value.top_packages) {
          const packages = await rankPackages(id, signal).catch(() => []);
          if (!signal.aborted) setSummary({ ...value, top_packages: packages });
        }
      })
      .catch(() => {
        if (!signal.aborted) setSummary(null);
      });
    async function loadPrevious() {
      const until = new Date(Date.parse(created_at) - 1).toISOString();
      const result = await listScans(
        1,
        1,
        image_name,
        'completed',
        true,
        undefined,
        undefined,
        undefined,
        until,
        image_tag,
        undefined,
        undefined,
        undefined,
        undefined,
        { signal }
      );
      if (signal.aborted) return;
      const prior = result.data?.[0];
      setPrevious(prior ?? null);
      if (!prior) return;
      const diff = await compareScans(prior.id, id);
      if (!signal.aborted) setChanges(diff.summary);
    }
    void loadPrevious().catch(() => {
      if (!signal.aborted) setChanges(null);
    });
    return () => controller.abort();
  }, [id, image_name, image_tag, created_at, total]);

  const activeSeverities = severity ? severity.split(',') : [];
  const packages = summary?.top_packages ?? [];
  const intelligence = scan.intelligence_summary;
  const [hovered, setHovered] = useState<FindingsLevel | null>(null);
  const [hoveredPackage, setHoveredPackage] = useState<string | null>(null);
  // Without an SBOM the picture falls back to one dot per finding.
  const inventory = summary?.packages;
  const affected = inventory
    ? LEVEL_KEYS.reduce((sum, level) => sum + inventory[level], 0)
    : undefined;
  const counts =
    inventory ??
    (Object.fromEntries(
      levels.map(([key, , field]) => [key.toLowerCase(), scan[field] ?? 0])
    ) as Record<FindingsLevel, number>);
  // A handful of dots alone would look like a mistake.
  const pictured = summary !== undefined && (inventory || total === 0 || total >= MIN_FINDING_DOTS);
  const wanted =
    hovered ??
    (activeSeverities.length === 1 ? (activeSeverities[0].toLowerCase() as FindingsLevel) : null);
  // A severity without a dot of its own would only dim the whole picture.
  const highlight = wanted && counts[wanted] > 0 ? wanted : null;
  const pinned = inventory ? packageDot(packages, hoveredPackage) : null;
  const blockedWithoutFindings = scan.external_status === 'blocked_by_xray_policy' && total === 0;
  const outdated = !hideStaleNotice && intelligence?.state === 'confirmation_pending';
  return (
    <div className="space-y-4">
      {outdated ? (
        <StatusAlert
          status="warning"
          title="These results are out of date"
          description={`Vulnerability data for ${intelligence.changed_cve_count.toLocaleString()} ${
            intelligence.changed_cve_count === 1 ? 'CVE' : 'CVEs'
          } in this image changed after the scan. Re-scan to get current severities and fixes.`}
          action={
            onRescan ? (
              <Button size="sm" variant="secondary" onPress={onRescan}>
                <RefreshCw className="size-3.5" />
                Re-scan
              </Button>
            ) : undefined
          }
        />
      ) : null}
      {/* Zero findings here means "unknown"; counts and the globe would read as a clean image. */}
      {blockedWithoutFindings ? null : (
        <Card className="relative isolate gap-0 overflow-hidden py-0 md:min-h-60">
          <div className="space-y-4 p-5 md:pr-0 md:w-[62%]">
            <p className="flex flex-wrap items-baseline gap-x-2">
              <strong className="text-3xl font-semibold tabular-nums">
                {total.toLocaleString()}
              </strong>
              <span className="text-sm text-muted-foreground">
                {total === 1 ? 'finding' : 'findings'}
                {inventory && total > 0
                  ? ` in ${(affected ?? 0).toLocaleString()} of ${pluralize(inventory.total, 'package')}`
                  : ''}
                {inventory && total === 0 ? ` in ${pluralize(inventory.total, 'package')}` : ''}
                {summary && total > 0
                  ? `, ${summary.with_fix.toLocaleString()} with a fix available`
                  : ''}
                {scan.suppressed_count > 0
                  ? `, ${scan.suppressed_count.toLocaleString()} acknowledged`
                  : ''}
              </span>
            </p>
            <div
              className="-mx-2 grid grid-cols-3 gap-1 sm:grid-cols-5"
              role="group"
              aria-label="Filter findings by severity"
            >
              {levels.map(([key, label, field, color]) => {
                const active = activeSeverities.includes(key);
                return (
                  <button
                    type="button"
                    key={key}
                    aria-pressed={active}
                    disabled={!scan[field] && !active}
                    onClick={() => onSeverity(severity === key ? '' : key)}
                    onPointerEnter={() => setHovered(key.toLowerCase() as FindingsLevel)}
                    onPointerLeave={() => setHovered(null)}
                    className="cursor-pointer rounded-lg p-2 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:hover:bg-transparent aria-pressed:bg-muted aria-pressed:ring-1 aria-pressed:ring-foreground/25"
                  >
                    <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <span className="size-2 rounded-full" style={{ backgroundColor: color }} />
                      {label}
                    </span>
                    <span
                      className={`mt-1 block text-lg font-semibold tabular-nums ${scan[field] ? '' : 'text-muted-foreground'}`}
                    >
                      {(scan[field] ?? 0).toLocaleString()}
                    </span>
                  </button>
                );
              })}
            </div>
            {packages.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="mr-1 text-xs text-muted-foreground">Most affected packages</span>
                {packages.map((pkg) => (
                  <button
                    type="button"
                    key={pkg.name}
                    title={`Show ${pluralize(pkg.total, 'finding')} in ${pkg.name}`}
                    onClick={() => onPackage(pkg.name)}
                    onPointerEnter={() => setHoveredPackage(pkg.name)}
                    onPointerLeave={() => setHoveredPackage(null)}
                    className="inline-flex max-w-full cursor-pointer items-center gap-2 rounded-md border px-2 py-1 text-xs outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span className="truncate font-medium">{pkg.name}</span>
                    <span className="whitespace-nowrap tabular-nums">
                      {pkg.critical > 0 ? (
                        <span className="text-severity-critical">{pkg.critical} critical</span>
                      ) : null}
                      {pkg.critical > 0 && pkg.high > 0 ? ' · ' : null}
                      {pkg.high > 0 ? (
                        <span className="text-severity-high">{pkg.high} high</span>
                      ) : pkg.critical === 0 ? (
                        <span className="text-muted-foreground">
                          {pluralize(pkg.total, 'finding')}
                        </span>
                      ) : null}
                    </span>
                  </button>
                ))}
              </div>
            ) : null}
            <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
              <div className="flex gap-2">
                <dt className="text-muted-foreground">Compliance</dt>
                <dd>
                  <button
                    type="button"
                    className="cursor-pointer rounded-sm font-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={onCompliance}
                  >
                    {policy}
                  </button>
                </dd>
              </div>
              <div className="flex gap-2">
                <dt className="text-muted-foreground">Since last scan</dt>
                <dd>
                  {changes && previous ? (
                    <Link
                      href={`/scans/compare?a=${previous.id}&b=${id}`}
                      title={`Compare with the scan from ${fullDate(previous.created_at)}`}
                      className="font-medium tabular-nums hover:underline"
                    >
                      <span className={changes.added_count ? 'text-destructive' : ''}>
                        {changes.added_count.toLocaleString()} new
                      </span>
                      {' · '}
                      <span className={changes.removed_count ? 'text-success-foreground' : ''}>
                        {changes.removed_count.toLocaleString()} resolved
                      </span>
                    </Link>
                  ) : (
                    <span className="font-medium">
                      {changes === null
                        ? 'Unavailable'
                        : previous === null
                          ? 'First scan'
                          : 'Loading…'}
                    </span>
                  )}
                </dd>
              </div>
            </dl>
          </div>
          {/* Wait for the package counts, or the dots would start over. */}
          {pictured ? (
            <div
              aria-hidden
              className="pointer-events-none absolute inset-y-0 right-0 -z-10 w-[38%] max-md:hidden"
            >
              <FindingsGlobe
                counts={counts}
                rest={inventory ? inventory.total - (affected ?? 0) : 0}
                highlight={highlight}
                pinned={pinned}
                className="text-success"
              />
            </div>
          ) : null}
        </Card>
      )}
    </div>
  );
}
