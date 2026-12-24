'use client';

import { useMemo, useState } from 'react';
import { type ChartSeries } from '@/components/ui/chart-parts';
import { formatTrendDay, ParticleTrend, type ParticleTone } from '@/components/ui/particle-trend';
import { StackedBars } from '@/components/ui/stacked-bars';
import { cn } from '@/lib/utils';

export type SeverityPoint = {
  date: string;
  critical: number;
  high: number;
  medium: number;
  low: number;
  unknown: number;
};

/** Severity colours for every chart, most severe first. */
export const SEVERITY_SERIES = [
  { key: 'critical', label: 'Critical', color: 'var(--severity-critical)' },
  { key: 'high', label: 'High', color: 'var(--severity-high)' },
  { key: 'medium', label: 'Medium', color: 'var(--severity-medium)' },
  { key: 'low', label: 'Low', color: 'var(--severity-low)' },
  { key: 'unknown', label: 'Unknown', color: 'var(--muted-foreground)' },
] as const satisfies readonly ChartSeries[];

type View = 'all' | 'critical' | 'high' | 'medium' | 'low';

const VIEWS: { id: View; label: string; tone: ParticleTone; color: string }[] = [
  { id: 'all', label: 'All', tone: 'brand', color: 'var(--chart-1)' },
  { id: 'critical', label: 'Critical', tone: 'critical', color: 'var(--severity-critical)' },
  { id: 'high', label: 'High', tone: 'high', color: 'var(--severity-high)' },
  { id: 'medium', label: 'Medium', tone: 'medium', color: 'var(--severity-medium)' },
  { id: 'low', label: 'Low', tone: 'low', color: 'var(--severity-low)' },
];

const format = (value: number) => value.toLocaleString('en', { maximumFractionDigits: 1 });

function valueOf(point: SeverityPoint, view: View): number {
  if (view !== 'all') return point[view];
  return point.critical + point.high + point.medium + point.low + point.unknown;
}

function dayKey(daysAgo: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() - daysAgo);
  return date.toISOString().slice(0, 10);
}

/** Average findings per scan and day; the figures above the line choose what it shows. */
export function SeverityTrend({
  data,
  days,
  className,
}: {
  data: SeverityPoint[];
  days: number;
  className?: string;
}) {
  const [view, setView] = useState<View>('all');
  const from = dayKey(days - 1);
  const to = dayKey(0);
  const samples = useMemo(
    () => data.filter((point) => point.date >= from).sort((a, b) => a.date.localeCompare(b.date)),
    [data, from]
  );
  // A tag keeps its findings until it is scanned again, so quiet days repeat the last result.
  const points = useMemo(() => {
    const byDate = new Map(samples.map((point) => [point.date, point]));
    const result: { date: string; value: number }[] = [];
    let last: SeverityPoint | undefined;
    for (let daysAgo = days - 1; daysAgo >= 0; daysAgo -= 1) {
      const date = dayKey(daysAgo);
      last = byDate.get(date) ?? last;
      if (last) result.push({ date, value: valueOf(last, view) });
    }
    return result;
  }, [samples, days, view]);
  const active = VIEWS.find((item) => item.id === view) ?? VIEWS[0];
  const first = samples[0];
  const latest = samples.at(-1);
  if (!first || !latest) return null;

  const describeDay = (date: string) => {
    const point = samples.findLast((item) => item.date <= date);
    if (!point) return { rows: [] };
    return {
      rows: SEVERITY_SERIES.filter((item) => item.key !== 'unknown' || point.unknown > 0).map(
        (item) => ({ label: item.label, color: item.color, value: format(point[item.key]) })
      ),
      total: format(valueOf(point, 'all')),
      hint: point.date === date ? undefined : `No scans; last result ${formatTrendDay(point.date)}`,
    };
  };

  return (
    <div className={cn('p-4', className)}>
      <div
        role="group"
        aria-label="Severity shown in the chart"
        className="-mx-2 flex flex-wrap gap-1"
      >
        {VIEWS.map((item) => {
          const change = valueOf(latest, item.id) - valueOf(first, item.id);
          const selected = item.id === view;
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={selected}
              onClick={() => setView(item.id)}
              className={cn(
                'flex items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-none transition-colors hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring',
                selected ? 'bg-foreground/8 text-foreground' : 'text-muted-foreground'
              )}
            >
              <span
                className="size-2 shrink-0 rounded-full"
                style={{ backgroundColor: item.color }}
                aria-hidden
              />
              {item.label}
              <span className="font-medium text-foreground tabular-nums">
                {format(valueOf(latest, item.id))}
              </span>
              {samples.length > 1 && Math.abs(change) >= 0.05 ? (
                <span
                  className={cn(
                    'text-xs tabular-nums',
                    change > 0 ? 'text-destructive' : 'text-success'
                  )}
                >
                  {change > 0 ? '+' : '−'}
                  {format(Math.abs(change))}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      <div className="pt-4 pb-2">
        {points.length > 1 ? (
          <ParticleTrend
            label={`${active.label}: average per scan, by day`}
            valueLabel={active.label}
            data={points}
            tone={active.tone}
            from={from}
            to={to}
            describe={describeDay}
          />
        ) : (
          <StackedBars
            label="Average findings per scan"
            data={samples}
            xKey="date"
            series={[...SEVERITY_SERIES].reverse()}
            formatTick={(row) => formatTrendDay(String(row.date))}
            formatTitle={(row) => formatTrendDay(String(row.date))}
          />
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        {samples.length > 1
          ? `Latest result ${formatTrendDay(latest.date)}, compared with ${formatTrendDay(first.date)}. Days without scans keep the last result.`
          : `Latest result ${formatTrendDay(latest.date)}. Days without scans keep the last result.`}
      </p>
    </div>
  );
}
