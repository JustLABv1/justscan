import type { Scan } from '@/lib/api';

type SeverityTotals = Pick<Scan, 'critical_count' | 'high_count' | 'medium_count' | 'low_count'> & {
  unknown_count?: number;
};

export function findings(scan: SeverityTotals) {
  return (
    scan.critical_count +
    scan.high_count +
    scan.medium_count +
    scan.low_count +
    (scan.unknown_count ?? 0)
  );
}
