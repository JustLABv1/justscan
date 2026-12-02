'use client';

import { Chip } from '@/components/ui';

import { useWorkScope } from '@/hooks/use-work-scope';
import type { OwnerType } from '@/lib/api';
import { humanize } from '@/lib/labels';
import { cn } from '@/lib/utils';

type BadgeTone = 'default' | 'accent' | 'info' | 'success' | 'warning' | 'danger';

type BadgeConfig = {
  tone: BadgeTone;
  label?: string;
  animated?: boolean;
};

function SemanticBadge({
  label,
  tone,
  className,
  animated = false,
  title,
}: {
  label: string;
  tone: BadgeTone;
  className?: string;
  animated?: boolean;
  title?: string;
}) {
  return (
    <Chip
      className={cn('gap-1.5 text-xs font-medium', className)}
      color={tone}
      size="sm"
      title={title}
      variant="soft"
    >
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
        <span
          aria-hidden
          className={cn('size-1.5 rounded-full bg-current', animated ? 'animate-pulse' : undefined)}
        />
        {label}
      </span>
    </Chip>
  );
}

const STATUS_ALIASES: Record<string, string> = {
  warming_artifactory_cache: 'warming_cache',
  indexing: 'indexing_artifact',
  waiting_for_initial_xray: 'indexing_artifact',
  queued: 'queued_in_xray',
};

const STATUS_CONFIG: Record<string, BadgeConfig> = {
  healthy: { tone: 'success' },
  degraded: { tone: 'warning' },
  stale: { tone: 'warning' },
  completed: { tone: 'success' },
  completed_partial: { tone: 'warning', label: 'Completed partially' },
  failed: { tone: 'danger' },
  running: { tone: 'info', animated: true },
  pending: { tone: 'default', label: 'Queued in JustScan', animated: true },
  cancelled: { tone: 'warning' },
  preparing_image: { tone: 'info', label: 'Preparing image', animated: true },
  scanning_image: { tone: 'info', label: 'Scanning image', animated: true },
  processing_results: { tone: 'info', label: 'Processing results', animated: true },
  finalizing_report: { tone: 'info', label: 'Finalizing report', animated: true },
  importing_results: { tone: 'info', label: 'Importing results', animated: true },
  warming_cache: { tone: 'info', label: 'Warming cache', animated: true },
  indexing_artifact: { tone: 'warning', label: 'Waiting for Xray status', animated: true },
  queued_in_justscan: { tone: 'default', label: 'Queued in JustScan', animated: true },
  queued_in_xray: { tone: 'info', label: 'Requesting Xray scan', animated: true },
  blocked_by_xray_policy: { tone: 'warning', label: 'Blocked by Xray policy' },
  waiting_for_xray: { tone: 'warning', label: 'Waiting for Xray', animated: true },
};

export function normalizeStatus(status?: string) {
  if (!status) {
    return '';
  }

  return STATUS_ALIASES[status] ?? status;
}

export function resolveDisplayStatus(
  status: string,
  externalStatus?: string,
  currentStep?: string
) {
  if (status === 'pending' && currentStep === 'queued') {
    return 'queued_in_justscan';
  }
  if (status === 'running' && currentStep && currentStep !== 'queued') {
    return currentStep;
  }

  const normalizedStatus = normalizeStatus(status);
  const normalizedExternalStatus = normalizeStatus(externalStatus);

  if (
    (normalizedStatus === 'pending' || normalizedStatus === 'running') &&
    normalizedExternalStatus &&
    normalizedExternalStatus !== normalizedStatus &&
    !['DONE', 'PENDING', 'IN_PROGRESS', 'SCANNING', 'INDEXING', 'FAILED', 'ERROR'].includes(
      normalizedExternalStatus
    )
  ) {
    return normalizedExternalStatus;
  }

  if (normalizedStatus === 'failed' && normalizedExternalStatus === 'blocked_by_xray_policy') {
    return normalizedExternalStatus;
  }

  if (normalizedStatus === 'completed' && normalizedExternalStatus === 'completed_partial') {
    return normalizedExternalStatus;
  }

  return normalizedStatus;
}

export function formatStatusLabel(status: string) {
  const normalizedStatus = normalizeStatus(status);
  const labels: Record<string, string> = {
    blocked_by_xray_policy: 'Blocked by Xray policy',
    completed_partial: 'Completed partially',
    waiting_for_xray: 'Waiting for Xray',
    warming_cache: 'Warming cache',
    indexing_artifact: 'Waiting for Xray status',
    queued_in_justscan: 'Queued in JustScan',
    queued_in_xray: 'Requesting Xray scan',
  };

  return labels[normalizedStatus] ?? humanize(normalizedStatus);
}

export function StatusBadge({
  status,
  externalStatus,
  currentStep,
}: {
  status: string;
  externalStatus?: string;
  currentStep?: string;
}) {
  const effectiveStatus = resolveDisplayStatus(status, externalStatus, currentStep);
  const config = STATUS_CONFIG[effectiveStatus] ?? STATUS_CONFIG.pending;

  return (
    <SemanticBadge
      animated={config.animated}
      label={config.label ?? formatStatusLabel(effectiveStatus)}
      title={formatStatusLabel(effectiveStatus)}
      tone={config.tone}
    />
  );
}

const SEVERITY_CONFIG: Record<string, { label: string; tone: BadgeTone }> = {
  CRITICAL: { label: 'Critical', tone: 'danger' },
  HIGH: { label: 'High', tone: 'warning' },
  MEDIUM: { label: 'Medium', tone: 'accent' },
  LOW: { label: 'Low', tone: 'default' },
  UNKNOWN: { label: 'Unknown', tone: 'default' },
};

export function SeverityBadge({ severity }: { severity: string }) {
  const config = SEVERITY_CONFIG[severity] ?? SEVERITY_CONFIG.UNKNOWN;

  return (
    <Chip color={config.tone} size="sm" variant="soft">
      {config.label}
    </Chip>
  );
}

const SEVERITY_COUNT_TONES: Record<'critical' | 'high' | 'medium' | 'low', BadgeTone> = {
  critical: 'danger',
  high: 'warning',
  medium: 'accent',
  low: 'default',
};

const SEVERITY_LEVEL_LABELS = {
  critical: 'Critical',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
} as const;

export function SevCount({
  count,
  level,
  labeled = false,
}: {
  count: number;
  level: 'critical' | 'high' | 'medium' | 'low';
  /** Show "3 High" instead of a bare number. Use where no column header names the severity. */
  labeled?: boolean;
}) {
  const tone = count > 0 ? SEVERITY_COUNT_TONES[level] : 'default';
  const description = `${count.toLocaleString()} ${SEVERITY_LEVEL_LABELS[level].toLowerCase()}`;

  return (
    <Chip
      aria-label={description}
      className="min-w-10 justify-center tabular-nums"
      color={tone}
      size="sm"
      title={description}
      variant="soft"
    >
      {labeled ? `${count.toLocaleString()} ${SEVERITY_LEVEL_LABELS[level]}` : count}
    </Chip>
  );
}

const SEVERITY_BAR_COLORS = {
  critical: 'bg-severity-critical',
  high: 'bg-severity-high',
  medium: 'bg-severity-medium',
  low: 'bg-severity-low',
  unknown: 'bg-muted-foreground/40',
} as const;

const SEVERITY_TEXT_COLORS = {
  critical: 'text-severity-critical',
  high: 'text-severity-high',
  medium: 'text-severity-medium',
  low: 'text-muted-foreground',
  unknown: 'text-muted-foreground',
} as const;

const SEVERITY_BAR_LABELS = { ...SEVERITY_LEVEL_LABELS, unknown: 'Unknown' } as const;

/**
 * Severity mix for one scan or image as a stacked bar: the worst level and its
 * count lead, the bar shows the proportions, the total closes. Each segment
 * grows with its count but keeps a minimum width, so a single critical stays
 * visible next to hundreds of lows. The exact breakdown is in the title and
 * the accessible label.
 */
export function SeverityCounts({
  critical,
  high,
  medium,
  low,
  unknown = 0,
  emptyLabel = 'No findings',
}: {
  critical: number;
  high: number;
  medium: number;
  low: number;
  /** Findings without a severity rating; counted in the total, drawn last. */
  unknown?: number;
  emptyLabel?: string;
}) {
  const levels = (
    [
      ['critical', critical],
      ['high', high],
      ['medium', medium],
      ['low', low],
      ['unknown', unknown],
    ] as const
  ).filter(([, count]) => count > 0);
  if (levels.length === 0) {
    return <span className="text-xs text-muted-foreground">{emptyLabel}</span>;
  }
  const [worstLevel, worstCount] = levels[0];
  const total = levels.reduce((sum, [, count]) => sum + count, 0);
  const breakdown = levels
    .map(
      ([level, count]) => `${count.toLocaleString()} ${SEVERITY_BAR_LABELS[level].toLowerCase()}`
    )
    .join(' · ');

  return (
    <div
      role="img"
      aria-label={`Findings: ${breakdown}`}
      title={breakdown}
      className="flex min-w-0 items-center gap-2 text-xs"
    >
      <span className={cn('shrink-0 font-semibold tabular-nums', SEVERITY_TEXT_COLORS[worstLevel])}>
        {worstCount.toLocaleString()} {SEVERITY_BAR_LABELS[worstLevel]}
      </span>
      <span
        aria-hidden
        className="flex h-1.5 w-20 min-w-12 shrink overflow-hidden rounded-full bg-muted"
      >
        {levels.map(([level, count]) => (
          <span
            key={level}
            className={cn(
              'h-full min-w-1 border-r border-card last:border-r-0',
              SEVERITY_BAR_COLORS[level]
            )}
            style={{ flexGrow: count, flexBasis: 0 }}
          />
        ))}
      </span>
      <span className="shrink-0 tabular-nums text-muted-foreground">
        {total.toLocaleString()} total
      </span>
    </div>
  );
}

export function SourceBadge({ source }: { source?: string }) {
  const normalized = (source ?? '').trim().toLowerCase();
  const isOSV = normalized === 'osv.dev';
  const isXray = normalized === 'jfrog xray' || normalized === 'xray';
  const label = isOSV ? 'OSV.dev' : isXray ? 'Xray' : source?.trim() || 'Trivy';
  const tone: BadgeTone = isOSV ? 'accent' : isXray ? 'warning' : 'default';
  const title =
    source ||
    (isOSV ? 'OSV supplemental finding' : isXray ? 'JFrog Xray finding' : 'Scanner finding');

  return (
    <Chip color={tone} size="sm" title={title} variant="soft">
      {label}
    </Chip>
  );
}

export function SuppressionSourceBadge({ source }: { source?: string }) {
  const normalized = (source ?? 'local').trim().toLowerCase();
  const label = normalized === 'xray' ? 'Xray' : normalized === 'mixed' ? 'Mixed' : 'Local';
  const tone: BadgeTone =
    normalized === 'xray' ? 'warning' : normalized === 'mixed' ? 'default' : 'accent';

  return (
    <Chip color={tone} size="sm" title={`Suppression source: ${label}`} variant="soft">
      {label}
    </Chip>
  );
}

const OWNERSHIP_TONE: Record<'user' | 'org' | 'system', BadgeTone> = {
  user: 'default',
  org: 'accent',
  system: 'warning',
};

export function OwnershipBadge({
  ownerType,
  ownerOrgId,
  orgNamesById,
  className = '',
}: {
  ownerType?: OwnerType;
  ownerOrgId?: string | null;
  orgNamesById?: Record<string, string>;
  className?: string;
}) {
  const workScope = useWorkScope();
  const resolvedType = ownerType === 'org' || ownerType === 'system' ? ownerType : 'user';
  const orgName = ownerOrgId ? orgNamesById?.[ownerOrgId] : undefined;
  const isSharedIntoCurrentOrg = workScope.kind === 'org' && resolvedType === 'user';
  const label = isSharedIntoCurrentOrg
    ? 'User-owned'
    : resolvedType === 'org'
      ? orgName
        ? `Org: ${orgName}`
        : 'Organization'
      : resolvedType === 'system'
        ? 'System'
        : 'Personal';

  return (
    <Chip className={className} color={OWNERSHIP_TONE[resolvedType]} size="sm" variant="soft">
      {label}
    </Chip>
  );
}
