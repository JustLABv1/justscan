'use client';

import { useTheme } from 'next-themes';
import { useSyncExternalStore, type ReactNode } from 'react';

export type ChartSeries = { key: string; label: string; color: string };
export type ChartTooltipRow = { label: string; value: string; color?: string };

const subscribeNothing = () => () => {};

/** Canvas effects need the resolved theme; the server and first render assume dark. */
export function useIsDarkChart(): boolean {
  const { resolvedTheme } = useTheme();
  const mounted = useSyncExternalStore(
    subscribeNothing,
    () => true,
    () => false
  );
  return !mounted || resolvedTheme !== 'light';
}

/** One tooltip body for every chart, so rows, totals and hints line up. */
export function ChartTooltipBody({
  title,
  rows,
  total,
  hint,
}: {
  title: string;
  rows: ChartTooltipRow[];
  total?: string;
  hint?: string;
}) {
  return (
    <div className="min-w-40 p-3 text-xs">
      <p className="mb-2 font-medium">{title}</p>
      <div className="space-y-1.5">
        {rows.map((row) => (
          <p key={row.label} className="flex items-center gap-2">
            {row.color ? (
              <span
                className="size-2 shrink-0 rounded-sm"
                style={{ backgroundColor: row.color }}
                aria-hidden
              />
            ) : null}
            <span className="text-muted-foreground">{row.label}</span>
            <span className="ml-auto pl-4 font-medium tabular-nums">{row.value}</span>
          </p>
        ))}
        {total === undefined ? null : (
          <p className="flex justify-between border-t border-border pt-1.5 font-medium">
            Total <span className="tabular-nums">{total}</span>
          </p>
        )}
      </div>
      {hint ? <p className="mt-2 text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

/** The plot is drawn as decoration; this table carries the same values for assistive tech. */
export function ChartDataTable({
  caption,
  columns,
  rows,
  rowHeader = 'Date',
}: {
  caption: string;
  rowHeader?: string;
  columns: string[];
  rows: { key: string; label: string; values: string[] }[];
}) {
  return (
    <div className="sr-only">
      <table>
        <caption>{caption}</caption>
        <thead>
          <tr>
            <th scope="col">{rowHeader}</th>
            {columns.map((column) => (
              <th key={column} scope="col">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key}>
              <th scope="row">{row.label}</th>
              {row.values.map((value, index) => (
                <td key={columns[index]}>{value}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ChartEmpty({
  icon,
  title,
  description,
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
}) {
  return (
    <div className="flex h-52 flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-muted/20 text-center">
      {icon}
      <p className="text-sm font-medium">{title}</p>
      {description ? (
        <p className="max-w-sm px-4 text-xs text-muted-foreground">{description}</p>
      ) : null}
    </div>
  );
}
