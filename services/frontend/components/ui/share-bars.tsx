'use client';

import { Bar } from '@/components/charts/bar';
import { BarChart } from '@/components/charts/bar-chart';
import { useChart } from '@/components/charts/chart-context';
import { ChartTooltip } from '@/components/charts/tooltip';
import { ChartDataTable, ChartTooltipBody, type ChartSeries } from '@/components/ui/chart-parts';
import { cn } from '@/lib/utils';

/**
 * Bklit pads the value axis by 10% and rounds it up. Rows scaled to just under 100
 * always end on an axis of 110, so a plot of 110% width fills its frame exactly.
 */
const FULL = 99.99;
const PLOT_WIDTH = '110%';
const MIN_SHARE = 0.015;
const NO_MARGIN = { top: 0, right: 0, bottom: 0, left: 0 };

type Share = { key: string; value: number; color: string };

/** One bar split into shares of a whole. Decorative: always pair it with the values in text. */
export function ShareBar({
  parts,
  className,
  animate = false,
}: {
  parts: Share[];
  className?: string;
  /** Grow in once; leave it off for bars that repeat in a list. */
  animate?: boolean;
}) {
  const shown = parts.filter((part) => part.value > 0);
  if (shown.length === 0) return null;
  const sum = shown.reduce((result, part) => result + part.value, 0);
  // A floor keeps one critical visible next to hundreds of lows.
  const sizes = shown.map((part) => Math.max(part.value, sum * MIN_SHARE));
  const total = sizes.reduce((result, size) => result + size, 0);
  const row: Record<string, unknown> = { name: 'share' };
  shown.forEach((part, index) => {
    row[part.key] = (sizes[index] / total) * FULL;
  });
  return (
    <span
      aria-hidden
      className={cn('block h-1.5 shrink-0 overflow-hidden rounded-full bg-muted', className)}
    >
      {/* Bklit draws nothing below 10px, so the plot is taller than its frame and gets cropped. */}
      <span className="pointer-events-none block h-4" style={{ width: PLOT_WIDTH }}>
        <BarChart
          data={[row]}
          orientation="horizontal"
          stacked
          stackGap={1}
          barGap={0}
          aspectRatio="auto"
          className="h-full"
          margin={NO_MARGIN}
          animationDuration={animate ? 500 : 0}
        >
          {shown.map((part) => (
            <Bar
              key={part.key}
              dataKey={part.key}
              fill={part.color}
              lineCap="butt"
              animate={animate}
            />
          ))}
        </BarChart>
      </span>
    </span>
  );
}

export type RankedRow = { key: string; label: string; detail: string; values: number[] };

function RowLabels({ rows }: { rows: RankedRow[] }) {
  const { barScale, innerWidth } = useChart();
  if (!barScale) return null;
  // The plot is wider than its frame, see PLOT_WIDTH.
  const right = innerWidth / 1.1;
  return (
    <g>
      {rows.map((row) => {
        const y = (barScale(row.key) ?? 0) - 8;
        return (
          <g key={row.key} className="text-sm">
            <text x={0} y={y} className="fill-foreground">
              {row.label}
            </text>
            <text x={right} y={y} textAnchor="end" className="fill-muted-foreground tabular-nums">
              {row.detail}
            </text>
          </g>
        );
      })}
    </g>
  );
}

/** Categories compared by length, longest first. `values` follow the order of `series`. */
export function RankedBars({
  label,
  rows,
  series,
}: {
  label: string;
  rows: RankedRow[];
  series: readonly ChartSeries[];
}) {
  const totals = rows.map((row) => row.values.reduce((sum, value) => sum + value, 0));
  const peak = Math.max(1, ...totals);
  const byKey = new Map(rows.map((row) => [row.key, row]));
  const data = rows.map((row) => {
    const point: Record<string, unknown> = { name: row.key };
    series.forEach((item, index) => {
      point[item.key] = ((row.values[index] ?? 0) / peak) * FULL;
    });
    return point;
  });
  return (
    <div className="w-full">
      <div className="overflow-x-clip" aria-hidden>
        <div style={{ height: rows.length * 46, width: PLOT_WIDTH }}>
          <BarChart
            data={data}
            orientation="horizontal"
            stacked
            stackGap={1}
            barGap={0.6}
            barWidth={10}
            aspectRatio="auto"
            className="h-full"
            margin={{ ...NO_MARGIN, top: 10 }}
            animationDuration={700}
          >
            {series.map((item) => (
              <Bar key={item.key} dataKey={item.key} fill={item.color} lineCap={2} />
            ))}
            <RowLabels rows={rows} />
            <ChartTooltip
              showDatePill={false}
              showDots={false}
              showCrosshair={false}
              content={({ point }) => {
                const row = byKey.get(String(point.name));
                if (!row) return null;
                return (
                  <ChartTooltipBody
                    title={row.label}
                    rows={series.map((item, index) => ({
                      label: item.label,
                      color: item.color,
                      value: (row.values[index] ?? 0).toLocaleString(),
                    }))}
                  />
                );
              }}
            />
          </BarChart>
        </div>
      </div>
      <ChartDataTable
        caption={label}
        rowHeader="Name"
        columns={[...series.map((item) => item.label), 'Summary']}
        rows={rows.map((row) => ({
          key: row.key,
          label: row.label,
          values: [...row.values.map((value) => value.toLocaleString()), row.detail],
        }))}
      />
    </div>
  );
}
