'use client';
import { FilterChips } from '@/components/ui/filter-chips';
import { ScanFacts } from '@/components/scans/scan-facts';
import { StatusTag } from '@/components/ui/status-dot';
import { useAIContextBridge } from '@/components/assistant/ai-context-bridge';
import { useConfirmDialog } from '@/components/confirm-dialog';
import { FindingReviewPanel } from '@/components/scans/finding-review-panel';
import { ScanFailureAlert } from '@/components/scans/scan-failure-alert';
import { IntelligencePolicyImpactBanner } from '@/components/scans/intelligence-policy-impact-banner';
import { SBOMWorkspace } from '@/components/scans/sbom-workspace';
import { ManageSuppressionAccessModal } from '@/components/suppressions/manage-suppression-access-modal';
import { useToast } from '@/components/toast';
import {
  OwnershipBadge,
  resolveDisplayStatus,
  SeverityBadge,
  StatusBadge,
  SuppressionSourceBadge,
} from '@/components/ui/badges';
import { FormAlert, StatusAlert } from '@/components/ui/form-alert';
import { FormField } from '@/components/ui/form-field';
import { fieldSelectTriggerClassName } from '@/components/ui/form-styles';
import { PageContainer, PageTitle } from '@/components/ui/page-header';
import { ScanSummary } from '@/components/scans/scan-summary';
import { RowActionsMenu } from '@/components/ui/row-actions-menu';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { ScanDetailSkeleton } from '@/components/ui/skeleton';
import { VulnerabilityDetailsModal } from '@/components/vulnerability-details-modal';
import {
  INTELLIGENCE_FILTER_OPTIONS,
  IntelligenceStatusChip,
  type IntelligenceFilter,
} from '@/components/vulnerability-intelligence-status';
import { useConditionalInterval } from '@/hooks/use-conditional-interval';
import { useWorkScope } from '@/hooks/use-work-scope';
import type {
  ComplianceResult,
  Org,
  PolicyRule,
  ResourceShare,
  Scan,
  ScanIntelligencePolicyImpactResponse,
  Suppression,
  Tag,
  Vulnerability,
  VulnerabilitySummary,
  VulnerabilityViewPreferenceResponse,
  VulnerabilityViewSettings,
} from '@/lib/api';
import {
  addTagToScan,
  assignScanToOrg,
  cancelScan,
  createComment,
  createShare,
  deleteComment,
  deleteShare,
  deleteSuppression,
  deleteSuppressionById,
  getScan,
  getScanCompliance,
  getScanIntelligencePolicyImpact,
  getScanSBOM,
  getScanSBOMComponent,
  getScanSBOMGraph,
  getScanVulnerabilityViewSettings,
  getTokenType,
  getUser,
  getVulnerabilityContextAnalysis,
  getVulnerabilityHistory,
  getVulnerabilitySummary,
  grantScanOrgAccess,
  listOrgs,
  listScanOrgGrants,
  listScans,
  listSuppressionShares,
  listTags,
  listVulnerabilities,
  reEvaluateCompliance,
  removeScanFromOrg,
  removeTagFromScan,
  reScan,
  refreshScanXrayPolicy,
  resetScanVulnerabilityViewPreference,
  revokeScanOrgAccess,
  saveScanVulnerabilityViewPreference,
  shareSuppression,
  transferSuppressionOwnership,
  unshareSuppression,
  upsertSuppression,
} from '@/lib/api';
import { describePolicyRule } from '@/components/org-detail/shared';
import { XrayBlockedAlert } from '@/components/scans/xray-blocked-alert';
import { deferEffect } from '@/lib/defer-effect';
import { canManageOrg, canMutateOrg } from '@/lib/org-permissions';
import { fullDate, timeAgo } from '@/lib/time';
import {
  humanize,
  labelFor,
  pluralize,
  shortDigest,
  VISIBILITY_LABELS,
  SCAN_PROVIDER_LABELS,
  SUPPRESSION_STATUS_LABELS,
} from '@/lib/labels';
import {
  Accordion,
  Alert,
  buttonVariants,
  Button,
  Card,
  Checkbox,
  Dropdown,
  Label,
  ListBox,
  Modal,
  DetailSheet,
  TablePager,
  ResourceList,
  Popover,
  SearchField,
  Select,
  Spinner,
  Table,
  Tabs,
  Tooltip,
  useOverlayState,
} from '@/components/ui';
import type { CalendarDate } from '@internationalized/date';
import { parseDate } from '@internationalized/date';
import {
  FilterIcon,
  Cancel01Icon,
  Comment01Icon,
  Copy01Icon,
  Delete01Icon,
  FileExportIcon,
  GitCompareIcon,
  MoreVerticalIcon,
  Refresh01Icon,
  Clock01Icon,
  Share01Icon,
  Shield01Icon,
} from 'hugeicons-react';
import { useParams, usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { ScanningAnimation, ScanStepTimeline } from '../../../../components/scans/scan-runtime';
import { isAbortError } from '@/lib/utils';
import { findings } from '@/components/scans/scan-findings';

const selectTriggerCls = fieldSelectTriggerClassName;

type ScanTab = 'vulns' | 'sbom' | 'details' | 'compliance';
type ActiveVulnerabilitySeverityFilter = VulnerabilityViewSettings['severity'] | 'CRITICAL,HIGH';
type ActiveVulnerabilityViewSettings = Omit<VulnerabilityViewSettings, 'severity'> & {
  severity: ActiveVulnerabilitySeverityFilter;
};

const DEFAULT_VULNERABILITY_VIEW_SETTINGS: VulnerabilityViewSettings = {
  sort_by: 'severity',
  sort_dir: 'asc',
  severity: '',
  min_cvss: 0,
  has_fix: false,
  xray_policy_first: false,
  policy_failed_only: false,
};

const ACTIVE_SCAN_STATUSES = new Set([
  'pending',
  'running',
  'warming_cache',
  'indexing_artifact',
  'queued_in_xray',
  'waiting_for_xray',
]);

function isPersistableSeverityFilter(
  value: ActiveVulnerabilitySeverityFilter
): value is VulnerabilityViewSettings['severity'] {
  return (
    value === '' ||
    value === 'CRITICAL' ||
    value === 'HIGH' ||
    value === 'MEDIUM' ||
    value === 'LOW' ||
    value === 'UNKNOWN'
  );
}

function vulnerabilityViewSettingsEqual(
  a: VulnerabilityViewSettings,
  b: VulnerabilityViewSettings
) {
  return (
    a.sort_by === b.sort_by &&
    a.sort_dir === b.sort_dir &&
    a.severity === b.severity &&
    a.min_cvss === b.min_cvss &&
    a.has_fix === b.has_fix &&
    a.xray_policy_first === b.xray_policy_first &&
    a.policy_failed_only === b.policy_failed_only
  );
}

type XrayWatchPolicyMatch = {
  watchName: string;
  watchID: string;
  policy: string;
  rule: string;
  isBlocking: boolean;
  isBuildFailed: boolean;
  failPullRequest: boolean;
};

function isActiveXrayPolicyMatch(match: XrayWatchPolicyMatch): boolean {
  return match.isBlocking || match.isBuildFailed || match.failPullRequest;
}

function parseXrayWatchPolicyMatches(vulnerability: Vulnerability): XrayWatchPolicyMatch[] {
  const raw = vulnerability.xray_watch_policy_matches;
  if (!Array.isArray(raw)) {
    return [];
  }

  const results: XrayWatchPolicyMatch[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      continue;
    }

    const row = item as Record<string, unknown>;
    const watchName = typeof row.watch_name === 'string' ? row.watch_name.trim() : '';
    const watchID = typeof row.watch_id === 'string' ? row.watch_id.trim() : '';
    const policy = typeof row.policy === 'string' ? row.policy.trim() : '';
    const rule = typeof row.rule === 'string' ? row.rule.trim() : '';
    const isBlocking = row.is_blocking === true;
    const isBuildFailed = row.is_build_failed === true;
    const failPullRequest = row.fail_pull_request === true;

    results.push({ watchName, watchID, policy, rule, isBlocking, isBuildFailed, failPullRequest });
  }

  const deduped = new Map<string, XrayWatchPolicyMatch>();
  for (const match of results) {
    const key = [
      match.watchName.toLowerCase(),
      match.watchID.toLowerCase(),
      match.policy.toLowerCase(),
      match.rule.toLowerCase(),
      match.isBlocking ? '1' : '0',
      match.isBuildFailed ? '1' : '0',
      match.failPullRequest ? '1' : '0',
    ].join('|');
    if (!deduped.has(key)) {
      deduped.set(key, match);
    }
  }

  return Array.from(deduped.values());
}

function xrayWatchNames(vulnerability: Vulnerability): string[] {
  const names = [...(vulnerability.xray_watch_names ?? []), vulnerability.xray_watch_name ?? '']
    .map((name) => name.trim())
    .filter(Boolean);

  return Array.from(new Set(names));
}

function vulnerabilityHasXrayPolicy(vulnerability: Vulnerability): boolean {
  const policyMatches = parseXrayWatchPolicyMatches(vulnerability);
  return (
    policyMatches.length > 0 ||
    xrayWatchNames(vulnerability).length > 0 ||
    policyMatches.some(isActiveXrayPolicyMatch) ||
    vulnerability.xray_is_blocking === true
  );
}

function prioritizeXrayPolicyVulnerabilities(vulnerabilities: Vulnerability[]): Vulnerability[] {
  return vulnerabilities
    .map((vulnerability, index) => ({ vulnerability, index }))
    .sort((left, right) => {
      const leftPriority = vulnerabilityHasXrayPolicy(left.vulnerability) ? 1 : 0;
      const rightPriority = vulnerabilityHasXrayPolicy(right.vulnerability) ? 1 : 0;
      if (leftPriority !== rightPriority) {
        return rightPriority - leftPriority;
      }
      return left.index - right.index;
    })
    .map((entry) => entry.vulnerability);
}

function summarizeVisibleVulnerabilities(vulnerabilities: Vulnerability[]): VulnerabilitySummary {
  const summary: VulnerabilitySummary = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    with_fix: 0,
    xray_policy: 0,
    intelligence_changed: 0,
    intelligence_needs_rescan: 0,
    intelligence_fix_available: 0,
  };

  for (const vulnerability of vulnerabilities) {
    switch ((vulnerability.severity ?? '').toUpperCase()) {
      case 'CRITICAL':
        summary.critical += 1;
        break;
      case 'HIGH':
        summary.high += 1;
        break;
      case 'MEDIUM':
        summary.medium += 1;
        break;
      case 'LOW':
        summary.low += 1;
        break;
      default:
        break;
    }
    if (
      (vulnerability.fixed_version ?? '').trim() !== '' ||
      vulnerability.current_posture?.state === 'fix_available'
    ) {
      summary.with_fix += 1;
    }
    if (vulnerabilityHasXrayPolicy(vulnerability)) {
      summary.xray_policy += 1;
    }
    const postureState = vulnerability.current_posture?.state;
    if (postureState && postureState !== 'unchanged') {
      summary.intelligence_changed += 1;
    }
    if (postureState === 'needs_rescan') {
      summary.intelligence_needs_rescan += 1;
    }
    if (postureState === 'fix_available') {
      summary.intelligence_fix_available += 1;
    }
  }

  return summary;
}

function parseRouteSeverityFilter(raw: string | null): ActiveVulnerabilitySeverityFilter | null {
  const normalized = (raw ?? '')
    .split(',')
    .map((part) => part.trim().toUpperCase())
    .filter(Boolean);

  if (normalized.length === 0) {
    return null;
  }

  const unique = Array.from(new Set(normalized));
  if (unique.length === 2 && unique[0] === 'CRITICAL' && unique[1] === 'HIGH') {
    return 'CRITICAL,HIGH';
  }
  if (unique.length === 2 && unique[0] === 'HIGH' && unique[1] === 'CRITICAL') {
    return 'CRITICAL,HIGH';
  }
  if (
    unique.length === 1 &&
    isPersistableSeverityFilter(unique[0] as ActiveVulnerabilitySeverityFilter)
  ) {
    return unique[0] as VulnerabilityViewSettings['severity'];
  }

  return null;
}

function routeHasFixFilter(raw: string | null) {
  return raw === 'true' ? true : raw === 'false' ? false : null;
}

function routeHideSuppressedFilter(raw: string | null) {
  return raw === 'false' ? true : raw === 'true' ? false : null;
}

function imageConfigObject(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function imageConfigString(value: unknown): string {
  if (typeof value !== 'string') {
    return '';
  }
  return value.trim();
}

function imageConfigStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.map((entry) => String(entry).trim()).filter(Boolean);
}

function imageConfigEntries(value: unknown): Array<[string, string]> {
  const record = imageConfigObject(value);
  if (!record) {
    return [];
  }
  return Object.entries(record).map(
    ([key, entry]) => [key, String(entry ?? '').trim()] as [string, string]
  );
}

function normalizeVulnId(value?: string | null) {
  return (value ?? '').trim().toUpperCase();
}

/** Opens the Xray watches and policies a finding violates. Red only when one of them blocks. */
function XrayPolicyButton({
  vulnerability,
  onOpen,
}: {
  vulnerability: Vulnerability;
  onOpen: (vulnerability: Vulnerability) => void;
}) {
  if (!vulnerabilityHasXrayPolicy(vulnerability)) return null;
  const matches = parseXrayWatchPolicyMatches(vulnerability);
  const blocking = vulnerability.xray_is_blocking || matches.some((match) => match.isBlocking);
  const count = matches.length || xrayWatchNames(vulnerability).length || 1;
  return (
    <Button
      onPress={() => onOpen(vulnerability)}
      size="xs"
      title={`${pluralize(count, 'Xray policy match', 'Xray policy matches')}${blocking ? ', blocks the download' : ', does not block'}`}
      variant={blocking ? 'danger-soft' : 'secondary'}
    >
      {blocking ? 'Xray blocking' : 'Xray policy'}
      {count > 1 ? ` · ${count}` : ''}
    </Button>
  );
}

function FirstSeenBadge({ firstSeenAt }: { firstSeenAt?: string | null }) {
  if (!firstSeenAt) {
    return <StatusTag tone="warning">New</StatusTag>;
  }
  return (
    <span className="whitespace-nowrap text-xs text-muted-foreground" title={fullDate(firstSeenAt)}>
      First seen {timeAgo(firstSeenAt)}
    </span>
  );
}

/**
 * One remediation line for a finding. The scanner's fixed version wins; when
 * the scanner reported none but newer vulnerability data lists a fix, say so
 * explicitly so the row never claims "no fix" next to a "Fix available" chip.
 */
function FindingRemediation({ vuln }: { vuln: Vulnerability }) {
  const laterFixes =
    vuln.current_posture?.state === 'fix_available'
      ? (vuln.current_posture.fixed_versions ?? []).filter(Boolean)
      : [];
  if (vuln.fixed_version) {
    return (
      <p className="mt-1.5 text-xs text-success-foreground" title={vuln.fixed_version}>
        Fixed in <span className="break-all font-mono">{vuln.fixed_version}</span>
      </p>
    );
  }
  if (laterFixes.length > 0) {
    return (
      <p className="mt-1.5 text-xs text-success-foreground" title={laterFixes.join(', ')}>
        Fix published after this scan:{' '}
        <span className="break-all font-mono">{laterFixes.join(', ')}</span>
      </p>
    );
  }
  return <p className="mt-1.5 text-xs text-muted-foreground">No fix available yet</p>;
}

const LIMIT = 25;

/** Tabs with something to show: a scan without results only has its details. */
function availableScanTabs(scan: Scan): ScanTab[] {
  const hasResults =
    scan.status === 'completed' ||
    findings(scan) > 0 ||
    scan.external_status === 'blocked_by_xray_policy';
  return hasResults ? ['vulns', 'sbom', 'compliance', 'details'] : ['details'];
}

const SCAN_TAB_LABELS: Record<ScanTab, string> = {
  vulns: 'Vulnerabilities',
  sbom: 'Packages',
  compliance: 'Compliance',
  details: 'Details',
};

function scanImageHref(imageName: string) {
  return `/scans/images/${imageName.split('/').map(encodeURIComponent).join('/')}`;
}

export default function ScanDetailPage() {
  return (
    <Suspense fallback={<ScanDetailSkeleton />}>
      <ScanDetailContent />
    </Suspense>
  );
}

function ScanDetailContent() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { setRouteContext, setOverlayContext } = useAIContextBridge();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const workScope = useWorkScope();
  const toast = useToast();
  const { confirm, dialog: confirmDialog } = useConfirmDialog();
  const currentUser = getUser() as { id?: string; role?: string } | null;
  const [scan, setScan] = useState<Scan | null>(null);
  const [vulns, setVulns] = useState<Vulnerability[]>([]);
  const [vulnTotal, setVulnTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [activeTab, setActiveTab] = useState<ScanTab>('vulns');
  const [sbomPackageFocus, setSbomPackageFocus] = useState<{
    packageName: string;
    version?: string;
    requestId: number;
  } | null>(null);
  const [severityFilter, setSeverityFilter] = useState<ActiveVulnerabilitySeverityFilter>('');
  const [pkgFilter, setPkgFilter] = useState('');
  const [pkgInput, setPkgInput] = useState('');
  const [cveFilter, setCveFilter] = useState('');
  const [cveInput, setCveInput] = useState('');
  const [minCvss, setMinCvss] = useState(0);
  const [hasFix, setHasFix] = useState(false);
  const [intelligenceFilter, setIntelligenceFilter] = useState<IntelligenceFilter>('all');
  const [hideSuppressed, setHideSuppressed] = useState(false);
  const [xrayPolicyFirst, setXrayPolicyFirst] = useState(false);
  const [policyFailedOnly, setPolicyFailedOnly] = useState(false);
  // True for a short while after a scan finishes on this page, while organization
  // policies are still being evaluated in the background.
  const [policySettling, setPolicySettling] = useState(false);
  const previousScanStatusRef = useRef<string | undefined>(undefined);
  const [sortBy, setSortBy] = useState<VulnerabilityViewSettings['sort_by']>('severity');
  const [sortDir, setSortDir] = useState<VulnerabilityViewSettings['sort_dir']>('asc');
  const [viewSettingsReady, setViewSettingsReady] = useState(false);
  const [viewPreference, setViewPreference] = useState<VulnerabilityViewPreferenceResponse | null>(
    null
  );
  const [viewPreferenceSaving, setViewPreferenceSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [vulnLoading, setVulnLoading] = useState(false);
  const [vulnError, setVulnError] = useState('');
  const [vulnSummary, setVulnSummary] = useState<VulnerabilitySummary | null>(null);
  const [filteredVulnSummaryOverride, setFilteredVulnSummaryOverride] =
    useState<VulnerabilitySummary | null>(null);

  const [error, setError] = useState('');
  const [allTags, setAllTags] = useState<Tag[]>([]);
  const [tagLoading, setTagLoading] = useState('');
  const [selectedTagToAdd, setSelectedTagToAdd] = useState('');
  const [reviewFirst, setReviewFirst] = useState(false);
  const [expandedVuln, setExpandedVuln] = useState<string | null>(null);
  const [commentText, setCommentText] = useState('');
  const [commentSaving, setCommentSaving] = useState(false);

  const [compliance, setCompliance] = useState<ComplianceResult[]>([]);
  const [policyImpact, setPolicyImpact] = useState<ScanIntelligencePolicyImpactResponse | null>(
    null
  );
  const [allOrgs, setAllOrgs] = useState<Org[]>([]);
  const [complianceLoading, setComplianceLoading] = useState(false);
  const [complianceError, setComplianceError] = useState('');
  const [selectedOrgToAssign, setSelectedOrgToAssign] = useState('');
  const [complianceVulnById, setComplianceVulnById] = useState<Record<string, Vulnerability[]>>({});

  const [complianceVulnLoaded, setComplianceVulnLoaded] = useState(false);
  const [complianceVulnError, setComplianceVulnError] = useState('');
  const [reScanning, setReScanning] = useState(false);
  const [xrayPolicyRefreshing, setXrayPolicyRefreshing] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [comparingPrev, setComparingPrev] = useState(false);
  const [shareLoading, setShareLoading] = useState(false);
  const [shareVisibility, setShareVisibility] = useState<'public' | 'authenticated'>('public');
  const [shareCopied, setShareCopied] = useState(false);
  const loadVersionRef = useRef(0);
  const loadScanInFlightRef = useRef<{
    controller: AbortController;
    id: string;
    promise: Promise<Scan>;
    version: number;
  } | null>(null);
  const defaultTabInitializedRef = useRef(false);
  const vulnerabilityViewInitializedRef = useRef(false);
  const vulnerabilityViewScopeKeyRef = useRef('');
  const appliedRouteVulnerabilityFocusKeyRef = useRef('');

  const [suppressStatus, setSuppressStatus] = useState<Suppression['status']>('accepted');
  const [suppressScope, setSuppressScope] = useState<'personal' | 'workspace' | 'global'>(
    workScope.kind === 'org' ? 'workspace' : 'personal'
  );
  const [suppressJustification, setSuppressJustification] = useState('');
  const [suppressExpiry, setSuppressExpiry] = useState<CalendarDate | null>(null);
  const [suppressSaving, setSuppressSaving] = useState(false);
  const [suppressError, setSuppressError] = useState('');
  const [scanOrgGrants, setScanOrgGrants] = useState<ResourceShare[]>([]);
  const [scanOrgGrantsLoading, setScanOrgGrantsLoading] = useState(false);
  const [scanOrgGrantsError, setScanOrgGrantsError] = useState('');
  const [scanOrgGrantOrgId, setScanOrgGrantOrgId] = useState('');
  const [scanOrgGrantSaving, setScanOrgGrantSaving] = useState(false);
  const [suppressionAccessTarget, setSuppressionAccessTarget] = useState<Suppression | null>(null);
  const [suppressionAccessShares, setSuppressionAccessShares] = useState<ResourceShare[]>([]);
  const [suppressionAccessLoading, setSuppressionAccessLoading] = useState(false);
  const [suppressionAccessError, setSuppressionAccessError] = useState('');
  const [suppressionAccessOrgId, setSuppressionAccessOrgId] = useState('');
  const [suppressionTransferOrgId, setSuppressionTransferOrgId] = useState('');
  const [suppressionAccessSaving, setSuppressionAccessSaving] = useState(false);
  const vulnerabilityDetailsModal = useOverlayState();
  const xrayPolicyDetailsModal = useOverlayState();
  const shareModal = useOverlayState();
  const scanAccessModal = useOverlayState();
  const suppressionAccessModal = useOverlayState();
  const [selectedVulnerability, setSelectedVulnerability] = useState<Vulnerability | null>(null);
  const [selectedXrayVulnerability, setSelectedXrayVulnerability] = useState<Vulnerability | null>(
    null
  );

  const pkgDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cveDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const vulnerabilityRequestRef = useRef<{
    version: number;
    controller: AbortController;
  } | null>(null);
  const vulnerabilityRequestVersionRef = useRef(0);
  const vulnerabilitySummaryRequestRef = useRef<{
    version: number;
    controller: AbortController;
  } | null>(null);
  const vulnerabilitySummaryRequestVersionRef = useRef(0);
  const complianceRequestRef = useRef<{
    id: string;
    version: number;
    controller: AbortController;
  } | null>(null);
  const complianceRequestVersionRef = useRef(0);
  const currentScanIdRef = useRef(id);
  const scanStatus = scan?.status;
  const activeWorkScopeOrgId = workScope.kind === 'org' ? workScope.orgId : '';
  const vulnerabilityViewScopeKey =
    workScope.kind === 'org' ? `org:${workScope.orgId}` : 'personal';
  const currentVulnerabilityViewSettings: ActiveVulnerabilityViewSettings = {
    sort_by: sortBy,
    sort_dir: sortDir,
    severity: severityFilter,
    min_cvss: minCvss,
    has_fix: hasFix,
    xray_policy_first: xrayPolicyFirst,
    policy_failed_only: policyFailedOnly,
  };
  const effectiveVulnerabilityViewSettings =
    viewPreference?.settings ?? DEFAULT_VULNERABILITY_VIEW_SETTINGS;
  const persistableCurrentVulnerabilityViewSettings: VulnerabilityViewSettings = {
    ...currentVulnerabilityViewSettings,
    severity: isPersistableSeverityFilter(severityFilter) ? severityFilter : '',
  };
  const vulnerabilityViewHasChanges =
    viewSettingsReady &&
    !vulnerabilityViewSettingsEqual(
      persistableCurrentVulnerabilityViewSettings,
      effectiveVulnerabilityViewSettings
    );
  const routeSeverityFilter = parseRouteSeverityFilter(searchParams.get('severity'));
  const routeHasFix = routeHasFixFilter(searchParams.get('has_fix'));
  const routeHideSuppressed = routeHideSuppressedFilter(searchParams.get('suppressed'));
  const routeSortBy = searchParams.get('sort_by');
  const routeSortDir = searchParams.get('sort_dir');
  const hasRouteVulnerabilityFocus =
    routeSeverityFilter !== null ||
    routeHasFix !== null ||
    routeHideSuppressed !== null ||
    Boolean(routeSortBy) ||
    Boolean(routeSortDir);
  const hasTransientVulnerabilityFilters =
    pkgInput.trim().length > 0 ||
    pkgFilter.trim().length > 0 ||
    cveInput.trim().length > 0 ||
    cveFilter.trim().length > 0 ||
    hideSuppressed ||
    intelligenceFilter !== 'all' ||
    !isPersistableSeverityFilter(severityFilter) ||
    hasRouteVulnerabilityFocus;
  const advancedVulnerabilityFilterCount = [
    cveInput.trim().length > 0 || cveFilter.trim().length > 0,
    minCvss > 0,
    hideSuppressed,
    xrayPolicyFirst,
    policyFailedOnly,
    intelligenceFilter !== 'all',
  ].filter(Boolean).length;
  const hasActiveVulnerabilityFilters =
    Boolean(severityFilter) ||
    pkgInput.trim().length > 0 ||
    pkgFilter.trim().length > 0 ||
    hasFix ||
    advancedVulnerabilityFilterCount > 0;

  useEffect(() => {
    currentScanIdRef.current = id;
  }, [id]);

  useEffect(() => {
    setRouteContext({
      scopeType: 'scan',
      scopeRef: id,
      title: scan ? `${scan.image_name}:${scan.image_tag}` : 'Scan scope',
      description: 'Current scan details',
    });
  }, [id, scan, setRouteContext]);

  useEffect(() => {
    if (!vulnerabilityDetailsModal.isOpen || !selectedVulnerability) {
      setOverlayContext(null);
      return;
    }

    setOverlayContext({
      scopeType: 'vulnerability',
      scopeRef: `${id}:${selectedVulnerability.id}`,
      title: selectedVulnerability.vuln_id || 'Vulnerability scope',
      description: 'Focused vulnerability details',
    });
  }, [id, selectedVulnerability, setOverlayContext, vulnerabilityDetailsModal.isOpen]);

  useEffect(() => () => setOverlayContext(null), [setOverlayContext]);

  const loadScan = useCallback(async () => {
    const currentRequest = loadScanInFlightRef.current;
    if (currentRequest?.id === id && !currentRequest.controller.signal.aborted) {
      return currentRequest.promise;
    }

    currentRequest?.controller.abort();
    const loadVersion = ++loadVersionRef.current;
    const controller = new AbortController();
    const request = getScan(id, { signal: controller.signal })
      .then((nextScan) => {
        if (loadVersion === loadVersionRef.current && !controller.signal.aborted) {
          setScan(nextScan);
        }
        return nextScan;
      })
      .finally(() => {
        if (loadScanInFlightRef.current?.version === loadVersion) {
          loadScanInFlightRef.current = null;
        }
      });

    loadScanInFlightRef.current = { controller, id, promise: request, version: loadVersion };
    return request;
  }, [id]);

  const loadComplianceForScan = useCallback((scanId: string) => {
    if (currentScanIdRef.current !== scanId) {
      return Promise.resolve([] as ComplianceResult[]);
    }

    complianceRequestRef.current?.controller.abort();
    const requestVersion = ++complianceRequestVersionRef.current;
    const controller = new AbortController();
    const request = { id: scanId, version: requestVersion, controller };
    complianceRequestRef.current = request;

    return getScanCompliance(scanId, { signal: controller.signal })
      .then((results) => {
        if (
          currentScanIdRef.current === scanId &&
          complianceRequestRef.current?.id === scanId &&
          complianceRequestRef.current.version === requestVersion
        ) {
          setCompliance(results);
          setComplianceError('');
        }
        return results;
      })
      .catch((reason: unknown) => {
        if (
          currentScanIdRef.current === scanId &&
          complianceRequestRef.current?.id === scanId &&
          complianceRequestRef.current.version === requestVersion &&
          !isAbortError(reason)
        ) {
          setComplianceError(
            reason instanceof Error ? reason.message : 'Failed to load compliance'
          );
        }
        throw reason;
      })
      .finally(() => {
        if (
          complianceRequestRef.current?.id === scanId &&
          complianceRequestRef.current.version === requestVersion
        ) {
          complianceRequestRef.current = null;
        }
      });
  }, []);

  const applyVulnerabilityViewPreference = useCallback(
    (preference: VulnerabilityViewPreferenceResponse) => {
      const normalizedSettings: VulnerabilityViewSettings = {
        ...DEFAULT_VULNERABILITY_VIEW_SETTINGS,
        ...preference.settings,
        policy_failed_only: Boolean(preference.settings.policy_failed_only),
      };
      setViewPreference({ ...preference, settings: normalizedSettings });
      setSeverityFilter(normalizedSettings.severity);
      setMinCvss(normalizedSettings.min_cvss);
      setHasFix(normalizedSettings.has_fix);
      setXrayPolicyFirst(normalizedSettings.xray_policy_first);
      setPolicyFailedOnly(normalizedSettings.policy_failed_only);
      setSortBy(normalizedSettings.sort_by);
      setSortDir(normalizedSettings.sort_dir);
      setPage(1);
    },
    []
  );

  useEffect(() => {
    return deferEffect(() => {
      setLoading(true);
      setError('');
      setScan(null);
      setCompliance([]);
      defaultTabInitializedRef.current = false;
      vulnerabilityViewInitializedRef.current = false;
      setActiveTab('vulns');
      setViewSettingsReady(false);
      setViewPreference(null);
      setSeverityFilter('');
      setMinCvss(0);
      setHasFix(false);
      setIntelligenceFilter('all');
      setHideSuppressed(false);
      setXrayPolicyFirst(false);
      setPolicyFailedOnly(false);
      setSortBy('severity');
      setSortDir('asc');
      setPage(1);
      setFilteredVulnSummaryOverride(null);
      setComplianceVulnById({});
      setComplianceVulnLoaded(false);

      setComplianceLoading(false);
      setComplianceError('');
      setPolicyImpact(null);
      appliedRouteVulnerabilityFocusKeyRef.current = '';
    });
  }, [id]);

  // Initial load
  useEffect(() => {
    let cancelled = false;
    loadScan()
      .catch((e: unknown) => {
        if (!cancelled && !isAbortError(e)) {
          setError(e instanceof Error ? e.message : 'Failed to load scan');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    listTags()
      .then((tags) => {
        if (!cancelled) setAllTags(tags);
      })
      .catch(() => {});
    loadComplianceForScan(id).catch(() => {});
    listOrgs()
      .then((orgs) => {
        if (!cancelled) setAllOrgs(orgs);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      if (loadScanInFlightRef.current?.id === id) {
        loadScanInFlightRef.current.controller.abort();
        loadScanInFlightRef.current = null;
      }
      if (complianceRequestRef.current?.id === id) {
        complianceRequestVersionRef.current += 1;
        complianceRequestRef.current.controller.abort();
        complianceRequestRef.current = null;
      }
    };
  }, [id, loadComplianceForScan, loadScan]);

  useEffect(() => {
    let cancelled = false;
    if (scanStatus !== 'completed') {
      return;
    }

    getScanIntelligencePolicyImpact(id)
      .then((response) => {
        if (!cancelled) setPolicyImpact(response);
      })
      .catch(() => {
        if (!cancelled) setPolicyImpact(null);
      });

    return () => {
      cancelled = true;
    };
  }, [id, scanStatus]);

  const refreshActiveScan = useCallback(() => {
    void loadScan()
      .then((nextScan) => {
        if (nextScan.status === 'completed' || nextScan.status === 'failed') {
          void loadComplianceForScan(id).catch(() => {});
        }
      })
      .catch(() => {});
  }, [id, loadComplianceForScan, loadScan]);

  useConditionalInterval(
    refreshActiveScan,
    scanStatus === 'pending' || scanStatus === 'running',
    3000
  );

  // Policy evaluation, auto-tagging and the like run after a scan is marked
  // completed, so a page that watched the scan finish would otherwise keep what
  // it loaded in that instant. Keep refreshing for a short while afterwards.
  useEffect(() => {
    const previous = previousScanStatusRef.current;
    previousScanStatusRef.current = scanStatus;
    if (scanStatus !== 'completed' || (previous !== 'pending' && previous !== 'running')) {
      return;
    }

    let ticks = 0;
    let interval: ReturnType<typeof setInterval> | undefined;
    const finish = () => {
      if (interval) clearInterval(interval);
      interval = undefined;
      setPolicySettling(false);
    };
    const cancelDeferred = deferEffect(() => {
      setPolicySettling(true);
      interval = setInterval(() => {
        ticks += 1;
        void loadScan().catch(() => {});
        void loadComplianceForScan(id)
          .then((results) => {
            if ((results.length > 0 && ticks >= 2) || ticks >= 10) finish();
          })
          .catch(() => {
            if (ticks >= 10) finish();
          });
      }, 2500);
    });
    return () => {
      cancelDeferred();
      if (interval) clearInterval(interval);
    };
  }, [id, loadComplianceForScan, loadScan, scanStatus]);

  useEffect(() => {
    if (pkgDebounceRef.current) clearTimeout(pkgDebounceRef.current);
    pkgDebounceRef.current = setTimeout(() => {
      setPkgFilter(pkgInput);
      setPage(1);
    }, 400);
    return () => {
      if (pkgDebounceRef.current) clearTimeout(pkgDebounceRef.current);
    };
  }, [pkgInput]);

  useEffect(() => {
    if (cveDebounceRef.current) clearTimeout(cveDebounceRef.current);
    cveDebounceRef.current = setTimeout(() => {
      setCveFilter(cveInput.trim().toUpperCase());
      setPage(1);
    }, 400);
    return () => {
      if (cveDebounceRef.current) clearTimeout(cveDebounceRef.current);
    };
  }, [cveInput]);

  useEffect(() => {
    return deferEffect(() => {
      if (!scan || defaultTabInitializedRef.current) return;
      if (scan.status === 'pending' || scan.status === 'running') return;

      const tabs = availableScanTabs(scan);
      const tabParam = searchParams.get('tab');
      // The timeline used to be its own tab; old links open the details.
      const requestedTab = tabParam === 'timeline' ? 'details' : tabParam;
      // The first tab is what people came for: the findings, or why there are none.
      const nextTab = tabs.find((tab) => tab === requestedTab) ?? tabs[0];
      setActiveTab(nextTab);
      defaultTabInitializedRef.current = true;
    });
  }, [scan, searchParams]);

  useEffect(() => {
    let cancelled = false;
    const cancelDeferred = deferEffect(() => {
      if (vulnerabilityViewScopeKeyRef.current !== vulnerabilityViewScopeKey) {
        vulnerabilityViewScopeKeyRef.current = vulnerabilityViewScopeKey;
        vulnerabilityViewInitializedRef.current = false;
      }
      if (!scan) return;
      if (scan.status === 'pending' || scan.status === 'running') {
        setViewSettingsReady(true);
        return;
      }
      if (vulnerabilityViewInitializedRef.current) return;

      setViewSettingsReady(false);
      getScanVulnerabilityViewSettings(id)
        .then((preference) => {
          if (cancelled) return;
          applyVulnerabilityViewPreference(preference);
          vulnerabilityViewInitializedRef.current = true;
        })
        .catch(() => {
          if (cancelled) return;
          setViewPreference({
            settings: DEFAULT_VULNERABILITY_VIEW_SETTINGS,
            source: 'system',
            scope_type: 'personal',
            scope_ref: '',
            has_user_override: false,
          });
          vulnerabilityViewInitializedRef.current = true;
        })
        .finally(() => {
          if (!cancelled) setViewSettingsReady(true);
        });
    });

    return () => {
      cancelled = true;
      cancelDeferred();
    };
  }, [applyVulnerabilityViewPreference, id, scan, vulnerabilityViewScopeKey]);

  useEffect(() => {
    if (!scan || scan.status === 'pending' || scan.status === 'running') return;
    if (!defaultTabInitializedRef.current) return;

    const requestedTab = searchParams.get('tab');
    const nextTab = activeTab === availableScanTabs(scan)[0] ? null : activeTab;
    if (requestedTab === nextTab || (!requestedTab && !nextTab)) return;

    const params = new URLSearchParams(searchParams.toString());
    if (nextTab) {
      params.set('tab', nextTab);
    } else {
      params.delete('tab');
    }

    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }, [activeTab, pathname, router, scan, searchParams]);

  useEffect(() => {
    return deferEffect(() => {
      if (!scan || scan.status === 'pending' || scan.status === 'running') return;
      if (!viewSettingsReady || !hasRouteVulnerabilityFocus) return;

      const focusKey = searchParams.toString();
      if (appliedRouteVulnerabilityFocusKeyRef.current === focusKey) return;
      appliedRouteVulnerabilityFocusKeyRef.current = focusKey;

      if (routeSeverityFilter !== null) {
        setSeverityFilter(routeSeverityFilter);
      }
      if (routeHasFix !== null) {
        setHasFix(routeHasFix);
      }
      if (routeHideSuppressed !== null) {
        setHideSuppressed(routeHideSuppressed);
      }
      if (
        routeSortBy === 'vuln_id' ||
        routeSortBy === 'pkg_name' ||
        routeSortBy === 'severity' ||
        routeSortBy === 'cvss_score' ||
        routeSortBy === 'installed_version' ||
        routeSortBy === 'fixed_version'
      ) {
        setSortBy(routeSortBy);
      }
      if (routeSortDir === 'asc' || routeSortDir === 'desc') {
        setSortDir(routeSortDir);
      }
      setPage(1);
    });
  }, [
    hasRouteVulnerabilityFocus,
    routeHasFix,
    routeHideSuppressed,
    routeSeverityFilter,
    routeSortBy,
    routeSortDir,
    scan,
    searchParams,
    viewSettingsReady,
  ]);

  useEffect(() => {
    return deferEffect(() => {
      if (!vulnerabilityDetailsModal.isOpen) {
        setSelectedVulnerability(null);
        setExpandedVuln(null);
      }
    });
  }, [vulnerabilityDetailsModal.isOpen]);

  // Reset suppress form when expanded vuln changes
  useEffect(() => {
    return deferEffect(() => {
      const v = vulns.find((v) => v.id === expandedVuln) ?? selectedVulnerability;
      setSuppressError('');
      if (v?.suppression) {
        setSuppressStatus(v.suppression.status);
        setSuppressScope(
          v.suppression.owner_type === 'system'
            ? 'global'
            : v.suppression.owner_type === 'org'
              ? 'workspace'
              : 'personal'
        );
        setSuppressJustification(v.suppression.justification);
        setSuppressExpiry(
          v.suppression.expires_at ? parseDate(v.suppression.expires_at.slice(0, 10)) : null
        );
      } else {
        setSuppressStatus('accepted');
        setSuppressScope(workScope.kind === 'org' ? 'workspace' : 'personal');
        setSuppressJustification('');
        setSuppressExpiry(null);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expandedVuln]);

  function loadVulns() {
    const previousRequest = vulnerabilityRequestRef.current;
    previousRequest?.controller.abort();
    const requestVersion = ++vulnerabilityRequestVersionRef.current;

    if (!scan || scan.status === 'pending' || scan.status === 'running' || !viewSettingsReady) {
      vulnerabilityRequestRef.current = null;
      setVulnLoading(false);
      return;
    }

    const controller = new AbortController();
    vulnerabilityRequestRef.current = { controller, version: requestVersion };
    setVulnLoading(true);
    setVulnError('');
    const severityParts = severityFilter
      .split(',')
      .map((part) => part.trim().toUpperCase())
      .filter(Boolean);
    const apiSeverityFilter = severityParts.length > 0 ? severityParts.join(',') : undefined;
    const baseArgs = [
      apiSeverityFilter,
      undefined,
      hasFix || undefined,
      minCvss || undefined,
      sortBy,
      sortDir,
      intelligenceFilter === 'all' ? undefined : intelligenceFilter,
    ] as const;

    const normalizedCveFilter = cveFilter.trim().toUpperCase();
    // While policies are still being evaluated there is nothing to filter by, and
    // filtering anyway would show an empty list for an image that has findings.
    const policyFailedFilterActive =
      policyFailedOnly && workScope.kind === 'org' && !policySettling;
    const policyFailedVulnIdSet = new Set<string>();
    if (policyFailedFilterActive) {
      for (const result of compliance) {
        if (result.org_id !== activeWorkScopeOrgId || result.status !== 'fail') continue;
        for (const violation of result.violations ?? []) {
          const rawVulnId = (violation.vuln_id ?? violation.rule?.cve_id ?? '').trim();
          if (!rawVulnId) continue;
          const normalizedVulnId = normalizeVulnId(rawVulnId);
          if (normalizedVulnId) {
            policyFailedVulnIdSet.add(normalizedVulnId);
          }
        }
      }
    }
    const search = pkgFilter.trim().toLowerCase();
    const shouldLoadAllPages =
      Boolean(search) ||
      xrayPolicyFirst ||
      normalizedCveFilter.length > 0 ||
      policyFailedFilterActive ||
      hideSuppressed ||
      severityParts.length > 1;

    if (!shouldLoadAllPages) {
      setFilteredVulnSummaryOverride(null);
    }

    const loadPromise = shouldLoadAllPages
      ? (async () => {
          const pageSize = 100;
          let nextPage = 1;
          let total = 0;
          const all: Vulnerability[] = [];

          for (;;) {
            const res = await listVulnerabilities(id, nextPage, pageSize, ...baseArgs, {
              search: pkgFilter,
              signal: controller.signal,
            });
            const rows = res.data ?? [];
            total = res.total ?? total;
            // A server from before unified search may ignore q.
            all.push(
              ...(search
                ? rows.filter((v) =>
                    [v.vuln_id, v.pkg_name, v.title, v.description].some((field) =>
                      field?.toLowerCase().includes(search)
                    )
                  )
                : rows)
            );

            if (rows.length === 0 || nextPage * pageSize >= total) {
              break;
            }
            nextPage += 1;
          }

          const prioritized = xrayPolicyFirst ? prioritizeXrayPolicyVulnerabilities(all) : all;
          const filteredByCve = normalizedCveFilter
            ? prioritized.filter((vulnerability) =>
                normalizeVulnId(vulnerability.vuln_id).includes(normalizedCveFilter)
              )
            : prioritized;
          const filteredByPolicy = policyFailedFilterActive
            ? filteredByCve.filter((vulnerability) =>
                policyFailedVulnIdSet.has(normalizeVulnId(vulnerability.vuln_id))
              )
            : filteredByCve;
          const filteredBySuppression = hideSuppressed
            ? filteredByPolicy.filter((vulnerability) => !vulnerability.suppression)
            : filteredByPolicy;
          const start = (page - 1) * LIMIT;
          const end = start + LIMIT;
          if (vulnerabilityRequestRef.current?.version === requestVersion) {
            setFilteredVulnSummaryOverride(summarizeVisibleVulnerabilities(filteredBySuppression));
          }
          return {
            data: filteredBySuppression.slice(start, end),
            total: filteredBySuppression.length,
          };
        })()
      : listVulnerabilities(id, page, LIMIT, ...baseArgs, {
          search: pkgFilter,
          signal: controller.signal,
        });

    loadPromise
      .then((res) => {
        if (vulnerabilityRequestRef.current?.version !== requestVersion) return;
        const rows = hideSuppressed
          ? (res.data ?? []).filter((vulnerability) => !vulnerability.suppression)
          : (res.data ?? []);
        setVulns(rows);
        setVulnTotal(res.total ?? rows.length);
      })
      .catch((reason: unknown) => {
        if (vulnerabilityRequestRef.current?.version !== requestVersion || isAbortError(reason)) {
          return;
        }
        setVulnError(reason instanceof Error ? reason.message : 'Failed to load vulnerabilities');
        setFilteredVulnSummaryOverride(null);
      })
      .finally(() => {
        if (vulnerabilityRequestRef.current?.version !== requestVersion) return;
        vulnerabilityRequestRef.current = null;
        setVulnLoading(false);
      });
  }

  useEffect(() => {
    const cancelDeferred = deferEffect(loadVulns);
    return () => {
      cancelDeferred();
      vulnerabilityRequestRef.current?.controller.abort();
      vulnerabilityRequestRef.current = null;
      vulnerabilityRequestVersionRef.current += 1;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    id,
    scan,
    page,
    severityFilter,
    pkgFilter,
    minCvss,
    hasFix,
    intelligenceFilter,
    xrayPolicyFirst,
    policyFailedOnly,
    policySettling,
    hideSuppressed,
    cveFilter,
    sortBy,
    sortDir,
    compliance,
    workScope.kind,
    activeWorkScopeOrgId,
    viewSettingsReady,
  ]);

  useEffect(() => {
    const requestVersion = ++vulnerabilitySummaryRequestVersionRef.current;
    vulnerabilitySummaryRequestRef.current?.controller.abort();
    vulnerabilitySummaryRequestRef.current = null;

    const invalidateRequest = () => {
      if (vulnerabilitySummaryRequestVersionRef.current !== requestVersion) return;
      vulnerabilitySummaryRequestVersionRef.current += 1;
      if (vulnerabilitySummaryRequestRef.current?.version === requestVersion) {
        vulnerabilitySummaryRequestRef.current.controller.abort();
        vulnerabilitySummaryRequestRef.current = null;
      }
    };

    const cancelDeferred = deferEffect(() => {
      if (vulnerabilitySummaryRequestVersionRef.current !== requestVersion) return;
      if (!scan || scan.status === 'pending' || scan.status === 'running' || !viewSettingsReady) {
        setVulnSummary(null);
        return;
      }
      if (filteredVulnSummaryOverride) {
        setVulnSummary(filteredVulnSummaryOverride);
        return;
      }

      const controller = new AbortController();
      vulnerabilitySummaryRequestRef.current = { controller, version: requestVersion };

      getVulnerabilitySummary(
        id,
        severityFilter || undefined,
        undefined,
        hasFix || undefined,
        minCvss || undefined,
        intelligenceFilter === 'all' ? undefined : intelligenceFilter,
        { search: pkgFilter, signal: controller.signal }
      )
        .then((summary) => {
          if (
            vulnerabilitySummaryRequestVersionRef.current === requestVersion &&
            vulnerabilitySummaryRequestRef.current?.version === requestVersion
          ) {
            setVulnSummary(summary);
          }
        })
        .catch((reason: unknown) => {
          if (
            vulnerabilitySummaryRequestVersionRef.current === requestVersion &&
            vulnerabilitySummaryRequestRef.current?.version === requestVersion &&
            !isAbortError(reason)
          ) {
            setVulnSummary(null);
          }
        })
        .finally(() => {
          if (
            vulnerabilitySummaryRequestVersionRef.current === requestVersion &&
            vulnerabilitySummaryRequestRef.current?.version === requestVersion
          ) {
            vulnerabilitySummaryRequestRef.current = null;
          }
        });

      return invalidateRequest;
    });

    return () => {
      cancelDeferred();
      invalidateRequest();
    };
  }, [
    filteredVulnSummaryOverride,
    hasFix,
    intelligenceFilter,
    id,
    minCvss,
    pkgFilter,
    scan,
    severityFilter,
    viewSettingsReady,
  ]);

  useEffect(() => {
    let cancelled = false;
    const cancelDeferred = deferEffect(() => {
      if (activeTab !== 'compliance') return;
      if (!scan || scan.status === 'pending' || scan.status === 'running') return;
      if (complianceVulnLoaded || !compliance.some((result) => result.status === 'fail')) return;

      setComplianceVulnError('');
      (async () => {
        try {
          const pageSize = 200;
          let currentPage = 1;
          let total = 0;
          const allRows: Vulnerability[] = [];

          for (;;) {
            const response = await listVulnerabilities(id, currentPage, pageSize);
            const rows = response.data ?? [];
            total = response.total ?? total;
            allRows.push(...rows);

            if (rows.length === 0 || allRows.length >= total) {
              break;
            }
            currentPage += 1;
          }

          if (cancelled) return;

          const byId: Record<string, Vulnerability[]> = {};
          for (const vulnerability of allRows) {
            const key = normalizeVulnId(vulnerability.vuln_id);
            if (!key) continue;
            if (!byId[key]) {
              byId[key] = [];
            }
            byId[key].push(vulnerability);
          }

          setComplianceVulnById(byId);
          setComplianceVulnLoaded(true);
        } catch (reason: unknown) {
          if (!cancelled) {
            setComplianceVulnError(
              reason instanceof Error ? reason.message : 'Failed to load compliance vulnerabilities'
            );
            setComplianceVulnLoaded(true);
          }
        }
      })();
    });

    return () => {
      cancelled = true;
      cancelDeferred();
    };
  }, [activeTab, complianceVulnLoaded, compliance, id, scan]);

  async function saveVulnerabilityViewPreference() {
    if (!viewSettingsReady) return;
    setViewPreferenceSaving(true);
    try {
      const preference = await saveScanVulnerabilityViewPreference(
        id,
        persistableCurrentVulnerabilityViewSettings
      );
      applyVulnerabilityViewPreference(preference);
      toast.success('Default vulnerability view saved');
    } catch (err: unknown) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to save vulnerability view preference'
      );
    } finally {
      setViewPreferenceSaving(false);
    }
  }

  async function resetVulnerabilityViewPreference() {
    if (!viewSettingsReady) return;
    setViewPreferenceSaving(true);
    try {
      const preference = await resetScanVulnerabilityViewPreference(id);
      applyVulnerabilityViewPreference(preference);
      toast.success('Default vulnerability view reset');
    } catch (err: unknown) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to reset vulnerability view preference'
      );
    } finally {
      setViewPreferenceSaving(false);
    }
  }

  function resetToSavedVulnerabilityView() {
    if (!viewSettingsReady) return;
    setPkgInput('');
    setPkgFilter('');
    setCveInput('');
    setCveFilter('');
    setHideSuppressed(false);
    applyVulnerabilityViewPreference({
      settings: effectiveVulnerabilityViewSettings,
      source: viewPreference?.source ?? 'system',
      scope_type: viewPreference?.scope_type ?? 'personal',
      scope_ref: viewPreference?.scope_ref ?? '',
      has_user_override: Boolean(viewPreference?.has_user_override),
    });
  }

  function clearVulnerabilityFilters() {
    setPkgInput('');
    setPkgFilter('');
    setCveInput('');
    setCveFilter('');
    setSeverityFilter('');
    setMinCvss(0);
    setHasFix(false);
    setIntelligenceFilter('all');
    setHideSuppressed(false);
    setXrayPolicyFirst(false);
    setPolicyFailedOnly(false);
    setPage(1);

    const params = new URLSearchParams(searchParams.toString());
    params.delete('severity');
    params.delete('has_fix');
    params.delete('suppressed');
    params.delete('intelligence');
    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }

  async function toggleTag(tag: Tag) {
    if (!scan || !canMutateScan()) return;
    const has = (scan.tags ?? []).some((t) => t.id === tag.id);
    setTagLoading(tag.id);
    try {
      if (has) {
        await removeTagFromScan(id, tag.id);
        setScan((prev) => {
          if (!prev) return prev;
          return { ...prev, tags: (prev.tags ?? []).filter((t) => t.id !== tag.id) };
        });
      } else {
        await addTagToScan(id, tag.id);
        setScan((prev) => {
          if (!prev) return prev;
          return { ...prev, tags: [...(prev.tags ?? []), tag] };
        });
      }
    } catch {
      /* ignore */
    } finally {
      setTagLoading('');
    }
  }

  async function handleAddComment(vulnId: string) {
    if (!commentText.trim()) return;
    setCommentSaving(true);
    try {
      await createComment(id, vulnId, commentText.trim());
      setCommentText('');
      loadVulns();
    } catch {
      /* ignore */
    } finally {
      setCommentSaving(false);
    }
  }

  async function handleDeleteComment(commentId: string) {
    try {
      await deleteComment(commentId);
      loadVulns();
    } catch {
      /* ignore */
    }
  }

  async function handleAssignOrg(orgId: string) {
    if (!canMutateScan()) return;
    await assignScanToOrg(orgId, id).catch(() => {});
    await loadComplianceForScan(id).catch(() => {});
  }

  async function handleRemoveOrg(orgId: string) {
    if (!canMutateScan()) return;
    await removeScanFromOrg(orgId, id).catch(() => {});
    if (currentScanIdRef.current === id) {
      setCompliance((c) => c.filter((r) => r.org_id !== orgId));
    }
  }

  async function handleReEvaluate() {
    if (!canMutateScan()) return;
    setComplianceLoading(true);
    const results = await reEvaluateCompliance(id).catch(() => [] as ComplianceResult[]);
    if (currentScanIdRef.current === id) {
      setCompliance(results);
      setComplianceLoading(false);
    }
  }

  async function handleReScan() {
    if (!canMutateScan()) return;
    setReScanning(true);
    try {
      const newScan = await reScan(id);
      toast.success('Re-scan queued');
      router.push(`/scans/details/${newScan.id}`);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to queue re-scan');
    } finally {
      setReScanning(false);
    }
  }

  async function handleCopyDigest() {
    if (!scan?.image_digest) return;
    try {
      await navigator.clipboard.writeText(scan.image_digest);
      toast.success('Image digest copied');
    } catch {
      toast.error('Could not copy image digest');
    }
  }

  async function handleRefreshXrayPolicy() {
    if (!scan || !canMutateScan()) return;
    setXrayPolicyRefreshing(true);
    try {
      const result = await refreshScanXrayPolicy(id);
      setScan(result.scan);
      setFilteredVulnSummaryOverride(null);
      setComplianceVulnById({});
      setComplianceVulnLoaded(false);

      setPage(1);
      await loadComplianceForScan(id).catch(() => {});
      const suffix = result.violation_count === 1 ? 'violation' : 'violations';
      toast.success(`Xray policy data refreshed (${result.violation_count} ${suffix})`);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to refresh Xray policy data');
    } finally {
      setXrayPolicyRefreshing(false);
    }
  }

  async function handleCancel() {
    if (!scan || !canMutateScan()) return;
    setCancelling(true);
    try {
      const result = await cancelScan(id);
      setScan((current) =>
        current
          ? {
              ...current,
              status: result.status ?? 'cancelled',
              current_step: result.current_step ?? 'cancelled',
              external_status: result.external_status ?? 'cancelled',
              completed_at: result.completed_at ?? new Date().toISOString(),
              error_message: result.error_message ?? 'Cancelled by user',
            }
          : current
      );
      await loadScan().catch(() => {});
      toast.success('Scan cancelled');
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to cancel scan');
    } finally {
      setCancelling(false);
    }
  }

  async function handleEnableShare() {
    if (!scan || !canManageScanAccess()) return;
    setShareLoading(true);
    try {
      const result = await createShare(scan.id, shareVisibility);
      setScan((s) =>
        s ? { ...s, share_token: result.share_token, share_visibility: result.share_visibility } : s
      );
    } catch {
      /* ignore */
    } finally {
      setShareLoading(false);
    }
  }

  async function handleDisableShare() {
    if (!scan || !canManageScanAccess()) return;
    setShareLoading(true);
    try {
      await deleteShare(scan.id);
      setScan((s) => (s ? { ...s, share_token: undefined, share_visibility: undefined } : s));
    } catch {
      /* ignore */
    } finally {
      setShareLoading(false);
    }
  }

  async function handleComparePrev() {
    if (!scan) return;
    setComparingPrev(true);
    try {
      const res = await listScans(1, 5, scan.image_name);
      const prev = (res.data ?? []).find((s) => s.id !== scan.id);
      if (prev) router.push(`/scans/compare?a=${prev.id}&b=${scan.id}`);
    } catch {
      /* ignore */
    } finally {
      setComparingPrev(false);
    }
  }

  async function handleSuppress(vuln: Vulnerability) {
    if (!scan?.image_digest || !canMutateScan()) return;
    setSuppressSaving(true);
    setSuppressError('');
    try {
      await upsertSuppression(scan.image_digest, {
        vuln_id: vuln.vuln_id,
        status: suppressStatus,
        justification: suppressJustification,
        expires_at: suppressExpiry ? new Date(suppressExpiry.toString()).toISOString() : null,
        org_id:
          suppressScope === 'global'
            ? undefined
            : suppressScope === 'workspace' && workScope.kind === 'org'
              ? workScope.orgId
              : undefined,
        is_global: suppressScope === 'global' ? true : undefined,
      });
      loadVulns();
    } catch (e: unknown) {
      setSuppressError(e instanceof Error ? e.message : 'Failed to save suppression');
    } finally {
      setSuppressSaving(false);
    }
  }

  async function handleLiftSuppression(vuln: Vulnerability) {
    if (!scan?.image_digest || !canMutateScan()) return;
    if (vuln.suppression?.read_only || vuln.suppression?.source === 'xray') return;
    setSuppressSaving(true);
    setSuppressError('');
    try {
      if (vuln.suppression?.id) {
        await deleteSuppressionById(vuln.suppression.id);
      } else {
        await deleteSuppression(
          scan.image_digest,
          vuln.vuln_id,
          vuln.suppression?.owner_type === 'org'
            ? (vuln.suppression.owner_org_id ?? undefined)
            : undefined
        );
      }
      loadVulns();
    } catch (e: unknown) {
      setSuppressError(e instanceof Error ? e.message : 'Failed to remove suppression');
    } finally {
      setSuppressSaving(false);
    }
  }

  function roleForOrg(orgId?: string | null) {
    if (!orgId) return undefined;
    return allOrgs.find((org) => org.id === orgId)?.current_user_role;
  }

  function canMutateScan() {
    if (!scan) return false;
    if (isPlatformAdmin) return true;
    if (scan.owner_type === 'org' && scan.owner_org_id) {
      return canMutateOrg(roleForOrg(scan.owner_org_id));
    }
    return true;
  }

  function canManageScanAccess() {
    if (!scan) return false;
    if (isPlatformAdmin) return true;
    if (scan?.owner_type === 'org' && scan.owner_org_id) {
      return canManageOrg(roleForOrg(scan.owner_org_id));
    }
    return true;
  }

  async function loadScanOrgGrantState() {
    if (!scan) return;
    setScanOrgGrantsLoading(true);
    setScanOrgGrantsError('');
    try {
      setScanOrgGrants(await listScanOrgGrants(scan.id));
    } catch (err: unknown) {
      setScanOrgGrantsError(
        err instanceof Error ? err.message : 'Failed to load scan access grants'
      );
    } finally {
      setScanOrgGrantsLoading(false);
    }
  }

  function openScanAccessModal() {
    if (!canManageScanAccess()) return;
    setScanOrgGrantOrgId('');
    setScanOrgGrantsError('');
    scanAccessModal.open();
    void loadScanOrgGrantState();
  }

  async function handleGrantScanAccess() {
    if (!scan || !scanOrgGrantOrgId || !canManageScanAccess()) return;
    setScanOrgGrantSaving(true);
    setScanOrgGrantsError('');
    try {
      await grantScanOrgAccess(scan.id, scanOrgGrantOrgId);
      toast.success('Scan access granted');
      setScanOrgGrantOrgId('');
      await loadScanOrgGrantState();
    } catch (err: unknown) {
      setScanOrgGrantsError(err instanceof Error ? err.message : 'Failed to grant scan access');
    } finally {
      setScanOrgGrantSaving(false);
    }
  }

  async function handleRevokeScanAccess(orgId: string) {
    if (!scan || !canManageScanAccess()) return;
    setScanOrgGrantSaving(true);
    setScanOrgGrantsError('');
    try {
      await revokeScanOrgAccess(scan.id, orgId);
      toast.success('Scan access revoked');
      await loadScanOrgGrantState();
    } catch (err: unknown) {
      setScanOrgGrantsError(err instanceof Error ? err.message : 'Failed to revoke scan access');
    } finally {
      setScanOrgGrantSaving(false);
    }
  }

  function canManageSuppressionAccess(suppression?: Suppression | null) {
    if (
      !suppression ||
      suppression.read_only ||
      suppression.source === 'xray' ||
      suppression.owner_type === 'system'
    )
      return false;
    if (isPlatformAdmin) return true;
    if (suppression.owner_type === 'org' && suppression.owner_org_id) {
      return canManageOrg(roleForOrg(suppression.owner_org_id));
    }
    return true;
  }

  async function loadSuppressionAccessShares(suppressionId: string) {
    setSuppressionAccessLoading(true);
    setSuppressionAccessError('');
    try {
      setSuppressionAccessShares(await listSuppressionShares(suppressionId));
    } catch (err: unknown) {
      setSuppressionAccessError(
        err instanceof Error ? err.message : 'Failed to load access grants'
      );
    } finally {
      setSuppressionAccessLoading(false);
    }
  }

  function openSuppressionAccess(suppression: Suppression) {
    if (!canManageSuppressionAccess(suppression)) return;
    setSuppressionAccessTarget(suppression);
    setSuppressionAccessShares([]);
    setSuppressionAccessOrgId('');
    setSuppressionTransferOrgId('');
    setSuppressionAccessError('');
    suppressionAccessModal.open();
    void loadSuppressionAccessShares(suppression.id);
  }

  async function handleGrantSuppressionAccess() {
    if (
      !suppressionAccessTarget ||
      !suppressionAccessOrgId ||
      !canManageSuppressionAccess(suppressionAccessTarget)
    )
      return;
    setSuppressionAccessSaving(true);
    setSuppressionAccessError('');
    try {
      await shareSuppression(suppressionAccessTarget.id, suppressionAccessOrgId);
      toast.success('Suppression access granted');
      setSuppressionAccessOrgId('');
      await loadSuppressionAccessShares(suppressionAccessTarget.id);
    } catch (err: unknown) {
      setSuppressionAccessError(err instanceof Error ? err.message : 'Failed to grant access');
    } finally {
      setSuppressionAccessSaving(false);
    }
  }

  async function handleRevokeSuppressionAccess(orgId: string) {
    if (!suppressionAccessTarget || !canManageSuppressionAccess(suppressionAccessTarget)) return;
    setSuppressionAccessSaving(true);
    setSuppressionAccessError('');
    try {
      await unshareSuppression(suppressionAccessTarget.id, orgId);
      toast.success('Suppression access revoked');
      await loadSuppressionAccessShares(suppressionAccessTarget.id);
    } catch (err: unknown) {
      setSuppressionAccessError(err instanceof Error ? err.message : 'Failed to revoke access');
    } finally {
      setSuppressionAccessSaving(false);
    }
  }

  async function handleTransferSuppressionOwnership() {
    if (
      !suppressionAccessTarget ||
      !suppressionTransferOrgId ||
      suppressionAccessTarget.owner_type !== 'org' ||
      !canManageSuppressionAccess(suppressionAccessTarget)
    )
      return;
    const destination =
      allOrgs.find((org) => org.id === suppressionTransferOrgId)?.name ??
      'the selected organization';
    const ok = await confirm({
      title: `Transfer suppression ownership to ${destination}?`,
      message:
        'The current owner will retain shared access and existing organization grants will remain.',
      confirmLabel: 'Transfer',
      variant: 'danger',
    });
    if (!ok) return;
    setSuppressionAccessSaving(true);
    setSuppressionAccessError('');
    try {
      await transferSuppressionOwnership(suppressionAccessTarget.id, suppressionTransferOrgId);
      toast.success('Suppression ownership transferred');
      suppressionAccessModal.close();
      await loadScan();
    } catch (err: unknown) {
      setSuppressionAccessError(
        err instanceof Error ? err.message : 'Failed to transfer ownership'
      );
    } finally {
      setSuppressionAccessSaving(false);
    }
  }

  const renderFindingReview = (v: Vulnerability) => (
    <FindingReviewPanel
      vuln={v}
      showRiskDecision={Boolean(scan?.image_digest)}
      canMutate={canMutateCurrentScan}
      isPlatformAdmin={isPlatformAdmin}
      workScope={workScope}
      orgNamesById={orgNamesById}
      currentUserId={currentUser?.id}
      decision={{
        status: suppressStatus,
        onStatusChange: setSuppressStatus,
        scope: suppressScope,
        onScopeChange: setSuppressScope,
        justification: suppressJustification,
        onJustificationChange: setSuppressJustification,
        expiry: suppressExpiry,
        onExpiryChange: setSuppressExpiry,
        saving: suppressSaving,
        error: suppressError,
        onSave: () => handleSuppress(v),
        onLift: () => handleLiftSuppression(v),
        canManageAccess: canManageSuppressionAccess,
        onManageAccess: openSuppressionAccess,
      }}
      notes={{
        text: commentText,
        onTextChange: setCommentText,
        saving: commentSaving,
        onAdd: () => handleAddComment(v.id),
        onDelete: handleDeleteComment,
      }}
    />
  );

  function openVulnerabilityDetails(vulnerability: Vulnerability, review = false) {
    setReviewFirst(review);
    setExpandedVuln(vulnerability.id);
    setCommentText('');
    setSelectedVulnerability(vulnerability);
    vulnerabilityDetailsModal.open();
  }

  function openXrayPolicyDetails(vulnerability: Vulnerability) {
    setSelectedXrayVulnerability(vulnerability);
    xrayPolicyDetailsModal.open();
  }

  function openPackageInSBOM(vulnerability: Vulnerability) {
    setSbomPackageFocus((current) => ({
      packageName: vulnerability.pkg_name,
      version: vulnerability.installed_version || undefined,
      requestId: (current?.requestId ?? 0) + 1,
    }));
    setActiveTab('sbom');
  }

  if (loading) return <ScanDetailSkeleton />;

  if (error || !scan)
    return (
      <div className="p-6">
        <StatusAlert
          status="danger"
          title="Scan unavailable"
          description={error || 'No scan data was returned. Please retry loading this scan.'}
          action={
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" onPress={() => router.push('/scans')}>
                Back to scans
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onPress={() => {
                  setLoading(true);
                  setError('');
                  void loadScan()
                    .catch((reason: unknown) => {
                      if (!isAbortError(reason)) {
                        setError(reason instanceof Error ? reason.message : 'Failed to load scan');
                      }
                    })
                    .finally(() => setLoading(false));
                }}
              >
                Retry
              </Button>
            </div>
          }
        />
      </div>
    );

  const effectiveScanStatus = resolveDisplayStatus(scan.status, scan.external_status);
  const isScanInProgress = ACTIVE_SCAN_STATUSES.has(effectiveScanStatus);

  const isPlatformAdmin = getTokenType() === 'admin' || currentUser?.role === 'admin';
  const orgNamesById = Object.fromEntries(allOrgs.map((org) => [org.id, org.name]));
  const ownerOrgPolicy =
    scan?.owner_type === 'org' && scan.owner_org_id
      ? allOrgs.find((org) => org.id === scan.owner_org_id)
      : null;
  const rescanDisabledReason = !ownerOrgPolicy
    ? ''
    : !ownerOrgPolicy.is_active
      ? 'Organization is suspended. Re-scan is disabled.'
      : ownerOrgPolicy.allow_rescans
        ? ''
        : 'Re-scans are disabled for this organization.';
  const manageableOrgIds = new Set(
    allOrgs.filter((org) => canManageOrg(org.current_user_role)).map((org) => org.id)
  );
  const canMutateCurrentScan = canMutateScan();
  const canRefreshXrayPolicy =
    scan.scan_provider === 'artifactory_xray' &&
    (scan.status === 'completed' || scan.status === 'failed') &&
    !isScanInProgress;
  const fullImageConfig = scan.image_config;
  const runtimeImageConfig = imageConfigObject(fullImageConfig?.['config']);
  const imageCreated = imageConfigString(fullImageConfig?.['created']);
  const imageAuthor = imageConfigString(fullImageConfig?.['author']);
  const imageDockerVersion = imageConfigString(fullImageConfig?.['docker_version']);
  const imageUser = imageConfigString(runtimeImageConfig?.['User']);
  const imageWorkingDir = imageConfigString(runtimeImageConfig?.['WorkingDir']);
  const imageEntrypoint = imageConfigStringArray(runtimeImageConfig?.['Entrypoint']);
  const imageCommand = imageConfigStringArray(runtimeImageConfig?.['Cmd']);
  const imageEnv = imageConfigStringArray(runtimeImageConfig?.['Env']);
  const imageLabelEntries = imageConfigEntries(runtimeImageConfig?.['Labels']);
  const imageExposedPorts = imageConfigEntries(runtimeImageConfig?.['ExposedPorts']).map(
    ([port]) => port
  );
  const imageVolumes = imageConfigEntries(runtimeImageConfig?.['Volumes']).map(
    ([volume]) => volume
  );
  const availableScanGrantTargets = allOrgs.filter(
    (org) =>
      (isPlatformAdmin || manageableOrgIds.has(org.id)) &&
      org.id !== scan.owner_org_id &&
      !scanOrgGrants.some((share) => share.org_id === org.id)
  );
  const availableSuppressionShareTargets = suppressionAccessTarget
    ? allOrgs.filter(
        (org) =>
          (isPlatformAdmin || manageableOrgIds.has(org.id)) &&
          org.id !== suppressionAccessTarget.owner_org_id &&
          !suppressionAccessShares.some((share) => share.org_id === org.id)
      )
    : [];
  const availableSuppressionTransferTargets =
    suppressionAccessTarget?.owner_type === 'org'
      ? allOrgs.filter(
          (org) =>
            (isPlatformAdmin || manageableOrgIds.has(org.id)) &&
            org.id !== suppressionAccessTarget.owner_org_id
        )
      : [];

  const complianceByOrg = Object.values(
    compliance.reduce(
      (acc, result) => {
        const key = result.org_id;
        if (!acc[key]) {
          acc[key] = {
            org_id: result.org_id,
            org_name: result.org_name ?? result.org_id,
            results: [],
          };
        }
        acc[key].results.push(result);
        return acc;
      },
      {} as Record<string, { org_id: string; org_name: string; results: ComplianceResult[] }>
    )
  );
  const currentVulnById: Record<string, Vulnerability[]> = {};
  for (const vulnerability of vulns) {
    const key = normalizeVulnId(vulnerability.vuln_id);
    if (!key) continue;
    if (!currentVulnById[key]) {
      currentVulnById[key] = [];
    }
    currentVulnById[key].push(vulnerability);
  }
  const activeOrgCompliance =
    workScope.kind === 'org'
      ? compliance.filter((result) => result.org_id === workScope.orgId)
      : [];
  const orgPolicyFailuresByVuln: Record<
    string,
    Array<{ name: string; ruleSummaries: string[] }>
  > = {};
  const orgPolicyFailureSetsByVuln: Record<string, Record<string, Set<string>>> = {};
  for (const result of activeOrgCompliance) {
    if (result.status !== 'fail') {
      continue;
    }
    const policyName = result.policy_name?.trim() || 'Policy';
    const policyRuleSummaries = (result.policy_rules ?? [])
      .map((rule) => describePolicyRule(rule))
      .map((summary) => summary.trim())
      .filter(Boolean);
    for (const violation of result.violations ?? []) {
      const rawVulnId = (violation.vuln_id ?? violation.rule?.cve_id ?? '').trim();
      if (!rawVulnId) {
        continue;
      }
      const vulnId = normalizeVulnId(rawVulnId);
      if (!vulnId) {
        continue;
      }
      if (!orgPolicyFailureSetsByVuln[vulnId]) {
        orgPolicyFailureSetsByVuln[vulnId] = {};
      }
      if (!orgPolicyFailureSetsByVuln[vulnId][policyName]) {
        orgPolicyFailureSetsByVuln[vulnId][policyName] = new Set<string>();
      }
      for (const summary of policyRuleSummaries) {
        orgPolicyFailureSetsByVuln[vulnId][policyName].add(summary);
      }
      const violationRuleSummary = violation.rule ? describePolicyRule(violation.rule) : '';
      if (violationRuleSummary) {
        orgPolicyFailureSetsByVuln[vulnId][policyName].add(violationRuleSummary);
      }
    }
  }
  for (const vulnId of Object.keys(orgPolicyFailureSetsByVuln)) {
    orgPolicyFailuresByVuln[vulnId] = Object.entries(orgPolicyFailureSetsByVuln[vulnId])
      .map(([name, rules]) => ({
        name,
        ruleSummaries: Array.from(rules).sort((left, right) => left.localeCompare(right)),
      }))
      .sort((left, right) => left.name.localeCompare(right.name));
  }
  const complianceViolationRows = compliance
    .filter((result) => result.status === 'fail')
    .flatMap((result) =>
      (result.violations ?? []).map((violation, index) => {
        const rawVulnId = violation.vuln_id ?? violation.rule?.cve_id ?? '';
        const vulnId = normalizeVulnId(rawVulnId);
        const matches = vulnId
          ? // The full list replaces the rows of the current page once it is loaded.
            (complianceVulnById[vulnId] ?? currentVulnById[vulnId] ?? [])
          : [];
        const primaryMatch = matches[0];
        return {
          id: `${result.id}-${index}`,
          orgId: result.org_id,
          orgName: result.org_name ?? result.org_id,
          policyName: result.policy_name ?? 'Policy',
          evaluatedAt: result.evaluated_at,
          message: violation.message,
          vulnId,
          rule: violation.rule ? describePolicyRule(violation.rule) : '',
          severity: primaryMatch?.severity ?? violation.rule?.severity ?? '',
          packageName: primaryMatch?.pkg_name ?? '',
          installedVersion: primaryMatch?.installed_version ?? '',
          fixedVersion: primaryMatch?.fixed_version ?? '',
          hasFix: Boolean(primaryMatch?.fixed_version),
          matchCount: matches.length,
          primaryMatch,
        };
      })
    );

  const scanTabs = availableScanTabs(scan);
  const scanVulnerabilityTotal = findings(scan);
  const isXrayBlocked = scan.external_status === 'blocked_by_xray_policy';
  const policyStatus = complianceError
    ? 'Unavailable'
    : complianceLoading || policySettling
      ? 'Evaluating'
      : compliance.some((result) => result.status === 'fail')
        ? 'Failed'
        : compliance.length
          ? 'Passed'
          : 'Not evaluated';
  const imageHref = scanImageHref(scan.image_name);
  const scanTimestamp = scan.completed_at ?? scan.started_at ?? scan.created_at;
  const scanTimestampLabel = scan.completed_at
    ? scan.status === 'cancelled'
      ? 'Cancelled'
      : scan.status === 'failed'
        ? 'Ended'
        : 'Completed'
    : scan.started_at
      ? 'Started'
      : 'Created';
  const abbreviatedDigest = scan.image_digest
    ? `${scan.image_digest.slice(0, 16)}…${scan.image_digest.slice(-8)}`
    : '';

  const headerActions = (
    <div className="relative flex flex-wrap items-center justify-end gap-2">
      {isScanInProgress ? (
        <Button
          className="text-destructive hover:text-destructive"
          isDisabled={cancelling || !canMutateCurrentScan}
          onPress={handleCancel}
          variant="outline"
        >
          {cancelling ? (
            <Spinner size="sm" className="text-destructive" />
          ) : (
            <Cancel01Icon size={15} />
          )}
          Cancel scan
        </Button>
      ) : (
        <Button
          className="btn-primary"
          isDisabled={reScanning || !canMutateCurrentScan || Boolean(rescanDisabledReason)}
          onPress={handleReScan}
          variant="primary"
        >
          {reScanning ? <Spinner size="sm" /> : <Refresh01Icon size={15} />}
          Re-scan
        </Button>
      )}
      <div className="relative">
        <Dropdown>
          <Dropdown.Trigger
            aria-label="Open scan actions"
            className={buttonVariants({
              className: 'btn-icon-subtle size-10',
              isIconOnly: true,
              variant: 'secondary',
            })}
            style={
              shareModal.isOpen
                ? {
                    color: 'color-mix(in srgb, var(--primary) 78%, white)',
                    borderColor: 'color-mix(in srgb, var(--primary) 25%, transparent)',
                  }
                : undefined
            }
          >
            <MoreVerticalIcon size={16} />
          </Dropdown.Trigger>
          <Dropdown.Popover className="min-w-[220px]">
            <Dropdown.Menu
              onAction={(key: any) => {
                if (key === 'export') {
                  window.open(`/reports/print?scans=${scan.id}`, '_blank', 'noopener,noreferrer');
                }
                if (key === 'compare') {
                  void handleComparePrev();
                }
                if (key === 'refresh_xray_policy') {
                  void handleRefreshXrayPolicy();
                }
                if (key === 'manage_access') {
                  if (!canManageScanAccess()) return;
                  openScanAccessModal();
                }
                if (key === 'share') {
                  if (!canManageScanAccess()) return;
                  if (scan.share_visibility)
                    setShareVisibility(scan.share_visibility as 'public' | 'authenticated');
                  shareModal.open();
                }
              }}
            >
              <Dropdown.Item id="export" textValue="Export scan report">
                <div className="flex items-center gap-2">
                  <FileExportIcon size={15} />
                  <Label>Export</Label>
                </div>
              </Dropdown.Item>
              <Dropdown.Item
                id="compare"
                textValue="Compare with previous scan"
                isDisabled={comparingPrev}
              >
                <div className="flex items-center gap-2">
                  <GitCompareIcon size={15} />
                  <Label>{comparingPrev ? 'Compare…' : 'Compare'}</Label>
                </div>
              </Dropdown.Item>
              {canRefreshXrayPolicy ? (
                <Dropdown.Item
                  id="refresh_xray_policy"
                  isDisabled={xrayPolicyRefreshing || !canMutateCurrentScan}
                  textValue="Refresh Xray policy"
                >
                  <div className="flex items-center gap-2">
                    <Refresh01Icon size={15} />
                    <Label>
                      {xrayPolicyRefreshing ? 'Refreshing Xray policy…' : 'Refresh Xray policy'}
                    </Label>
                  </div>
                </Dropdown.Item>
              ) : null}
              {canManageScanAccess() ? (
                <Dropdown.Item id="manage_access" textValue="Manage scan access">
                  <div className="flex items-center gap-2">
                    <Shield01Icon size={15} />
                    <Label>Manage access</Label>
                  </div>
                </Dropdown.Item>
              ) : null}
              {canManageScanAccess() ? (
                <Dropdown.Item id="share" textValue="Manage scan sharing">
                  <div className="flex items-center gap-2">
                    <Share01Icon size={15} />
                    <Label>{scan.share_token ? 'Manage share' : 'Share'}</Label>
                  </div>
                </Dropdown.Item>
              ) : null}
            </Dropdown.Menu>
          </Dropdown.Popover>
        </Dropdown>
        {scan.share_token ? (
          <Tooltip delay={0}>
            <Tooltip.Trigger
              aria-label={`Shared scan (${scan.share_visibility === 'authenticated' ? 'signed in' : 'public'})`}
              className="absolute -right-0.5 -top-0.5 z-10 inline-block size-2.5 rounded-full bg-success ring-2 ring-[var(--app-bg)]"
            />
            <Tooltip.Content placement="top" showArrow>
              {scan.share_visibility === 'authenticated'
                ? 'Shared scan: only signed-in users can open the link'
                : 'Shared scan: anyone with the link can open it'}
            </Tooltip.Content>
          </Tooltip>
        ) : null}
      </div>
    </div>
  );

  return (
    <PageContainer>
      <PageTitle
        breadcrumbs={[
          { label: 'Scans', href: '/scans' },
          { label: scan.image_name, href: imageHref },
          { label: scan.image_tag },
        ]}
        status={
          isScanInProgress ||
          resolveDisplayStatus(scan.status, scan.external_status) === 'completed' ? undefined : (
            <StatusBadge
              status={scan.status}
              currentStep={scan.current_step}
              externalStatus={scan.external_status}
            />
          )
        }
        title={`${scan.image_name}:${scan.image_tag}`}
        meta={
          isScanInProgress ? undefined : (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-muted-foreground">
              <span className="inline-flex items-center gap-1.5" title={fullDate(scanTimestamp)}>
                <Clock01Icon size={15} aria-hidden />
                {labelFor(SCAN_PROVIDER_LABELS, scan.scan_provider)} · {scanTimestampLabel}{' '}
                {fullDate(scanTimestamp)}
              </span>
              {scan.image_digest ? (
                <Button
                  aria-label="Copy image digest"
                  className=" max-w-full gap-1.5 "
                  onPress={() => void handleCopyDigest()}
                  size="sm"
                  variant="ghost"
                >
                  <span className="text-muted-foreground">Digest</span>
                  <code className="max-w-[15rem] truncate font-mono text-foreground">
                    {abbreviatedDigest}
                  </code>
                  <Copy01Icon size={13} aria-hidden />
                </Button>
              ) : null}
            </div>
          )
        }
        actions={headerActions}
      />
      {rescanDisabledReason ? (
        <Alert status="warning">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>Re-scan disabled</Alert.Title>
            <Alert.Description>{rescanDisabledReason}</Alert.Description>
          </Alert.Content>
        </Alert>
      ) : null}
      <Modal state={shareModal}>
        <Modal.Backdrop isDismissable={false}>
          <Modal.Container size="sm" placement="center">
            <Modal.Dialog className="surface-modal overflow-hidden">
              <Modal.Header>
                <Modal.Heading className="text-foreground font-semibold">Share scan</Modal.Heading>
                <Modal.CloseTrigger className="text-muted-foreground hover:text-foreground dark:hover:text-foreground" />
              </Modal.Header>
              <Modal.Body className="py-5 space-y-4">
                {scan.share_token ? (
                  <>
                    <div>
                      <p className="mb-1.5 text-xs text-muted-foreground">
                        Share link
                        <StatusTag
                          className="ml-1.5"
                          tone={scan.share_visibility === 'public' ? 'success' : 'accent'}
                        >
                          {labelFor(VISIBILITY_LABELS, scan.share_visibility)}
                        </StatusTag>
                      </p>
                      <div className="flex items-center gap-2">
                        <code className="flex-1 truncate rounded-lg bg-muted px-2 py-1.5 text-xs text-muted-foreground dark:bg-muted dark:text-foreground">
                          {typeof window !== 'undefined'
                            ? `${window.location.origin}/shared/${scan.share_token}`
                            : ''}
                        </code>
                        <Button
                          onPress={() => {
                            navigator.clipboard.writeText(
                              `${window.location.origin}/shared/${scan.share_token}`
                            );
                            setShareCopied(true);
                            setTimeout(() => setShareCopied(false), 1500);
                          }}
                          className="btn-secondary shrink-0"
                          type="button"
                          variant="secondary"
                        >
                          {shareCopied ? '✓ Copied' : 'Copy'}
                        </Button>
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      <p className="text-xs text-muted-foreground">Change visibility</p>
                      <SegmentedControl
                        ariaLabel="Share visibility"
                        className="w-full"
                        itemClassName="flex-1"
                        options={[
                          { id: 'public', label: 'Public' },
                          { id: 'authenticated', label: 'Signed in' },
                        ]}
                        value={shareVisibility}
                        onChange={(next) => {
                          if (!canManageScanAccess()) return;
                          setShareVisibility(next);
                        }}
                        size="sm"
                      />
                      {shareVisibility !== scan.share_visibility && (
                        <Button
                          className="btn-primary w-full"
                          isDisabled={shareLoading || !canManageScanAccess()}
                          onPress={handleEnableShare}
                          type="button"
                          variant="primary"
                        >
                          {shareLoading ? 'Updating…' : 'Update visibility'}
                        </Button>
                      )}
                    </div>
                    <Button
                      className="btn-danger w-full"
                      isDisabled={shareLoading || !canManageScanAccess()}
                      onPress={handleDisableShare}
                      type="button"
                      variant="danger"
                    >
                      {shareLoading ? 'Processing…' : 'Disable sharing'}
                    </Button>
                  </>
                ) : (
                  <>
                    <div className="space-y-1.5">
                      <p className="text-xs text-muted-foreground">Visibility</p>
                      <SegmentedControl
                        ariaLabel="Share visibility"
                        className="w-full"
                        itemClassName="flex-1"
                        options={[
                          { id: 'public', label: 'Public' },
                          { id: 'authenticated', label: 'Signed in' },
                        ]}
                        value={shareVisibility}
                        onChange={(next) => {
                          if (!canManageScanAccess()) return;
                          setShareVisibility(next);
                        }}
                        size="sm"
                      />
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        {shareVisibility === 'public'
                          ? 'Anyone with the link can view this scan.'
                          : 'Only signed-in users can view this scan.'}
                      </p>
                    </div>
                    <Button
                      className="btn-primary w-full"
                      isDisabled={shareLoading || !canManageScanAccess()}
                      onPress={handleEnableShare}
                      type="button"
                      variant="primary"
                    >
                      {shareLoading ? 'Creating link…' : 'Create share link'}
                    </Button>
                  </>
                )}
              </Modal.Body>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>

      {isXrayBlocked && !isScanInProgress ? <XrayBlockedAlert scan={scan} /> : null}

      {scan.status === 'completed' && scan.external_status === 'completed_partial' ? (
        <StatusAlert
          status="warning"
          title="Xray could only analyze part of this image"
          description="Findings may be missing. Check the scan in Artifactory, then re-scan."
        />
      ) : null}

      {scan.status === 'completed' && policyImpact?.has_impact ? (
        <IntelligencePolicyImpactBanner
          canRescan={canMutateCurrentScan && !isScanInProgress && !Boolean(rescanDisabledReason)}
          impact={policyImpact}
          onRescan={() => void handleReScan()}
          rescanDisabledReason={rescanDisabledReason}
          rescanPending={reScanning}
        />
      ) : null}

      {/* Scanner info moved to Details tab */}

      {/* Error banner - shown when scan failed outside the Xray policy summary */}
      {scan.status === 'failed' && scan.error_message && !isXrayBlocked && (
        <ScanFailureAlert
          errorMessage={scan.error_message}
          imageReference={`${scan.image_name}:${scan.image_tag}`}
        />
      )}

      {/* Tags + Compliance + Scanner info → moved to Details tab */}

      {/* Scanning animation */}
      {(scan.status === 'pending' || scan.status === 'running') && (
        <ScanningAnimation
          status={scan.status}
          startedAt={scan.started_at}
          image={`${scan.image_name}:${scan.image_tag}`}
          scanProvider={scan.scan_provider}
          xrayMode={scan.xray_mode}
          queuePosition={scan.queue_position}
          currentStep={scan.current_step}
          stepLogs={scan.step_logs}
        />
      )}

      {/* Tab bar */}
      {scan.status !== 'pending' && scan.status !== 'running' && scanTabs.length > 1 && (
        <Tabs
          className="w-full"
          onSelectionChange={(key) => setActiveTab(String(key) as ScanTab)}
          selectedKey={activeTab}
          variant="underline"
        >
          <Tabs.ListContainer>
            <Tabs.List aria-label="Scan detail tabs">
              {scanTabs.map((tab) => {
                const count =
                  tab === 'vulns'
                    ? isXrayBlocked && scanVulnerabilityTotal === 0
                      ? null
                      : scanVulnerabilityTotal
                    : tab === 'compliance'
                      ? complianceViolationRows.length || null
                      : null;
                return (
                  <Tabs.Tab key={tab} id={tab}>
                    {SCAN_TAB_LABELS[tab]}
                    {count !== null ? <Tabs.Badge>{count}</Tabs.Badge> : null}
                  </Tabs.Tab>
                );
              })}
            </Tabs.List>
          </Tabs.ListContainer>
          {scanTabs.map((tab) => (
            <Tabs.Panel key={tab} className="hidden" id={tab}>
              {tab}
            </Tabs.Panel>
          ))}
        </Tabs>
      )}

      {scanTabs.includes('vulns') && !isScanInProgress && activeTab === 'vulns' && (
        <ScanSummary
          key={scan.id}
          scan={scan}
          policy={policyStatus}
          severity={severityFilter}
          hideStaleNotice={Boolean(policyImpact?.has_impact)}
          onRescan={
            canMutateCurrentScan && !reScanning && !rescanDisabledReason
              ? () => void handleReScan()
              : undefined
          }
          onCompliance={() => setActiveTab('compliance')}
          onSeverity={(severity) => {
            setSeverityFilter(severity as VulnerabilityViewSettings['severity']);
            setPage(1);
          }}
          onPackage={(name) => {
            clearVulnerabilityFilters();
            setPkgInput(name);
            setPkgFilter(name);
          }}
        />
      )}

      {scan.status !== 'pending' && scan.status !== 'running' && activeTab === 'sbom' && (
        <SBOMWorkspace
          key={sbomPackageFocus?.requestId ?? 'default'}
          loadComponents={(query) => getScanSBOM(id, query)}
          loadGraph={(focus) => getScanSBOMGraph(id, focus)}
          loadComponent={(componentId) => getScanSBOMComponent(id, componentId)}
          downloadHref={`/api/v1/scans/${id}/sbom/download`}
          focusPackage={sbomPackageFocus}
        />
      )}
      {scan.status !== 'pending' && scan.status !== 'running' && activeTab === 'vulns' && (
        <Card className="gap-0 overflow-clip py-0">
          <Card.Header className="gap-2 border-b border-border p-3">
            <div className="space-y-3">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <SearchField
                  value={pkgInput}
                  onChange={(value) => setPkgInput(value)}
                  aria-label="Search CVE, package, or description"
                  name="scan-vuln-search"
                  className="min-w-0 flex-1"
                  variant="primary"
                >
                  <SearchField.Group>
                    <SearchField.SearchIcon />
                    <SearchField.Input placeholder="Search CVE, package, or description…" />
                    <SearchField.ClearButton />
                  </SearchField.Group>
                </SearchField>
                <FilterChips
                  label="Filter findings by fix"
                  onSelect={() => {
                    setHasFix(!hasFix);
                    setPage(1);
                  }}
                  items={[
                    {
                      id: 'fix',
                      label: 'Fix available',
                      active: hasFix,
                      count: vulnSummary?.with_fix,
                      tone: 'success',
                    },
                  ]}
                />
                <Popover>
                  <Popover.Trigger>
                    <Button size="sm" variant="outline">
                      <FilterIcon size={14} aria-hidden />
                      Filters
                      {advancedVulnerabilityFilterCount > 0
                        ? ` (${advancedVulnerabilityFilterCount})`
                        : ''}
                    </Button>
                  </Popover.Trigger>
                  <Popover.Content
                    className="w-[min(calc(100vw-2rem),34rem)]"
                    placement="bottom end"
                  >
                    <Popover.Dialog className="space-y-4 p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="text-sm font-semibold text-foreground">Filters and order</p>
                          <p className="mt-1 text-xs text-muted-foreground">
                            Narrow the finding list without losing your place.
                          </p>
                        </div>
                        {hasActiveVulnerabilityFilters ? (
                          <Button onPress={clearVulnerabilityFilters} size="sm" variant="tertiary">
                            Reset
                          </Button>
                        ) : null}
                      </div>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <SearchField
                          value={cveInput}
                          onChange={(value) => setCveInput(value)}
                          aria-label="Search CVE identifiers"
                          name="scan-vuln-cve-search"
                          className="min-w-0 w-full"
                          variant="secondary"
                        >
                          <Label className="mb-1.5 block text-xs font-medium text-muted-foreground">
                            CVE identifier
                          </Label>
                          <SearchField.Group>
                            <SearchField.SearchIcon />
                            <SearchField.Input placeholder="Search CVE (e.g. CVE-2026-31789)..." />
                            <SearchField.ClearButton />
                          </SearchField.Group>
                        </SearchField>
                        <Select
                          aria-label="Filter vulnerabilities by intelligence"
                          value={intelligenceFilter}
                          className="w-full"
                          variant="secondary"
                          onChange={(value: any) => {
                            setIntelligenceFilter(String(value ?? 'all') as IntelligenceFilter);
                            setPage(1);
                          }}
                        >
                          <Label className="mb-1.5 block text-xs font-medium text-muted-foreground">
                            Intelligence
                          </Label>
                          <Select.Trigger className="">
                            <Select.Value />
                            <Select.Indicator />
                          </Select.Trigger>
                          <Select.Popover>
                            <ListBox>
                              {INTELLIGENCE_FILTER_OPTIONS.map((option) => (
                                <ListBox.Item
                                  key={option.id}
                                  id={option.id}
                                  textValue={option.label}
                                >
                                  {option.label}
                                  <ListBox.ItemIndicator />
                                </ListBox.Item>
                              ))}
                            </ListBox>
                          </Select.Popover>
                        </Select>
                        <Select
                          aria-label="Sort vulnerabilities by"
                          value={sortBy}
                          className="w-full"
                          variant="secondary"
                          onChange={(value: any) => {
                            setSortBy(value as VulnerabilityViewSettings['sort_by']);
                            setPage(1);
                          }}
                        >
                          <Label className="mb-1.5 block text-xs font-medium text-muted-foreground">
                            Sort by
                          </Label>
                          <Select.Trigger className="">
                            <Select.Value />
                            <Select.Indicator />
                          </Select.Trigger>
                          <Select.Popover>
                            <ListBox>
                              <ListBox.Item id="vuln_id">CVE ID</ListBox.Item>
                              <ListBox.Item id="pkg_name">Package</ListBox.Item>
                              <ListBox.Item id="severity">Severity</ListBox.Item>
                              <ListBox.Item id="cvss_score">CVSS</ListBox.Item>
                              <ListBox.Item id="installed_version">Installed</ListBox.Item>
                              <ListBox.Item id="fixed_version">Fixed in</ListBox.Item>
                            </ListBox>
                          </Select.Popover>
                        </Select>
                        <Select
                          aria-label="Sort direction"
                          value={sortDir}
                          className="w-full"
                          variant="secondary"
                          onChange={(value: any) => {
                            setSortDir(value as VulnerabilityViewSettings['sort_dir']);
                            setPage(1);
                          }}
                        >
                          <Label className="mb-1.5 block text-xs font-medium text-muted-foreground">
                            Direction
                          </Label>
                          <Select.Trigger className="">
                            <Select.Value />
                            <Select.Indicator />
                          </Select.Trigger>
                          <Select.Popover>
                            <ListBox>
                              <ListBox.Item id="asc">Ascending</ListBox.Item>
                              <ListBox.Item id="desc">Descending</ListBox.Item>
                            </ListBox>
                          </Select.Popover>
                        </Select>
                        <FormField
                          hideLabel
                          label="Minimum CVSS"
                          type="number"
                          min={0}
                          max={10}
                          step={0.1}
                          value={minCvss || ''}
                          placeholder="Min CVSS"
                          onChange={(e: any) => {
                            const val = parseFloat(e.target.value);
                            setMinCvss(!isNaN(val) ? val : 0);
                            setPage(1);
                          }}
                          className="w-full"
                          containerClassName="w-full"
                        />
                        <div className="grid min-w-0 grid-cols-1 gap-3 border-t border-border pt-3 sm:col-span-2 sm:grid-cols-2">
                          {[
                            {
                              label: 'Hide acknowledged',
                              selected: hideSuppressed,
                              change: setHideSuppressed,
                            },
                            {
                              label: 'Xray policy first',
                              selected: xrayPolicyFirst,
                              change: setXrayPolicyFirst,
                            },
                            {
                              label: 'Policy failed',
                              selected: policyFailedOnly,
                              change: setPolicyFailedOnly,
                              disabled: workScope.kind !== 'org',
                            },
                          ].map((option) => (
                            <Checkbox
                              key={option.label}
                              isSelected={option.selected}
                              isDisabled={option.disabled}
                              onChange={(value) => {
                                option.change(value);
                                setPage(1);
                              }}
                            >
                              <Checkbox.Control>
                                <Checkbox.Indicator />
                              </Checkbox.Control>
                              <span>{option.label}</span>
                            </Checkbox>
                          ))}
                        </div>
                      </div>
                    </Popover.Dialog>
                  </Popover.Content>
                </Popover>
                <Dropdown>
                  {/* The trigger is the button; nesting a Button inside it would nest <button>s. */}
                  <Dropdown.Trigger className={buttonVariants({ size: 'sm', variant: 'outline' })}>
                    Saved view
                  </Dropdown.Trigger>
                  <Dropdown.Popover className="min-w-56">
                    <Dropdown.Menu
                      onAction={(key) => {
                        if (key === 'save') void saveVulnerabilityViewPreference();
                        if (key === 'reset_saved') resetToSavedVulnerabilityView();
                        if (key === 'reset_default') void resetVulnerabilityViewPreference();
                      }}
                    >
                      <Dropdown.Item
                        id="save"
                        isDisabled={
                          !viewSettingsReady || viewPreferenceSaving || !vulnerabilityViewHasChanges
                        }
                        textValue="Save as my default"
                      >
                        <Label>
                          {viewPreferenceSaving && vulnerabilityViewHasChanges
                            ? 'Saving…'
                            : 'Save as my default'}
                        </Label>
                      </Dropdown.Item>
                      <Dropdown.Item
                        id="reset_saved"
                        isDisabled={
                          !viewSettingsReady ||
                          viewPreferenceSaving ||
                          (!vulnerabilityViewHasChanges && !hasTransientVulnerabilityFilters)
                        }
                        textValue="Reset to saved"
                      >
                        <Label>Reset to saved</Label>
                      </Dropdown.Item>
                      <Dropdown.Item
                        id="reset_default"
                        isDisabled={
                          !viewSettingsReady ||
                          viewPreferenceSaving ||
                          !viewPreference?.has_user_override
                        }
                        textValue="Reset my default"
                      >
                        <Label>Reset my default</Label>
                      </Dropdown.Item>
                    </Dropdown.Menu>
                  </Dropdown.Popover>
                </Dropdown>
              </div>
            </div>
            {hasActiveVulnerabilityFilters || (policySettling && workScope.kind === 'org') ? (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                {hasActiveVulnerabilityFilters ? (
                  <>
                    <span aria-live="polite">
                      {vulnTotal.toLocaleString()} of {scanVulnerabilityTotal.toLocaleString()}{' '}
                      findings
                    </span>
                    <button
                      type="button"
                      className="cursor-pointer font-medium text-foreground underline-offset-2 hover:underline"
                      onClick={clearVulnerabilityFilters}
                    >
                      Clear filters
                    </button>
                  </>
                ) : null}
                {policySettling && workScope.kind === 'org' ? (
                  <span className="inline-flex items-center gap-1.5">
                    <Spinner size="sm" aria-hidden />
                    Evaluating organization policies…
                  </span>
                ) : null}
              </div>
            ) : null}
          </Card.Header>

          {vulnError ? (
            <FormAlert
              className="mx-4 mt-4"
              title="Vulnerability triage failed to load"
              description={vulnError}
              action={
                <Button size="sm" variant="secondary" onPress={loadVulns}>
                  Retry
                </Button>
              }
            />
          ) : null}

          {vulns.length > 0 ? (
            <ul className="divide-y divide-border md:hidden" aria-label="Scan vulnerabilities">
              {vulns.map((v) => (
                <li key={v.id} className="space-y-2 px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <SeverityBadge severity={v.severity} />
                    <Button
                      variant="link"
                      onPress={() => openVulnerabilityDetails(v)}
                      className="h-auto p-0 font-mono text-xs font-medium"
                    >
                      {v.vuln_id || 'Unnamed finding'}
                    </Button>
                    {v.cvss_score ? (
                      <span className="text-xs tabular-nums text-muted-foreground">
                        CVSS {v.cvss_score.toFixed(1)}
                      </span>
                    ) : null}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-medium [overflow-wrap:anywhere]">{v.pkg_name}</p>
                    <p className="break-all font-mono text-xs text-muted-foreground">
                      {v.installed_version}
                    </p>
                    <FindingRemediation vuln={v} />
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <IntelligenceStatusChip posture={v.current_posture} />
                    <FirstSeenBadge firstSeenAt={v.first_seen_at} />
                    {v.suppression ? (
                      <StatusTag tone="warning">
                        {labelFor(SUPPRESSION_STATUS_LABELS, v.suppression.status)}
                      </StatusTag>
                    ) : null}
                    {orgPolicyFailuresByVuln[normalizeVulnId(v.vuln_id)]?.length ? (
                      <StatusTag tone="danger">Org policy failed</StatusTag>
                    ) : null}
                    <XrayPolicyButton vulnerability={v} onOpen={openXrayPolicyDetails} />
                  </div>
                  <Button
                    onPress={() => {
                      openVulnerabilityDetails(v, true);
                    }}
                    size="sm"
                    variant="tertiary"
                  >
                    <Comment01Icon size={15} />
                    Review{v.comments?.length ? ` ${v.comments.length}` : ''}
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
          <div
            className={
              vulns.length ? 'hidden max-h-[65vh] overflow-auto md:block' : 'overflow-auto'
            }
          >
            <table
              aria-label="Scan vulnerabilities"
              aria-busy={vulnLoading}
              className="w-full min-w-[720px] table-fixed text-left text-sm"
            >
              <thead className="sticky top-0 z-10 border-b bg-card text-xs text-muted-foreground">
                <tr>
                  {(
                    [
                      ['severity', 'Severity', '12%'],
                      ['vuln_id', 'Vulnerability', '26%'],
                      ['pkg_name', 'Package', '20%'],
                      ['installed_version', 'Installed', '14%'],
                      ['fixed_version', 'Fixed in', '14%'],
                      ['cvss_score', 'CVSS', '8%'],
                    ] as const
                  ).map(([field, label, width]) => (
                    <th
                      key={field}
                      style={{ width }}
                      className="px-3 py-2 font-medium"
                      aria-sort={
                        sortBy === field ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'
                      }
                    >
                      <button
                        type="button"
                        className="cursor-pointer whitespace-nowrap hover:text-foreground"
                        onClick={() => {
                          setSortBy(field);
                          setSortDir(sortBy === field && sortDir === 'asc' ? 'desc' : 'asc');
                          setPage(1);
                        }}
                      >
                        {label}
                        {sortBy === field ? (sortDir === 'asc' ? ' ↑' : ' ↓') : ''}
                      </button>
                    </th>
                  ))}
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {!vulns.length && !vulnError && (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-muted-foreground">
                      {vulnLoading
                        ? 'Loading findings…'
                        : hasActiveVulnerabilityFilters
                          ? 'No matching findings.'
                          : isXrayBlocked
                            ? 'Xray blocked the image and reported no findings.'
                            : 'No vulnerabilities found.'}
                    </td>
                  </tr>
                )}
                {vulns.map((v) => {
                  const failedPolicies = orgPolicyFailuresByVuln[normalizeVulnId(v.vuln_id)] ?? [];
                  const hasPolicyFailure = failedPolicies.length > 0;
                  const later =
                    v.current_posture?.state === 'fix_available'
                      ? v.current_posture.fixed_versions?.join(', ')
                      : '';
                  const fixes = v.fixed_version || later;
                  return (
                    <tr
                      key={v.id}
                      className="cursor-pointer hover:bg-muted/50 [&_td]:px-3 [&_td]:py-2.5"
                      onClick={(event) => {
                        if (!(event.target as Element).closest('button,a,[role=menuitem]'))
                          openVulnerabilityDetails(v);
                      }}
                    >
                      <td>
                        <SeverityBadge severity={v.severity} />
                      </td>
                      <td>
                        <button
                          className="block max-w-full cursor-pointer truncate text-left font-mono text-xs font-medium hover:underline"
                          onClick={() => openVulnerabilityDetails(v)}
                        >
                          {v.vuln_id || 'Unnamed finding'}
                        </button>
                        <p
                          className="truncate text-xs text-muted-foreground"
                          title={v.title || v.description}
                        >
                          {v.title || v.description || v.data_source}
                        </p>
                        <div className="flex flex-wrap items-center gap-1">
                          {v.suppression && (
                            <>
                              <StatusTag tone="warning">
                                {labelFor(SUPPRESSION_STATUS_LABELS, v.suppression.status)}
                              </StatusTag>
                              <SuppressionSourceBadge source={v.suppression.source} />
                            </>
                          )}
                          {/* The "Fixed in" column already says a fix exists. */}
                          {later ? null : <IntelligenceStatusChip posture={v.current_posture} />}
                          {hasPolicyFailure ? (
                            <Tooltip delay={0}>
                              <Tooltip.Trigger className="inline-flex">
                                <StatusTag tone="danger">Org policy failed</StatusTag>
                              </Tooltip.Trigger>
                              <Tooltip.Content placement="top" showArrow>
                                <div className="max-w-xs space-y-2 p-0.5">
                                  {failedPolicies.map((policy) => (
                                    <div key={policy.name} className="space-y-1">
                                      <p className="text-xs font-semibold text-foreground">
                                        {policy.name}
                                      </p>
                                      {policy.ruleSummaries.length > 0 ? (
                                        <div className="space-y-0.5">
                                          {policy.ruleSummaries.map((rule) => (
                                            <p
                                              key={`${policy.name}-${rule}`}
                                              className="text-xs text-foreground"
                                            >
                                              {rule}
                                            </p>
                                          ))}
                                        </div>
                                      ) : null}
                                    </div>
                                  ))}
                                </div>
                              </Tooltip.Content>
                            </Tooltip>
                          ) : null}
                          <XrayPolicyButton vulnerability={v} onOpen={openXrayPolicyDetails} />
                        </div>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="block max-w-full cursor-pointer truncate text-left hover:underline"
                          title={v.pkg_name}
                          onClick={() => openPackageInSBOM(v)}
                        >
                          {v.pkg_name}
                        </button>
                      </td>
                      <td
                        className="truncate font-mono text-xs text-muted-foreground"
                        title={v.installed_version}
                      >
                        {v.installed_version || '—'}
                      </td>
                      <td className="truncate font-mono text-xs" title={fixes}>
                        <span
                          className={fixes ? 'text-success-foreground' : 'text-muted-foreground'}
                        >
                          {fixes || '—'}
                        </span>
                        {!v.fixed_version && later ? (
                          <span
                            className="block truncate font-sans text-muted-foreground"
                            title="Published after this scan ran"
                          >
                            since scan
                          </span>
                        ) : null}
                      </td>
                      <td className="tabular-nums">
                        {v.cvss_score ? v.cvss_score.toFixed(1) : '—'}
                      </td>
                      <td onClick={(event) => event.stopPropagation()}>
                        <RowActionsMenu
                          label={`Actions for ${v.vuln_id} in ${v.pkg_name}`}
                          items={[
                            {
                              id: 'review',
                              label: `Review${v.comments?.length ? ' (' + v.comments.length + ')' : ''}`,
                              onAction: () => openVulnerabilityDetails(v, true),
                            },
                            {
                              id: 'package',
                              label: 'Open in SBOM',
                              onAction: () => openPackageInSBOM(v),
                            },
                          ]}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <TablePager
            page={page}
            pageSize={LIMIT}
            total={vulnTotal}
            onPageChange={setPage}
            noun="findings"
          />
        </Card>
      )}

      {scan.status !== 'pending' && scan.status !== 'running' && activeTab === 'compliance' && (
        <div className="space-y-4">
          <Card className="overflow-hidden gap-0 py-0">
            <Card.Content className="space-y-4 border-b border-border p-4">
              {complianceError ? (
                <StatusAlert
                  status="danger"
                  title="Compliance results unavailable"
                  description={complianceError}
                  action={
                    <Button
                      size="sm"
                      variant="secondary"
                      onPress={() => void loadComplianceForScan(id).catch(() => {})}
                    >
                      Retry
                    </Button>
                  }
                />
              ) : null}
              <div className="flex items-center justify-between">
                <p className="text-sm font-medium text-foreground">
                  Compliance policies{' '}
                  <span className="ml-2 text-muted-foreground">{policyStatus}</span>
                </p>
                <Button
                  onPress={handleReEvaluate}
                  isDisabled={complianceLoading || !canMutateCurrentScan}
                  className=" hover:text-primary transition-colors disabled:opacity-40"
                  variant="secondary"
                >
                  {complianceLoading ? 'Evaluating…' : 'Re-evaluate'}
                </Button>
              </div>
              {complianceVulnError ? (
                <StatusAlert
                  status="warning"
                  title="Compliance vulnerability details unavailable"
                  description={complianceVulnError}
                  action={
                    <Button
                      size="sm"
                      variant="secondary"
                      onPress={() => {
                        setComplianceVulnError('');
                        setComplianceVulnLoaded(false);
                      }}
                    >
                      Retry
                    </Button>
                  }
                />
              ) : null}
              <div className="flex flex-col gap-2 sm:flex-row">
                <Select
                  aria-label="Organization to evaluate"
                  value={selectedOrgToAssign || '__none__'}
                  onChange={(value: any) =>
                    setSelectedOrgToAssign(String(value === '__none__' ? '' : (value ?? '')))
                  }
                  className="flex-1"
                  isDisabled={!canMutateCurrentScan}
                >
                  <Select.Trigger className="">
                    <Select.Value />
                    <Select.Indicator />
                  </Select.Trigger>
                  <Select.Popover>
                    <ListBox>
                      <ListBox.Item id="__none__">Choose organization</ListBox.Item>
                      {allOrgs
                        .filter((org) => !compliance.some((c) => c.org_id === org.id))
                        .map((org) => (
                          <ListBox.Item key={org.id} id={org.id}>
                            {org.name}
                          </ListBox.Item>
                        ))}
                    </ListBox>
                  </Select.Popover>
                </Select>
                <Button
                  className="btn-primary"
                  variant="primary"
                  isDisabled={!selectedOrgToAssign || !canMutateCurrentScan}
                  onPress={() => {
                    const orgId = selectedOrgToAssign;
                    setSelectedOrgToAssign('');
                    void handleAssignOrg(orgId);
                  }}
                >
                  Assign organization
                </Button>
              </div>
              {complianceByOrg.length > 0 && (
                <ul className="divide-y divide-border rounded-lg border">
                  {complianceByOrg.map(({ org_id, org_name, results }) => (
                    <li key={org_id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                      <span className="mr-1 text-sm font-medium">{org_name}</span>
                      {results
                        .toSorted(
                          (a, b) =>
                            a.status.localeCompare(b.status) ||
                            (a.policy_name ?? '').localeCompare(b.policy_name ?? '')
                        )
                        .map((result) => (
                          <span
                            key={result.id}
                            title={(result.policy_rules ?? []).map(describePolicyRule).join(', ')}
                          >
                            <StatusTag tone={result.status === 'fail' ? 'danger' : 'success'}>
                              {result.policy_name || 'Policy'}{' '}
                              {result.status === 'fail' ? 'failed' : 'passed'}
                            </StatusTag>
                          </span>
                        ))}
                      <Button
                        aria-label={`Remove ${org_name} from scan compliance`}
                        className="ml-auto"
                        size="sm"
                        variant="ghost"
                        isDisabled={!canMutateCurrentScan}
                        onPress={() => void handleRemoveOrg(org_id)}
                      >
                        Remove
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </Card.Content>

            {!complianceViolationRows.length ? (
              <div className="space-y-2 p-8 text-center">
                <p className="font-medium">
                  {policyStatus === 'Not evaluated'
                    ? 'No policy evaluation recorded'
                    : policyStatus}
                </p>
                <p className="text-sm text-muted-foreground">
                  {policyStatus === 'Not evaluated'
                    ? isXrayBlocked && scanVulnerabilityTotal === 0
                      ? 'Xray blocked the image and reported no findings, so organization policies have nothing to check.'
                      : canMutateCurrentScan
                        ? 'Assign an organization above to evaluate its policies.'
                        : 'No policy results are available for this scan.'
                    : policyStatus === 'Passed'
                      ? 'All evaluated policies passed.'
                      : ''}
                </p>
              </div>
            ) : (
              <Table.Responsive>
                <Table variant="secondary">
                  <Table.ScrollContainer className="rounded-none border-0">
                    <Table.Content aria-label="Policy violations">
                      <Table.Header>
                        <Table.Column isRowHeader className="w-[200px]">
                          Policy / organization
                        </Table.Column>
                        <Table.Column>Finding / package</Table.Column>
                        <Table.Column>Violation</Table.Column>
                        <Table.Column className="w-[180px]">Remediation</Table.Column>
                        <Table.Column className="w-[90px]">
                          <span className="sr-only">Actions</span>
                        </Table.Column>
                      </Table.Header>
                      <Table.Body>
                        {complianceViolationRows.map((row) => (
                          <Table.Row key={row.id} id={row.id}>
                            <Table.Cell data-label="Policy / organization">
                              <p className="break-words font-medium">{row.policyName}</p>
                              <p className="mt-1 break-words text-xs text-muted-foreground">
                                {row.orgName}
                              </p>
                              <p
                                className="mt-1 text-xs text-muted-foreground"
                                title={fullDate(row.evaluatedAt)}
                              >
                                Evaluated {timeAgo(row.evaluatedAt)}
                              </p>
                            </Table.Cell>
                            <Table.Cell data-label="Finding / package">
                              <Button
                                variant="link"
                                className="h-auto max-w-full justify-start whitespace-normal p-0 text-left font-mono text-xs"
                                isDisabled={!row.primaryMatch}
                                onPress={() => {
                                  if (row.primaryMatch) openVulnerabilityDetails(row.primaryMatch);
                                }}
                              >
                                {row.vulnId
                                  ? `${row.vulnId}${row.matchCount > 1 ? ` in ${row.matchCount} packages` : ''}`
                                  : 'Whole image'}
                              </Button>
                              {row.vulnId ? (
                                <>
                                  <p className="mt-1 break-all text-sm">
                                    {row.packageName || 'No package reported'}
                                  </p>
                                  <p className="mt-1 break-all font-mono text-xs text-muted-foreground">
                                    {row.installedVersion || '—'}
                                  </p>
                                </>
                              ) : null}
                            </Table.Cell>
                            <Table.Cell data-label="Violation">
                              <div className="mb-1 flex flex-wrap gap-2">
                                {row.severity ? <SeverityBadge severity={row.severity} /> : null}
                                <span className="text-xs text-muted-foreground">
                                  {row.rule || 'Policy rule'}
                                </span>
                              </div>
                              <p className="max-w-sm whitespace-normal text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]">
                                {row.message}
                              </p>
                            </Table.Cell>
                            <Table.Cell data-label="Remediation">
                              {!row.vulnId ? (
                                <span className="text-xs text-muted-foreground">—</span>
                              ) : row.hasFix ? (
                                <>
                                  <p className="text-xs font-medium text-success-foreground">
                                    Update available
                                  </p>
                                  <p className="mt-1 break-all font-mono text-xs text-muted-foreground">
                                    {row.fixedVersion}
                                  </p>
                                </>
                              ) : (
                                <p className="text-xs text-muted-foreground">No fix reported</p>
                              )}
                            </Table.Cell>
                            <Table.Cell data-label="Actions">
                              {(row.primaryMatch || canMutateCurrentScan) && (
                                <RowActionsMenu
                                  label={`Actions for ${row.policyName}`}
                                  items={[
                                    ...(row.primaryMatch
                                      ? [
                                          {
                                            id: 'details',
                                            label: 'View finding details',
                                            onAction: () =>
                                              openVulnerabilityDetails(row.primaryMatch!),
                                          },
                                        ]
                                      : []),
                                    ...(canMutateCurrentScan
                                      ? [
                                          {
                                            id: 'remove-org',
                                            label: `Remove ${row.orgName} policies`,
                                            variant: 'danger' as const,
                                            onAction: () => void handleRemoveOrg(row.orgId),
                                          },
                                        ]
                                      : []),
                                  ]}
                                />
                              )}
                            </Table.Cell>
                          </Table.Row>
                        ))}
                      </Table.Body>
                    </Table.Content>
                  </Table.ScrollContainer>
                </Table>
              </Table.Responsive>
            )}
          </Card>
        </div>
      )}

      {/* Details tab */}
      {scan.status !== 'pending' && scan.status !== 'running' && activeTab === 'details' && (
        <div className="space-y-4">
          <ScanStepTimeline
            scanId={scan.id}
            stepLogs={scan.step_logs}
            completedAt={scan.completed_at}
            status={scan.status}
            externalStatus={scan.external_status}
            scanProvider={scan.scan_provider}
            xrayMode={scan.xray_mode}
            xrayProviderScannedAt={scan.xray_provider_scanned_at}
          />
          <div className="grid items-start gap-4 lg:grid-cols-2">
            <ScanFacts scan={scan} />
            <Card className="min-w-0 gap-3">
              <Card.Header>
                <Card.Title className="text-sm font-medium">Ownership</Card.Title>
              </Card.Header>
              <Card.Content>
                <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <dt className="text-xs text-muted-foreground">Owner</dt>
                    <dd className="mt-1.5">
                      <OwnershipBadge
                        ownerType={scan.owner_type}
                        ownerOrgId={scan.owner_org_id}
                        orgNamesById={orgNamesById}
                      />
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Workspace</dt>
                    <dd className="mt-1 text-sm text-foreground">
                      {scan.owner_type === 'org' && scan.owner_org_id
                        ? (orgNamesById[scan.owner_org_id] ?? 'Org workspace')
                        : 'Personal'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Source</dt>
                    <dd
                      className="mt-1 break-words text-sm text-foreground"
                      style={{ overflowWrap: 'anywhere' }}
                      title={scan.helm_source_path}
                    >
                      {scan.helm_chart
                        ? `Helm ${scan.helm_chart}${scan.helm_source_path ? ` · ${scan.helm_source_path}` : ''}`
                        : scan.pipeline_initiator?.source === 'justscan_cli'
                          ? 'JustScan CLI'
                          : scan.pipeline_initiator
                            ? 'Pipeline API'
                            : 'Direct image scan'}
                    </dd>
                  </div>
                  {scan.pipeline_initiator ? (
                    <div>
                      <dt className="text-xs text-muted-foreground">Initiated by</dt>
                      <dd className="mt-1 text-sm text-foreground">
                        {scan.pipeline_initiator.token_description || 'Organization pipeline token'}
                      </dd>
                    </div>
                  ) : null}
                </dl>
              </Card.Content>
            </Card>

            {/* Scanner info */}
            {(scan.scan_provider ||
              scan.trivy_version ||
              scan.grype_version ||
              scan.trivy_vuln_db_updated_at ||
              scan.trivy_java_db_updated_at) && (
              <Card className="min-w-0 gap-3">
                <Card.Header>
                  <Card.Title className="text-sm font-medium">Scanner</Card.Title>
                </Card.Header>
                <Card.Content>
                  <dl className="grid grid-cols-1 gap-4">
                    <div>
                      <dt className="text-xs text-muted-foreground">Engine</dt>
                      <dd className="mt-1 text-sm font-medium text-foreground">
                        {labelFor(SCAN_PROVIDER_LABELS, scan.scan_provider)}{' '}
                        {scan.trivy_version || ''}
                        {scan.grype_version ? ` · Grype ${scan.grype_version}` : ''}
                      </dd>
                      <dd className="mt-1 text-xs text-muted-foreground">
                        {scan.completed_at
                          ? `Snapshot captured ${timeAgo(scan.completed_at)}`
                          : 'Snapshot captured when the scan completed'}
                      </dd>
                    </div>
                    {[
                      {
                        label: 'Vulnerability database',
                        updatedAt: scan.trivy_vuln_db_updated_at,
                        downloadedAt: scan.trivy_vuln_db_downloaded_at,
                      },
                      {
                        label: 'Java database',
                        updatedAt: scan.trivy_java_db_updated_at,
                        downloadedAt: scan.trivy_java_db_downloaded_at,
                      },
                    ].map((database) => (
                      <div key={database.label}>
                        <dt className="text-xs text-muted-foreground">{database.label}</dt>
                        <dd
                          className="mt-1 text-sm font-medium text-foreground"
                          title={database.updatedAt ? fullDate(database.updatedAt) : ''}
                        >
                          {database.updatedAt ? timeAgo(database.updatedAt) : 'Unknown'}
                        </dd>
                        <dd
                          className="mt-1 text-xs text-muted-foreground"
                          title={database.downloadedAt ? fullDate(database.downloadedAt) : ''}
                        >
                          Downloaded{' '}
                          {database.downloadedAt ? timeAgo(database.downloadedAt) : 'unknown'}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </Card.Content>
              </Card>
            )}
          </div>

          {fullImageConfig && (
            <div className="space-y-3">
              <p className="text-sm font-medium text-foreground">Image metadata</p>

              <Card>
                <Card.Content>
                  <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                    {[
                      { label: 'Created', value: imageCreated || '-' },
                      { label: 'Author', value: imageAuthor || '-' },
                      { label: 'Docker version', value: imageDockerVersion || '-' },
                      { label: 'Runtime user', value: imageUser || '-' },
                      { label: 'Working directory', value: imageWorkingDir || '-' },
                      {
                        label: 'Entrypoint',
                        value: imageEntrypoint.length > 0 ? imageEntrypoint.join(' ') : '-',
                      },
                      {
                        label: 'Command',
                        value: imageCommand.length > 0 ? imageCommand.join(' ') : '-',
                      },
                      {
                        label: 'Exposed ports',
                        value:
                          imageExposedPorts.length > 0
                            ? imageExposedPorts.join(', ')
                            : 'None declared',
                      },
                      {
                        label: 'Volumes',
                        value: imageVolumes.length > 0 ? imageVolumes.join(', ') : 'None declared',
                      },
                      {
                        label: 'Environment',
                        value: `${imageEnv.length} captured`,
                      },
                      { label: 'Labels', value: `${imageLabelEntries.length} captured` },
                    ].map((item) => (
                      <div key={item.label} className="min-w-0">
                        <dt className="text-xs text-muted-foreground">{item.label}</dt>
                        <dd className="mt-1 break-words text-sm text-foreground [overflow-wrap:anywhere]">
                          {item.value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </Card.Content>
              </Card>

              <Card className="gap-0 py-0">
                <Accordion allowsMultipleExpanded hideSeparator className="divide-y divide-border">
                  <Accordion.Item className="overflow-hidden rounded-lg">
                    <Accordion.Heading>
                      <Accordion.Trigger className="px-4 py-3 text-left">
                        <div className="flex min-w-0 flex-1 items-center justify-between gap-3">
                          <span className="text-sm font-medium text-muted-foreground dark:text-foreground">
                            Environment
                          </span>
                          <span className="text-xs text-muted-foreground">
                            {imageEnv.length} entries
                          </span>
                        </div>
                      </Accordion.Trigger>
                    </Accordion.Heading>
                    <Accordion.Panel>
                      <Accordion.Body className="pt-0">
                        {imageEnv.length > 0 ? (
                          <dl className="divide-y divide-border rounded-xl border border-border bg-muted/40 px-4">
                            {imageEnv.map((entry, index) => {
                              const separator = entry.indexOf('=');
                              const name = separator < 0 ? entry : entry.slice(0, separator);
                              const value = separator < 0 ? 'Not set' : entry.slice(separator + 1);
                              return (
                                <div
                                  key={`${name}:${index}`}
                                  className="grid gap-1 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] sm:gap-4"
                                >
                                  <dt className="break-all font-mono text-xs font-medium">
                                    {name}
                                  </dt>
                                  <dd className="whitespace-pre-wrap break-all font-mono text-xs text-muted-foreground">
                                    {value || 'Empty value'}
                                  </dd>
                                </div>
                              );
                            })}
                          </dl>
                        ) : (
                          <div className="rounded-xl px-3 py-2 text-xs text-muted-foreground border border-border bg-muted/40">
                            No environment variables were captured for this image.
                          </div>
                        )}
                      </Accordion.Body>
                    </Accordion.Panel>
                  </Accordion.Item>

                  <Accordion.Item className="overflow-hidden rounded-lg">
                    <Accordion.Heading>
                      <Accordion.Trigger className="px-4 py-3 text-left">
                        <div className="flex min-w-0 flex-1 items-center justify-between gap-3">
                          <span className="text-sm font-medium text-muted-foreground dark:text-foreground">
                            Labels
                          </span>
                          <span className="text-xs text-muted-foreground">
                            {imageLabelEntries.length} entries
                          </span>
                        </div>
                      </Accordion.Trigger>
                    </Accordion.Heading>
                    <Accordion.Panel>
                      <Accordion.Body className="pt-0">
                        {imageLabelEntries.length > 0 ? (
                          <div className="divide-y divide-border">
                            {imageLabelEntries.map(([key, value]) => (
                              <div
                                key={key}
                                className="grid gap-1 px-3 py-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] border border-border bg-muted/40"
                              >
                                <p className="text-sm font-medium text-muted-foreground">{key}</p>
                                <p className="mt-2 break-all  text-xs text-foreground">
                                  {value || '-'}
                                </p>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="rounded-xl px-3 py-2 text-xs text-muted-foreground border border-border bg-muted/40">
                            No labels were captured for this image.
                          </div>
                        )}
                      </Accordion.Body>
                    </Accordion.Panel>
                  </Accordion.Item>

                  <Accordion.Item className="overflow-hidden rounded-lg">
                    <Accordion.Heading>
                      <Accordion.Trigger className="px-4 py-3 text-left">
                        <div className="flex min-w-0 flex-1 items-center justify-between gap-3">
                          <span className="text-sm font-medium text-muted-foreground dark:text-foreground">
                            Raw image config
                          </span>
                          <span className="text-xs text-muted-foreground">JSON</span>
                        </div>
                      </Accordion.Trigger>
                    </Accordion.Heading>
                    <Accordion.Panel>
                      <Accordion.Body className="pt-0">
                        <pre className="overflow-x-auto rounded-xl p-4 text-xs leading-6 text-foreground border border-border bg-muted/40">
                          {JSON.stringify(fullImageConfig, null, 2)}
                        </pre>
                      </Accordion.Body>
                    </Accordion.Panel>
                  </Accordion.Item>
                </Accordion>
              </Card>
            </div>
          )}

          {allTags.length > 0 && (
            <Card>
              <Card.Content className="space-y-3 p-4">
                <h3 className="text-sm font-medium">Tags</h3>
                <div className="flex gap-2">
                  <Select
                    value={selectedTagToAdd || '__none__'}
                    onChange={(value: any) =>
                      setSelectedTagToAdd(String(value === '__none__' ? '' : (value ?? '')))
                    }
                    className="flex-1"
                    isDisabled={!canMutateCurrentScan}
                  >
                    <Select.Trigger className="">
                      <Select.Value />
                      <Select.Indicator />
                    </Select.Trigger>
                    <Select.Popover>
                      <ListBox>
                        <ListBox.Item id="__none__">Select a tag</ListBox.Item>
                        {allTags
                          .filter((tag) => !(scan.tags ?? []).some((t) => t.id === tag.id))
                          .map((tag) => (
                            <ListBox.Item key={tag.id} id={tag.id}>
                              {tag.name}
                            </ListBox.Item>
                          ))}
                      </ListBox>
                    </Select.Popover>
                  </Select>
                  <Button
                    className="btn-primary"
                    variant="primary"
                    isDisabled={!selectedTagToAdd || !canMutateCurrentScan}
                    onPress={() => {
                      const tag = allTags.find((candidate) => candidate.id === selectedTagToAdd);
                      if (!tag) return;
                      setSelectedTagToAdd('');
                      void toggleTag(tag);
                    }}
                  >
                    Add
                  </Button>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {(scan.tags ?? []).length === 0 ? (
                    <span className="text-xs text-muted-foreground">No tags assigned.</span>
                  ) : (
                    (scan.tags ?? []).map((tag) => (
                      <Button
                        key={tag.id}
                        className="inline-flex items-center gap-1.5 border "
                        variant="secondary"
                        isDisabled={tagLoading === tag.id || !canMutateCurrentScan}
                        onPress={() => void toggleTag(tag)}
                        style={{
                          background: tag.color + '22',
                          color: tag.color,
                          borderColor: tag.color + '50',
                        }}
                      >
                        <span>{tag.name}</span>
                        <span
                          className="inline-flex size-4 items-center justify-center rounded-full text-xs"
                          style={{ background: tag.color + '33' }}
                          aria-hidden
                        >
                          ×
                        </span>
                      </Button>
                    ))
                  )}
                </div>
              </Card.Content>
            </Card>
          )}
        </div>
      )}

      <Modal state={scanAccessModal}>
        <Modal.Backdrop isDismissable={false}>
          <Modal.Container size="md" placement="center">
            <Modal.Dialog className="surface-modal overflow-hidden">
              <Modal.Header>
                <Modal.Heading className="text-foreground font-semibold">
                  Manage scan access
                </Modal.Heading>
                <Modal.CloseTrigger className="text-muted-foreground hover:text-foreground dark:hover:text-foreground" />
              </Modal.Header>
              <Modal.Body className="py-5 space-y-4">
                {scanOrgGrantsError ? (
                  <FormAlert description={scanOrgGrantsError} title="Access update failed" />
                ) : null}
                <Card variant="secondary">
                  <div className="flex gap-2">
                    <p className="text-sm font-medium text-foreground">
                      {scan.image_name}:{scan.image_tag}
                    </p>
                    <OwnershipBadge
                      ownerType={scan.owner_type}
                      ownerOrgId={scan.owner_org_id}
                      orgNamesById={orgNamesById}
                    />
                  </div>
                  <p className="font-mono text-xs text-muted-foreground" title={scan.image_digest}>
                    {shortDigest(scan.image_digest)}
                  </p>
                </Card>

                <div className="space-y-2">
                  <div>
                    <h3 className="text-sm font-semibold text-foreground">Current access</h3>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      Organizations listed here can open this scan directly. Public or authenticated
                      share links remain configured separately.
                    </p>
                  </div>
                  {scanOrgGrantsLoading ? (
                    <div className="flex justify-center py-6">
                      <Spinner size="sm" />
                    </div>
                  ) : scanOrgGrants.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No organization grants yet.</p>
                  ) : (
                    <div className="space-y-2">
                      {scanOrgGrants.map((share) => (
                        <Card key={share.org_id} className="py-3" variant="secondary">
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <p className="text-sm font-medium text-foreground">
                                {share.org_name}
                              </p>
                              <p className="text-xs text-muted-foreground mt-0.5">
                                {share.is_owner ? 'Owner workspace' : 'Shared access'}
                              </p>
                            </div>
                            <div>
                              {share.is_owner ? (
                                <span className="text-xs font-medium text-muted-foreground">
                                  Locked
                                </span>
                              ) : (
                                <Button
                                  onPress={() => {
                                    void handleRevokeScanAccess(share.org_id);
                                  }}
                                  isDisabled={scanOrgGrantSaving}
                                  isIconOnly
                                  variant="danger-soft"
                                >
                                  <Delete01Icon size={15} />
                                </Button>
                              )}
                            </div>
                          </div>
                        </Card>
                      ))}
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  <div>
                    <h3 className="text-sm font-semibold text-foreground">Grant access</h3>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      Share this scan with another organization you manage.
                    </p>
                  </div>
                  {availableScanGrantTargets.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      No additional organizations are available for sharing.
                    </p>
                  ) : (
                    <div className="flex gap-2">
                      <Select
                        value={scanOrgGrantOrgId || '__none__'}
                        onChange={(value: any) =>
                          setScanOrgGrantOrgId(String(value === '__none__' ? '' : (value ?? '')))
                        }
                        className="flex-1"
                      >
                        <Select.Trigger className="">
                          <Select.Value />
                          <Select.Indicator />
                        </Select.Trigger>
                        <Select.Popover>
                          <ListBox>
                            <ListBox.Item id="__none__">Select an organization</ListBox.Item>
                            {availableScanGrantTargets.map((org) => (
                              <ListBox.Item key={org.id} id={org.id}>
                                {org.name}
                              </ListBox.Item>
                            ))}
                          </ListBox>
                        </Select.Popover>
                      </Select>
                      <Button
                        type="button"
                        onPress={() => {
                          void handleGrantScanAccess();
                        }}
                        isDisabled={!scanOrgGrantOrgId || scanOrgGrantSaving}
                        className="btn-primary disabled:opacity-60"
                        variant="primary"
                      >
                        Grant
                      </Button>
                    </div>
                  )}
                </div>
              </Modal.Body>
              <Modal.Footer>
                <Button
                  onPress={scanAccessModal.close}
                  className="btn-secondary"
                  type="button"
                  variant="secondary"
                >
                  Close
                </Button>
              </Modal.Footer>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>

      <ManageSuppressionAccessModal
        state={suppressionAccessModal}
        target={suppressionAccessTarget}
        shares={suppressionAccessShares}
        loading={suppressionAccessLoading}
        error={suppressionAccessError}
        saving={suppressionAccessSaving}
        selectedOrgId={suppressionAccessOrgId}
        onSelectedOrgIdChange={setSuppressionAccessOrgId}
        onGrant={() => {
          void handleGrantSuppressionAccess();
        }}
        onRevoke={(orgId) => {
          void handleRevokeSuppressionAccess(orgId);
        }}
        availableOrgTargets={availableSuppressionShareTargets.map((org) => ({
          id: org.id,
          name: org.name,
        }))}
        transferTargets={availableSuppressionTransferTargets.map((org) => ({
          id: org.id,
          name: org.name,
        }))}
        transferOrgId={suppressionTransferOrgId}
        onTransferOrgIdChange={setSuppressionTransferOrgId}
        onTransfer={() => {
          void handleTransferSuppressionOwnership();
        }}
        orgNamesById={orgNamesById}
        selectTriggerClassName={selectTriggerCls}
      />

      <VulnerabilityDetailsModal
        initialReview={reviewFirst}
        review={
          selectedVulnerability &&
          renderFindingReview(
            vulns.find((v) => v.id === selectedVulnerability.id) ?? selectedVulnerability
          )
        }
        vulnerability={
          vulns.find((v) => v.id === selectedVulnerability?.id) ?? selectedVulnerability
        }
        state={vulnerabilityDetailsModal}
        onClose={() => vulnerabilityDetailsModal.close()}
        loadContextAnalysis={(vulnerability) =>
          getVulnerabilityContextAnalysis(id, vulnerability.id)
        }
        loadHistory={(vulnerability) => getVulnerabilityHistory(id, vulnerability.id)}
      />
      {confirmDialog}

      <DetailSheet state={xrayPolicyDetailsModal}>
        <DetailSheet.Backdrop isDismissable={false}>
          <DetailSheet.Container size="lg" placement="center">
            <DetailSheet.Dialog className="surface-modal overflow-hidden w-[min(900px,calc(100vw-1.5rem))] max-w-none">
              <DetailSheet.Header>
                <div className="space-y-1">
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                    Xray policy details
                  </p>
                  <DetailSheet.Heading className="font-mono text-base font-semibold text-foreground sm:text-lg">
                    {selectedXrayVulnerability?.vuln_id || 'Unnamed finding'}
                  </DetailSheet.Heading>
                </div>
                <DetailSheet.CloseTrigger className="text-muted-foreground hover:text-foreground dark:hover:text-foreground" />
              </DetailSheet.Header>
              <DetailSheet.Body className="space-y-4">
                {(() => {
                  if (!selectedXrayVulnerability) {
                    return null;
                  }

                  const watchNames = xrayWatchNames(selectedXrayVulnerability);
                  const policyMatches = parseXrayWatchPolicyMatches(selectedXrayVulnerability);
                  const hasActiveBlocking =
                    selectedXrayVulnerability.xray_is_blocking === true ||
                    policyMatches.some(isActiveXrayPolicyMatch);

                  return (
                    <>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs text-muted-foreground">Current block state:</span>
                        <StatusTag className="border text-xs font-semibold">
                          {hasActiveBlocking ? 'Blocking is active' : 'Blocking is not active'}
                        </StatusTag>
                      </div>

                      {watchNames.length > 0 && (
                        <div className="space-y-1.5">
                          <p className="text-xs font-medium text-muted-foreground">Watches</p>
                          <div className="flex flex-wrap gap-2">
                            {watchNames.map((watchName) => (
                              <StatusTag key={watchName}>{watchName}</StatusTag>
                            ))}
                          </div>
                        </div>
                      )}

                      {policyMatches.length > 0 ? (
                        <ResourceList aria-label="Xray watch policy matches">
                          {policyMatches.map((match, index) => {
                            const active = isActiveXrayPolicyMatch(match);
                            return (
                              <ResourceList.Item
                                key={`${match.watchName}-${match.policy}-${match.rule}-${index}`}
                                title={match.policy || 'Unnamed policy'}
                                description={[
                                  match.watchName ? `Watch ${match.watchName}` : null,
                                  match.rule ? `Rule ${match.rule}` : null,
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                                tone={active ? 'danger' : 'default'}
                                meta={
                                  <StatusTag tone={active ? 'danger' : 'muted'}>
                                    {active ? 'Blocking' : 'Not blocking'}
                                  </StatusTag>
                                }
                              />
                            );
                          })}
                        </ResourceList>
                      ) : (
                        <Alert status="warning">
                          <Alert.Indicator />
                          <Alert.Content>
                            <Alert.Title>No watch-policy matches were persisted</Alert.Title>
                            <Alert.Description>
                              This vulnerability has Xray context, but no explicit watch-policy
                              match rows were returned from the export details payload.
                            </Alert.Description>
                          </Alert.Content>
                        </Alert>
                      )}
                    </>
                  );
                })()}
              </DetailSheet.Body>
              <DetailSheet.Footer>
                <Button
                  onPress={xrayPolicyDetailsModal.close}
                  className="btn-secondary"
                  type="button"
                  variant="secondary"
                >
                  Close
                </Button>
              </DetailSheet.Footer>
            </DetailSheet.Dialog>
          </DetailSheet.Container>
        </DetailSheet.Backdrop>
      </DetailSheet>
    </PageContainer>
  );
}
