import { Children, type ReactNode } from 'react';
import { Card } from '@/components/ui';
import { cn } from '@/lib/utils';
import { RollingNumber } from '@/components/panelui/rolling-number';
import { StatusDot, type SeverityDotTone, type StatusDotTone } from '@/components/ui/status-dot';

// One column per cell, so a strip never ends in an empty grey slot.
const STRIP_COLUMNS: Record<number, string> = {
  1: 'grid-cols-1',
  2: 'md:grid-cols-2',
  3: 'md:grid-cols-3',
  4: 'md:grid-cols-4',
  5: 'md:grid-cols-5',
  6: 'md:grid-cols-3 lg:grid-cols-6',
  7: 'md:grid-cols-7',
  8: 'md:grid-cols-4 lg:grid-cols-8',
};

/** One bordered card containing divided statistic cells. */
export function StatStrip({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <Card className="gap-0 overflow-hidden py-0">
      <div
        className={cn(
          'grid grid-cols-2 gap-px bg-border [&>*:last-child:nth-child(odd)]:col-span-2 md:[&>*:last-child:nth-child(odd)]:col-span-1',
          STRIP_COLUMNS[Children.toArray(children).length],
          className
        )}
      >
        {children}
      </div>
    </Card>
  );
}

export function StatStripItem({
  label,
  value,
  hint,
  tone,
  mono,
  selected,
  featured,
  trend,
  onPress,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tone?: StatusDotTone | SeverityDotTone | 'default';
  mono?: boolean;
  selected?: boolean;
  /** The figure the page is about: twice as wide, larger, in its tone colour. */
  featured?: boolean;
  /** Change against the previous period. Up is bad for risk figures, so callers pick the tone. */
  trend?: {
    label: string;
    tone: 'danger' | 'success' | 'muted';
    direction: 'up' | 'down' | 'flat';
  };
  onPress?: () => void;
}) {
  const className = cn(
    'flex min-w-0 flex-col gap-1 bg-card px-4 py-3.5 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
    featured && 'col-span-2 md:col-span-1 lg:col-span-2'
  );
  const valueTone =
    featured && tone === 'danger'
      ? 'text-destructive'
      : featured && tone === 'warning'
        ? 'text-warning'
        : 'text-foreground';
  const content = (
    <>
      <span className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
        <StatusDot tone={!tone || tone === 'default' ? 'muted' : tone} className="size-1.5" />
        {label}
      </span>
      <span className="flex min-w-0 items-baseline gap-2">
        <span
          className={cn(
            'truncate font-semibold tabular-nums',
            featured ? 'text-3xl' : 'text-2xl',
            valueTone,
            mono && 'font-mono'
          )}
        >
          {/* Numbers roll digit by digit when they change; text is shown as given. */}
          {typeof value === 'number' ? <RollingNumber value={value} /> : value}
        </span>
        {trend ? (
          <span
            className={cn(
              'shrink-0 text-xs font-medium tabular-nums',
              trend.tone === 'danger'
                ? 'text-destructive'
                : trend.tone === 'success'
                  ? 'text-success'
                  : 'text-muted-foreground'
            )}
          >
            {trend.direction === 'up' ? '↑' : trend.direction === 'down' ? '↓' : '→'} {trend.label}
          </span>
        ) : null}
      </span>
      {hint ? <span className="truncate text-xs text-muted-foreground">{hint}</span> : null}
    </>
  );
  return onPress ? (
    <button
      type="button"
      onClick={onPress}
      className={cn(className, 'hover:bg-muted/50', selected && 'bg-muted')}
      aria-pressed={selected}
    >
      {content}
    </button>
  ) : (
    <div className={className}>{content}</div>
  );
}
