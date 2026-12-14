'use client';

import { StatusAlert } from '@/components/ui/form-alert';
import { AlertDialog } from '@/components/ui/alert-dialog';

import { StatStrip, StatStripItem } from '@/components/ui/stat-strip';
import { ArtifactScansTable } from '@/components/scans/artifact-scans-table';
import {
  getRecentActivityBounds,
  RECENT_ACTIVITY_RANGE_OPTIONS,
  type RecentActivityRange,
} from '@/components/scans/recent-activity';
import { useToast } from '@/components/toast';
import {
  BACKGROUND_JOB_FINISHED_EVENT,
  announceBackgroundJobEnqueued,
  isScanGroupDeletionJob,
  openBackgroundProcessCenter,
} from '@/lib/api/background-jobs';
import type { BackgroundJob } from '@/lib/api/types/background-jobs';
import {
  filterDisclosureBodyClassName,
  FilterDisclosureTrigger,
} from '@/components/ui/filter-toolbar';
import { PageContainer, PageTitle } from '@/components/ui/page-header';
import { useWorkScope } from '@/hooks/use-work-scope';
import {
  deleteScan,
  deleteScanArtifactGroup,
  deleteScanImageGroup,
  getScanImageStats,
  listScanArtifacts,
  type ArtifactSummary,
  type ImageStats,
  type Scan,
} from '@/lib/api';
import { deferEffect } from '@/lib/defer-effect';
import {
  Alert,
  Button,
  Card,
  Disclosure,
  Label,
  ListBox,
  Pagination,
  SearchField,
  Select,
  Skeleton,
  Spinner,
} from '@/components/ui';
import { Delete01Icon, ArrowLeft01Icon } from 'hugeicons-react';
import { RowActionsMenu } from '@/components/ui/row-actions-menu';
import { splitImageRef } from '@/lib/labels';
import { useParams, useRouter } from 'next/navigation';
import { useConditionalInterval } from '@/hooks/use-conditional-interval';
import { useEffect, useMemo, useState } from 'react';
import { fullDate } from '@/lib/time';

type PendingDelete =
  { kind: 'image' } | { kind: 'tag'; artifact: ArtifactSummary } | { kind: 'scan'; scan: Scan };

type QueuedDeletion = {
  jobId: string;
  kind: 'image' | 'tag';
  imageName: string;
  imageTag?: string;
};

const STATUS_OPTIONS = [
  { id: '', label: 'Any state' },
  { id: 'failed', label: 'Failed' },
  { id: 'blocked_by_xray_policy', label: 'Blocked by policy' },
  { id: 'running', label: 'Running' },
  { id: 'pending', label: 'Queued' },
  { id: 'completed', label: 'Completed' },
  { id: 'cancelled', label: 'Cancelled' },
];

const ARTIFACT_PAGE_SIZE = 30;

function decodeImage(parts: string[] | undefined) {
  return (parts ?? [])
    .map((part) => {
      try {
        return decodeURIComponent(part);
      } catch {
        return part;
      }
    })
    .join('/');
}

function formatDuration(durationMs: number) {
  const seconds = Math.max(0, Math.round(durationMs / 1000));
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

function visiblePageNumbers(totalPages: number, currentPage: number) {
  const start = Math.max(1, currentPage - 2);
  const end = Math.min(totalPages, currentPage + 2);
  return Array.from({ length: Math.max(0, end - start + 1) }, (_, index) => start + index);
}

function pendingDeleteScanCount(
  pendingDelete: PendingDelete | null,
  imageScanCount: number | undefined
) {
  if (!pendingDelete) return 0;
  if (pendingDelete.kind === 'scan') return 1;
  if (pendingDelete.kind === 'tag') return pendingDelete.artifact.scan_count;
  return imageScanCount ?? 0;
}

function artifactKey(imageName: string, imageTag: string) {
  return JSON.stringify([imageName, imageTag]);
}

export default function ImageScansPage() {
  const params = useParams<{ image?: string[] }>();
  const router = useRouter();
  const workScope = useWorkScope();
  const scopeKey = workScope.kind === 'org' ? `org:${workScope.orgId}` : 'personal';
  const imageName = useMemo(() => decodeImage(params.image), [params.image]);
  const [stats, setStats] = useState<ImageStats | null>(null);
  const [artifacts, setArtifacts] = useState<ArtifactSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [artifactPage, setArtifactPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [statsLoading, setStatsLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [critical, setCritical] = useState<'' | 'yes' | 'no'>('');
  const [policy, setPolicy] = useState<'' | 'fail'>('');
  const [range, setRange] = useState<'' | RecentActivityRange>('');
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [queuedDeletions, setQueuedDeletions] = useState<Map<string, QueuedDeletion>>(
    () => new Map()
  );
  const [refreshKey, setRefreshKey] = useState(0);
  const [pollTick, setPollTick] = useState(0);
  const toast = useToast();
  const bounds = useMemo(() => (range ? getRecentActivityBounds(range) : null), [range]);
  const filterCount = [status, critical, policy, range].filter(Boolean).length;
  const hasFilters = Boolean(query || status || critical || policy || range);
  const artifactTotalPages = Math.max(1, Math.ceil(total / ARTIFACT_PAGE_SIZE));
  const pendingScanCount = pendingDeleteScanCount(pendingDelete, stats?.total_scans);
  const queuedImageDeletion = useMemo(
    () => Array.from(queuedDeletions.values()).some((deletion) => deletion.kind === 'image'),
    [queuedDeletions]
  );
  const queuedArtifactKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const deletion of queuedDeletions.values()) {
      if (deletion.kind === 'tag' && deletion.imageTag) {
        keys.add(artifactKey(deletion.imageName, deletion.imageTag));
      }
      if (deletion.kind === 'image') {
        artifacts.forEach((artifact) =>
          keys.add(artifactKey(artifact.image_name, artifact.image_tag))
        );
      }
    }
    return keys;
  }, [artifacts, queuedDeletions]);

  useEffect(() => {
    function handleFinished(event: Event) {
      const job = (event as CustomEvent<{ job?: BackgroundJob }>).detail?.job;
      if (!job) return;

      const matching = Array.from(queuedDeletions.entries()).filter(([, deletion]) => {
        if (job.id !== deletion.jobId) return false;
        return isScanGroupDeletionJob(job, deletion.imageName, deletion.imageTag);
      });
      if (matching.length === 0) return;

      const hasImageDeletion = matching.some(([, deletion]) => deletion.kind === 'image');
      setQueuedDeletions((current) => {
        const next = new Map(current);
        matching.forEach(([jobId]) => next.delete(jobId));
        return next;
      });

      const succeeded = job.status === 'succeeded' || job.status === 'completed';
      if (hasImageDeletion && succeeded) {
        router.replace('/scans');
      } else {
        setRefreshKey((current) => current + 1);
      }
    }

    window.addEventListener(BACKGROUND_JOB_FINISHED_EVENT, handleFinished);
    return () => window.removeEventListener(BACKGROUND_JOB_FINISHED_EVENT, handleFinished);
  }, [queuedDeletions, router]);

  useEffect(
    () =>
      deferEffect(() => {
        if (!imageName) return;
        let cancelled = false;
        setStats(null);
        setStatsLoading(true);
        void getScanImageStats(imageName)
          .then((value) => {
            if (!cancelled) setStats(value);
          })
          .catch((reason) => {
            if (!cancelled)
              setError(
                reason instanceof Error ? reason.message : 'Failed to load image statistics'
              );
          })
          .finally(() => {
            if (!cancelled) setStatsLoading(false);
          });
        return () => {
          cancelled = true;
        };
      }),
    [imageName, refreshKey, scopeKey]
  );

  useEffect(
    () =>
      deferEffect(() => {
        if (!imageName) return;
        let cancelled = false;
        setArtifacts([]);
        setTotal(0);
        setLoading(true);
        setError('');
        void listScanArtifacts(
          artifactPage,
          ARTIFACT_PAGE_SIZE,
          query || undefined,
          status || undefined,
          critical,
          policy,
          imageName,
          bounds?.from,
          bounds?.to
        )
          .then((response) => {
            if (!cancelled) {
              setArtifacts(response.data ?? []);
              setTotal(response.total);
            }
          })
          .catch((reason) => {
            if (!cancelled)
              setError(reason instanceof Error ? reason.message : 'Failed to load image scans');
          })
          .finally(() => {
            if (!cancelled) setLoading(false);
          });
        return () => {
          cancelled = true;
        };
      }),
    [
      artifactPage,
      bounds?.from,
      bounds?.to,
      critical,
      imageName,
      policy,
      query,
      refreshKey,
      scopeKey,
      status,
    ]
  );

  // Quiet refresh: update the tag list and counts in place, without clearing them.
  useEffect(() => {
    if (pollTick === 0 || !imageName) return;
    let cancelled = false;
    void Promise.allSettled([
      listScanArtifacts(
        artifactPage,
        ARTIFACT_PAGE_SIZE,
        query || undefined,
        status || undefined,
        critical,
        policy,
        imageName,
        bounds?.from,
        bounds?.to
      ),
      getScanImageStats(imageName),
    ]).then(([artifactResult, statsResult]) => {
      if (cancelled) return;
      if (artifactResult.status === 'fulfilled') {
        setArtifacts(artifactResult.value.data ?? []);
        setTotal(artifactResult.value.total);
      }
      if (statsResult.status === 'fulfilled') setStats(statsResult.value);
    });
    return () => {
      cancelled = true;
    };
    // Only the tick drives this; the filters are read as they are when it fires.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pollTick]);

  const hasActiveScans = artifacts.some((artifact) =>
    ['pending', 'queued', 'running'].includes(artifact.latest_status)
  );
  const pollIfVisible = () => {
    if (document.visibilityState === 'visible') setPollTick((current) => current + 1);
  };
  useConditionalInterval(pollIfVisible, hasActiveScans, 4000);
  useConditionalInterval(pollIfVisible, !hasActiveScans, 30000);

  useEffect(
    () =>
      deferEffect(() => {
        setArtifactPage(1);
      }),
    [bounds?.from, bounds?.to, critical, imageName, policy, query, scopeKey, status]
  );

  async function confirmDelete() {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      if (pendingDelete.kind === 'scan') {
        await deleteScan(pendingDelete.scan.id);
        toast.success('Deleted scan history item');
        setPendingDelete(null);
        setRefreshKey((current) => current + 1);
        return;
      }

      const deleteTarget = pendingDelete;
      const result =
        deleteTarget.kind === 'image'
          ? await deleteScanImageGroup(imageName)
          : await deleteScanArtifactGroup(imageName, deleteTarget.artifact.image_tag);
      const queuedDeletion: QueuedDeletion =
        deleteTarget.kind === 'image'
          ? { jobId: result.job.id, kind: 'image', imageName }
          : {
              jobId: result.job.id,
              kind: 'tag',
              imageName,
              imageTag: deleteTarget.artifact.image_tag,
            };
      announceBackgroundJobEnqueued(result.job);
      setQueuedDeletions((current) => {
        const next = new Map(current);
        next.set(result.job.id, queuedDeletion);
        return next;
      });
      setPendingDelete(null);

      toast.success(
        deleteTarget.kind === 'image' ? 'Image deletion queued' : 'Tag history deletion queued',
        {
          description: 'The cleanup will finish in the background.',
          action: { label: 'View progress', onPress: openBackgroundProcessCenter },
        }
      );
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : 'Failed to delete scan group');
    } finally {
      setDeleting(false);
    }
  }

  if (!imageName)
    return (
      <PageContainer>
        <Card className="p-6 text-sm text-destructive">This image reference is invalid.</Card>
      </PageContainer>
    );

  const { name, host } = splitImageRef(imageName);
  const showPolicy = stats?.policy_available && stats.policy_evaluated_scans > 0;
  return (
    <PageContainer>
      <PageTitle
        title={imageName}

        breadcrumbs={[{ label: 'Scans', href: '/scans' }, { label: imageName }]}
        actions={
          <>
            <Button onPress={() => router.push('/scans')} variant="secondary">
              <ArrowLeft01Icon size={16} />
              All images
            </Button>
            <RowActionsMenu
              label="Image actions"
              items={[
                {
                  id: 'delete',
                  label: queuedImageDeletion ? 'Deletion queued' : 'Delete image',
                  icon: <Delete01Icon size={16} />,
                  variant: 'danger',
                  disabled: queuedImageDeletion,
                  onAction: () => setPendingDelete({ kind: 'image' }),
                },
              ]}
            />
          </>
        }
      />
      <AlertDialog
        open={Boolean(pendingDelete)}
        dismissible={false}
        onOpenChange={(isOpen) => {
          if (!isOpen && !deleting) setPendingDelete(null);
        }}
      >
        <AlertDialog.Content tone="destructive" blur>
          <AlertDialog.Title>
            {deleting
              ? 'Deleting scan history…'
              : pendingDelete?.kind === 'image'
                ? 'Delete image scan group?'
                : pendingDelete?.kind === 'tag'
                  ? 'Delete tag scan history?'
                  : 'Delete scan history item?'}
          </AlertDialog.Title>
          <div>
            {deleting ? (
              <div
                aria-busy="true"
                aria-live="polite"
                className="flex items-start gap-3 rounded-xl border border-destructive/20 bg-destructive/5 p-3"
                role="status"
              >
                <Spinner aria-label="Deleting scan history" color="danger" size="md" />
                <div className="min-w-0 space-y-1">
                  <p className="text-sm font-medium text-foreground">
                    Deleting {pendingScanCount} scan {pendingScanCount === 1 ? 'run' : 'runs'}…
                  </p>
                  <AlertDialog.Description>
                    Large histories can take a little while. Keep this window open until the
                    deletion finishes.
                  </AlertDialog.Description>
                </div>
              </div>
            ) : (
              <AlertDialog.Description>
                {pendingDelete?.kind === 'image' ? (
                  <>
                    This removes <strong>{imageName}</strong>, including every tag and scan run in
                    this workspace. This cannot be undone.
                  </>
                ) : pendingDelete?.kind === 'tag' ? (
                  <>
                    This removes <strong>{pendingDelete?.artifact.image_tag}</strong> and all{' '}
                    {pendingDelete?.artifact.scan_count ?? 0} of its historical scan runs. This
                    cannot be undone.
                  </>
                ) : (
                  <>
                    This removes the scan from{' '}
                    <strong>{pendingDelete ? fullDate(pendingDelete.scan.created_at) : ''}</strong>{' '}
                    from{' '}
                    <strong>
                      {imageName}:{pendingDelete?.scan.image_tag}
                    </strong>
                    . This cannot be undone.
                  </>
                )}
              </AlertDialog.Description>
            )}
          </div>
          <AlertDialog.Footer>
            <AlertDialog.Cancel disabled={deleting} />
            <AlertDialog.Action
              disabled={deleting}
              loading={deleting}
              onClick={(event) => {
                // These flows retain failures in place and close only after success.
                event.preventDefault();
                void confirmDelete();
              }}
            >
              {deleting ? 'Deleting scan history…' : 'Delete'}
            </AlertDialog.Action>
          </AlertDialog.Footer>
        </AlertDialog.Content>
      </AlertDialog>
      {queuedDeletions.size > 0 ? (
        <Alert className="items-center gap-3 py-3" status="warning">
          <Alert.Indicator>
            <Spinner aria-label="Deletion in progress" color="warning" size="sm" />
          </Alert.Indicator>
          <Alert.Content className="min-w-0 flex-1 gap-0">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <Alert.Title>Deletion queued</Alert.Title>
                <Alert.Description className="mt-0.5">
                  Cleanup is running in the background. This page will refresh when it finishes.
                </Alert.Description>
              </div>
              <Button
                className="shrink-0 self-start sm:self-auto"
                onPress={openBackgroundProcessCenter}
                size="sm"
                variant="secondary"
              >
                View progress
              </Button>
            </div>
          </Alert.Content>
        </Alert>
      ) : null}
      <header className="min-w-0">
        <h2 className="break-all text-xl font-semibold tracking-tight">{name}</h2>
        {host && <p className="break-all text-sm text-muted-foreground">{host}</p>}
      </header>
      {statsLoading ? (
        <Skeleton className="h-20 rounded-xl" />
      ) : stats ? (
        <StatStrip
          className={showPolicy ? 'md:grid-cols-3 lg:grid-cols-6' : 'md:grid-cols-4 lg:grid-cols-4'}
        >
          <StatStripItem label="Total scans" value={stats.total_scans} />
          <StatStripItem label="Completed" value={stats.completed_scans} tone="success" />
          <StatStripItem
            label="Failed"
            value={stats.failed_scans}
            tone={stats.failed_scans ? 'danger' : 'neutral'}
          />
          <StatStripItem label="Avg. duration" value={formatDuration(stats.average_duration_ms)} />
          {showPolicy && (
            <>
              <StatStripItem
                label="Policy passed"
                value={stats.policy_passed_scans}
                tone="success"
              />
              <StatStripItem
                label="Policy failed"
                value={stats.policy_failed_scans}
                tone={stats.policy_failed_scans ? 'danger' : 'neutral'}
              />
            </>
          )}
        </StatStrip>
      ) : null}
      {error ? <StatusAlert status="danger" description={error} /> : null}
      <Card className="gap-0 overflow-hidden py-0">
        <div className="border-b p-3">
          <Disclosure className="w-full">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="mr-auto px-1 text-sm font-medium">
                Tags <span className="ml-1 text-muted-foreground">{loading ? '…' : total}</span>
              </h2>
              <SearchField
                aria-label="Search tags or labels"
                className="order-last w-full sm:order-none sm:w-72"
                value={query}
                onChange={setQuery}
                variant="secondary"
              >
                <Label className="sr-only">Search tags or labels</Label>
                <SearchField.Group>
                  <SearchField.SearchIcon />
                  <SearchField.Input placeholder="Search tags or labels…" />
                  <SearchField.ClearButton />
                </SearchField.Group>
              </SearchField>
              <FilterDisclosureTrigger activeCount={filterCount} label="Filters" />
            </div>
            <Disclosure.Content>
              <Disclosure.Body className={filterDisclosureBodyClassName}>
                <Select
                  aria-label="Latest state"
                  className="w-full sm:w-44"
                  value={status || '__all__'}
                  onChange={(value) => setStatus(value === '__all__' ? '' : String(value ?? ''))}
                  variant="secondary"
                >
                  <Select.Trigger>
                    <Select.Value />
                    <Select.Indicator />
                  </Select.Trigger>
                  <Select.Popover>
                    <ListBox>
                      {STATUS_OPTIONS.map((option) => (
                        <ListBox.Item id={option.id || '__all__'} key={option.id || '__all__'}>
                          {option.label}
                        </ListBox.Item>
                      ))}
                    </ListBox>
                  </Select.Popover>
                </Select>
                <Select
                  aria-label="Current risk"
                  className="w-full sm:w-44"
                  value={critical || '__all__'}
                  onChange={(value) =>
                    setCritical((value === '__all__' ? '' : (value ?? '')) as '' | 'yes' | 'no')
                  }
                  variant="secondary"
                >
                  <Select.Trigger>
                    <Select.Value />
                    <Select.Indicator />
                  </Select.Trigger>
                  <Select.Popover>
                    <ListBox>
                      <ListBox.Item id="__all__">Any risk</ListBox.Item>
                      <ListBox.Item id="yes">Has critical</ListBox.Item>
                      <ListBox.Item id="no">No critical</ListBox.Item>
                    </ListBox>
                  </Select.Popover>
                </Select>
                <Select
                  aria-label="Policy result"
                  className="w-full sm:w-44"
                  value={policy || '__all__'}
                  onChange={(value) =>
                    setPolicy((value === '__all__' ? '' : (value ?? '')) as '' | 'fail')
                  }
                  variant="secondary"
                >
                  <Select.Trigger>
                    <Select.Value />
                    <Select.Indicator />
                  </Select.Trigger>
                  <Select.Popover>
                    <ListBox>
                      <ListBox.Item id="__all__">Any policy result</ListBox.Item>
                      <ListBox.Item id="fail">Policy failed</ListBox.Item>
                    </ListBox>
                  </Select.Popover>
                </Select>
                <Select
                  aria-label="Time range"
                  className="w-full sm:flex-1"
                  value={range || '__all__'}
                  onChange={(value) =>
                    setRange((value === '__all__' ? '' : (value ?? '')) as '' | RecentActivityRange)
                  }
                  variant="secondary"
                >
                  <Select.Trigger>
                    <Select.Value />
                    <Select.Indicator />
                  </Select.Trigger>
                  <Select.Popover>
                    <ListBox>
                      <ListBox.Item id="__all__">All time</ListBox.Item>
                      {RECENT_ACTIVITY_RANGE_OPTIONS.map((option) => (
                        <ListBox.Item id={option.id} key={option.id}>
                          {option.label}
                        </ListBox.Item>
                      ))}
                    </ListBox>
                  </Select.Popover>
                </Select>
                {hasFilters ? (
                  <Button
                    onPress={() => {
                      setQuery('');
                      setStatus('');
                      setCritical('');
                      setPolicy('');
                      setRange('');
                    }}
                    size="sm"
                    variant="tertiary"
                  >
                    Clear filters
                  </Button>
                ) : null}
              </Disclosure.Body>
            </Disclosure.Content>
          </Disclosure>
        </div>
        <ArtifactScansTable
          key={JSON.stringify([scopeKey, imageName, refreshKey])}
          artifacts={artifacts}
          revision={pollTick}
          hasActiveFilters={hasFilters}
          loading={loading}
          onDeleteArtifact={(artifact) => setPendingDelete({ kind: 'tag', artifact })}
          onDeleteHistoryScan={(scan) => setPendingDelete({ kind: 'scan', scan })}
          queuedArtifactKeys={queuedArtifactKeys}
        />
      </Card>
      {artifactTotalPages > 1 ? (
        <Pagination size="sm" className="flex-wrap justify-between gap-3">
          <Pagination.Summary className="text-xs text-muted-foreground">
            Showing {(artifactPage - 1) * ARTIFACT_PAGE_SIZE + 1}-
            {Math.min(artifactPage * ARTIFACT_PAGE_SIZE, total)} of {total} tags
          </Pagination.Summary>
          {artifactTotalPages > 1 ? (
            <Pagination.Content>
              <Pagination.Item>
                <Pagination.Previous
                  isDisabled={artifactPage === 1}
                  onPress={() => setArtifactPage((current) => Math.max(1, current - 1))}
                >
                  <Pagination.PreviousIcon />
                  <span>Previous</span>
                </Pagination.Previous>
              </Pagination.Item>
              {visiblePageNumbers(artifactTotalPages, artifactPage).map((value) => (
                <Pagination.Item key={value}>
                  <Pagination.Link
                    isActive={value === artifactPage}
                    onPress={() => setArtifactPage(value)}
                  >
                    {value}
                  </Pagination.Link>
                </Pagination.Item>
              ))}
              <Pagination.Item>
                <Pagination.Next
                  isDisabled={artifactPage === artifactTotalPages}
                  onPress={() =>
                    setArtifactPage((current) => Math.min(artifactTotalPages, current + 1))
                  }
                >
                  <span>Next</span>
                  <Pagination.NextIcon />
                </Pagination.Next>
              </Pagination.Item>
            </Pagination.Content>
          ) : null}
        </Pagination>
      ) : null}
    </PageContainer>
  );
}
