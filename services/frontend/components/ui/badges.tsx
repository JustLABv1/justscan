'use client';

import { Chip } from '@/components/ui';
import { ShareBar } from '@/components/ui/share-bars';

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

/** Severity has its own scale, so a "High" never looks like a generic warning. */
const SEVERITY_BADGE_STYLES = {
  critical: 'border-severity-critical/30 bg-severity-critical/12 text-foreground',
  high: 'border-severity-high/30 bg-severity-high/12 text-foreground',
  medium: 'border-severity-medium/30 bg-severity-medium/12 text-foreground',
  low: 'border-severity-low/30 bg-severity-low/12 text-foreground',
  unknown: 'border-border bg-muted text-muted-foreground',
} as const;

type SeverityLevel = keyof typeof SEVERITY_BADGE_STYLES;

function severityLevel(severity?: string | null): SeverityLevel {
  const level = (severity ?? '').trim().toLowerCase();
  return level in SEVERITY_BADGE_STYLES ? (level as SeverityLevel) : 'unknown';
}

export function SeverityBadge({ severity }: { severity: string }) {
  const level = severityLevel(severity);

  return (
    <Chip className={cn('gap-1.5 border', SEVERITY_BADGE_STYLES[level])} size="sm" variant="soft">
      <span aria-hidden className={cn('size-1.5 rounded-full', SEVERITY_BAR_COLORS[level])} />
      {SEVERITY_BAR_LABELS[level]}
    </Chip>
  );
}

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
  const description = `${count.toLocaleString()} ${SEVERITY_LEVEL_LABELS[level].toLowerCase()}`;

  return (
    <Chip
      aria-label={description}
      className={cn(
        'min-w-10 justify-center border tabular-nums',
        SEVERITY_BADGE_STYLES[count > 0 ? level : 'unknown']
      )}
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

const SEVERITY_CHART_COLORS = {
  critical: 'var(--severity-critical)',
  high: 'var(--severity-high)',
  medium: 'var(--severity-medium)',
  low: 'var(--severity-low)',
  unknown: 'var(--muted-foreground)',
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
 * count lead, the bar shows the proportions, the total closes. The exact breakdown is in the title and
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
      <ShareBar
        className="w-20 min-w-12 shrink"
        parts={levels.map(([level, count]) => ({
          key: level,
          value: count,
          color: SEVERITY_CHART_COLORS[level],
        }))}
      />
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
  // In your own workspace everything is yours; only exceptions deserve a label.
  if (workScope.kind !== 'org' && resolvedType === 'user') return null;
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
