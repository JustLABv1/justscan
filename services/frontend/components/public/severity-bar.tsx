import { ShareBar } from '@/components/ui/share-bars';
import { cn } from '@/lib/utils';

/**
 * Thin stacked bar showing the share of critical, high, medium, and low
 * findings. Decorative: always pair it with the counts in text.
 */
export function SeverityBar({
  critical,
  high,
  medium,
  low,
  className,
}: {
  critical: number;
  high: number;
  medium: number;
  low: number;
  className?: string;
}) {
  return (
    <ShareBar
      className={cn('w-24', className)}
      parts={[
        { key: 'critical', value: critical, color: 'var(--severity-critical)' },
        { key: 'high', value: high, color: 'var(--severity-high)' },
        { key: 'medium', value: medium, color: 'var(--severity-medium)' },
        { key: 'low', value: low, color: 'var(--severity-low)' },
      ]}
    />
  );
}
