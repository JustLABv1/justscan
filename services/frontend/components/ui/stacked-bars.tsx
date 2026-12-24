'use client';

import { Bar } from '@/components/charts/bar';
import { BarChart } from '@/components/charts/bar-chart';
import { useChart, useYScale } from '@/components/charts/chart-context';
import { Grid } from '@/components/charts/grid';
import { ShaderReveal } from '@/components/charts/shader-reveal';
import { ChartTooltip } from '@/components/charts/tooltip';
import { YAxis } from '@/components/charts/y-axis';
import {
  ChartDataTable,
  ChartTooltipBody,
  useIsDarkChart,
  type ChartSeries,
} from '@/components/ui/chart-parts';

type Row = Record<string, unknown>;

const count = (row: Row, key: string) => Number(row[key] ?? 0);

/** Date labels, optional totals and click targets, drawn on the chart's own band scale. */
function BandLayer({
  formatTick,
  labelWidth,
  totalKeys,
  onSelect,
  canSelect,
}: {
  formatTick: (row: Row) => string;
  labelWidth: number;
  totalKeys?: string[];
  onSelect?: (row: Row) => void;
  canSelect?: (row: Row) => boolean;
}) {
  const { barScale, bandWidth = 0, barXAccessor, data, innerHeight, innerWidth } = useChart();
  const yScale = useYScale();
  if (!barScale || !barXAccessor || data.length === 0) return null;
  const step = innerWidth / data.length;
  const every = Math.max(1, Math.ceil(labelWidth / step));
  return (
    <g>
      {data.map((row, index) => {
        const key = barXAccessor(row);
        const center = (barScale(key) ?? 0) + bandWidth / 2;
        const total = totalKeys?.reduce((sum, item) => sum + count(row, item), 0);
        const selectable = onSelect && (canSelect?.(row) ?? true);
        return (
          <g key={key}>
            {/* Counted from the right, so the newest bar always has its date. */}
            {(data.length - 1 - index) % every === 0 ? (
              <text
                x={center}
                y={innerHeight + 20}
                textAnchor="middle"
                className="fill-muted-foreground text-xs"
              >
                {formatTick(row)}
              </text>
            ) : null}
            {/* Totals disappear before they would touch their neighbours; the tooltip has them. */}
            {total === undefined || step < 32 ? null : (
              <text
                x={center}
                y={(yScale(total) ?? 0) - 8}
                textAnchor="middle"
                className="fill-foreground text-xs tabular-nums"
              >
                {total.toLocaleString()}
              </text>
            )}
            {selectable ? (
              <rect
                x={center - step / 2}
                y={0}
                width={step}
                height={innerHeight + 28}
                fill="transparent"
                className="cursor-pointer"
                onClick={() => onSelect(row)}
              />
            ) : null}
          </g>
        );
      })}
    </g>
  );
}

/**
 * Stacked bars per period. Pass `series` from the bottom of the stack to the top;
 * `xKey` has to be unique per row, `formatTick` decides what the axis says.
 */
export function StackedBars({
  label,
  data,
  xKey,
  series,
  formatTick,
  formatTitle,
  onSelect,
  canSelect,
  selectHint,
  showTotals = false,
  labelWidth = 56,
  height = 208,
}: {
  label: string;
  data: Row[];
  xKey: string;
  series: readonly ChartSeries[];
  formatTick: (row: Row) => string;
  formatTitle: (row: Row) => string;
  onSelect?: (row: Row) => void;
  canSelect?: (row: Row) => boolean;
  selectHint?: string;
  showTotals?: boolean;
  /** Room one axis label needs, in px. */
  labelWidth?: number;
  height?: number;
}) {
  const dark = useIsDarkChart();
  const keys = series.map((item) => item.key);
  const peak = Math.max(
    0,
    ...data.map((row) => keys.reduce((sum, key) => sum + count(row, key), 0))
  );
  const topDown = [...series].reverse();
  return (
    <div className="w-full">
      <div style={{ height }} aria-hidden>
        <BarChart
          data={data}
          xDataKey={xKey}
          stacked
          stackGap={1}
          barGap={data.length <= 8 ? 0.6 : 0.3}
          aspectRatio="auto"
          className="h-full"
          animationDuration={700}
          margin={{
            top: showTotals ? 28 : 12,
            right: 4,
            bottom: 28,
            left: peak >= 10000 ? 48 : 36,
          }}
        >
          <Grid horizontal strokeDasharray="3 4" fadeHorizontal={false} />
          {series.map((item) => (
            <Bar key={item.key} dataKey={item.key} fill={item.color} lineCap={2} />
          ))}
          <YAxis
            numTicks={Math.min(5, Math.max(2, peak + 1))}
            formatValue={(value) => (Number.isInteger(value) ? value.toLocaleString() : '')}
          />
          <BandLayer
            formatTick={formatTick}
            labelWidth={labelWidth}
            totalKeys={showTotals ? keys : undefined}
            onSelect={onSelect}
            canSelect={canSelect}
          />
          <ShaderReveal
            effect="aurora"
            palette="series"
            intensity={dark ? 0.55 : 0.35}
            blend={dark ? 'plus-lighter' : 'normal'}
          />
          <ChartTooltip
            showDatePill={false}
            showDots={false}
            content={({ point }) => {
              const rows = topDown.filter((item) => count(point, item.key) > 0);
              const total = keys.reduce((sum, key) => sum + count(point, key), 0);
              return (
                <ChartTooltipBody
                  title={formatTitle(point)}
                  rows={rows.map((item) => ({
                    label: item.label,
                    color: item.color,
                    value: count(point, item.key).toLocaleString(),
                  }))}
                  total={total.toLocaleString()}
                  hint={
                    selectHint && onSelect && (canSelect?.(point) ?? true) ? selectHint : undefined
                  }
                />
              );
            }}
          />
        </BarChart>
      </div>
      <ChartDataTable
        caption={label}
        columns={topDown.map((item) => item.label)}
        rows={data.map((row) => ({
          key: String(row[xKey]),
          label: formatTitle(row),
          values: topDown.map((item) => count(row, item.key).toLocaleString()),
        }))}
      />
    </div>
  );
}

export function ChartLegend({ series }: { series: readonly ChartSeries[] }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {series.map((item) => (
        <span key={item.key} className="flex items-center gap-1.5">
          <span className="size-2 rounded-sm" style={{ backgroundColor: item.color }} aria-hidden />
          {item.label}
        </span>
      ))}
    </div>
  );
}
