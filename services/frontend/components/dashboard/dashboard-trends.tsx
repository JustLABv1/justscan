'use client';

import { type ReactNode } from 'react';
import { ScanLine, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui';
import { StatusAlert } from '@/components/ui/form-alert';
import { ChartEmpty, type ChartSeries } from '@/components/ui/chart-parts';
import { SeverityTrend } from '@/components/ui/severity-trend';
import { StackedBars } from '@/components/ui/stacked-bars';
import { pluralize } from '@/lib/labels';
import { DashboardChartPanel, ChartRangeSelect } from './chart-ui';
import {
  RECENT_ACTIVITY_RANGE_OPTIONS,
  type RecentActivityRange,
} from '@/components/scans/recent-activity';
import type { DashboardTrendPoint, DashboardVulnTrendPoint } from '@/lib/api';

type ScanOutcomeSeries = {
  key:
    | 'completed'
    | 'org_policy_failed'
    | 'policy_blocked'
    | 'failed'
    | 'running'
    | 'pending'
    | 'cancelled';
  label: string;
  color: string;
  status?: string;
  policy?: 'fail';
};

const SCAN_OUTCOME_SERIES = [
  { key: 'completed', label: 'Succeeded', color: 'var(--success)', status: 'completed' },
  {
    key: 'org_policy_failed',
    label: 'Org policy failed',
    color: 'var(--severity-high)',
    policy: 'fail',
  },
  {
    key: 'policy_blocked',
    label: 'Blocked by policy',
    color: 'var(--warning)',
    status: 'blocked_by_xray_policy',
  },
  { key: 'failed', label: 'Failed', color: 'var(--destructive)', status: 'failed' },
  { key: 'running', label: 'Running', color: 'var(--chart-2)', status: 'running' },
  { key: 'pending', label: 'Queued', color: 'var(--chart-3)', status: 'pending' },
  { key: 'cancelled', label: 'Cancelled', color: 'var(--muted-foreground)', status: 'cancelled' },
] as const satisfies readonly ScanOutcomeSeries[];

const HOUR_FORMATTER = new Intl.DateTimeFormat('en', {
  hour: 'numeric',
  hour12: false,
  timeZone: 'UTC',
});
const HOUR_TOOLTIP_FORMATTER = new Intl.DateTimeFormat('en', {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  hour12: false,
  timeZone: 'UTC',
});
const SCAN_OUTCOME_RANGE_DAYS: Record<Exclude<RecentActivityRange, '6h' | '24h'>, number> = {
  '7d': 7,
  '30d': 30,
};

const DAY_FORMATTER = new Intl.DateTimeFormat('en', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});
const DAY_TITLE_FORMATTER = new Intl.DateTimeFormat('en', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
});

export function ScanOutcomeChart({
  data,
  range,
  loading,
  error,
  onRangeChange,
  onDayPress,
  onStatusPress,
  onRetry,
}: {
  data: DashboardTrendPoint[];
  range: RecentActivityRange;
  loading: boolean;
  error?: string;
  onRangeChange: (range: RecentActivityRange) => void;
  onDayPress: (date: string) => void;
  onStatusPress: (filters: { status?: string; policy?: string }) => void;
  onRetry?: () => void;
}) {
  const filledData = fillScanOutcomeBuckets(data, range);
  const totalScans = filledData.reduce((sum, point) => sum + point.total, 0);
  const totals = SCAN_OUTCOME_SERIES.map((series) => ({
    ...series,
    total: filledData.reduce((sum, point) => sum + (point[series.key] ?? 0), 0),
  }));
  const openDayDates = new Set<string>();
  const openDayButtons = filledData.reduce<ReactNode[]>((buttons, point) => {
    if (point.total <= 0) {
      return buttons;
    }

    openDayDates.add(point.date);
    buttons.push(
      <Button
        key={point.date}
        aria-label={`Open ${point.total} scans from ${formatScanOutcomeTooltip(point.date, range)}`}
        onPress={() => onDayPress(point.date)}
        size="sm"
        variant="ghost"
      >
        {formatScanOutcomeBucket(point.date, range)}
      </Button>
    );
    return buttons;
  }, []);

  const present = totals.filter((series) => series.total > 0);
  return (
    <DashboardChartPanel
      title="Scan outcomes"
      description={error || loading ? 'Scan runs' : pluralize(totalScans, 'scan run')}
      actions={
        <ChartRangeSelect
          label="Scan outcomes time range"
          value={range}
          onChange={(value) => onRangeChange(value as RecentActivityRange)}
          options={RECENT_ACTIVITY_RANGE_OPTIONS.map((option) => ({
            id: option.id,
            label: option.label,
          }))}
        />
      }
    >
      {!error && present.length > 0 ? (
        <div className="-mx-1.5 mb-4 flex flex-wrap">
          {present.map((series) => (
            <button
              key={series.key}
              type="button"
              aria-label={`View ${series.label.toLowerCase()} scans from the selected period`}
              onClick={() =>
                onStatusPress({
                  status: 'status' in series ? series.status : undefined,
                  policy: 'policy' in series ? series.policy : undefined,
                })
              }
              className="flex cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1.5 text-sm text-muted-foreground outline-none transition-colors hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span
                aria-hidden
                className="size-2 rounded-full"
                style={{ backgroundColor: series.color }}
              />
              {series.label}
              <span className="font-medium text-foreground tabular-nums">
                {series.total.toLocaleString()}
              </span>
            </button>
          ))}
        </div>
      ) : null}
      <ScanOutcomePlot
        {...{
          error,
          loading,
          totalScans,
          filledData,
          series: present,
          range,
          openDayDates,
          onDayPress,
          onRetry,
        }}
      />
      {!error && openDayButtons.length > 0 ? (
        <details className="mt-2 text-xs text-muted-foreground">
          <summary className="w-fit cursor-pointer rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
            Open the scans of one day
          </summary>
          <div className="mt-2 flex flex-wrap gap-1" aria-label="Open scans for a specific day">
            {openDayButtons}
          </div>
        </details>
      ) : null}
    </DashboardChartPanel>
  );
}

function ScanOutcomePlot({
  error,
  loading,
  totalScans,
  filledData,
  series,
  range,
  openDayDates,
  onDayPress,
  onRetry,
}: Pick<
  Parameters<typeof ScanOutcomeChart>[0],
  'error' | 'loading' | 'range' | 'onDayPress' | 'onRetry'
> & {
  totalScans: number;
  filledData: DashboardTrendPoint[];
  series: ChartSeries[];
  openDayDates: Set<string>;
}) {
  return error ? (
    <StatusAlert
      status="danger"
      title="Scan outcomes unavailable"
      description={error}
      action={
        onRetry ? (
          <Button size="sm" variant="outline" onPress={onRetry}>
            Retry
          </Button>
        ) : null
      }
    />
  ) : loading ? (
    <div className="flex h-52 items-center justify-center text-sm text-muted-foreground">
      Updating scan outcomes…
    </div>
  ) : totalScans === 0 ? (
    <ChartEmpty
      icon={<ScanLine className="size-7 text-muted-foreground" />}
      title="No scan activity in this window"
      description="Select another period or start a scan to see outcomes."
    />
  ) : (
    <StackedBars
      label="Scan runs by outcome"
      data={filledData as unknown as Record<string, unknown>[]}
      xKey="date"
      series={series}
      formatTick={(row) => formatScanOutcomeBucket(String(row.date), range)}
      formatTitle={(row) => formatScanOutcomeTooltip(String(row.date), range)}
      height={220}
      onSelect={(row) => onDayPress(String(row.date))}
      canSelect={(row) => openDayDates.has(String(row.date))}
      selectHint="Click to open these scans"
    />
  );
}

const VULNERABILITY_TREND_PERIODS = [7, 14, 30] as const;

function formatScanOutcomeBucket(value: string, range: RecentActivityRange): string {
  if (range === '6h' || range === '24h') {
    return HOUR_FORMATTER.format(new Date(value));
  }
  return DAY_FORMATTER.format(new Date(value));
}

function formatScanOutcomeTooltip(value: string, range: RecentActivityRange): string {
  if (range === '6h' || range === '24h') {
    return HOUR_TOOLTIP_FORMATTER.format(new Date(value));
  }
  return DAY_TITLE_FORMATTER.format(new Date(value));
}

function fillScanOutcomeBuckets(
  data: DashboardTrendPoint[],
  range: RecentActivityRange
): DashboardTrendPoint[] {
  const pointsByDate = new Map(data.map((point) => [point.date, point]));
  if (range === '6h' || range === '24h') {
    const hours = range === '6h' ? 6 : 24;
    const currentHour = new Date();
    currentHour.setUTCMinutes(0, 0, 0);
    return Array.from({ length: hours + 1 }, (_, index) => {
      const bucket = new Date(currentHour);
      bucket.setUTCHours(bucket.getUTCHours() - (hours - index));
      const key = bucket.toISOString().slice(0, 13) + ':00:00Z';
      return (
        pointsByDate.get(key) ?? {
          date: key,
          total: 0,
          completed: 0,
          failed: 0,
          policy_blocked: 0,
          running: 0,
          pending: 0,
          cancelled: 0,
          org_policy_failed: 0,
          other: 0,
        }
      );
    });
  }

  const today = new Date();
  const days = SCAN_OUTCOME_RANGE_DAYS[range];
  const start = new Date(today);
  start.setUTCDate(start.getUTCDate() - (days - 1));

  const dateKeys: string[] = [];
  for (const date = new Date(start); date <= today; date.setUTCDate(date.getUTCDate() + 1)) {
    const key = date.toISOString().slice(0, 10);
    if (dateKeys.at(-1) !== key) dateKeys.push(key);
  }

  return dateKeys.map((key) => {
    return (
      pointsByDate.get(key) ?? {
        date: key,
        total: 0,
        completed: 0,
        failed: 0,
        policy_blocked: 0,
        running: 0,
        pending: 0,
        cancelled: 0,
        org_policy_failed: 0,
        other: 0,
      }
    );
  });
}

export function VulnTrendChart({
  data,
  period,
  onPeriod,
  error,
  onRetry,
  className,
}: {
  data: DashboardVulnTrendPoint[];
  period: number;
  onPeriod: (d: number) => void;
  error?: string;
  onRetry?: () => void;
  className?: string;
}) {
  return (
    <DashboardChartPanel
      className={className}
      title="Vulnerability trend"
      description="Average findings per scan, by day"
      actions={
        <ChartRangeSelect
          label="Vulnerability trend time range"
          value={String(period)}
          onChange={(value) => onPeriod(Number(value))}
          options={VULNERABILITY_TREND_PERIODS.map((days) => ({
            id: String(days),
            label: `Last ${days} days`,
          }))}
        />
      }
    >
      {error ? (
        <div>
          <StatusAlert
            status="danger"
            title="Vulnerability trend unavailable"
            description={error}
            action={
              onRetry ? (
                <Button size="sm" variant="outline" onPress={onRetry}>
                  Retry
                </Button>
              ) : null
            }
          />
        </div>
      ) : data.length === 0 ? (
        <div>
          <ChartEmpty
            icon={<ShieldAlert className="size-7 text-muted-foreground" />}
            title="No finished scans in this period"
            description="Vulnerability trends appear after scans finish. Choose a wider period to look further back."
          />
        </div>
      ) : (
        <SeverityTrend data={data} days={period} className="p-0" />
      )}
    </DashboardChartPanel>
  );
}
