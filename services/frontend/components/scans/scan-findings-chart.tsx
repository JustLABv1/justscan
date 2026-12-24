'use client';

import { useRouter } from 'next/navigation';
import { ChartLegend, StackedBars } from '@/components/ui/stacked-bars';
import type { Scan } from '@/lib/api';
import { fullDate } from '@/lib/time';
import { findings } from './scan-findings';

const levels = [
  { key: 'critical_count', label: 'Critical', color: 'var(--severity-critical)' },
  { key: 'high_count', label: 'High', color: 'var(--severity-high)' },
  { key: 'medium_count', label: 'Medium', color: 'var(--severity-medium)' },
  { key: 'low_count', label: 'Low', color: 'var(--severity-low)' },
  { key: 'unknown_count', label: 'Unknown', color: 'var(--muted-foreground)' },
] as const;

const shortDate = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' });
const shortTime = new Intl.DateTimeFormat('en', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function Change({ before, after }: { before: number; after: number }) {
  const delta = after - before;
  return (
    <span
      className={
        delta > 0 ? 'text-destructive' : delta < 0 ? 'text-success' : 'text-muted-foreground'
      }
    >
      {delta > 0 ? '+' : ''}
      {delta.toLocaleString()}
    </span>
  );
}

export default function ScanFindingsChart({ scans }: { scans: Scan[] }) {
  const router = useRouter();
  if (scans.length < 2) return null;
  const series = levels.filter(
    (level) => level.key !== 'unknown_count' || scans.some((scan) => scan.unknown_count > 0)
  );
  const [before, after] = scans;
  if (scans.length === 2)
    return (
      <section className="space-y-2 border-b p-4">
        <h3 className="text-sm font-medium">Findings by severity</h3>
        <p className="text-xs text-muted-foreground">
          {fullDate(before.created_at)} → {fullDate(after.created_at)}
        </p>
        <table className="w-full text-right text-xs tabular-nums [&_th]:py-1 [&_th]:font-medium">
          <thead className="text-muted-foreground">
            <tr>
              <th className="text-left">Severity</th>
              <th>Previous</th>
              <th>Latest</th>
              <th>Change</th>
            </tr>
          </thead>
          <tbody>
            {series.map(({ key, label, color }) => (
              <tr key={key}>
                <th scope="row" className="text-left">
                  <span
                    className="mr-2 inline-block size-2 rounded-sm"
                    style={{ backgroundColor: color }}
                  />
                  {label}
                </th>
                <td>{(before[key] ?? 0).toLocaleString()}</td>
                <td>{(after[key] ?? 0).toLocaleString()}</td>
                <td>
                  <Change before={before[key] ?? 0} after={after[key] ?? 0} />
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t font-medium">
            <tr>
              <th className="text-left">Total</th>
              <td>{findings(before).toLocaleString()}</td>
              <td>{findings(after).toLocaleString()}</td>
              <td>
                <Change before={findings(before)} after={findings(after)} />
              </td>
            </tr>
          </tfoot>
        </table>
      </section>
    );
  const dates = scans.map((scan) => new Date(scan.created_at));
  const sameDay = dates.every((date) => date.toDateString() === dates[0].toDateString());
  const data = scans.map((scan, i) => ({
    ...scan,
    tick: (sameDay ? shortTime : shortDate).format(dates[i]),
  }));
  return (
    <section className="min-w-0 space-y-3 border-b p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">Findings per scan</h3>
        <span className="text-xs text-muted-foreground">{scans.length} completed</span>
      </div>
      <StackedBars
        label="Findings per scan"
        data={data}
        xKey="id"
        series={[...series].reverse()}
        formatTick={(row) => String(row.tick)}
        formatTitle={(row) => fullDate(String(row.created_at))}
        onSelect={(row) => router.push(`/scans/details/${row.id}`)}
        selectHint="Click to open this scan"
        showTotals
        height={240}
      />
      <ChartLegend series={series} />
    </section>
  );
}
