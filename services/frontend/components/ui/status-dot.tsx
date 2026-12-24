import { cn } from '@/lib/utils';
import { Badge as PanelBadge, type BadgeVariant } from '@/components/panelui/badge';

export type StatusDotTone = 'danger' | 'warning' | 'success' | 'accent' | 'neutral' | 'muted';
export type SeverityDotTone = 'critical' | 'high' | 'medium' | 'low' | 'unknown';

const toneClassName: Record<StatusDotTone | SeverityDotTone, string> = {
  critical: 'bg-severity-critical',
  high: 'bg-severity-high',
  medium: 'bg-severity-medium',
  low: 'bg-severity-low',
  unknown: 'bg-muted-foreground/40',
  danger: 'bg-danger',
  warning: 'bg-warning',
  success: 'bg-success',
  accent: 'bg-info',
  neutral: 'bg-muted-foreground',
  muted: 'bg-muted-foreground/30',
};

/** Small decorative status indicator. Always pair it with a text label. */
export function StatusDot({
  tone = 'neutral',
  className,
}: {
  tone?: StatusDotTone | SeverityDotTone;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn('size-2 shrink-0 rounded-full', toneClassName[tone], className)}
    />
  );
}

/** Dot + label, optionally followed by a muted detail line. */
export function StatusLabel({
  tone,
  label,
  detail,
  title,
  className,
}: {
  tone?: StatusDotTone;
  label: string;
  detail?: React.ReactNode;
  title?: string;
  className?: string;
}) {
  return (
    <div className={cn('space-y-0.5', className)} title={title}>
      <p className="flex items-center gap-2 text-sm font-medium text-foreground">
        <StatusDot tone={tone} />
        {label}
      </p>
      {detail ? <div className="pl-4 text-xs text-muted-foreground">{detail}</div> : null}
    </div>
  );
}

/** Compact inline tag: optional dot + small muted text. Replaces soft chips in dense rows. */
const STATUS_TAG_VARIANT: Record<StatusDotTone, BadgeVariant> = {
  danger: 'destructive',
  warning: 'warning',
  success: 'success',
  accent: 'info',
  neutral: 'secondary',
  muted: 'secondary',
};

/**
 * A state in a row of text, drawn by PanelUI's Badge: tinted in its tone with
 * a dot when it has one, a quiet secondary label when it does not.
 */
export function StatusTag({
  tone,
  children,
  className,
}: {
  tone?: StatusDotTone;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <PanelBadge
      size="sm"
      variant={tone ? STATUS_TAG_VARIANT[tone] : 'secondary'}
      dot={Boolean(tone) && tone !== 'muted' && tone !== 'neutral'}
      className={cn('shrink-0', className)}
    >
      {children}
    </PanelBadge>
  );
}

/** Maps legacy Chip colors to a status tone (`default` has no tone). */
export function toneFromChipColor(color?: string): StatusDotTone | undefined {
  switch (color) {
    case 'success':
    case 'warning':
    case 'danger':
    case 'accent':
      return color;
    default:
      return undefined;
  }
}
