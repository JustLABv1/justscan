'use client';

import { DashboardPanel } from '@/components/dashboard/dashboard-panel';
import { FindingsGlobe, type FindingsLevel } from '@/components/dashboard/findings-globe';
import { RollingNumber } from '@/components/panelui/rolling-number';
import { pluralize } from '@/lib/labels';
import { cn } from '@/lib/utils';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';

const LEVELS: { key: FindingsLevel; label: string; color: string }[] = [
  { key: 'critical', label: 'Critical', color: 'var(--severity-critical)' },
  { key: 'high', label: 'High', color: 'var(--severity-high)' },
  { key: 'medium', label: 'Medium', color: 'var(--severity-medium)' },
  { key: 'low', label: 'Low', color: 'var(--severity-low)' },
  { key: 'unknown', label: 'Unknown', color: 'var(--muted-foreground)' },
];

/**
 * The top of the dashboard: the total, every finding as a dot, and what to do
 * next. The picture is the chart, so the numbers beside it stay plain.
 */
export function FindingsOverview({
  totals,
  images,
  children,
}: {
  totals: Record<string, number>;
  /** Image tags behind the totals; 0 when the server does not report it. */
  images: number;
  /** Shown beside the picture on wide screens, below it otherwise. */
  children: ReactNode;
}) {
  const [highlight, setHighlight] = useState<FindingsLevel | null>(null);
  const counts = Object.fromEntries(
    LEVELS.map((level) => [level.key, totals[level.key] ?? 0])
  ) as Record<FindingsLevel, number>;
  const levels = LEVELS.map((level) => ({ ...level, value: counts[level.key] })).filter(
    (level) => level.key !== 'unknown' || level.value > 0
  );
  const total = levels.reduce((sum, level) => sum + level.value, 0);

  // The light behind the picture takes the colour of the worst finding.
  const glow = levels.find((level) => level.value > 0)?.color ?? 'var(--chart-1)';

  return (
    <DashboardPanel
      aria-label="Current findings"
      className="isolate grid items-center md:grid-cols-[17rem_minmax(0,1fr)] lg:min-h-[27rem] lg:grid-cols-[17rem_minmax(0,1fr)_21rem]"
    >
      <div className="p-6 lg:pl-8">
        {images > 0 || total > 0 ? (
          <p>
            <span className="block text-6xl font-semibold tracking-tighter tabular-nums">
              <RollingNumber value={total} />
            </span>
            <span className="mt-1 block text-sm text-muted-foreground">
              {total === 1 ? 'finding' : 'findings'}
              {images > 0 ? ` across ${pluralize(images, 'image tag')}` : ''}
            </span>
          </p>
        ) : (
          <p>
            <span className="block text-3xl font-semibold tracking-tight">
              Scan your first image
            </span>
            <span className="mt-2 block text-sm text-muted-foreground">
              Its findings will appear here.
            </span>
          </p>
        )}
        <dl className="-mx-3 mt-6">
          {levels.map((level) => (
            <div
              key={level.key}
              className={cn(
                'relative flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition',
                highlight === level.key && 'bg-foreground/5',
                highlight && highlight !== level.key && 'opacity-45'
              )}
              onPointerEnter={() => setHighlight(level.key)}
              onPointerLeave={() => setHighlight(null)}
            >
              <dt className="flex flex-1 items-center gap-3 text-muted-foreground">
                <span
                  aria-hidden
                  className="size-2 rounded-full"
                  style={{ backgroundColor: level.color }}
                />
                {level.label}
              </dt>
              <dd className="font-medium tabular-nums">
                {/* Only critical has a matching filter on the scans page. */}
                {level.key === 'critical' && level.value > 0 ? (
                  <Link
                    href="/scans?critical=yes&sort=risk_desc"
                    aria-label={`${level.value.toLocaleString()} critical, show affected images`}
                    className="outline-none after:absolute after:inset-0 after:rounded-lg hover:underline focus-visible:after:ring-2 focus-visible:after:ring-ring"
                  >
                    {level.value.toLocaleString()}
                  </Link>
                ) : (
                  level.value.toLocaleString()
                )}
              </dd>
            </div>
          ))}
        </dl>
      </div>
      <div
        aria-hidden
        className="pointer-events-none relative -z-10 h-80 max-md:order-first md:h-full md:min-h-[24rem]"
      >
        <div
          className="absolute inset-0 md:-inset-x-10"
          style={{
            background: `radial-gradient(circle closest-side, color-mix(in oklab, ${glow} 12%, transparent), transparent)`,
          }}
        >
          <FindingsGlobe counts={counts} highlight={highlight} />
        </div>
      </div>
      <div className="p-3 max-lg:border-t max-lg:pt-5 md:max-lg:col-span-2 lg:pr-5">{children}</div>
    </DashboardPanel>
  );
}
