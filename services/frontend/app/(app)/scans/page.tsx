'use client';
import { AlertDialog } from '@/components/ui/alert-dialog';

import { DateRangeFilter } from '@/components/ui/date-range-filter';
import { Tabs } from '@/components/panelui/tabs';
import { ScanHistoryTable } from '@/components/scans/scan-history';
import { ImageOverviewTable } from '@/components/scans/image-overview-table';
import { FilterDisclosureTrigger } from '@/components/ui/filter-toolbar';
import { PageContainer, PageTitle } from '@/components/ui/page-header';
import { useWorkScope } from '@/hooks/use-work-scope';
import {
  getRecentActivityBounds,
  RECENT_ACTIVITY_RANGE_OPTIONS,
  type RecentActivityRange,
} from '@/components/scans/recent-activity';
import {
  BACKGROUND_JOB_FINISHED_EVENT,
  announceBackgroundJobEnqueued,
  deleteScanImageGroup,
  isScanGroupDeletionJob,
  listScanImages,
  listScans,
  type Scan,
  openBackgroundProcessCenter,
  type BackgroundJob,
  type ImageOverview,
} from '@/lib/api';
import { deferEffect } from '@/lib/defer-effect';
import { useToast } from '@/components/toast';
import { StatusAlert } from '@/components/ui/form-alert';
import { FilterChips } from '@/components/ui/filter-chips';
import { parseDate, type DateValue } from '@internationalized/date';
import {
  Button,
  Card,
  Disclosure,
  Label,
  ListBox,
  Pagination,
  SearchField,
  Select,
  Spinner,
} from '@/components/ui';
import { GitCompareIcon, PlusSignIcon } from 'hugeicons-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useMemo, useReducer, useState } from 'react';

const PAGE_SIZE = 30;
const STATUS_OPTIONS = [
  { id: '', label: 'Any state' },
  { id: 'failed', label: 'Failed' },
  { id: 'blocked_by_xray_policy', label: 'Blocked by policy' },
  { id: 'running', label: 'Running' },
  { id: 'pending', label: 'Queued' },
  { id: 'completed', label: 'Completed' },
  { id: 'cancelled', label: 'Cancelled' },
];

type ScanFilters = {
  query: string;
  status: string;
  critical: '' | 'yes' | 'no';
  policy: '' | 'fail';
  intelligence: '' | 'changed' | 'confirmation_pending';
  range: '' | RecentActivityRange;
  date: string;
  dateTo: string;
  sort: string;
};

function initialScanFilters(searchParams: { get(name: string): string | null }): ScanFilters {
  const range = searchParams.get('range');
  const date = getValidCalendarDate(searchParams.get('date') ?? searchParams.get('from') ?? '');
  const dateTo = getValidCalendarDate(searchParams.get('dateTo') ?? searchParams.get('to') ?? '');
  return {
    query: searchParams.get('q') ?? searchParams.get('image') ?? '',
    status: searchParams.get('status') ?? '',
    critical: (searchParams.get('critical') as ScanFilters['critical']) ?? '',
    policy: (searchParams.get('policy') as ScanFilters['policy']) ?? '',
    intelligence: (searchParams.get('intelligence') as ScanFilters['intelligence']) ?? '',
    range: range === '6h' || range === '24h' || range === '7d' || range === '30d' ? range : '',
    date,
    dateTo: dateTo || date,
    sort: searchParams.get('sort') ?? '',
  };
}

function scanFiltersReducer(
  state: ScanFilters,
  action: Partial<ScanFilters> | 'reset'
): ScanFilters {
  return action === 'reset'
    ? {
        query: '',
        status: '',
        critical: '',
        policy: '',
        intelligence: '',
        range: '',
        date: '',
        dateTo: '',
        sort: state.sort,
      }
    : { ...state, ...action };
}

function getValidCalendarDate(value: string): string {
  try {
    return parseDate(value).toString() === value ? value : '';
  } catch {
    return '';
  }
}

function getScanDateBounds(date: string, dateTo: string): { from: string; to: string } | null {
  const endDate = dateTo || date;
  if (!date || !endDate || endDate < date) return null;

  const start = new Date(`${date}T00:00:00.000Z`);
  if (Number.isNaN(start.getTime())) return null;
  const end = new Date(`${endDate}T23:59:59.999Z`);
  if (Number.isNaN(end.getTime())) return null;
  return { from: start.toISOString(), to: end.toISOString() };
}

function ScansPageContent() {
  const scope = useWorkScope();
  const scopeKey = scope.kind === 'org' ? `org:${scope.orgId}` : 'personal';
  return <ScopedScans key={scopeKey} />;
}

function ScopedScans() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [history, setHistory] = useState(searchParams.get('view') === 'history');
  const [scans, setScans] = useState<Scan[]>([]);
  const [images, setImages] = useState<ImageOverview[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [pendingDelete, setPendingDelete] = useState<ImageOverview | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [queuedImageDeletes, setQueuedImageDeletes] = useState<Map<string, string>>(
    () => new Map()
  );
  const [refreshKey, setRefreshKey] = useState(0);
  const [pollTick, setPollTick] = useState(0);
  const [page, setPage] = useState(() => Math.max(1, Number(searchParams.get('page') ?? '1')));
  const [filters, dispatchFilters] = useReducer(
    scanFiltersReducer,
    searchParams,
    initialScanFilters
  );
  function updateFilters(action: Partial<ScanFilters> | 'reset') {
    setPage(1);
    dispatchFilters(action);
  }
  const { query, status, critical, policy, intelligence, range, date, dateTo, sort } = filters;
  const toast = useToast();
  const queuedImageNames = useMemo(
    () => new Set(queuedImageDeletes.values()),
    [queuedImageDeletes]
  );

  useEffect(() => {
    function handleFinished(event: Event) {
      const job = (event as CustomEvent<{ job?: BackgroundJob }>).detail?.job;
      if (!job) return;

      const matchingJobIds = new Set<string>();
      for (const [jobId, imageName] of queuedImageDeletes) {
        if (jobId === job.id && isScanGroupDeletionJob(job, imageName)) {
          matchingJobIds.add(jobId);
        }
      }
      if (matchingJobIds.size === 0) return;

      setQueuedImageDeletes((current) => {
        const next = new Map(current);
        matchingJobIds.forEach((jobId) => next.delete(jobId));
        return next;
      });
      setRefreshKey((current) => current + 1);
    }

    window.addEventListener(BACKGROUND_JOB_FINISHED_EVENT, handleFinished);
    return () => window.removeEventListener(BACKGROUND_JOB_FINISHED_EVENT, handleFinished);
  }, [queuedImageDeletes]);

  const bounds = useMemo(
    () => (date ? getScanDateBounds(date, dateTo) : range ? getRecentActivityBounds(range) : null),
    [date, dateTo, range]
  );
  const selectedDateRange = useMemo<{ start: DateValue; end: DateValue } | null>(() => {
    if (!date) return null;
    const start = getValidCalendarDate(date);
    const end = getValidCalendarDate(dateTo || date);
    return start && end ? { start: parseDate(start), end: parseDate(end) } : null;
  }, [date, dateTo]);
  const activeFilters = Boolean(
    query || status || critical || policy || intelligence || range || date
  );
  const filterCount = [status, critical, policy, intelligence, range, date].filter(Boolean).length;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const quickFilters: {
    id: string;
    label: string;
    active: boolean;
    apply: Partial<ScanFilters>;
  }[] = [
    {
      id: 'all',
      label: 'All',
      active: !status && !critical && !policy && !intelligence,
      apply: { status: '', critical: '', policy: '', intelligence: '' },
    },
    {
      id: 'failed',
      label: 'Failed',
      active: status === 'failed',
      apply: { status: status === 'failed' ? '' : 'failed' },
    },
    {
      id: 'critical',
      label: 'Has critical',
      active: critical === 'yes',
      apply: { critical: critical === 'yes' ? '' : 'yes' },
    },
    {
      id: 'policy',
      label: 'Policy failed',
      active: policy === 'fail',
      apply: { policy: policy === 'fail' ? '' : 'fail' },
    },
    {
      id: 'intelligence',
      label: 'CVE confirmation',
      active: intelligence === 'confirmation_pending',
      apply: {
        intelligence: intelligence === 'confirmation_pending' ? '' : 'confirmation_pending',
      },
    },
    {
      id: 'running',
      label: 'Running',
      active: status === 'running',
      apply: { status: status === 'running' ? '' : 'running' },
    },
  ];

  const hasActiveScans = history
    ? scans.some((scan) => ['pending', 'queued', 'running'].includes(scan.status))
    : images.some((image) => ['pending', 'queued', 'running'].includes(image.latest_status));

  // Keep the list current: quickly while something is running, slowly otherwise,
  // and straight away when the tab comes back into view.
  useEffect(() => {
    const interval = window.setInterval(
      () => {
        if (document.visibilityState === 'visible') setPollTick((current) => current + 1);
      },
      hasActiveScans ? 4000 : 30000
    );
    const onVisible = () => {
      if (document.visibilityState === 'visible') setPollTick((current) => current + 1);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [hasActiveScans]);

  const syncRoute = useCallback(() => {
    const params = new URLSearchParams();
    if (history) params.set('view', 'history');
    if (query) params.set('q', query);
    if (status) params.set('status', status);
    if (critical) params.set('critical', critical);
    if (policy) params.set('policy', policy);
    if (intelligence) params.set('intelligence', intelligence);
    if (range) params.set('range', range);
    if (date) params.set('date', date);
    if (dateTo && dateTo !== date) params.set('dateTo', dateTo);
    if (sort) params.set('sort', sort);
    if (page > 1) params.set('page', String(page));
    router.replace(params.size ? `/scans?${params}` : '/scans', { scroll: false });
  }, [
    history,
    critical,
    date,
    dateTo,
    intelligence,
    page,
    policy,
    query,
    range,
    router,
    sort,
    status,
  ]);

  useEffect(() => {
    syncRoute();
  }, [syncRoute]);

  useEffect(
    () =>
      deferEffect(() => {
        let cancelled = false;
        setLoading(true);
        setError('');
        const controller = new AbortController();
        const request = history
          ? listScans(
              page,
              PAGE_SIZE,
              undefined,
              status || undefined,
              undefined,
              undefined,
              undefined,
              bounds?.from,
              bounds?.to,
              undefined,
              query || undefined,
              intelligence || undefined,
              critical,
              policy,
              { signal: controller.signal }
            ).then((response) => {
              if (!cancelled) {
                setScans(response.data ?? []);
                setTotal(response.total);
              }
            })
          : listScanImages(
              page,
              PAGE_SIZE,
              query || undefined,
              status || undefined,
              critical,
              policy,
              bounds?.from,
              bounds?.to,
              sort || undefined,
              intelligence || undefined,
              { signal: controller.signal }
            ).then((response) => {
              if (!cancelled) {
                setImages(response.data ?? []);
                setTotal(response.total);
              }
            });
        void request
          .catch((reason) => {
            if (!cancelled && !controller.signal.aborted)
              setError(reason instanceof Error ? reason.message : 'Failed to load scans');
          })
          .finally(() => {
            if (!cancelled) setLoading(false);
          });
        return () => {
          cancelled = true;
          controller.abort();
        };
      }),
    [
      history,
      bounds?.from,
      bounds?.to,
      critical,
      intelligence,
      page,
      policy,
      query,
      refreshKey,
      pollTick,

      sort,
      status,
    ]
  );

  function clearFilters() {
    updateFilters('reset');
  }

  async function confirmDeleteImage() {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      const result = await deleteScanImageGroup(pendingDelete.image_name);
      announceBackgroundJobEnqueued(result.job);
      setQueuedImageDeletes((current) => {
        const next = new Map(current);
        next.set(result.job.id, pendingDelete.image_name);
        return next;
      });
      setPendingDelete(null);
      toast.success('Image deletion queued', {
        description: 'The image and its scan history will be removed in the background.',
        action: { label: 'View progress', onPress: openBackgroundProcessCenter },
      });
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : 'Failed to delete scan group');
    } finally {
      setDeleting(false);
    }
  }

  const toolbar = (
    <div className="space-y-3 border-b border-border p-3">
      <Disclosure className="w-full">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <SearchField
            aria-label="Search images, tags, or labels"
            className="min-w-0 flex-1"
            value={query}
            onChange={(value) => updateFilters({ query: value })}
            variant="secondary"
          >
            <Label className="sr-only">Search images, tags, or labels</Label>
            <SearchField.Group>
              <SearchField.SearchIcon />
              <SearchField.Input placeholder="Search images, tags, or labels…" />
              <SearchField.ClearButton />
            </SearchField.Group>
          </SearchField>
          <div className="flex items-center gap-2">
            {!history && (
              <Select
                aria-label="Sort images"
                className="min-w-0 flex-1 sm:w-40 sm:flex-none"
                value={sort || '__default__'}
                onChange={(value) =>
                  updateFilters({ sort: value === '__default__' ? '' : String(value ?? '') })
                }
                variant="secondary"
              >
                <Label className="sr-only">Sort by</Label>
                <Select.Trigger>
                  <Select.Value />
                  <Select.Indicator />
                </Select.Trigger>
                <Select.Popover>
                  <ListBox>
                    <ListBox.Item id="__default__">Last scanned</ListBox.Item>
                    <ListBox.Item id="risk_desc">Highest risk</ListBox.Item>
                    <ListBox.Item id="scan_count_desc">Most scans</ListBox.Item>
                    <ListBox.Item id="image_asc">Image name</ListBox.Item>
                  </ListBox>
                </Select.Popover>
              </Select>
            )}{' '}
            <FilterDisclosureTrigger activeCount={filterCount} label="Filters" />
          </div>
        </div>
        <Disclosure.Content>
          <Disclosure.Body className="mt-3 grid grid-cols-1 gap-3 border-t border-border pt-3 sm:grid-cols-2 xl:grid-cols-3">
            <Select
              aria-label={history ? 'Scan status' : 'Latest state'}
              className="min-w-0 w-full"
              value={status || '__all__'}
              onChange={(value) =>
                updateFilters({ status: value === '__all__' ? '' : String(value ?? '') })
              }
              variant="secondary"
            >
              <Label className="mb-1.5 block text-xs font-medium text-muted-foreground">
                {history ? 'Scan status' : 'Latest state'}
              </Label>
              <Select.Trigger>
                <Select.Value />
                <Select.Indicator />
              </Select.Trigger>
              <Select.Popover>
                <ListBox>
                  {STATUS_OPTIONS.map((option) => (
                    <ListBox.Item key={option.id || '__all__'} id={option.id || '__all__'}>
                      {option.label}
                    </ListBox.Item>
                  ))}
                </ListBox>
              </Select.Popover>
            </Select>
            <Select
              aria-label="Current risk"
              className="min-w-0 w-full"
              value={critical || '__all__'}
              onChange={(value) =>
                updateFilters({
                  critical: (value === '__all__'
                    ? ''
                    : String(value ?? '')) as ScanFilters['critical'],
                })
              }
              variant="secondary"
            >
              <Label className="mb-1.5 block text-xs font-medium text-muted-foreground">
                Current risk
              </Label>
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
              aria-label="Time range"
              className="min-w-0 w-full"
              value={range || '__all__'}
              onChange={(value) =>
                updateFilters({
                  range: (value === '__all__' ? '' : String(value ?? '')) as ScanFilters['range'],
                  date: '',
                  dateTo: '',
                })
              }
              variant="secondary"
            >
              <Label className="mb-1.5 block text-xs font-medium text-muted-foreground">
                Time window
              </Label>
              <Select.Trigger>
                <Select.Value />
                <Select.Indicator />
              </Select.Trigger>
              <Select.Popover>
                <ListBox>
                  <ListBox.Item id="__all__">All time</ListBox.Item>
                  {RECENT_ACTIVITY_RANGE_OPTIONS.map((option) => (
                    <ListBox.Item key={option.id} id={option.id}>
                      {option.label}
                    </ListBox.Item>
                  ))}
                </ListBox>
              </Select.Popover>
            </Select>
            <div className="min-w-0 sm:col-span-2">
              <span className="mb-1.5 block text-xs font-medium text-muted-foreground">
                Custom date range
              </span>
              <DateRangeFilter
                value={selectedDateRange}
                onChange={(value) =>
                  updateFilters({
                    date: value?.start.toString() ?? '',
                    dateTo: value?.end.toString() ?? '',
                    range: '',
                  })
                }
              />
            </div>
            <Select
              aria-label="Policy result"
              className="min-w-0 w-full"
              value={policy || '__all__'}
              onChange={(value) =>
                updateFilters({
                  policy: (value === '__all__' ? '' : String(value ?? '')) as ScanFilters['policy'],
                })
              }
              variant="secondary"
            >
              <Label className="mb-1.5 block text-xs font-medium text-muted-foreground">
                Policy result
              </Label>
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
              aria-label="CVE intelligence"
              className="min-w-0 w-full"
              value={intelligence || '__all__'}
              onChange={(value) =>
                updateFilters({
                  intelligence: (value === '__all__'
                    ? ''
                    : String(value ?? '')) as ScanFilters['intelligence'],
                })
              }
              variant="secondary"
            >
              <Label className="mb-1.5 block text-xs font-medium text-muted-foreground">
                CVE intelligence
              </Label>
              <Select.Trigger>
                <Select.Value />
                <Select.Indicator />
              </Select.Trigger>
              <Select.Popover>
                <ListBox>
                  <ListBox.Item id="__all__">Any CVE intelligence</ListBox.Item>
                  <ListBox.Item id="confirmation_pending">Confirmation pending</ListBox.Item>
                  <ListBox.Item id="changed">Changed</ListBox.Item>
                </ListBox>
              </Select.Popover>
            </Select>
          </Disclosure.Body>
        </Disclosure.Content>
      </Disclosure>
      <div className="flex flex-wrap items-center justify-between gap-1">
        <FilterChips
          label="Quick filters"
          items={quickFilters.map((filter) => ({
            id: filter.id,
            label: filter.label,
            active: filter.active,
            onPress: () => updateFilters(filter.apply),
          }))}
          className="gap-1 [&_button[aria-pressed=true]]:bg-primary/10 [&_button[aria-pressed=true]]:text-foreground"
        />
        {activeFilters && (
          <Button onPress={clearFilters} size="sm" variant="ghost">
            Clear filters
          </Button>
        )}
      </div>
    </div>
  );
  const noun = history ? 'scan' : 'image';
  return (
    <PageContainer>
      <PageTitle
        title="Scans"
        icon={false}
        status={
          <span className="text-sm text-muted-foreground" aria-live="polite">
            {loading && !total
              ? 'Loading…'
              : `${total.toLocaleString()} ${noun}${total === 1 ? '' : 's'}`}
          </span>
        }
        actions={
          <>
            <Button onPress={() => router.push('/scans/compare')} variant="secondary">
              <GitCompareIcon size={16} />
              Compare
            </Button>
            <Button onPress={() => router.push('/scans/new')}>
              <PlusSignIcon size={16} />
              New scan
            </Button>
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
            {deleting ? 'Deleting image scan group…' : 'Delete image scan group?'}
          </AlertDialog.Title>
          <div>
            {deleting ? (
              <div
                aria-busy="true"
                aria-live="polite"
                className="flex items-start gap-3 rounded-xl border border-destructive/20 bg-destructive/5 p-3"
                role="status"
              >
                <Spinner aria-label="Deleting image scan history" color="danger" size="md" />
                <div className="min-w-0 space-y-1">
                  <p className="text-sm font-medium text-foreground">
                    Deleting {pendingDelete?.scan_count ?? 0} scan{' '}
                    {(pendingDelete?.scan_count ?? 0) === 1 ? 'run' : 'runs'}…
                  </p>
                  <AlertDialog.Description>
                    Large histories can take a little while. Keep this window open until the
                    deletion finishes.
                  </AlertDialog.Description>
                </div>
              </div>
            ) : (
              <AlertDialog.Description>
                This removes <strong>{pendingDelete?.image_name}</strong>, including all{' '}
                {pendingDelete?.tag_count ?? 0} tags and {pendingDelete?.scan_count ?? 0} scan runs
                in this workspace. This cannot be undone.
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
                void confirmDeleteImage();
              }}
            >
              {deleting ? 'Deleting scan history…' : 'Delete image group'}
            </AlertDialog.Action>
          </AlertDialog.Footer>
        </AlertDialog.Content>
      </AlertDialog>
      {error ? (
        <StatusAlert
          className="border-danger/40"
          status="danger"
          title="Scans failed to load"
          description={error}
          action={
            <Button
              size="sm"
              variant="secondary"
              onPress={() => setRefreshKey((current) => current + 1)}
            >
              Retry
            </Button>
          }
        />
      ) : null}
      <Tabs
        value={history ? 'history' : 'images'}
        variant="underline"
        onValueChange={(value) => {
          setHistory(value === 'history');
          setPage(1);
          setImages([]);
          setScans([]);
          setTotal(0);
          setLoading(true);
        }}
      >
        <Tabs.List aria-label="Scan views">
          <Tabs.Trigger value="images">Images</Tabs.Trigger>
          <Tabs.Trigger value="history">Scan history</Tabs.Trigger>
        </Tabs.List>
      </Tabs>
      <Card className="overflow-clip gap-0 py-0">
        {history ? (
          <>
            {toolbar}
            <ScanHistoryTable
              scans={scans}
              loading={loading && !scans.length}
              filtered={activeFilters}
            />
          </>
        ) : (
          <ImageOverviewTable
            filters={{
              query,
              status,
              critical,
              policy,
              intelligence,
              from: bounds?.from,
              to: bounds?.to,
            }}
            toolbar={toolbar}
            key={JSON.stringify([page, refreshKey])}
            hasActiveFilters={activeFilters}
            revision={pollTick}
            images={images}
            loading={loading && images.length === 0}
            onDeleteImage={setPendingDelete}
            queuedImageNames={queuedImageNames}
          />
        )}
      </Card>
      {totalPages > 1 ? (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-muted-foreground">
            Showing {(page - 1) * PAGE_SIZE + 1}-{Math.min(page * PAGE_SIZE, total)} of {total}{' '}
            {noun}s
          </p>
          <Pagination size="sm">
            <Pagination.Content>
              <Pagination.Item>
                <Pagination.Previous
                  isDisabled={page === 1}
                  onPress={() => setPage((value) => value - 1)}
                >
                  <Pagination.PreviousIcon />
                </Pagination.Previous>
              </Pagination.Item>
              {Array.from({ length: totalPages }, (_, index) => index + 1)
                .slice(Math.max(0, page - 3), page + 2)
                .map((value) => (
                  <Pagination.Item key={value}>
                    <Pagination.Link isActive={value === page} onPress={() => setPage(value)}>
                      {value}
                    </Pagination.Link>
                  </Pagination.Item>
                ))}
              <Pagination.Item>
                <Pagination.Next
                  isDisabled={page === totalPages}
                  onPress={() => setPage((value) => value + 1)}
                >
                  <Pagination.NextIcon />
                </Pagination.Next>
              </Pagination.Item>
            </Pagination.Content>
          </Pagination>
        </div>
      ) : null}
    </PageContainer>
  );
}

export default function ScansPage() {
  return (
    <Suspense
      fallback={
        <PageContainer>
          <Card className="h-64 animate-pulse">
            <div />
          </Card>
        </PageContainer>
      }
    >
      <ScansPageContent />
    </Suspense>
  );
}
