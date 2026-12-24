'use client';

import { useMemo } from 'react';
import { Grid } from '@/components/charts/grid';
import { LineChart } from '@/components/charts/line-chart';
import { ParticleLine } from '@/components/charts/particle-line';
import { ChartTooltip } from '@/components/charts/tooltip';
import { XAxis } from '@/components/charts/x-axis';
import { YAxis } from '@/components/charts/y-axis';
import {
  ChartDataTable,
  ChartTooltipBody,
  useIsDarkChart,
  type ChartTooltipRow,
} from '@/components/ui/chart-parts';

export type ParticleTone = 'brand' | 'critical' | 'high' | 'medium' | 'low';

/*
 * The particles are drawn on a canvas, which cannot read CSS variables. Each ramp
 * is the matching token from app/ui-theme.css (first entry) with lighter embers.
 */
const RAMPS: Record<ParticleTone, { light: string[]; dark: string[] }> = {
  brand: {
    light: ['#0f766e', '#14a698', '#0d9488', '#115e59'],
    dark: ['#4db6a8', '#8ff0e2', '#5fd0c0', '#c9fff6'],
  },
  critical: {
    light: ['#dc2626', '#ef4444', '#b91c1c', '#f05252'],
    dark: ['#f87171', '#ffb4b4', '#fb8585', '#ffdada'],
  },
  high: {
    light: ['#ea580c', '#f97316', '#c2410c', '#f58545'],
    dark: ['#fb923c', '#ffc48f', '#ffa65c', '#ffe3c7'],
  },
  medium: {
    light: ['#ca8a04', '#d99a0b', '#a16207', '#e0a81f'],
    dark: ['#facc15', '#ffe680', '#fbd84a', '#fff4c2'],
  },
  low: {
    light: ['#64748b', '#7b8aa0', '#475569', '#8c9ab0'],
    dark: ['#94a3b8', '#cbd5e1', '#aab7c9', '#eef2f7'],
  },
};

const TONE_VARIABLES: Record<ParticleTone, string> = {
  brand: 'var(--chart-1)',
  critical: 'var(--severity-critical)',
  high: 'var(--severity-high)',
  medium: 'var(--severity-medium)',
  low: 'var(--severity-low)',
};

export type TrendPoint = { date: string; value: number };

const dayLabel = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' });
const dayTitle = new Intl.DateTimeFormat('en', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});
// Local midnight: the axis labels ticks in the viewer's time zone.
const toDate = (day: string) => new Date(`${day.slice(0, 10)}T00:00:00`);

/**
 * One value over time, drawn from particles. New `data` breaks the line up and
 * re-forms it, so keep the array memoised. Needs at least two points.
 */
export function ParticleTrend({
  label,
  valueLabel,
  data,
  tone = 'brand',
  from,
  to,
  describe,
  formatValue = (value) => value.toLocaleString('en', { maximumFractionDigits: 1 }),
  height = 208,
}: {
  label: string;
  valueLabel: string;
  data: TrendPoint[];
  tone?: ParticleTone;
  /** First and last day of the axis; defaults to the data's own range. */
  from?: string;
  to?: string;
  /** Tooltip content for a day; defaults to the plotted value. */
  describe?: (date: string) => { rows: ChartTooltipRow[]; total?: string; hint?: string };
  formatValue?: (value: number) => string;
  height?: number;
}) {
  const dark = useIsDarkChart();
  const points = useMemo(
    () => data.map((point) => ({ ...point, day: toDate(point.date) })),
    [data]
  );
  const domain = useMemo<[Date, Date] | undefined>(
    () => (from && to ? [toDate(from), toDate(to)] : undefined),
    [from, to]
  );
  const peak = Math.max(0, ...data.map((point) => point.value));
  return (
    <div className="w-full">
      <div aria-hidden>
        <LineChart
          data={points}
          xDataKey="day"
          xDomain={domain}
          animationDuration={1100}
          style={{ height, aspectRatio: 'auto' }}
          margin={{ top: 16, right: 20, bottom: 40, left: peak >= 10000 ? 48 : 36 }}
        >
          <Grid horizontal strokeDasharray="3 4" fadeHorizontal={false} />
          <ParticleLine
            dataKey="value"
            effect="comet"
            colors={RAMPS[tone][dark ? 'dark' : 'light']}
            stroke={TONE_VARIABLES[tone]}
            strokeWidth={2}
            transition={{ mode: 'flow' }}
            segment={false}
          />
          <YAxis numTicks={5} />
          <XAxis numTicks={{ base: 4, sm: 6 }} tickMode="domain" hoverEffect="none" />
          <ChartTooltip
            showDatePill={false}
            content={({ point }) => {
              const date = String(point.date);
              const body = describe?.(date) ?? {
                rows: [
                  {
                    label: valueLabel,
                    value: formatValue(Number(point.value)),
                    color: TONE_VARIABLES[tone],
                  },
                ],
              };
              return <ChartTooltipBody title={dayTitle.format(toDate(date))} {...body} />;
            }}
          />
        </LineChart>
      </div>
      <ChartDataTable
        caption={label}
        columns={[valueLabel]}
        rows={data.map((point) => ({
          key: point.date,
          label: dayTitle.format(toDate(point.date)),
          values: [formatValue(point.value)],
        }))}
      />
    </div>
  );
}

export function formatTrendDay(day: string): string {
  return dayLabel.format(toDate(day));
}
