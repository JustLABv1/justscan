'use client';
import { DashboardImageReview } from '@/components/dashboard/dashboard-image-review';
import { FindingsOverview } from '@/components/dashboard/findings-overview';
import { AttentionPanel, type AttentionItem } from '@/components/dashboard/attention-panel';
import { ChevronRight, Eye, GitBranch, RefreshCw, ShieldX, TriangleAlert } from 'lucide-react';
import dynamic from 'next/dynamic';
import { QuickScan } from '@/components/scans/quick-scan';
import type { RecentActivityRange } from '@/components/scans/recent-activity';
import { StatusAlert } from '@/components/ui/form-alert';
import { PageContainer, PageHeader } from '@/components/ui/page-header';
import { DashboardLoadingSkeleton } from '@/components/ui/skeleton';
import { useConditionalInterval } from '@/hooks/use-conditional-interval';
import { useWorkScope } from '@/hooks/use-work-scope';
import {
  DashboardStats,
  DashboardTrendPoint,
  DashboardVulnTrendPoint,
  getDashboardTrends,
  getDashboardVulnTrends,
  getScannerHealth,
  getStats,
  openBackgroundProcessCenter,
  getTokenType,
  getUser,
  listWatchlist,
  ScannerHealth,
  WatchlistItem,
} from '@/lib/api';
import { getWatchlistPolicyAttentionItems } from '@/lib/watchlist-posture';
import { Button } from '@/components/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { pluralize } from '@/lib/labels';
import { isAbortError } from '@/lib/utils';

const ScanOutcomeChart = dynamic(
  () => import('@/components/dashboard/dashboard-trends').then((module) => module.ScanOutcomeChart),
  {
    loading: () => <div className="h-96 animate-pulse rounded-xl border bg-card" />,
  }
);
const VulnTrendChart = dynamic(
  () => import('@/components/dashboard/dashboard-trends').then((module) => module.VulnTrendChart),
  {
    loading: () => <div className="h-96 animate-pulse rounded-xl border bg-card" />,
  }
);
function toTimestamp(value?: string | null): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

function getWatchlistCoverage(items: WatchlistItem[]) {
  const now = Date.now();
  const enabled = items.filter((item) => item.enabled);
  const fresh = enabled.filter((item) => {
    const scannedAt = toTimestamp(item.last_scanned_at);
    return scannedAt != null && now - scannedAt <= WEEK_MS;
  });
  return { enabled: enabled.length, fresh: fresh.length };
}

function isScannerReady({
  isAdmin,
  scannerHealth,
  scannerHealthError,
}: {
  isAdmin: boolean;
  scannerHealth: ScannerHealth | null;
  scannerHealthError: string;
}) {
  return (
    !isAdmin ||
    (!scannerHealthError &&
      (!scannerHealth?.local_scanner_enabled ||
        (scannerHealth.healthy_workers > 0 &&
          scannerHealth.stale_workers === 0 &&
          scannerHealth.error_workers === 0)))
  );
}

export default function DashboardPage() {
  const router = useRouter();
  const workScope = useWorkScope();
  const scopeKey = workScope.kind === 'org' ? `org:${workScope.orgId}` : 'personal';
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [trends, setTrends] = useState<DashboardTrendPoint[]>([]);
  const [trendError, setTrendError] = useState('');
  const [vulnTrends, setVulnTrends] = useState<DashboardVulnTrendPoint[]>([]);
  const [vulnTrendError, setVulnTrendError] = useState('');
  const [dashboardRefreshKey, setDashboardRefreshKey] = useState(0);
  const [vulnTrendRefreshKey, setVulnTrendRefreshKey] = useState(0);
  const [vulnTrendPeriod, setVulnTrendPeriod] = useState(30);
  const [scanOutcomeRange, setScanOutcomeRange] = useState<RecentActivityRange>('30d');
  const [scanOutcomeLoading, setScanOutcomeLoading] = useState(false);
  const [scannerHealth, setScannerHealth] = useState<ScannerHealth | null>(null);
  const [scannerHealthError, setScannerHealthError] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [watchlistOverviewItems, setWatchlistOverviewItems] = useState<WatchlistItem[]>([]);
  const [watchlistOverviewLoading, setWatchlistOverviewLoading] = useState(true);
  const [watchlistOverviewError, setWatchlistOverviewError] = useState('');
  const dashboardRequestRef = useRef<{
    controller: AbortController;
    version: number;
  } | null>(null);
  const dashboardRequestVersionRef = useRef(0);
  const vulnTrendRequestRef = useRef<{
    controller: AbortController;
    version: number;
  } | null>(null);
  const vulnTrendRequestVersionRef = useRef(0);
  const statsRefreshRequestRef = useRef<{
    controller: AbortController;
    version: number;
  } | null>(null);
  const statsRefreshVersionRef = useRef(0);
  const currentUser = getUser() as { role?: string } | null;
  const isAdmin = currentUser?.role === 'admin' || getTokenType() === 'admin';

  const hasActiveScans = (stats?.attention_scans ?? []).some(
    (scan) => scan.status === 'pending' || scan.status === 'running'
  );
  const refreshStats = useCallback(() => {
    statsRefreshRequestRef.current?.controller.abort();
    const controller = new AbortController();
    const version = ++statsRefreshVersionRef.current;
    statsRefreshRequestRef.current = { controller, version };
    getStats({ signal: controller.signal })
      .then((nextStats) => {
        if (statsRefreshRequestRef.current?.version === version) {
          setStats(nextStats);
        }
      })
      .catch((reason: unknown) => {
        if (statsRefreshRequestRef.current?.version !== version || isAbortError(reason)) return;
      })
      .finally(() => {
        if (statsRefreshRequestRef.current?.version === version) {
          statsRefreshRequestRef.current = null;
        }
      });
  }, []);

  useConditionalInterval(refreshStats, hasActiveScans, 5000);

  useEffect(() => {
    statsRefreshRequestRef.current?.controller.abort();
    statsRefreshRequestRef.current = null;
    dashboardRequestRef.current?.controller.abort();
    const controller = new AbortController();
    const requestVersion = ++dashboardRequestVersionRef.current;
    dashboardRequestRef.current = { controller, version: requestVersion };
    const healthPromise = isAdmin
      ? getScannerHealth({ signal: controller.signal })
          .then((health) => ({ health, error: '' }))
          .catch((reason: unknown) => {
            if (isAbortError(reason)) throw reason;
            return {
              health: null,
              error: reason instanceof Error ? reason.message : 'Failed to load scanner health',
            };
          })
      : Promise.resolve({ health: null, error: '' });

    Promise.allSettled([
      getStats({ signal: controller.signal }),
      getDashboardTrends(scanOutcomeRange, { signal: controller.signal }),
      healthPromise,
    ])
      .then(([statsResult, trendsResult, healthResult]) => {
        if (dashboardRequestRef.current?.version !== requestVersion) return;

        if (statsResult.status === 'rejected') {
          if (!isAbortError(statsResult.reason)) {
            setError(
              statsResult.reason instanceof Error
                ? statsResult.reason.message
                : 'Failed to load dashboard data'
            );
          }
        } else {
          setStats(statsResult.value);
          setError('');
        }

        if (trendsResult.status === 'rejected') {
          if (!isAbortError(trendsResult.reason)) {
            setTrendError(
              trendsResult.reason instanceof Error
                ? trendsResult.reason.message
                : 'Failed to load scan outcomes'
            );
          }
        } else {
          setTrends(trendsResult.value);
          setTrendError('');
        }

        if (healthResult.status === 'fulfilled') {
          setScannerHealth(healthResult.value.health);
          setScannerHealthError(healthResult.value.error);
        } else if (!isAbortError(healthResult.reason)) {
          setScannerHealth(null);
          setScannerHealthError(
            healthResult.reason instanceof Error
              ? healthResult.reason.message
              : 'Failed to load scanner health'
          );
        }
      })
      .finally(() => {
        if (dashboardRequestRef.current?.version !== requestVersion) return;
        dashboardRequestRef.current = null;
        setScanOutcomeLoading(false);
        setLoading(false);
      });

    return () => {
      if (dashboardRequestRef.current?.version === requestVersion) {
        controller.abort();
      }
    };
  }, [dashboardRefreshKey, isAdmin, scanOutcomeRange, scopeKey]);

  useEffect(() => {
    vulnTrendRequestRef.current?.controller.abort();
    const controller = new AbortController();
    const requestVersion = ++vulnTrendRequestVersionRef.current;
    vulnTrendRequestRef.current = { controller, version: requestVersion };
    getDashboardVulnTrends(vulnTrendPeriod, { signal: controller.signal })
      .then((nextTrends) => {
        if (vulnTrendRequestRef.current?.version === requestVersion) {
          setVulnTrends(nextTrends);
          setVulnTrendError('');
        }
      })
      .catch((reason: unknown) => {
        if (vulnTrendRequestRef.current?.version !== requestVersion || isAbortError(reason)) return;
        setVulnTrendError(
          reason instanceof Error ? reason.message : 'Failed to load vulnerability trend'
        );
      })
      .finally(() => {
        if (vulnTrendRequestRef.current?.version === requestVersion) {
          vulnTrendRequestRef.current = null;
        }
      });

    return () => {
      if (vulnTrendRequestRef.current?.version === requestVersion) {
        controller.abort();
      }
    };
  }, [scopeKey, vulnTrendPeriod, vulnTrendRefreshKey]);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    void listWatchlist({ signal: controller.signal })
      .then((items) => {
        if (!cancelled) {
          setWatchlistOverviewItems(items);
          setWatchlistOverviewError('');
        }
      })
      .catch((reason: unknown) => {
        if (cancelled || isAbortError(reason)) return;
        setWatchlistOverviewError(
          reason instanceof Error ? reason.message : 'Failed to load watchlist coverage'
        );
      })
      .finally(() => {
        if (!cancelled) setWatchlistOverviewLoading(false);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [scopeKey, dashboardRefreshKey]);

  function handleVulnPeriodChange(days: number) {
    setVulnTrendError('');
    setVulnTrendPeriod(days);
  }

  function handleScanOutcomeRangeChange(range: RecentActivityRange) {
    if (range === scanOutcomeRange) return;
    setTrendError('');
    setScanOutcomeRange(range);
    setScanOutcomeLoading(true);
  }

  function openScanOutcomeStatus(filters: { status?: string; policy?: string }) {
    const params = new URLSearchParams({ range: scanOutcomeRange });
    if (filters.status) params.set('status', filters.status);
    if (filters.policy) params.set('policy', filters.policy);
    router.push(`/scans?${params.toString()}`);
  }

  function openScanOutcomeDay(date: string) {
    router.push(`/scans?date=${encodeURIComponent(date)}`);
  }

  if (loading) return <DashboardLoadingSkeleton />;

  if (error)
    return (
      <div className="p-8">
        <StatusAlert
          status="danger"
          title="Dashboard unavailable"
          description={error}
          action={
            <Button
              size="sm"
              variant="secondary"
              onPress={() => {
                setLoading(true);
                setDashboardRefreshKey((current) => current + 1);
              }}
            >
              Retry
            </Button>
          }
        />
      </div>
    );

  if (!stats) return null;

  const activeScans = (stats.status_counts.running ?? 0) + (stats.status_counts.pending ?? 0);
  const watchlistCoverage = getWatchlistCoverage(watchlistOverviewItems);
  const watchlistAttentionCount = getWatchlistPolicyAttentionItems(watchlistOverviewItems).length;
  const scannerReady = isScannerReady({
    isAdmin,
    scannerHealth,
    scannerHealthError,
  });
  const gitRepositories = stats.git_repositories ?? {
    total: 0,
    enabled: 0,
    healthy: 0,
    needs_attention: 0,
    in_progress: 0,
  };
  const operations = stats.operations ?? {
    blocked_policy_count: 0,
    xray_blocked_count: 0,
    org_policy_fail_count: 0,
    active_xray_count: 0,
    active_xray_step_counts: {},
    active_xray_scans: [],
    intelligence_changed_count: 0,
    intelligence_pending_count: 0,
  };
  const intelligencePendingCount = operations.intelligence_pending_count ?? 0;
  const scannedImages = stats.severity_images ?? 0;
  const watchlistUnavailable = watchlistOverviewLoading || Boolean(watchlistOverviewError);

  // Only what needs a decision; an empty row would just be noise.
  const checks: AttentionItem[] = [
    {
      label: 'Policy failures',
      detail: 'Images that break a policy',
      value: operations.blocked_policy_count,
      href: '/scans?policy=fail',
      icon: ShieldX,
      tone: 'danger',
    },
    {
      label: 'Failed or overdue monitoring',
      detail: 'Watchlist images that need a look',
      value: watchlistUnavailable ? 0 : watchlistAttentionCount,
      href: '/watchlist?focus=attention',
      icon: Eye,
      tone: 'warning',
    },
    {
      label: 'Re-scan recommended',
      detail: 'Vulnerability data has changed',
      value: intelligencePendingCount,
      href: '/scans?intelligence=confirmation_pending',
      icon: RefreshCw,
      tone: 'info',
    },
    {
      label: 'Repositories',
      detail: 'Discovery failed or never ran',
      value: gitRepositories.needs_attention,
      href: '/git-repositories',
      icon: GitBranch,
      tone: 'warning',
    },
  ];
  const attention = checks.filter((item) => item.value > 0);

  return (
    <PageContainer size="full">
      <div className="grid items-start gap-x-8 gap-y-3 lg:grid-cols-[1fr_minmax(0,40rem)]">
        <PageHeader title="Dashboard" />
        <QuickScan />
      </div>
      {!scannerReady && (
        <details className="rounded-lg border border-warning/30 bg-warning/5 text-sm">
          <summary className="flex cursor-pointer items-center gap-2 px-4 py-2">
            <TriangleAlert className="size-4 shrink-0 text-warning" />
            Scanner health warning · Results may be delayed
            <ChevronRight className="ml-auto size-4 shrink-0 in-open:rotate-90" />
          </summary>
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 pb-3">
            {scannerHealthError || 'One or more scanner workers are stale or unavailable.'}
            <Button asChild size="sm" variant="secondary">
              <Link href="/admin/scanner">Review scanner</Link>
            </Button>
          </div>
        </details>
      )}
      <FindingsOverview totals={stats.severity_totals} images={scannedImages}>
        <AttentionPanel
          items={attention}
          watchlist={
            !watchlistUnavailable && watchlistCoverage.enabled > 0 ? watchlistCoverage : undefined
          }
          activeScans={activeScans}
          onOpenActiveScans={() => openBackgroundProcessCenter()}
        />
      </FindingsOverview>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <VulnTrendChart
          className="lg:col-span-2"
          data={vulnTrends}
          period={vulnTrendPeriod}
          onPeriod={handleVulnPeriodChange}
          error={vulnTrendError}
          onRetry={() => {
            setVulnTrendError('');
            setVulnTrendRefreshKey((current) => current + 1);
          }}
        />
        <ScanOutcomeChart
          data={trends}
          range={scanOutcomeRange}
          loading={scanOutcomeLoading}
          error={trendError}
          onRangeChange={handleScanOutcomeRangeChange}
          onDayPress={openScanOutcomeDay}
          onStatusPress={openScanOutcomeStatus}
          onRetry={() => {
            setTrendError('');
            setDashboardRefreshKey((current) => current + 1);
          }}
        />
      </div>
      <DashboardImageReview refreshKey={dashboardRefreshKey} activeScans={activeScans} />
    </PageContainer>
  );
}
