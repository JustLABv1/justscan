'use client';

import { Bar } from '@/components/charts/bar';
import { BarChart } from '@/components/charts/bar-chart';
import { Tooltip } from '@/components/ui';
import { cn } from '@/lib/utils';
import Link from 'next/link';

export type DayBar = {
  key: string;
  /** Spoken and shown in the tooltip, so it has to carry the date and the value. */
  label: string;
  /** `null` for a day without data: drawn as a short grey stub. */
  value: number | null;
  color: string;
  href?: string;
};

/** A day with data stays visibly taller than an empty one, even at zero. */
const MIN_SHARE = 0.2;
const EMPTY_SHARE = 0.08;

/**
 * One small bar per day for a table row: height is the value, color the state.
 * The chart itself is decoration; the layer above it carries labels and links.
 */
export function DayBars({
  label,
  days,
  className,
}: {
  label: string;
  days: DayBar[];
  className?: string;
}) {
  const peak = Math.max(1, ...days.map((day) => day.value ?? 0));
  const data = days.map((day) => ({
    name: day.key,
    share: day.value === null ? EMPTY_SHARE : MIN_SHARE + (1 - MIN_SHARE) * (day.value / peak),
    fill: day.value === null ? 'var(--border)' : day.color,
  }));
  return (
    <div className={cn('relative h-10 w-48', className)}>
      <div className="pointer-events-none absolute inset-0" aria-hidden>
        <BarChart
          data={data}
          barGap={0.25}
          aspectRatio="auto"
          className="h-full"
          margin={{ top: 0, right: 0, bottom: 0, left: 0 }}
          animationDuration={0}
        >
          <Bar dataKey="share" colorKey="fill" lineCap={2} animate={false} />
        </BarChart>
      </div>
      <ul aria-label={label} className="absolute inset-0 flex">
        {days.map((day) => (
          <li key={day.key} className="h-full flex-1">
            <Tooltip delay={100}>
              <Tooltip.Trigger className="block size-full">
                {day.href ? (
                  <Link
                    href={day.href}
                    aria-label={day.label}
                    className="block size-full rounded-sm outline-none hover:bg-foreground/10 focus-visible:ring-2 focus-visible:ring-ring"
                  />
                ) : (
                  <span className="block size-full">
                    <span className="sr-only">{day.label}</span>
                  </span>
                )}
              </Tooltip.Trigger>
              <Tooltip.Content showArrow>
                <Tooltip.Arrow />
                {day.label}
              </Tooltip.Content>
            </Tooltip>
          </li>
        ))}
      </ul>
    </div>
  );
}
