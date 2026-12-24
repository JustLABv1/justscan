import type { Scan } from '@/lib/api';

export function findings(scan: Scan) {
  return (
    scan.critical_count +
    scan.high_count +
    scan.medium_count +
    scan.low_count +
    (scan.unknown_count ?? 0)
  );
}
