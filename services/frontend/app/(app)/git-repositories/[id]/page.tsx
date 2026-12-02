'use client';

import { RepositoryOverview } from '@/components/git-repositories/repository-overview';
import { RepositoryActivity } from '@/components/git-repositories/repository-activity';
import { DiscoveryHistory } from '@/components/git-repositories/discovery-history';
import { ImageReference } from '@/components/git-repositories/image-reference';
import { StatusAlert } from '@/components/ui/form-alert';
import { Skeleton } from '@/components/ui/skeleton';
import { DiscoveryReviewTable } from '@/components/git-repositories/discovery-review-table';

import {
  Accordion,
  buttonVariants,
  Button,
  Card,
  Checkbox,
  Chip,
  Description,
  Dropdown,
  Label,
  ListBox,
  DetailSheet,
  SearchField,
  Select,
  TextArea,
  Tabs,
  useOverlayState,
} from '@/components/ui';
import {
  Cancel01Icon,
  Delete01Icon,
  Download01Icon,
  GitBranchIcon,
  MoreVerticalIcon,
  PackageIcon,
  Search01Icon,
  Settings02Icon,
} from 'hugeicons-react';
import { ArrowUpRight, Ban, ChevronDown, FileCode2, Undo2 } from 'lucide-react';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import Link from 'next/link';
import { useConfirmDialog } from '@/components/confirm-dialog';
import { useToast } from '@/components/toast';
import { EmptyState } from '@/components/ui/empty-state';
import { FormField } from '@/components/ui/form-field';
import { RowActionsMenu } from '@/components/ui/row-actions-menu';
import { FilterChips } from '@/components/ui/filter-chips';
import { StatusDot, StatusTag, type StatusDotTone } from '@/components/ui/status-dot';
import { PageContainer, PageTitle } from '@/components/ui/page-header';
import {
  cancelGitRepositoryRun,
  createGitRepositoryDiscoveryRule,
  createGitRepositoryHelmSource,
  createGitRepositoryImageExclusion,
  deleteGitRepositoryHelmSource,
  deleteGitRepositoryImageExclusion,
  deleteGitRepositoryImageRegistryOverride,
  deleteGitRepositoryImageRegistryOverrideRule,
  discoverGitRepository,
  exportGitRepositoryDiscoveryRules,
  getGitRepository,
  getGitRepositoryRun,
  getGitRepositoryDiscoveryChanges,
  listGitRepositories,
  listGitRepositoryCandidates,
  listGitRepositoryHelmSources,
  listGitRepositoryImageExclusions,
  listGitRepositoryImageRegistryOverrides,
  listGitRepositoryImageRegistryOverrideRules,
  listGitRepositoryLatestImageScans,
  listGitRepositoryRuns,
  listHelmRegistryCredentials,
  listRegistries,
  runGitRepository,
  setGitRepositoryImageRegistryOverride,
  setGitRepositoryImageRegistryOverrideRule,
  updateGitRepositoryHelmSource,
  type GitRepository,
  type GitRepositoryDiscoveryMode,
  type GitRepositoryDiscoveryChanges,
  type GitRepositoryHelmSource,
  type GitRepositoryHelmSourceInput,
  type GitRepositoryImageExclusion,
  type GitRepositoryImageRegistryOverride,
  type GitRepositoryImageRegistryOverrideRule,
  type GitRepositoryLatestImageScan,
  type GitRepositoryRun,
  type GitRepositoryRunCandidate,
  type GitRepositoryRunImage,
  type HelmRegistryCredential,
  type Registry,
} from '@/lib/api';
import { deferEffect } from '@/lib/defer-effect';
import { labelFor } from '@/lib/labels';
import { fullDate, timeAgo } from '@/lib/time';
import {
  GIT_RUN_STATUS_LABELS,
  displayImageRef,
  repositoryDisplayName,
} from '@/components/git-repositories/repository-name';

type Preview = { run: GitRepositoryRun; images: GitRepositoryRunImage[] };

type ImageHealthKind =
  'blocked' | 'policy' | 'failed' | 'running' | 'unscanned' | 'healthy' | 'excluded';

type ImageHealth = {
  kind: ImageHealthKind;
  label: string;
  reason: string;
  tone: StatusDotTone;
  rank: number;
};

type ImageFilter =
  | 'all'
  | 'failing'
  | 'blocked'
  | 'healthy'
  | 'unscanned'
  | 'excluded'
  | 'running'
  | 'added'
  | 'missing';

/** What the latest scan of an image says about it, in the order that matters. */
function imageHealth(
  scan: GitRepositoryLatestImageScan | undefined,
  excluded: boolean
): ImageHealth {
  if (excluded) {
    return {
      kind: 'excluded',
      label: 'Excluded',
      reason: 'Skipped by repository scans',
      tone: 'muted',
      rank: 6,
    };
  }
  if (!scan) {
    return {
      kind: 'unscanned',
      label: 'Not scanned',
      reason: 'No scan yet',
      tone: 'warning',
      rank: 4,
    };
  }
  if (scan.external_status === 'blocked_by_xray_policy') {
    return {
      kind: 'blocked',
      label: 'Blocked by Xray',
      reason: 'Xray policy blocked this image',
      tone: 'danger',
      rank: 0,
    };
  }
  const policies = scan.failed_policy_names ?? [];
  if (policies.length > 0) {
    return {
      kind: 'policy',
      label: 'Policy failed',
      reason:
        policies.slice(0, 3).join(', ') + (policies.length > 3 ? ` +${policies.length - 3}` : ''),
      tone: 'danger',
      rank: 1,
    };
  }
  if (scan.status === 'failed') {
    const firstLine = (scan.error_message ?? '').trim().split('\n')[0] ?? '';
    return {
      kind: 'failed',
      label: 'Scan failed',
      reason:
        firstLine.length > 140
          ? `${firstLine.slice(0, 140)}…`
          : firstLine || 'The scan did not complete',
      tone: 'danger',
      rank: 2,
    };
  }
  if (['pending', 'queued', 'running'].includes(scan.status)) {
    return {
      kind: 'running',
      label: 'Scanning',
      reason: 'Scan in progress',
      tone: 'accent',
      rank: 3,
    };
  }
  if (scan.status !== 'completed') {
    return {
      kind: 'unscanned',
      label: scan.status === 'cancelled' ? 'Cancelled' : 'Not completed',
      reason:
        scan.status === 'cancelled'
          ? 'The last scan was cancelled'
          : 'No completed scan result available',
      tone: 'muted',
      rank: 4,
    };
  }
  return {
    kind: 'healthy',
    label: 'Healthy',
    reason: 'Latest scan passed',
    tone: 'success',
    rank: 5,
  };
}

type HelmSourceMode = 'local' | 'repository' | 'url';

function HelmCredentialSelect({
  credentials,
  value,
  onChange,
}: {
  credentials: HelmRegistryCredential[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <Select
      aria-label="Helm registry credential"
      value={value || 'automatic'}
      onChange={(nextValue) => onChange(nextValue === 'automatic' ? '' : String(nextValue))}
      variant="secondary"
    >
      <Label>Helm registry credential</Label>
      <Select.Trigger>
        <Select.Value />
        <Select.Indicator />
      </Select.Trigger>
      <Select.Popover>
        <ListBox>
          <ListBox.Item id="automatic">Automatic matching</ListBox.Item>
          {credentials.map((credential) => (
            <ListBox.Item id={credential.id} key={credential.id} textValue={credential.name}>
              <div className="flex min-w-0 flex-col items-start gap-0.5">
                <Label>{credential.name}</Label>
                <Description className="!block break-all">
                  {credential.protocol.toUpperCase()} · {credential.url}
                </Description>
              </div>
              <ListBox.ItemIndicator />
            </ListBox.Item>
          ))}
        </ListBox>
      </Select.Popover>
      <Description>
        Select a Helm-only credential, or use automatic matching. Image registries are never used.
      </Description>
    </Select>
  );
}

function ImageRegistrySelect({
  registries,
  value,
  onChange,
  isDisabled,
}: {
  registries: Registry[];
  value: string | null;
  onChange: (value: string | null) => void;
  isDisabled?: boolean;
}) {
  return (
    <Select
      aria-label="Image registry and credential"
      className="w-full sm:max-w-xl"
      isDisabled={isDisabled}
      value={value ?? 'automatic'}
      onChange={(nextValue) =>
        onChange(nextValue && String(nextValue) !== 'automatic' ? String(nextValue) : null)
      }
      variant="secondary"
    >
      <Label className="sr-only">Image registry and credential</Label>
      <Select.Trigger>
        <Select.Value />
        <Select.Indicator />
      </Select.Trigger>
      <Select.Popover>
        <ListBox>
          <ListBox.Item id="automatic" textValue="Automatic matching">
            <div className="flex min-w-0 flex-col items-start gap-0.5">
              <Label>Automatic matching</Label>
              <Description className="!block">
                Match a configured image host; leave an unconfigured host as entered.
              </Description>
            </div>
            <ListBox.ItemIndicator />
          </ListBox.Item>
          {registries.map((registry) => (
            <ListBox.Item id={registry.id} key={registry.id} textValue={registry.name}>
              <div className="flex min-w-0 flex-col items-start gap-0.5">
                <Label>{registry.name}</Label>
                <Description className="!block break-all">
                  {registry.url} ·{' '}
                  {registry.scan_provider === 'artifactory_xray' ? 'Xray' : 'Trivy'}
                </Description>
              </div>
              <ListBox.ItemIndicator />
            </ListBox.Item>
          ))}
        </ListBox>
      </Select.Popover>
    </Select>
  );
}

function imageRepositoryRegistryPattern(fullRef: string) {
  const digestIndex = fullRef.indexOf('@');
  const taggedRef = digestIndex >= 0 ? fullRef.slice(0, digestIndex) : fullRef;
  const lastSlash = taggedRef.lastIndexOf('/');
  const lastColon = taggedRef.lastIndexOf(':');
  const repository = lastColon > lastSlash ? taggedRef.slice(0, lastColon) : taggedRef;
  const escapedRepository = repository.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return `^${escapedRepository}(?::[^/]+|@.+)?$`;
}

function imageRegistryRuleMatches(pattern: string, fullRef: string) {
  try {
    return new RegExp(pattern).test(fullRef);
  } catch {
    return false;
  }
}

function imageRegistryHost(imageRef: string): string | null {
  const trimmed = imageRef.trim().replace(/^\/+|\/+$/g, '');
  if (!trimmed.includes('/')) return null;
  const firstSegment = trimmed.split('/')[0]?.toLowerCase() ?? '';
  if (
    !firstSegment ||
    (firstSegment !== 'localhost' && !firstSegment.includes('.') && !firstSegment.includes(':'))
  ) {
    return null;
  }
  return firstSegment;
}

function locationsFor(image: GitRepositoryRunImage) {
  return image.locations?.items ?? [];
}

function discoveryModeLabel(mode: GitRepositoryDiscoveryMode) {
  switch (mode) {
    case 'kustomize':
      return 'Kustomize entrypoints';
    case 'manifests':
      return 'Plain Kubernetes manifests';
    case 'registry':
      return 'Registry references';
    case 'gitlab_ci':
      return 'GitLab CI configuration';
    default:
      return 'Automatic discovery';
  }
}

function registryDiscoverySource(repository: GitRepository, registries: Registry[]) {
  if (repository.discovery_registry_id) {
    const registry = registries.find((item) => item.id === repository.discovery_registry_id);
    if (registry) return `configured registry “${registry.name}” (${registry.url})`;
    return 'a configured registry that is not available in this workspace';
  }
  if (repository.discovery_registry?.trim()) {
    return `custom registry prefix “${repository.discovery_registry.trim()}”`;
  }
  return 'an unconfigured registry source';
}

function targetGroup(
  target: string,
  discoveryMode?: GitRepositoryDiscoveryMode,
  locationKind?: string
) {
  if (target.startsWith('Helm chart ')) {
    return { label: 'Helm', path: target.slice('Helm chart '.length) };
  }
  if (target.startsWith('Helm values ')) {
    return { label: 'Helm', path: target.slice('Helm values '.length) };
  }
  if (discoveryMode === 'registry' || /registry/i.test(locationKind ?? '')) {
    return { label: 'Registry references', path: target };
  }
  if (/kustomization\.ya?ml$/i.test(target)) {
    return { label: 'Kustomize', path: target };
  }
  if (discoveryMode === 'gitlab_ci' || locationKind === 'GitLabCI') {
    return { label: 'GitLab CI', path: target };
  }
  return { label: 'Manifests', path: target };
}

export default function GitRepositoryDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [detailView, setDetailView] = useState('images');
  const router = useRouter();
  const [repository, setRepository] = useState<GitRepository | null>(null);
  const [runs, setRuns] = useState<GitRepositoryRun[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [comparison, setComparison] = useState<{
    runID: string;
    data: GitRepositoryDiscoveryChanges | null;
    error: string;
  } | null>(null);
  const discoveryChanges =
    comparison?.runID === preview?.run.id ? (comparison?.data ?? null) : null;
  const comparisonError = comparison?.runID === preview?.run.id ? (comparison?.error ?? '') : '';
  const [candidates, setCandidates] = useState<GitRepositoryRunCandidate[]>([]);
  const [reviewing, setReviewing] = useState<GitRepositoryRunCandidate | null>(null);
  const [resolution, setResolution] = useState<'helm' | 'kustomize' | 'manifests' | 'ignore'>(
    'helm'
  );
  const [chart, setChart] = useState('');
  const [values, setValues] = useState('');
  const [helmSourceType, setHelmSourceType] = useState<HelmSourceMode>('local');
  const [chartRepositoryID, setChartRepositoryID] = useState('');
  const [chartCloneURL, setChartCloneURL] = useState('');
  const [chartRef, setChartRef] = useState('HEAD');
  const [chartAuthType, setChartAuthType] = useState<'none' | 'token' | 'basic'>('none');
  const [chartUsername, setChartUsername] = useState('');
  const [chartCredential, setChartCredential] = useState('');
  const [releaseName, setReleaseName] = useState('');
  const [helmRegistryCredentialID, setHelmRegistryCredentialID] = useState<string | null>(null);
  const helmCredentialSelectionTouched = useRef(false);
  const [imageSearch, setImageSearch] = useState('');
  const [imageFilter, setImageFilter] = useState<ImageFilter>('all');
  const [expandedImageRefs, setExpandedImageRefs] = useState<Set<string>>(new Set());
  const [helmSources, setHelmSources] = useState<GitRepositoryHelmSource[]>([]);
  const [availableRepositories, setAvailableRepositories] = useState<GitRepository[]>([]);
  const [availableHelmCredentials, setAvailableHelmCredentials] = useState<
    HelmRegistryCredential[]
  >([]);
  const [editingHelmSource, setEditingHelmSource] = useState<GitRepositoryHelmSource | null>(null);
  const [selectedCandidateIDs, setSelectedCandidateIDs] = useState<Set<string>>(new Set());
  const [selectedImageRefs, setSelectedImageRefs] = useState<Set<string>>(new Set());
  const [imageExclusions, setImageExclusions] = useState<GitRepositoryImageExclusion[]>([]);
  const [imageRegistryOverrides, setImageRegistryOverrides] = useState<
    GitRepositoryImageRegistryOverride[]
  >([]);
  const [imageRegistryOverrideRules, setImageRegistryOverrideRules] = useState<
    GitRepositoryImageRegistryOverrideRule[]
  >([]);
  const [registryRulePattern, setRegistryRulePattern] = useState('');
  const [registryRuleRegistryID, setRegistryRuleRegistryID] = useState('');
  const [registryRuleError, setRegistryRuleError] = useState('');
  const [savingRegistryRule, setSavingRegistryRule] = useState(false);
  const [registries, setRegistries] = useState<Registry[]>([]);
  const [latestImageScans, setLatestImageScans] = useState<GitRepositoryLatestImageScan[]>([]);
  const reviewOverlay = useOverlayState();
  const helmSourceOverlay = useOverlayState();
  const [loading, setLoading] = useState(true);
  const [discovering, setDiscovering] = useState(false);
  const [ignoringCandidates, setIgnoringCandidates] = useState(false);
  const [startingScan, setStartingScan] = useState(false);
  const [cancellingRun, setCancellingRun] = useState(false);
  const [updatingImageExclusions, setUpdatingImageExclusions] = useState(false);
  const [savingImageRegistryRef, setSavingImageRegistryRef] = useState<string | null>(null);
  const [savingHelmSource, setSavingHelmSource] = useState(false);
  const { success, error } = useToast();
  const { confirm, dialog: confirmDialog } = useConfirmDialog();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [
        nextRepository,
        nextRuns,
        nextExclusions,
        nextImageRegistryOverrides,
        nextImageRegistryOverrideRules,
        nextRegistries,
        nextLatestImageScans,
        nextHelmSources,
        nextCredentials,
      ] = await Promise.all([
        getGitRepository(id),
        listGitRepositoryRuns(id),
        listGitRepositoryImageExclusions(id),
        listGitRepositoryImageRegistryOverrides(id),
        listGitRepositoryImageRegistryOverrideRules(id),
        listRegistries().catch(() => []),
        listGitRepositoryLatestImageScans(id),
        listGitRepositoryHelmSources(id),
        listHelmRegistryCredentials().catch(() => []),
      ]);
      setRepository(nextRepository);
      setRuns(nextRuns);
      setImageExclusions(nextExclusions);
      setImageRegistryOverrides(nextImageRegistryOverrides);
      setImageRegistryOverrideRules(nextImageRegistryOverrideRules);
      setRegistries(nextRegistries);
      setLatestImageScans(nextLatestImageScans);
      setHelmSources(nextHelmSources);
      setAvailableHelmCredentials(nextCredentials);
      const latestDryRun = nextRuns.find(
        (run) =>
          run.trigger === 'dry_run' && run.status === 'completed' && run.ref === nextRepository.ref
      );
      if (latestDryRun) {
        const [nextPreview, nextCandidates] = await Promise.all([
          getGitRepositoryRun(id, latestDryRun.id),
          listGitRepositoryCandidates(id, latestDryRun.id),
        ]);
        setPreview(nextPreview);
        setCandidates(nextCandidates);
      } else {
        setPreview(null);
        setCandidates([]);
      }
    } catch (caught) {
      error(caught instanceof Error ? caught.message : 'Could not load Git repository.');
    } finally {
      setLoading(false);
    }
  }, [error, id]);

  useEffect(() => deferEffect(() => void load()), [load]);

  const previewRunID = preview?.run.id;
  useEffect(() => {
    if (!previewRunID) return;
    let current = true;
    void getGitRepositoryDiscoveryChanges(id, previewRunID)
      .then((changes) => {
        if (current) {
          setComparison({ runID: previewRunID, data: changes, error: '' });
        }
      })
      .catch(() => {
        if (current)
          setComparison({
            runID: previewRunID,
            data: null,
            error: 'Discovery changes could not be loaded. The current images are still available.',
          });
      });
    return () => {
      current = false;
    };
  }, [id, previewRunID]);

  const activeRun = runs.find((run) => ['queued', 'discovering', 'scanning'].includes(run.status));
  const hasActiveRun = Boolean(activeRun);

  useEffect(() => {
    if (!hasActiveRun) return;
    const refresh = () => {
      void Promise.all([listGitRepositoryRuns(id), listGitRepositoryLatestImageScans(id)])
        .then(([nextRuns, nextLatestImageScans]) => {
          setRuns(nextRuns);
          setLatestImageScans(nextLatestImageScans);
        })
        .catch(() => undefined);
    };
    refresh();
    const interval = window.setInterval(refresh, 3_000);
    return () => window.clearInterval(interval);
  }, [hasActiveRun, id]);

  async function discover() {
    if (hasActiveRun || discovering || startingScan) return;
    setDiscovering(true);
    try {
      const result = await discoverGitRepository(id);
      setSelectedImageRefs(new Set());
      setImageFilter('all');
      setPreview({
        run: result.run,
        images: (result.images ?? []).map((image) => ({
          ...image,
          id: image.full_ref,
          run_id: result.run.id,
          locations: { items: image.locations },
          state: 'discovered',
        })),
      });
      setRuns((current) => [result.run, ...current]);
      setCandidates(await listGitRepositoryCandidates(id, result.run.id));
      setLatestImageScans(await listGitRepositoryLatestImageScans(id));
      setSelectedCandidateIDs(new Set());
      success(`Dry run completed: ${(result.images ?? []).length} images discovered.`);
    } catch (caught) {
      error(caught instanceof Error ? caught.message : 'Dry run failed.');
    } finally {
      setDiscovering(false);
    }
  }

  function review(candidate: GitRepositoryRunCandidate) {
    setReviewing(candidate);
    setResolution(candidate.detected_type.startsWith('helm') ? 'helm' : 'manifests');
    setChart('');
    setValues(candidate.detected_type === 'helm_values' ? candidate.path : '');
    setHelmSourceType('local');
    setChartRepositoryID('');
    setChartCloneURL('');
    setChartRef('HEAD');
    setChartAuthType('none');
    setChartUsername('');
    setChartCredential('');
    setHelmRegistryCredentialID(null);
    helmCredentialSelectionTouched.current = false;
    setReleaseName('');
    void Promise.all([listGitRepositories(), listHelmRegistryCredentials().catch(() => [])])
      .then(([nextRepositories, nextCredentials]) => {
        setAvailableRepositories(nextRepositories);
        setAvailableHelmCredentials(nextCredentials);
      })
      .catch(() => undefined);
    reviewOverlay.open();
  }

  async function saveResolution() {
    if (!reviewing) return;
    if (resolution === 'helm' && !chart.trim()) {
      error('Enter the local Helm chart path before saving this rule.');
      return;
    }
    const config =
      resolution === 'kustomize' || resolution === 'manifests' ? { paths: [reviewing.path] } : {};
    try {
      if (resolution === 'helm') {
        const source = helmSourcePayload();
        await createGitRepositoryHelmSource(id, source);
        setHelmSources(await listGitRepositoryHelmSources(id));
      } else {
        await createGitRepositoryDiscoveryRule(id, {
          path_pattern: reviewing.path,
          resolution,
          config,
        });
      }
      reviewOverlay.close();
      success(
        resolution === 'helm'
          ? 'Helm source saved. Running a new dry discovery.'
          : 'Discovery rule saved. Running a new dry discovery.'
      );
      await discover();
    } catch (caught) {
      error(caught instanceof Error ? caught.message : 'Could not save discovery rule.');
    }
  }

  function helmSourcePayload(): GitRepositoryHelmSourceInput {
    const source: GitRepositoryHelmSourceInput = {
      source_type: helmSourceType,
      chart_path: chart.trim(),
      values: values
        .split('\n')
        .map((value) => value.trim())
        .filter(Boolean),
      release_name: releaseName.trim(),
      helm_registry_credential_id:
        editingHelmSource?.dependency_registry_id && !helmCredentialSelectionTouched.current
          ? undefined
          : helmRegistryCredentialID,
    };
    if (helmSourceType === 'repository') source.chart_repository_id = chartRepositoryID;
    if (helmSourceType === 'url') {
      source.clone_url = chartCloneURL.trim();
      source.ref = chartRef.trim() || 'HEAD';
      source.auth_type = chartAuthType;
      source.username = chartUsername.trim();
      if (chartCredential) source.credential = chartCredential;
    }
    return source;
  }

  async function openHelmSourceEditor(source?: GitRepositoryHelmSource) {
    setEditingHelmSource(source ?? null);
    setHelmSourceType(source?.source_type ?? 'local');
    setChartRepositoryID(source?.chart_repository_id ?? '');
    setChartCloneURL(source?.clone_url ?? '');
    setChartRef(source?.ref ?? 'HEAD');
    setChartAuthType(source?.auth_type ?? 'none');
    setChartUsername(source?.username ?? '');
    setChartCredential('');
    setHelmRegistryCredentialID(
      source?.helm_registry_credential_id ?? (source?.dependency_registry_id ? null : null)
    );
    helmCredentialSelectionTouched.current = false;
    setChart(source?.chart_path ?? '');
    setValues(source?.values.join('\n') ?? '');
    setReleaseName(source?.release_name ?? '');
    try {
      const [nextRepositories, nextCredentials] = await Promise.all([
        listGitRepositories(),
        listHelmRegistryCredentials().catch(() => []),
      ]);
      setAvailableRepositories(nextRepositories);
      setAvailableHelmCredentials(nextCredentials);
      helmSourceOverlay.open();
    } catch (caught) {
      error(caught instanceof Error ? caught.message : 'Could not load chart repositories.');
    }
  }

  async function saveHelmSource() {
    if (!chart.trim()) {
      error('Enter the Helm chart path before saving this source.');
      return;
    }
    if (helmSourceType === 'repository' && !chartRepositoryID) {
      error('Select the registered chart repository.');
      return;
    }
    if (helmSourceType === 'url' && !chartCloneURL.trim()) {
      error('Enter the chart repository URL.');
      return;
    }
    setSavingHelmSource(true);
    try {
      const source = helmSourcePayload();
      if (editingHelmSource) {
        await updateGitRepositoryHelmSource(id, editingHelmSource.id, source);
      } else {
        await createGitRepositoryHelmSource(id, source);
      }
      setHelmSources(await listGitRepositoryHelmSources(id));
      helmSourceOverlay.close();
      success('Helm source saved. Run a dry discovery to apply it.');
    } catch (caught) {
      error(caught instanceof Error ? caught.message : 'Could not save Helm source.');
    } finally {
      setSavingHelmSource(false);
    }
  }

  async function removeHelmSource(source: GitRepositoryHelmSource) {
    const confirmed = await confirm({
      title: 'Remove Helm source?',
      message: `This stops discovering workloads rendered by ${source.chart_path}.`,
      confirmLabel: 'Remove source',
      variant: 'danger',
    });
    if (!confirmed) return;
    try {
      await deleteGitRepositoryHelmSource(id, source.id);
      setHelmSources((current) => current.filter((item) => item.id !== source.id));
      success('Helm source removed.');
    } catch (caught) {
      error(caught instanceof Error ? caught.message : 'Could not remove Helm source.');
    }
  }

  function toggleCandidate(candidateID: string, isSelected: boolean) {
    setSelectedCandidateIDs((current) => {
      const next = new Set(current);
      if (isSelected) next.add(candidateID);
      else next.delete(candidateID);
      return next;
    });
  }

  function toggleAllPending(
    isSelected: boolean,
    ids = pendingCandidates.map((candidate) => candidate.id)
  ) {
    setSelectedCandidateIDs((current) => {
      const next = new Set(current);
      for (const id of ids) {
        if (isSelected) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  function toggleImage(imageRef: string, isSelected: boolean) {
    setSelectedImageRefs((current) => {
      const next = new Set(current);
      if (isSelected) next.add(imageRef);
      else next.delete(imageRef);
      return next;
    });
  }

  function toggleAllImages(isSelected: boolean) {
    setSelectedImageRefs((current) => {
      const next = new Set(current);
      for (const image of filteredSelectableImages) {
        if (isSelected) next.add(image.full_ref);
        else next.delete(image.full_ref);
      }
      return next;
    });
  }

  async function ignoreSelectedCandidates() {
    const selected = pendingCandidates.filter((candidate) =>
      selectedCandidateIDs.has(candidate.id)
    );
    if (selected.length === 0) return;
    setIgnoringCandidates(true);
    try {
      await Promise.all(
        selected.map((candidate) =>
          createGitRepositoryDiscoveryRule(id, {
            path_pattern: candidate.path,
            resolution: 'ignore',
            config: {},
          })
        )
      );
      setSelectedCandidateIDs(new Set());
      success(`${selected.length} paths ignored. Running one new dry discovery.`);
      await discover();
    } catch (caught) {
      error(caught instanceof Error ? caught.message : 'Could not ignore the selected paths.');
    } finally {
      setIgnoringCandidates(false);
    }
  }

  async function startScan(selectedImages?: string[]) {
    if (
      hasActiveRun ||
      startingScan ||
      discovering ||
      (selectedImages && selectedImages.length === 0)
    )
      return;
    setStartingScan(true);
    try {
      const run = await runGitRepository(id, { policy: 'all', selected_images: selectedImages });
      setRuns((current) => [run, ...current]);
      setSelectedImageRefs(new Set());
      success(
        selectedImages
          ? `${selectedImages.length} selected image scans queued.`
          : 'Full repository scan queued.'
      );
    } catch (caught) {
      error(caught instanceof Error ? caught.message : 'Could not start repository scan.');
    } finally {
      setStartingScan(false);
    }
  }

  async function cancelActiveRun() {
    if (!activeRun) return;
    const confirmed = await confirm({
      title: 'Cancel repository scan?',
      message:
        'This stops the repository run and cancels any queued or running image scans. Completed scans remain available.',
      confirmLabel: 'Cancel scan',
      variant: 'danger',
    });
    if (!confirmed) return;
    setCancellingRun(true);
    try {
      const cancelled = await cancelGitRepositoryRun(id, activeRun.id);
      setRuns((current) => current.map((run) => (run.id === cancelled.id ? cancelled : run)));
      setLatestImageScans(await listGitRepositoryLatestImageScans(id));
      success('Repository scan cancelled.');
    } catch (caught) {
      error(caught instanceof Error ? caught.message : 'Could not cancel repository scan.');
    } finally {
      setCancellingRun(false);
    }
  }

  async function excludeImages(refs: string[]) {
    if (refs.length === 0) return;
    setUpdatingImageExclusions(true);
    try {
      await Promise.all(refs.map((ref) => createGitRepositoryImageExclusion(id, ref)));
      setImageExclusions(await listGitRepositoryImageExclusions(id));
      setSelectedImageRefs(new Set());
      success(
        `${refs.length} image${refs.length === 1 ? '' : 's'} excluded from future repository scans.`
      );
    } catch (caught) {
      error(caught instanceof Error ? caught.message : 'Could not exclude the selected images.');
    } finally {
      setUpdatingImageExclusions(false);
    }
  }

  async function reenableImage(exclusion: GitRepositoryImageExclusion) {
    setUpdatingImageExclusions(true);
    try {
      await deleteGitRepositoryImageExclusion(id, exclusion.id);
      setImageExclusions((current) => current.filter((item) => item.id !== exclusion.id));
      success('Image re-enabled for future repository scans.');
    } catch (caught) {
      error(caught instanceof Error ? caught.message : 'Could not re-enable this image.');
    } finally {
      setUpdatingImageExclusions(false);
    }
  }

  function toggleImageOpen(fullRef: string) {
    setExpandedImageRefs((current) => {
      const next = new Set(current);
      if (next.has(fullRef)) next.delete(fullRef);
      else next.add(fullRef);
      return next;
    });
  }

  async function updateImageRegistry(imageRef: string, registryID: string | null) {
    const current = imageRegistryOverrides.find((override) => override.full_ref === imageRef);
    const matchingRule = imageRegistryOverrideRules.find((rule) =>
      imageRegistryRuleMatches(rule.pattern, imageRef)
    );
    if (!registryID && !current && !matchingRule) return;
    if (!registryID && matchingRule) {
      const matchedImageCount = (preview?.images ?? []).filter((image) =>
        imageRegistryRuleMatches(matchingRule.pattern, image.full_ref)
      ).length;
      if (
        matchedImageCount > 1 &&
        !(await confirm({
          title: 'Remove registry pattern?',
          message: `This pattern currently matches ${matchedImageCount} discovered images. Removing it clears the registry override for all of them and future matching refs.`,
          confirmLabel: 'Remove pattern',
          variant: 'danger',
        }))
      ) {
        return;
      }
    }
    setSavingImageRegistryRef(imageRef);
    try {
      if (registryID) {
        const pattern = imageRepositoryRegistryPattern(imageRef);
        const [override, rule] = await Promise.all([
          setGitRepositoryImageRegistryOverride(id, imageRef, registryID),
          setGitRepositoryImageRegistryOverrideRule(id, pattern, registryID),
        ]);
        setImageRegistryOverrides((overrides) => [
          override,
          ...overrides.filter((item) => item.full_ref !== imageRef),
        ]);
        setImageRegistryOverrideRules((rules) => [
          rule,
          ...rules.filter((item) => item.pattern !== pattern),
        ]);
        success('Registry override saved for this image and future tags.');
      } else {
        if (current) {
          await deleteGitRepositoryImageRegistryOverride(id, current.id);
          setImageRegistryOverrides((overrides) =>
            overrides.filter((item) => item.id !== current.id)
          );
        }
        if (matchingRule) {
          await deleteGitRepositoryImageRegistryOverrideRule(id, matchingRule.id);
          setImageRegistryOverrideRules((rules) =>
            rules.filter((item) => item.id !== matchingRule.id)
          );
        }
        success('Image registry override cleared.');
      }
    } catch (caught) {
      error(caught instanceof Error ? caught.message : 'Could not update the image registry.');
      void load();
    } finally {
      setSavingImageRegistryRef(null);
    }
  }

  async function saveImageRegistryOverrideRule(event: React.FormEvent) {
    event.preventDefault();
    const pattern = registryRulePattern.trim();
    if (!pattern || !registryRuleRegistryID) {
      setRegistryRuleError('Enter a pattern and choose a registry.');
      return;
    }
    try {
      new RegExp(pattern);
    } catch {
      setRegistryRuleError('Enter a valid regular expression.');
      return;
    }
    setSavingRegistryRule(true);
    setRegistryRuleError('');
    try {
      const rule = await setGitRepositoryImageRegistryOverrideRule(
        id,
        pattern,
        registryRuleRegistryID
      );
      setImageRegistryOverrideRules((rules) => [
        rule,
        ...rules.filter((item) => item.pattern !== pattern),
      ]);
      setRegistryRulePattern('');
      success('Registry pattern saved.');
    } catch (caught) {
      setRegistryRuleError(
        caught instanceof Error ? caught.message : 'Could not save the registry pattern.'
      );
    } finally {
      setSavingRegistryRule(false);
    }
  }

  async function removeImageRegistryOverrideRule(rule: GitRepositoryImageRegistryOverrideRule) {
    const matchedImageCount = (preview?.images ?? []).filter((image) =>
      imageRegistryRuleMatches(rule.pattern, image.full_ref)
    ).length;
    if (
      matchedImageCount > 1 &&
      !(await confirm({
        title: 'Remove registry pattern?',
        message: `This pattern currently matches ${matchedImageCount} discovered images. Removing it clears the registry override for all of them and future matching refs.`,
        confirmLabel: 'Remove pattern',
        variant: 'danger',
      }))
    ) {
      return;
    }
    setSavingRegistryRule(true);
    try {
      await deleteGitRepositoryImageRegistryOverrideRule(id, rule.id);
      setImageRegistryOverrideRules((rules) => rules.filter((item) => item.id !== rule.id));
      success('Registry pattern removed.');
    } catch (caught) {
      error(caught instanceof Error ? caught.message : 'Could not remove the registry pattern.');
    } finally {
      setSavingRegistryRule(false);
    }
  }

  async function exportRules() {
    try {
      const yaml = await exportGitRepositoryDiscoveryRules(id);
      const url = URL.createObjectURL(new Blob([yaml], { type: 'application/x-yaml' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = '.justscan.yaml';
      link.click();
      URL.revokeObjectURL(url);
    } catch (caught) {
      error(caught instanceof Error ? caught.message : 'Could not export discovery rules.');
    }
  }

  const files = useMemo(() => {
    const grouped = new Map<string, { file: string; kind?: string; refs: string[] }>();
    for (const image of preview?.images ?? []) {
      for (const location of locationsFor(image)) {
        const source = location.target || location.file;
        const key = `${location.kind ?? ''}\u0000${source}`;
        const item = grouped.get(key) ?? { file: source, kind: location.kind, refs: [] };
        item.refs.push(image.full_ref);
        grouped.set(key, item);
      }
    }
    return [...grouped.values()].sort(
      (left, right) =>
        left.file.localeCompare(right.file) || (left.kind ?? '').localeCompare(right.kind ?? '')
    );
  }, [preview]);

  const filesByDeploymentType = useMemo(() => {
    const groups = new Map<string, Array<[string, string[]]>>();
    for (const { file, kind, refs } of files) {
      const group = targetGroup(file, repository?.discovery_mode, kind);
      const items = groups.get(group.label) ?? [];
      items.push([group.path, refs]);
      groups.set(group.label, items);
    }
    return ['Kustomize', 'Helm', 'GitLab CI', 'Registry references', 'Manifests']
      .map((label) => [label, groups.get(label) ?? []] as const)
      .filter(([, items]) => items.length > 0);
  }, [files, repository?.discovery_mode]);

  const previewImages = useMemo(() => preview?.images ?? [], [preview]);
  const exclusionByRef = useMemo(
    () => new Map(imageExclusions.map((exclusion) => [exclusion.full_ref, exclusion])),
    [imageExclusions]
  );
  const imageRegistryOverrideByRef = useMemo(
    () => new Map(imageRegistryOverrides.map((override) => [override.full_ref, override])),
    [imageRegistryOverrides]
  );
  const registryByID = useMemo(
    () => new Map(registries.map((registry) => [registry.id, registry])),
    [registries]
  );
  const latestScanByRef = useMemo(
    () => new Map(latestImageScans.map((scan) => [scan.full_ref, scan])),
    [latestImageScans]
  );
  const selectableChartRepositories = useMemo(() => {
    const result: GitRepository[] = [];
    for (const item of availableRepositories) {
      if (item.id !== id) result.push(item);
    }
    return result;
  }, [availableRepositories, id]);
  const helmCredentialByID = useMemo(
    () => new Map(availableHelmCredentials.map((credential) => [credential.id, credential])),
    [availableHelmCredentials]
  );
  const healthByRef = useMemo(() => {
    const map = new Map<string, ImageHealth>();
    for (const image of previewImages) {
      map.set(
        image.full_ref,
        imageHealth(latestScanByRef.get(image.full_ref), exclusionByRef.has(image.full_ref))
      );
    }
    return map;
  }, [exclusionByRef, latestScanByRef, previewImages]);
  const healthCounts = useMemo(() => {
    const counts = { failing: 0, blocked: 0, healthy: 0, unscanned: 0, excluded: 0, running: 0 };
    for (const health of healthByRef.values()) {
      if (health.kind === 'failed') counts.failing += 1;
      else if (health.kind === 'blocked' || health.kind === 'policy') counts.blocked += 1;
      else if (health.kind === 'healthy') counts.healthy += 1;
      else if (health.kind === 'unscanned') counts.unscanned += 1;
      else if (health.kind === 'excluded') counts.excluded += 1;
      else counts.running += 1;
    }
    return counts;
  }, [healthByRef]);
  const addedRefs = useMemo(() => new Set(discoveryChanges?.added ?? []), [discoveryChanges]);
  const normalizedImageSearch = imageSearch.trim().toLowerCase();
  const filteredPreviewImages = previewImages
    .filter((image) => {
      if (normalizedImageSearch && !image.full_ref.toLowerCase().includes(normalizedImageSearch)) {
        return false;
      }
      const kind = healthByRef.get(image.full_ref)?.kind;
      switch (imageFilter) {
        case 'added':
          return addedRefs.has(image.full_ref);
        case 'missing':
          return false;
        case 'running':
          return kind === 'running';
        case 'failing':
          return kind === 'failed';
        case 'blocked':
          return kind === 'blocked' || kind === 'policy';
        case 'healthy':
          return kind === 'healthy';
        case 'unscanned':
          return kind === 'unscanned';
        case 'excluded':
          return kind === 'excluded';
        default:
          return true;
      }
    })
    .sort(
      (left, right) =>
        (healthByRef.get(left.full_ref)?.rank ?? 9) - (healthByRef.get(right.full_ref)?.rank ?? 9)
    );
  const selectableImages = previewImages.filter((image) => !exclusionByRef.has(image.full_ref));
  const filteredSelectableImages = filteredPreviewImages.filter(
    (image) => !exclusionByRef.has(image.full_ref)
  );
  const selectedFilteredImageCount = filteredSelectableImages.filter((image) =>
    selectedImageRefs.has(image.full_ref)
  ).length;
  const currentSelectedRefs = selectableImages
    .filter((image) => selectedImageRefs.has(image.full_ref))
    .map((image) => image.full_ref);
  const latestScanRun = runs.find((run) => run.trigger !== 'dry_run');
  const latestDiscoveryAttempt = runs.find(
    (run) => run.trigger === 'dry_run' && run.ref === repository?.ref
  );
  const completedImages = selectableImages.filter(
    (image) => latestScanByRef.get(image.full_ref)?.status === 'completed'
  ).length;
  const pendingCandidates = candidates.filter((candidate) => candidate.status === 'unresolved');
  const handledCandidates = candidates
    .filter((candidate) => candidate.status !== 'unresolved')
    .sort(
      (left, right) =>
        Number(left.status === 'ignored') - Number(right.status === 'ignored') ||
        left.path.localeCompare(right.path)
    );

  if (loading) {
    return (
      <PageContainer>
        <div role="status" aria-label="Loading repository" aria-busy="true" className="space-y-4">
          <span className="sr-only">Loading repository…</span>
          <Card className="space-y-4 p-5">
            <Skeleton className="h-7 w-2/3 max-w-md rounded-md" />
            <Skeleton className="h-4 w-1/2 rounded-md" />
            <Skeleton className="h-20 w-full rounded-lg" />
          </Card>
          <Skeleton className="h-8 w-2/3 max-w-lg rounded-md" />
          <Card className="gap-0 p-4">
            {Array.from({ length: 5 }, (_, index) => (
              <div key={index} className="space-y-2 border-b border-border py-4 last:border-0">
                <Skeleton className="h-4 w-2/3 rounded-md" />
                <Skeleton className="h-3 w-1/3 rounded-md" />
              </div>
            ))}
          </Card>
        </div>
      </PageContainer>
    );
  }
  if (!repository) {
    return (
      <PageContainer>
        <EmptyState
          icon={<GitBranchIcon />}
          title="Git repository not found"
          description="It may have been removed or you may no longer have access."
        />
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      <PageTitle
        title={repositoryDisplayName(repository)}
        icon={<GitBranchIcon />}
        breadcrumbs={[
          { label: 'Git repositories', href: '/git-repositories' },
          { label: repositoryDisplayName(repository) },
        ]}
        description={`${repository.clone_url} · ${repository.ref} · ${discoveryModeLabel(repository.discovery_mode)}${repository.discovery_mode === 'registry' ? ` · ${registryDiscoverySource(repository, registries)}` : ''}${repository.owner_type === 'org' ? ' · Scans appear in the organization workspace.' : ''}`}
        actions={
          <div className="flex items-center gap-2">
            {activeRun ? (
              <Button
                isPending={cancellingRun}
                onPress={() => void cancelActiveRun()}
                variant="danger"
              >
                <Cancel01Icon size={16} /> Cancel active scan
              </Button>
            ) : (
              <>
                <Button
                  isDisabled={discovering || startingScan}
                  isPending={discovering}
                  variant={preview ? 'secondary' : 'primary'}
                  onPress={() => void discover()}
                >
                  <Search01Icon size={16} /> {preview ? 'Refresh discovery' : 'Discover images'}
                </Button>
                {preview ? (
                  <Button
                    isPending={startingScan}
                    isDisabled={discovering || selectableImages.length === 0}
                    onPress={() =>
                      void startScan(
                        currentSelectedRefs.length
                          ? currentSelectedRefs
                          : selectableImages.map((image) => image.full_ref)
                      )
                    }
                  >
                    <PackageIcon size={16} />{' '}
                    {currentSelectedRefs.length
                      ? `Scan ${currentSelectedRefs.length} selected`
                      : `Scan ${selectableImages.length} images`}
                  </Button>
                ) : null}
              </>
            )}
            <Dropdown>
              <Dropdown.Trigger
                aria-label="Open repository actions"
                className={buttonVariants({ isIconOnly: true, variant: 'secondary' })}
              >
                <MoreVerticalIcon size={16} />
              </Dropdown.Trigger>
              <Dropdown.Popover className="min-w-[220px]" placement="bottom end">
                <Dropdown.Menu
                  onAction={(key) => {
                    if (key === 'scan-all' && !hasActiveRun && !discovering) void startScan();
                    if (key === 'discover' && !hasActiveRun && !startingScan) void discover();
                    if (key === 'export') void exportRules();
                  }}
                >
                  <Dropdown.Item
                    id="scan-all"
                    isDisabled={hasActiveRun || startingScan || discovering}
                    textValue="Start full scan"
                  >
                    <div className="flex items-center gap-2">
                      <GitBranchIcon size={14} />
                      <Label>Start full scan</Label>
                    </div>
                  </Dropdown.Item>
                  <Dropdown.Item
                    id="discover"
                    isDisabled={hasActiveRun || discovering || startingScan}
                    textValue="Dry run discovery"
                  >
                    <div className="flex items-center gap-2">
                      <Search01Icon size={14} />
                      <Label>Dry run discovery</Label>
                    </div>
                  </Dropdown.Item>
                  <Dropdown.Item id="export" textValue="Export .justscan.yaml">
                    <div className="flex items-center gap-2">
                      <Download01Icon size={14} />
                      <Label>Export .justscan.yaml</Label>
                    </div>
                  </Dropdown.Item>
                </Dropdown.Menu>
              </Dropdown.Popover>
            </Dropdown>
          </div>
        }
      />

      <RepositoryOverview
        repository={repository}
        discovery={preview?.run}
        latestScan={latestScanRun}
        total={selectableImages.length}
        scanned={completedImages}
        targets={files.length}
        pending={pendingCandidates.length}
        failing={healthCounts.failing}
        blocked={healthCounts.blocked}
        changes={discoveryChanges}
        onReview={() => setDetailView('review')}
        onFilter={(filter) => {
          setImageFilter(filter);
          setDetailView('images');
        }}
        onMissing={() => {
          setImageFilter('missing');
          setDetailView('images');
        }}
      />
      {activeRun ? (
        <StatusAlert
          status="accent"
          title={labelFor(GIT_RUN_STATUS_LABELS, activeRun.status)}
          description="The repository run is active. Image statuses update automatically."
        />
      ) : null}
      {comparisonError ? <StatusAlert status="warning" description={comparisonError} /> : null}
      {latestDiscoveryAttempt?.status === 'failed' ? (
        <StatusAlert
          status="warning"
          title="The latest discovery failed"
          description={
            preview
              ? 'Showing the last successful snapshot. A failed discovery does not mark images as missing.'
              : 'No successful snapshot is available for this Git ref yet. Check Activity for the discovery error.'
          }
          action={
            <Button size="sm" variant="secondary" onPress={() => setDetailView('activity')}>
              View activity
            </Button>
          }
        />
      ) : null}

      <Tabs
        selectedKey={detailView}
        onSelectionChange={(key) => setDetailView(String(key))}
        variant="underline"
        className="gap-4"
      >
        <Tabs.ListContainer>
          <Tabs.List aria-label="Repository views">
            {[
              { id: 'images', label: 'Images' },
              { id: 'review', label: 'Discovery review' },
              { id: 'tree', label: 'Source tree' },
              { id: 'configuration', label: 'Configuration' },
              { id: 'activity', label: 'Activity' },
            ].map((tab) => (
              <Tabs.Tab key={tab.id} id={tab.id}>
                {tab.label}
                {tab.id === 'review' && pendingCandidates.length > 0 ? (
                  <Tabs.Badge>{pendingCandidates.length}</Tabs.Badge>
                ) : null}
              </Tabs.Tab>
            ))}
          </Tabs.List>
        </Tabs.ListContainer>
        <Tabs.Panel id="configuration" className="space-y-4 outline-none">
          <div>
            <h2 className="text-base font-semibold">Repository configuration</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Connection, discovery inputs, and registry routing for this repository.
            </p>
          </div>
          <div className="grid items-start gap-4 xl:grid-cols-2">
            <Card className="gap-3">
              <Card.Header>
                <Card.Title>Git connection</Card.Title>
                <Card.Description>
                  The source repository and workspace for scan results.
                </Card.Description>
              </Card.Header>
              <Card.Content>
                <dl className="space-y-4 text-sm">
                  <div>
                    <dt className="text-xs text-muted-foreground">Clone URL</dt>
                    <dd className="mt-1 break-all font-mono">{repository.clone_url}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Git ref</dt>
                    <dd className="mt-1 break-all font-mono">{repository.ref}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Workspace</dt>
                    <dd className="mt-1">
                      {repository.owner_type === 'org'
                        ? 'Organization workspace'
                        : 'Personal workspace'}
                    </dd>
                  </div>
                </dl>
              </Card.Content>
            </Card>
            <Card className="gap-3">
              <Card.Header>
                <Card.Title>Discovery &amp; scheduling</Card.Title>
                <Card.Description>
                  How references are discovered and when scans run.
                </Card.Description>
              </Card.Header>
              <Card.Content>
                <dl className="grid gap-4 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-xs text-muted-foreground">Discovery mode</dt>
                    <dd className="mt-1">{discoveryModeLabel(repository.discovery_mode)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Rescan policy</dt>
                    <dd className="mt-1">
                      {repository.rescan_policy === 'all' ? 'All images' : 'Changed images only'}
                    </dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-xs text-muted-foreground">Schedule</dt>
                    <dd className="mt-1">
                      {repository.enabled
                        ? `${repository.schedule} · ${repository.timezone}`
                        : 'Manual scanning'}
                    </dd>
                  </div>
                  {repository.discovery_mode === 'registry' ? (
                    <div className="sm:col-span-2">
                      <dt className="text-xs text-muted-foreground">Registry discovery source</dt>
                      <dd className="mt-1 break-all">
                        {registryDiscoverySource(repository, registries)}
                      </dd>
                    </div>
                  ) : null}
                  {repository.entrypoints?.length ? (
                    <div className="sm:col-span-2">
                      <dt className="text-xs text-muted-foreground">Entrypoints</dt>
                      <dd className="mt-1 space-y-1">
                        {repository.entrypoints.map((path) => (
                          <code key={path} className="block break-all text-xs">
                            {path}
                          </code>
                        ))}
                      </dd>
                    </div>
                  ) : null}
                  <div className="sm:col-span-2">
                    <dt className="text-xs text-muted-foreground">Ignored discovery paths</dt>
                    <dd className="mt-1 flex flex-wrap gap-2">
                      {repository.discovery_excludes?.length ? (
                        repository.discovery_excludes.map((path) => (
                          <Chip key={path} size="sm" variant="soft">
                            <code>{path}</code>
                          </Chip>
                        ))
                      ) : (
                        <span className="text-muted-foreground">No additional path exclusions</span>
                      )}
                    </dd>
                  </div>
                </dl>
              </Card.Content>
            </Card>
          </div>

          <Card className="gap-3">
            <Card.Header>
              <Card.Title>Registry override patterns</Card.Title>
              <Card.Description>
                {imageRegistryOverrideRules.length === 0
                  ? 'None yet. Changing an image’s registry saves a pattern across its tags.'
                  : `${imageRegistryOverrideRules.length} configured`}
              </Card.Description>
            </Card.Header>
            <Card.Content>
              <div className="space-y-4">
                <p className="max-w-3xl text-sm text-muted-foreground">
                  Route matching images to a registry using RE2 patterns. Exact image overrides take
                  priority; otherwise, the most recently updated matching pattern wins.
                </p>
                {imageRegistryOverrideRules.length > 0 ? (
                  <div className="space-y-2">
                    {imageRegistryOverrideRules.map((rule) => {
                      const ruleRegistry = registryByID.get(rule.registry_id);
                      const matchCount = previewImages.filter((image) =>
                        imageRegistryRuleMatches(rule.pattern, image.full_ref)
                      ).length;
                      return (
                        <div
                          key={rule.id}
                          className="flex min-w-0 items-center gap-3 border-b border-border py-3 last:border-b-0"
                        >
                          <div className="min-w-0 flex-1">
                            <code className="block break-all text-xs text-foreground">
                              {rule.pattern}
                            </code>
                            <p className="mt-1 text-xs text-muted-foreground">
                              {ruleRegistry?.name ?? 'Registry unavailable'} · matches {matchCount}{' '}
                              {matchCount === 1 ? 'discovered image' : 'discovered images'}
                            </p>
                          </div>
                          <Button
                            aria-label={`Remove registry pattern ${rule.pattern}`}
                            isDisabled={savingRegistryRule}
                            isIconOnly
                            size="sm"
                            variant="tertiary"
                            onPress={() => void removeImageRegistryOverrideRule(rule)}
                          >
                            <Delete01Icon size={16} />
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                ) : null}
                <form
                  onSubmit={saveImageRegistryOverrideRule}
                  className="grid items-end gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,0.65fr)_auto]"
                >
                  <div className="space-y-2">
                    <FormField
                      label="Image reference pattern"
                      placeholder="^ghcr\\.io/team/api(:.*)?$"
                      value={registryRulePattern}
                      onChange={(event) => setRegistryRulePattern(event.target.value)}
                    />
                  </div>
                  <Select
                    aria-label="Registry for image ref pattern"
                    isDisabled={savingRegistryRule || registries.length === 0}
                    value={registryRuleRegistryID || '__none__'}
                    onChange={(value) =>
                      setRegistryRuleRegistryID(String(value === '__none__' ? '' : (value ?? '')))
                    }
                    variant="secondary"
                  >
                    <Label>Registry</Label>
                    <Select.Trigger>
                      <Select.Value />
                      <Select.Indicator />
                    </Select.Trigger>
                    <Select.Popover>
                      <ListBox>
                        <ListBox.Item id="__none__">Choose a registry</ListBox.Item>
                        {registries.map((registry) => (
                          <ListBox.Item
                            key={registry.id}
                            id={registry.id}
                            textValue={registry.name}
                          >
                            {registry.name}
                          </ListBox.Item>
                        ))}
                      </ListBox>
                    </Select.Popover>
                  </Select>
                  <Button
                    isDisabled={!registryRulePattern.trim() || !registryRuleRegistryID}
                    isPending={savingRegistryRule}
                    type="submit"
                    variant="secondary"
                  >
                    Save pattern
                  </Button>
                  <p className="text-xs text-muted-foreground md:col-span-3">
                    Patterns match the full image reference, including its tag or digest. Changing
                    an image’s registry below saves a pattern across its tags.
                  </p>
                  {registryRuleError ? (
                    <p className="text-xs text-destructive md:col-span-3">{registryRuleError}</p>
                  ) : null}
                </form>
              </div>
            </Card.Content>
          </Card>

          <Card className="overflow-hidden gap-0 py-0">
            <Card.Header className="flex flex-row flex-wrap items-start justify-between gap-3 border-b border-border p-4">
              <div className="flex min-w-0 items-start gap-3">
                <PackageIcon size={16} className="mt-0.5 shrink-0 text-muted-foreground" />
                <div className="min-w-0">
                  <Card.Title>Managed Helm sources</Card.Title>
                  <Card.Description>
                    Render local or external Git charts with values from this deployment repository.
                  </Card.Description>
                </div>
              </div>
              <Button size="sm" variant="secondary" onPress={() => void openHelmSourceEditor()}>
                Add Helm source
              </Button>
            </Card.Header>
            <Card.Content className="p-0">
              <div className="divide-y divide-border">
                {helmSources.length === 0 ? (
                  <p className="p-4 text-sm text-muted-foreground">
                    Add a source when a chart lives outside this repository or needs explicit Helm
                    values.
                  </p>
                ) : (
                  helmSources.map((source) => {
                    const credential = source.helm_registry_credential_id
                      ? helmCredentialByID.get(source.helm_registry_credential_id)
                      : null;
                    return (
                      <div
                        key={source.id}
                        className="flex flex-wrap items-start justify-between gap-3 px-4 py-3"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <code className="break-all text-xs font-medium text-foreground">
                              {source.chart_path}
                            </code>
                            <StatusTag>
                              {source.source_type === 'local'
                                ? 'This repository'
                                : source.source_type === 'repository'
                                  ? 'Registered repository'
                                  : 'Direct Git URL'}
                            </StatusTag>
                          </div>
                          <p className="text-xs text-muted-foreground">
                            {source.values.length > 0
                              ? `Values: ${source.values.join(', ')}`
                              : 'Chart defaults only'}
                            {source.release_name ? ` · Release: ${source.release_name}` : ''}
                          </p>
                          <div className="text-xs text-muted-foreground">
                            <p>
                              Dependency credentials:{' '}
                              {credential?.name ??
                                (source.dependency_registry_id
                                  ? 'Legacy image registry'
                                  : 'Automatic matching')}
                            </p>
                            {credential ? (
                              <p className="mt-0.5 break-all text-muted-foreground/80">
                                {credential.protocol.toUpperCase()} · {credential.url}
                              </p>
                            ) : null}
                            {source.dependency_registry_id ? (
                              <p className="mt-1 text-warning-foreground">
                                Legacy registry link — edit and select a Helm credential to migrate
                                it.
                              </p>
                            ) : null}
                          </div>
                          {source.source_type === 'url' ? (
                            <p className="truncate text-xs text-muted-foreground">
                              {source.clone_url} · {source.ref}
                            </p>
                          ) : null}
                        </div>
                        <RowActionsMenu
                          label={`Actions for Helm source ${source.chart_path}`}
                          items={[
                            {
                              id: 'edit',
                              label: 'Edit source',
                              icon: <Settings02Icon size={14} />,
                              onAction: () => void openHelmSourceEditor(source),
                            },
                            {
                              id: 'remove',
                              label: 'Remove source',
                              icon: <Delete01Icon size={14} />,
                              variant: 'danger',
                              onAction: () => void removeHelmSource(source),
                            },
                          ]}
                        />
                      </div>
                    );
                  })
                )}
              </div>
            </Card.Content>
          </Card>
        </Tabs.Panel>
        <Tabs.Panel id="images" className="space-y-4 outline-none">
          {!preview ? (
            <EmptyState
              icon={<Search01Icon />}
              title="No discovery preview yet"
              description="Run a dry discovery to inspect images and their source locations before creating a scan."
              action={{ label: 'Run dry discovery', onClick: () => void discover() }}
            />
          ) : (
            <Card className="overflow-hidden gap-0 py-0">
              <div className="space-y-3 border-b border-border p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-medium">Image inventory</h2>
                    <p className="mt-1 text-xs text-muted-foreground">
                      References from the latest successful discovery of this Git ref.
                    </p>
                  </div>
                  <SearchField
                    aria-label="Search discovered images"
                    className="min-w-0 flex-1 basis-64 sm:max-w-md"
                    value={imageSearch}
                    onChange={setImageSearch}
                    variant="secondary"
                  >
                    <SearchField.Group>
                      <SearchField.SearchIcon />
                      <SearchField.Input placeholder="Search image name, tag, or digest" />
                      <SearchField.ClearButton />
                    </SearchField.Group>
                  </SearchField>
                </div>
                <FilterChips
                  label="Filter images by health"
                  onSelect={(id) => setImageFilter(id as ImageFilter)}
                  items={[
                    { id: 'all', label: 'All', count: previewImages.length },
                    {
                      id: 'failing',
                      label: 'Failing',
                      count: healthCounts.failing,
                      tone: healthCounts.failing > 0 ? 'danger' : undefined,
                    },
                    {
                      id: 'blocked',
                      label: 'Policy blocked',
                      count: healthCounts.blocked,
                      tone: healthCounts.blocked > 0 ? 'danger' : undefined,
                    },
                    {
                      id: 'healthy',
                      label: 'Healthy',
                      count: healthCounts.healthy,
                      tone: healthCounts.healthy > 0 ? 'success' : undefined,
                    },
                    { id: 'unscanned', label: 'Not scanned', count: healthCounts.unscanned },
                    { id: 'excluded', label: 'Excluded', count: healthCounts.excluded },
                    { id: 'running', label: 'Scanning', count: healthCounts.running },
                    { id: 'added', label: 'Added', count: discoveryChanges?.added.length ?? 0 },
                    {
                      id: 'missing',
                      label: 'No longer found',
                      count: discoveryChanges?.not_found.length ?? 0,
                    },
                  ]
                    .filter(
                      (item) => item.id === 'all' || item.id === imageFilter || item.count > 0
                    )
                    .map((item) => ({
                      ...item,
                      tone: item.tone as StatusDotTone | undefined,
                      active: imageFilter === item.id,
                    }))}
                >
                  {imageFilter === 'missing'
                    ? (discoveryChanges?.not_found.length ?? 0)
                    : filteredPreviewImages.length}{' '}
                  references
                </FilterChips>
              </div>
              <Card.Content className="p-0">
                {imageFilter !== 'missing' ? (
                  <div className="flex flex-wrap items-center gap-3 border-b border-border bg-muted/20 px-4 py-2.5">
                    <Checkbox
                      aria-label="Select all visible scan-enabled images"
                      className="sm:ml-auto"
                      isDisabled={filteredSelectableImages.length === 0}
                      isIndeterminate={
                        selectedFilteredImageCount > 0 &&
                        selectedFilteredImageCount < filteredSelectableImages.length
                      }
                      isSelected={
                        filteredSelectableImages.length > 0 &&
                        selectedFilteredImageCount === filteredSelectableImages.length
                      }
                      onChange={toggleAllImages}
                      variant="secondary"
                    >
                      <Checkbox.Content>
                        <Checkbox.Control>
                          <Checkbox.Indicator />
                        </Checkbox.Control>
                        <span className="text-sm">Select visible</span>
                        <span className="text-xs tabular-nums text-muted-foreground">
                          ({filteredSelectableImages.length})
                        </span>
                      </Checkbox.Content>
                    </Checkbox>
                    {currentSelectedRefs.length > 0 ? (
                      <div
                        className="flex flex-wrap items-center gap-2"
                        role="group"
                        aria-label="Selected image actions"
                      >
                        <span className="text-sm font-medium tabular-nums" aria-live="polite">
                          {currentSelectedRefs.length} selected
                        </span>
                        {currentSelectedRefs.length > selectedFilteredImageCount ? (
                          <span className="text-xs text-muted-foreground">
                            {currentSelectedRefs.length - selectedFilteredImageCount} outside this
                            view
                          </span>
                        ) : null}
                        <Button
                          aria-label="Clear image selection"
                          size="sm"
                          variant="tertiary"
                          onPress={() => setSelectedImageRefs(new Set())}
                        >
                          Clear
                        </Button>
                        <Button
                          isDisabled={
                            hasActiveRun ||
                            discovering ||
                            startingScan ||
                            currentSelectedRefs.length === 0
                          }
                          isPending={startingScan}
                          size="sm"
                          variant="primary"
                          onPress={() => void startScan(currentSelectedRefs)}
                        >
                          Scan selected ({currentSelectedRefs.length})
                        </Button>
                        <Button
                          isDisabled={
                            hasActiveRun ||
                            discovering ||
                            startingScan ||
                            currentSelectedRefs.length === 0
                          }
                          isPending={updatingImageExclusions}
                          size="sm"
                          variant="tertiary"
                          onPress={() => void excludeImages(currentSelectedRefs)}
                        >
                          Exclude selected
                        </Button>
                      </div>
                    ) : null}
                  </div>
                ) : null}
                {imageFilter === 'missing' && discoveryChanges ? (
                  <DiscoveryHistory
                    changes={discoveryChanges}
                    scans={latestScanByRef}
                    query={imageSearch}
                  />
                ) : (
                  <div>
                    <div
                      aria-hidden="true"
                      className="hidden items-center gap-3 border-b border-border bg-muted/20 px-4 py-2 text-xs font-medium text-muted-foreground lg:grid lg:grid-cols-[1.25rem_minmax(0,1.8fr)_minmax(0,1fr)_7rem_10rem_4.5rem]"
                    >
                      <span />
                      <span>Image / version</span>
                      <span>Registry</span>
                      <span>Locations</span>
                      <span>Latest scan</span>
                      <span className="sr-only">Actions</span>
                    </div>
                    {filteredPreviewImages.map((image) => {
                      const locations = locationsFor(image);
                      const exclusion = exclusionByRef.get(image.full_ref);
                      const registryOverride = imageRegistryOverrideByRef.get(image.full_ref);
                      const registryOverrideRule = imageRegistryOverrideRules.find((rule) =>
                        imageRegistryRuleMatches(rule.pattern, image.full_ref)
                      );
                      const selectedRegistryID =
                        registryOverride?.registry_id ?? registryOverrideRule?.registry_id;
                      const effectiveRegistryID = selectedRegistryID ?? image.registry_id;
                      const inferredRegistry = effectiveRegistryID
                        ? registryByID.get(effectiveRegistryID)
                        : undefined;
                      const imageHost = imageRegistryHost(image.full_ref);
                      const latestScan = latestScanByRef.get(image.full_ref);
                      const health = healthByRef.get(image.full_ref);
                      const isOpen = expandedImageRefs.has(image.full_ref);
                      const registryHint = registryOverride
                        ? 'Pinned for this image.'
                        : registryOverrideRule
                          ? 'Set by a registry pattern.'
                          : image.registry_id
                            ? inferredRegistry
                              ? 'Matched automatically from the image host.'
                              : 'The matched registry is not available in this workspace.'
                            : imageHost
                              ? `No registry configured for ${imageHost}; the reference is used as written.`
                              : 'Automatic matching (Docker Hub).';
                      const ref = displayImageRef(image.full_ref);
                      const menuItems = [
                        ...(latestScan
                          ? [
                              {
                                id: 'open-scan',
                                label: 'Open latest scan',
                                icon: <ArrowUpRight size={15} />,
                                onAction: () => router.push(`/scans/details/${latestScan.scan_id}`),
                              },
                            ]
                          : []),
                        exclusion
                          ? {
                              id: 'reenable',
                              label: 'Re-enable',
                              icon: <Undo2 size={15} />,
                              pending: updatingImageExclusions,
                              onAction: () => void reenableImage(exclusion),
                            }
                          : {
                              id: 'exclude',
                              label: 'Exclude from scans',
                              icon: <Ban size={15} />,
                              pending: updatingImageExclusions,
                              onAction: () => void excludeImages([image.full_ref]),
                            },
                      ];
                      return (
                        <div key={image.id} className="border-b border-border last:border-b-0">
                          <div className="grid grid-cols-[1.25rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-4 py-3 transition-colors hover:bg-muted/40 lg:grid-cols-[1.25rem_minmax(0,1.8fr)_minmax(0,1fr)_7rem_10rem_4.5rem]">
                            <Checkbox
                              aria-label={`Select ${image.full_ref}`}
                              className="row-span-2 lg:row-span-1"
                              isDisabled={Boolean(exclusion)}
                              isSelected={selectedImageRefs.has(image.full_ref)}
                              onChange={(next) => toggleImage(image.full_ref, next)}
                              variant="secondary"
                            >
                              <Checkbox.Content>
                                <Checkbox.Control>
                                  <Checkbox.Indicator />
                                </Checkbox.Control>
                              </Checkbox.Content>
                            </Checkbox>
                            <div className="col-start-2 row-start-1 min-w-0">
                              <ImageReference fullRef={image.full_ref} />
                            </div>
                            <p
                              className="hidden min-w-0 truncate text-xs text-muted-foreground lg:col-start-3 lg:row-start-1 lg:block"
                              title={ref.host || 'Docker Hub'}
                            >
                              {inferredRegistry?.name ?? (ref.host || 'Docker Hub')}
                            </p>
                            <Button
                              variant="link"
                              size="sm"
                              className="hidden h-auto justify-start p-0 text-xs lg:col-start-4 lg:row-start-1 lg:inline-flex"
                              onPress={() => toggleImageOpen(image.full_ref)}
                              aria-expanded={isOpen}
                              aria-controls={`image-details-${image.id}`}
                            >
                              {locations.length} {locations.length === 1 ? 'location' : 'locations'}
                            </Button>
                            <div className="col-start-2 row-start-2 flex min-w-0 flex-wrap items-center gap-2 lg:col-start-5 lg:row-start-1 lg:block">
                              {health ? (
                                <StatusTag tone={health.tone}>{health.label}</StatusTag>
                              ) : null}
                              <span
                                className="text-xs text-muted-foreground lg:mt-1 lg:block"
                                title={latestScan ? fullDate(latestScan.created_at) : undefined}
                              >
                                {latestScan ? timeAgo(latestScan.created_at) : 'No scan yet'}
                              </span>
                            </div>
                            <div className="col-start-3 row-span-2 row-start-1 flex items-center justify-end gap-1 lg:col-start-6 lg:row-span-1">
                              <Button
                                isIconOnly
                                size="sm"
                                variant="tertiary"
                                aria-label={`${isOpen ? 'Hide' : 'Show'} details for ${image.full_ref}`}
                                aria-expanded={isOpen}
                                aria-controls={`image-details-${image.id}`}
                                onPress={() => toggleImageOpen(image.full_ref)}
                              >
                                <ChevronDown
                                  aria-hidden
                                  className={`size-4 transition-transform motion-reduce:transition-none ${isOpen ? 'rotate-180' : ''}`}
                                />
                              </Button>
                              <RowActionsMenu
                                label={`Actions for ${image.full_ref}`}
                                items={menuItems}
                              />
                            </div>
                          </div>
                          {isOpen ? (
                            <div
                              id={`image-details-${image.id}`}
                              className="grid gap-6 border-t border-border bg-muted/20 p-4 sm:pl-12 md:grid-cols-2"
                            >
                              <div className="space-y-2 md:col-span-2">
                                <h3 className="text-sm font-medium">Latest scan</h3>
                                <p className="break-words text-sm text-muted-foreground">
                                  {health?.reason}
                                </p>
                                {latestScan ? (
                                  <Link
                                    className="inline-flex items-center gap-1 text-sm font-medium underline underline-offset-4"
                                    href={`/scans/details/${latestScan.scan_id}`}
                                  >
                                    Open latest scan <ArrowUpRight size={14} />
                                  </Link>
                                ) : null}
                              </div>
                              <div className="min-w-0 space-y-2">
                                <h3 className="text-xs font-medium text-muted-foreground">
                                  Registry
                                </h3>
                                <ImageRegistrySelect
                                  registries={registries}
                                  value={selectedRegistryID ?? null}
                                  isDisabled={savingImageRegistryRef === image.full_ref}
                                  onChange={(value) =>
                                    void updateImageRegistry(image.full_ref, value)
                                  }
                                />
                                <p className="text-xs text-muted-foreground">{registryHint}</p>
                              </div>
                              <div className="min-w-0 space-y-2">
                                <h3 className="text-xs font-medium text-muted-foreground">
                                  Deployment locations
                                </h3>
                                <ul className="space-y-2">
                                  {locations.map((location) => (
                                    <li
                                      key={`${location.file}:${location.path}`}
                                      className="min-w-0 text-xs"
                                    >
                                      <p
                                        className="truncate font-mono text-foreground"
                                        title={location.target ?? location.file}
                                      >
                                        {location.target
                                          ? `Rendered from ${location.target}`
                                          : location.file}
                                      </p>
                                      <p className="truncate text-muted-foreground">
                                        {location.path} · {location.kind ?? 'Manifest'}
                                        {location.name ? `/${location.name}` : ''}
                                        {location.namespace ? ` · ${location.namespace}` : ''}
                                      </p>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                    {filteredPreviewImages.length === 0 ? (
                      <p className="px-4 py-8 text-center text-sm text-muted-foreground">
                        {imageSearch.trim()
                          ? `No discovered images match “${imageSearch}”.`
                          : 'No images in this group.'}
                      </p>
                    ) : null}
                  </div>
                )}
              </Card.Content>
            </Card>
          )}
        </Tabs.Panel>
        <Tabs.Panel id="review" className="space-y-4 outline-none">
          {!preview ? (
            <EmptyState
              icon={<Search01Icon />}
              title="No discovery preview yet"
              description="Run a dry discovery to inspect images and deployment markers before creating a scan."
              action={{ label: 'Run dry discovery', onClick: () => void discover() }}
            />
          ) : (
            <>
              <StatusAlert
                status={pendingCandidates.length ? 'warning' : 'success'}
                title={
                  pendingCandidates.length
                    ? 'Some deployment sources need your input'
                    : 'All deployment markers reviewed'
                }
                description="Markers are paths that discovery could not fully resolve. Assign a Helm chart, choose a manifest source, or ignore a path. Already discovered images can be scanned while you review the remaining markers."
              />
              <DiscoveryReviewTable
                pending={pendingCandidates}
                handled={handledCandidates}
                selectedIds={selectedCandidateIDs}
                busy={ignoringCandidates}
                onSelect={toggleCandidate}
                onSelectMany={toggleAllPending}
                onClear={() => toggleAllPending(false)}
                onIgnoreSelected={() => void ignoreSelectedCandidates()}
                onReview={review}
              />
            </>
          )}
        </Tabs.Panel>
        <Tabs.Panel id="tree" className="space-y-4 outline-none">
          {!preview ? (
            <EmptyState
              icon={<Search01Icon />}
              title="No discovery preview yet"
              description="Run a dry discovery to inspect images and their source locations before creating a scan."
              action={{ label: 'Run dry discovery', onClick: () => void discover() }}
            />
          ) : (
            <Card className="overflow-hidden gap-0 py-0">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border p-4">
                <div>
                  <h2 className="text-sm font-medium">Source tree</h2>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Expand a source to inspect its image references.
                  </p>
                </div>
                <span className="text-xs tabular-nums text-muted-foreground">
                  {files.length} {files.length === 1 ? 'source' : 'sources'}
                </span>
              </div>
              {filesByDeploymentType.length === 0 ? (
                <div className="p-8">
                  <EmptyState
                    icon={<FileCode2 className="size-6" />}
                    title="No source paths found"
                    description="Source files appear here after discovery identifies image references."
                  />
                </div>
              ) : (
                <div className="divide-y divide-border">
                  {filesByDeploymentType.map(([deploymentType, items]) => (
                    <section key={deploymentType}>
                      <div className="flex items-center justify-between gap-2 bg-muted/20 px-4 py-2">
                        <h3 className="text-xs font-medium text-muted-foreground">
                          {deploymentType}
                        </h3>
                        <span className="text-xs tabular-nums text-muted-foreground">
                          {items.length} {items.length === 1 ? 'source' : 'sources'}
                        </span>
                      </div>
                      <Accordion allowsMultipleExpanded className="divide-y divide-border">
                        {items.map(([file, refs]) => (
                          <Accordion.Item
                            key={`${deploymentType}:${file}`}
                            id={`${deploymentType}:${file}`}
                          >
                            <Accordion.Heading>
                              <Accordion.Trigger className="gap-3 px-4 py-3 font-normal hover:bg-muted/30 hover:no-underline">
                                <FileCode2 className="size-4 shrink-0 text-muted-foreground" />
                                <span
                                  className="min-w-0 flex-1 truncate text-left font-mono text-xs"
                                  title={file}
                                >
                                  {file}
                                </span>
                                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                                  {new Set(refs).size}{' '}
                                  {new Set(refs).size === 1 ? 'image' : 'images'}
                                </span>
                                <Accordion.Indicator />
                              </Accordion.Trigger>
                            </Accordion.Heading>
                            <Accordion.Panel>
                              <Accordion.Body className="border-t border-border bg-muted/10 px-4 py-2 pl-11">
                                <ul className="divide-y divide-border">
                                  {[...new Set(refs)].map((ref) => (
                                    <li key={ref} className="flex min-w-0 items-start gap-2 py-2">
                                      <StatusDot
                                        tone={healthByRef.get(ref)?.tone ?? 'muted'}
                                        className="mt-1.5 shrink-0"
                                      />
                                      <Button
                                        variant="link"
                                        className="h-auto min-w-0 justify-start p-0 text-left text-sm"
                                        title={ref}
                                        onPress={() => {
                                          setImageSearch(ref);
                                          setImageFilter('all');
                                          setExpandedImageRefs(new Set([ref]));
                                          setDetailView('images');
                                        }}
                                      >
                                        <span className="truncate">
                                          {displayImageRef(ref).name}
                                        </span>
                                        {displayImageRef(ref).host ? (
                                          <span className="truncate text-xs font-normal text-muted-foreground">
                                            {displayImageRef(ref).host}
                                          </span>
                                        ) : null}
                                      </Button>
                                    </li>
                                  ))}
                                </ul>
                              </Accordion.Body>
                            </Accordion.Panel>
                          </Accordion.Item>
                        ))}
                      </Accordion>
                    </section>
                  ))}
                </div>
              )}
            </Card>
          )}
        </Tabs.Panel>
        <Tabs.Panel id="activity" className="outline-none">
          <RepositoryActivity runs={runs} />
        </Tabs.Panel>
      </Tabs>

      <DetailSheet>
        <DetailSheet.Backdrop
          isDismissable={false}
          isOpen={reviewOverlay.isOpen}
          onOpenChange={reviewOverlay.setOpen}
        >
          <DetailSheet.Container size="lg">
            <DetailSheet.Dialog>
              <DetailSheet.CloseTrigger />
              <DetailSheet.Header>
                <DetailSheet.Heading>Resolve {reviewing?.path}</DetailSheet.Heading>
              </DetailSheet.Header>
              <DetailSheet.Body className="grid gap-4">
                <Select
                  aria-label="Resolution"
                  value={resolution}
                  onChange={(value) => setResolution(String(value) as typeof resolution)}
                  variant="secondary"
                >
                  <Label>Use this path as</Label>
                  <Select.Trigger>
                    <Select.Value />
                    <Select.Indicator />
                  </Select.Trigger>
                  <Select.Popover>
                    <ListBox>
                      <ListBox.Item id="helm">Helm values or chart</ListBox.Item>
                      <ListBox.Item id="kustomize">Kustomize entrypoint</ListBox.Item>
                      <ListBox.Item id="manifests">Plain manifests</ListBox.Item>
                      <ListBox.Item id="ignore">Ignore</ListBox.Item>
                    </ListBox>
                  </Select.Popover>
                </Select>
                {resolution === 'helm' ? (
                  <>
                    <Select
                      aria-label="Chart location"
                      value={helmSourceType}
                      onChange={(value) => setHelmSourceType(String(value) as HelmSourceMode)}
                      variant="secondary"
                    >
                      <Label>Chart location</Label>
                      <Select.Trigger>
                        <Select.Value />
                        <Select.Indicator />
                      </Select.Trigger>
                      <Select.Popover>
                        <ListBox>
                          <ListBox.Item id="local">This repository</ListBox.Item>
                          <ListBox.Item id="repository">Registered Git repository</ListBox.Item>
                          <ListBox.Item id="url">Direct Git URL</ListBox.Item>
                        </ListBox>
                      </Select.Popover>
                    </Select>
                    {helmSourceType === 'repository' ? (
                      <Select
                        aria-label="Chart repository"
                        value={chartRepositoryID || null}
                        onChange={(value) => setChartRepositoryID(String(value ?? ''))}
                        placeholder="Select a repository"
                        variant="secondary"
                      >
                        <Label>Registered chart repository</Label>
                        <Select.Trigger>
                          <Select.Value />
                          <Select.Indicator />
                        </Select.Trigger>
                        <Select.Popover>
                          <ListBox>
                            {selectableChartRepositories.map((item) => (
                              <ListBox.Item id={item.id} key={item.id}>
                                {item.name}
                              </ListBox.Item>
                            ))}
                          </ListBox>
                        </Select.Popover>
                      </Select>
                    ) : null}
                    {helmSourceType === 'url' ? (
                      <>
                        <FormField
                          label="Chart repository URL"
                          value={chartCloneURL}
                          onChange={(event) => setChartCloneURL(event.target.value)}
                          placeholder="https://git.example.com/team/chart.git"
                        />
                        <FormField
                          label="Chart repository ref"
                          value={chartRef}
                          onChange={(event) => setChartRef(event.target.value)}
                          placeholder="main"
                        />
                        <Select
                          aria-label="Chart repository authentication"
                          value={chartAuthType}
                          onChange={(value) =>
                            setChartAuthType(String(value) as typeof chartAuthType)
                          }
                          variant="secondary"
                        >
                          <Label>Chart repository authentication</Label>
                          <Select.Trigger>
                            <Select.Value />
                            <Select.Indicator />
                          </Select.Trigger>
                          <Select.Popover>
                            <ListBox>
                              <ListBox.Item id="none">No authentication</ListBox.Item>
                              <ListBox.Item id="token">Token</ListBox.Item>
                              <ListBox.Item id="basic">Username and password</ListBox.Item>
                            </ListBox>
                          </Select.Popover>
                        </Select>
                        {chartAuthType !== 'none' ? (
                          <>
                            <FormField
                              label="Git username"
                              value={chartUsername}
                              onChange={(event) => setChartUsername(event.target.value)}
                            />
                            <FormField
                              label="Git credential"
                              type="password"
                              value={chartCredential}
                              onChange={(event) => setChartCredential(event.target.value)}
                            />
                          </>
                        ) : null}
                      </>
                    ) : null}
                    <HelmCredentialSelect
                      credentials={availableHelmCredentials}
                      value={helmRegistryCredentialID ?? ''}
                      onChange={(value) => {
                        helmCredentialSelectionTouched.current = true;
                        setHelmRegistryCredentialID(value || null);
                      }}
                    />
                    <FormField
                      label="Chart path"
                      value={chart}
                      onChange={(event) => setChart(event.target.value)}
                      placeholder={helmSourceType === 'local' ? 'charts/app2' : 'charts/app2'}
                    />
                    <div className="grid gap-2">
                      <Label htmlFor="value-paths">Values files</Label>
                      <TextArea
                        id="value-paths"
                        value={values}
                        onChange={(event) => setValues(event.target.value)}
                        rows={3}
                        variant="secondary"
                      />
                    </div>
                    <FormField
                      label="Release name"
                      value={releaseName}
                      onChange={(event) => setReleaseName(event.target.value)}
                      placeholder="Optional; defaults to the chart directory name"
                    />
                  </>
                ) : null}
              </DetailSheet.Body>
              <DetailSheet.Footer>
                <Button slot="close" variant="tertiary">
                  Cancel
                </Button>
                <Button onPress={() => void saveResolution()}>Save and rediscover</Button>
              </DetailSheet.Footer>
            </DetailSheet.Dialog>
          </DetailSheet.Container>
        </DetailSheet.Backdrop>
      </DetailSheet>
      <DetailSheet>
        <DetailSheet.Backdrop
          isDismissable={false}
          isOpen={helmSourceOverlay.isOpen}
          onOpenChange={helmSourceOverlay.setOpen}
        >
          <DetailSheet.Container size="lg">
            <DetailSheet.Dialog>
              <DetailSheet.CloseTrigger />
              <DetailSheet.Header>
                <DetailSheet.Heading>
                  {editingHelmSource ? 'Edit Helm source' : 'Add Helm source'}
                </DetailSheet.Heading>
              </DetailSheet.Header>
              <DetailSheet.Body className="grid gap-4">
                <Select
                  aria-label="Chart location"
                  value={helmSourceType}
                  onChange={(value) => setHelmSourceType(String(value) as HelmSourceMode)}
                  variant="secondary"
                >
                  <Label>Chart location</Label>
                  <Select.Trigger>
                    <Select.Value />
                    <Select.Indicator />
                  </Select.Trigger>
                  <Select.Popover>
                    <ListBox>
                      <ListBox.Item id="local">This repository</ListBox.Item>
                      <ListBox.Item id="repository">Registered Git repository</ListBox.Item>
                      <ListBox.Item id="url">Direct Git URL</ListBox.Item>
                    </ListBox>
                  </Select.Popover>
                </Select>
                {helmSourceType === 'repository' ? (
                  <Select
                    aria-label="Chart repository"
                    value={chartRepositoryID || null}
                    onChange={(value) => setChartRepositoryID(String(value ?? ''))}
                    placeholder="Select a repository"
                    variant="secondary"
                  >
                    <Label>Registered chart repository</Label>
                    <Select.Trigger>
                      <Select.Value />
                      <Select.Indicator />
                    </Select.Trigger>
                    <Select.Popover>
                      <ListBox>
                        {selectableChartRepositories.map((item) => (
                          <ListBox.Item id={item.id} key={item.id}>
                            {item.name}
                          </ListBox.Item>
                        ))}
                      </ListBox>
                    </Select.Popover>
                  </Select>
                ) : null}
                {helmSourceType === 'url' ? (
                  <>
                    <FormField
                      label="Chart repository URL"
                      value={chartCloneURL}
                      onChange={(event) => setChartCloneURL(event.target.value)}
                      placeholder="https://git.example.com/team/chart.git"
                    />
                    <FormField
                      label="Chart repository ref"
                      value={chartRef}
                      onChange={(event) => setChartRef(event.target.value)}
                      placeholder="main"
                    />
                    <Select
                      aria-label="Chart repository authentication"
                      value={chartAuthType}
                      onChange={(value) => setChartAuthType(String(value) as typeof chartAuthType)}
                      variant="secondary"
                    >
                      <Label>Chart repository authentication</Label>
                      <Select.Trigger>
                        <Select.Value />
                        <Select.Indicator />
                      </Select.Trigger>
                      <Select.Popover>
                        <ListBox>
                          <ListBox.Item id="none">No authentication</ListBox.Item>
                          <ListBox.Item id="token">Token</ListBox.Item>
                          <ListBox.Item id="basic">Username and password</ListBox.Item>
                        </ListBox>
                      </Select.Popover>
                    </Select>
                    {chartAuthType !== 'none' ? (
                      <>
                        <FormField
                          label="Git username"
                          value={chartUsername}
                          onChange={(event) => setChartUsername(event.target.value)}
                        />
                        <FormField
                          label={
                            editingHelmSource?.credential_configured
                              ? 'New Git credential (optional)'
                              : 'Git credential'
                          }
                          type="password"
                          value={chartCredential}
                          onChange={(event) => setChartCredential(event.target.value)}
                        />
                      </>
                    ) : null}
                  </>
                ) : null}
                <HelmCredentialSelect
                  credentials={availableHelmCredentials}
                  value={helmRegistryCredentialID ?? ''}
                  onChange={(value) => {
                    helmCredentialSelectionTouched.current = true;
                    setHelmRegistryCredentialID(value || null);
                  }}
                />
                <FormField
                  label="Chart path"
                  value={chart}
                  onChange={(event) => setChart(event.target.value)}
                  placeholder="apps/litellm"
                />
                <div className="grid gap-2">
                  <Label htmlFor="managed-value-paths">Values files</Label>
                  <TextArea
                    id="managed-value-paths"
                    value={values}
                    onChange={(event) => setValues(event.target.value)}
                    placeholder="envs/ki/dev/litellm/values.yaml"
                    rows={3}
                    variant="secondary"
                  />
                  <Description>
                    One deployment-repository path per line. Values are applied in order.
                  </Description>
                </div>
                <FormField
                  label="Release name"
                  value={releaseName}
                  onChange={(event) => setReleaseName(event.target.value)}
                  placeholder="Optional; defaults to the chart directory name"
                />
              </DetailSheet.Body>
              <DetailSheet.Footer>
                <Button slot="close" variant="tertiary">
                  Cancel
                </Button>
                <Button isPending={savingHelmSource} onPress={() => void saveHelmSource()}>
                  Save Helm source
                </Button>
              </DetailSheet.Footer>
            </DetailSheet.Dialog>
          </DetailSheet.Container>
        </DetailSheet.Backdrop>
      </DetailSheet>
      {confirmDialog}
    </PageContainer>
  );
}
