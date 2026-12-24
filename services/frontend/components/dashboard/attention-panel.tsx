import { Button } from '@/components/ui';
import { pluralize } from '@/lib/labels';
import { ChevronRight, CircleCheck, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';

export type AttentionItem = {
  label: string;
  detail: string;
  value: number;
  href: string;
  icon: LucideIcon;
  tone: 'danger' | 'warning' | 'info';
};

const TONES = {
  danger: 'text-destructive',
  warning: 'text-warning-foreground dark:text-warning',
  info: 'text-info-foreground',
} as const;

function Row({
  href,
  icon,
  label,
  detail,
  value,
}: {
  href: string;
  icon: ReactNode;
  label: string;
  detail: string;
  value: string;
}) {
  return (
    <li>
      <Link
        href={href}
        className="group flex min-w-0 items-center gap-3 rounded-lg p-3 outline-none transition-colors hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span aria-hidden className="flex size-5 shrink-0 items-center justify-center">
          {icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">{label}</span>
          <span className="block text-xs text-muted-foreground">{detail}</span>
        </span>
        <span className="text-sm font-semibold tabular-nums">{value}</span>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
      </Link>
    </li>
  );
}

function CoverageRing({ share }: { share: number }) {
  return (
    <svg viewBox="0 0 20 20" className="size-5 -rotate-90" fill="none" strokeWidth="3">
      <circle cx="10" cy="10" r="8" className="stroke-foreground/15" />
      {share > 0 ? (
        <circle
          cx="10"
          cy="10"
          r="8"
          pathLength="1"
          strokeDasharray={`${share} 1`}
          className="stroke-chart-1"
        />
      ) : null}
    </svg>
  );
}

/** What needs a decision next, with the watchlist coverage as the last line. */
export function AttentionPanel({
  items,
  watchlist,
  activeScans,
  onOpenActiveScans,
}: {
  items: AttentionItem[];
  /** Omit while it is loading or when nothing is watched. */
  watchlist?: { fresh: number; enabled: number };
  activeScans: number;
  onOpenActiveScans: () => void;
}) {
  return (
    <section aria-labelledby="attention-heading">
      <h2 id="attention-heading" className="px-3 pb-2 text-base font-medium">
        Needs attention
      </h2>
      {items.length === 0 ? (
        <p className="flex items-center gap-3 p-3 text-sm text-muted-foreground">
          <CircleCheck aria-hidden className="size-5 shrink-0 text-success" />
          Nothing needs your attention.
        </p>
      ) : null}
      <ul>
        {items.map((item) => (
          <Row
            key={item.label}
            href={item.href}
            icon={<item.icon className={`size-5 ${TONES[item.tone]}`} />}
            label={item.label}
            detail={item.detail}
            value={item.value.toLocaleString()}
          />
        ))}
        {watchlist ? (
          <Row
            href="/watchlist"
            icon={<CoverageRing share={watchlist.fresh / watchlist.enabled} />}
            label="Watchlist up to date"
            detail="Scanned in the last 7 days"
            value={`${watchlist.fresh.toLocaleString()} of ${watchlist.enabled.toLocaleString()}`}
          />
        ) : null}
      </ul>
      {activeScans > 0 ? (
        <Button size="sm" variant="outline" className="mx-3 mt-3" onPress={onOpenActiveScans}>
          {pluralize(activeScans, 'scan')} in progress
        </Button>
      ) : null}
    </section>
  );
}
