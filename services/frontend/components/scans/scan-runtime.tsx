'use client';

import { ShareBar } from '@/components/ui/share-bars';
import { ScanLiveView } from '@/components/scans/scan-live-view';
import { StatusAlert } from '@/components/ui/form-alert';
import { formatStatusLabel } from '@/components/ui/badges';

import { getScanXrayRequestLogs } from '@/lib/api/scans';
import type { ScanStepLog, XRayRequestLog } from '@/lib/api/types/scans';
import { formatScannerLog } from '@/lib/labels';
import { fullDate, timeAgo } from '@/lib/time';
import { Alert, Button, Card, Chip, DetailSheet, useOverlayState } from '@/components/ui';
import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';

type ProgressStepState = 'pending' | 'active' | 'complete';

type StepDefinition = {
  key: string;
  title: string;
  description: string;
};

type StepView = StepDefinition & {
  state: ProgressStepState;
};

type ProgressModel = {
  activeKey: string;
  eyebrow: string;
  title: string;
  description: string;
  steps: StepView[];
};

type RuntimeWarning = {
  title: string;
  detail: string;
};

const PROVIDER_LABELS: Record<string, string> = {
  trivy: 'Built-in scanner',
  artifactory_xray: 'Artifactory Xray',
};

const LOCAL_PROGRESS_STEPS: StepDefinition[] = [
  {
    key: 'queued',
    title: 'Queued in JustScan',
    description: 'Waiting for a scanner worker and free execution capacity.',
  },
  {
    key: 'preparing_image',
    title: 'Preparing image',
    description: 'Preparing the scan environment and resolving image metadata.',
  },
  {
    key: 'scanning_image',
    title: 'Scanning image',
    description: 'The scanner is actively inspecting the image contents.',
  },
  {
    key: 'processing_results',
    title: 'Processing results',
    description: 'Parsing findings and merging scanner output into normalized results.',
  },
  {
    key: 'finalizing_report',
    title: 'Finalizing report',
    description: 'Persisting findings, metadata, and report details.',
  },
];

const XRAY_PROGRESS_STEPS: StepDefinition[] = [
  {
    key: 'queued',
    title: 'Queued in JustScan',
    description: 'Waiting for Xray preparation capacity.',
  },
  {
    key: 'preparing_image',
    title: 'Preparing image',
    description: 'Resolving the requested platform and immutable image digest from Artifactory.',
  },
  {
    key: 'warming_cache',
    title: 'Warming cache',
    description: 'Downloading the selected image layers through Artifactory.',
  },
  {
    key: 'indexing_artifact',
    title: 'Waiting for Initial Xray Status',
    description: 'Waiting for Xray to expose the cached artifact.',
  },
  {
    key: 'queued_in_xray',
    title: 'Requesting Xray scan',
    description: 'Sending the rescan request to Xray.',
  },
  {
    key: 'waiting_for_xray',
    title: 'Waiting for Xray',
    description: 'Waiting for a completed result and artifact summary.',
  },
  {
    key: 'importing_results',
    title: 'Importing results',
    description: 'Importing findings, SBOM, policy context, and suppressions.',
  },
];

const XRAY_STEP_KEYS = new Set<string>([
  'warming_cache',
  'indexing_artifact',
  'queued_in_xray',
  'waiting_for_xray',
  'importing_results',
]);

function xrayProgressSteps(mode?: 'full' | 'limited' | null): StepDefinition[] {
  return XRAY_PROGRESS_STEPS.flatMap((step) => {
    if (mode === 'limited' && step.key === 'queued_in_xray') return [];
    if (mode === 'limited' && step.key === 'indexing_artifact') {
      return [
        {
          ...step,
          title: 'Waiting for Provider Result',
          description: 'Waiting for the existing Xray analysis to complete.',
        },
      ];
    }
    return [step];
  });
}

const TERMINAL_PROGRESS_STEPS: StepDefinition[] = [
  {
    key: 'completed',
    title: 'Completed',
    description: 'The scan finished successfully and the report is ready.',
  },
  {
    key: 'failed',
    title: 'Failed',
    description: 'The scan stopped because the backend encountered an error.',
  },
  {
    key: 'cancelled',
    title: 'Cancelled',
    description: 'The scan was intentionally stopped before completion.',
  },
];

const STEP_DEFINITION_MAP = new Map<string, StepDefinition>(
  [...LOCAL_PROGRESS_STEPS, ...XRAY_PROGRESS_STEPS, ...TERMINAL_PROGRESS_STEPS].map((step) => [
    step.key,
    step,
  ])
);

function formatElapsed(elapsedSeconds: number): string {
  const mins = Math.floor(elapsedSeconds / 60);
  const secs = elapsedSeconds % 60;
  if (mins > 59) {
    const hours = Math.floor(mins / 60);
    return `${hours}h ${mins % 60}m`;
  }
  return mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
}

function formatDuration(durationMs: number): string {
  if (durationMs > 0 && durationMs < 1000) return '< 1s';
  const totalSeconds = Math.max(0, Math.round(durationMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) {
    return `${hours}h ${minutes}m ${seconds}s`;
  }
  if (minutes > 0) {
    return `${minutes}m ${seconds}s`;
  }
  return `${seconds}s`;
}

function orderStepLogs(stepLogs?: ScanStepLog[] | null): ScanStepLog[] {
  return (stepLogs ?? []).toSorted((left, right) => left.position - right.position);
}

function resolveStepLogEnd(
  stepLog: ScanStepLog,
  nextStep?: ScanStepLog,
  completedAt?: string | null
): string | null {
  return stepLog.completed_at ?? nextStep?.started_at ?? completedAt ?? null;
}

function prettyXrayValue(value: unknown): string {
  if (value == null) {
    return '';
  }
  if (typeof value === 'string') {
    return value;
  }
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function providerLabel(scanProvider?: string | null, stepLogs?: ScanStepLog[] | null): string {
  if (scanProvider && PROVIDER_LABELS[scanProvider]) {
    return PROVIDER_LABELS[scanProvider];
  }
  if ((stepLogs ?? []).some((stepLog) => XRAY_STEP_KEYS.has(stepLog.step))) {
    return PROVIDER_LABELS.artifactory_xray;
  }
  return PROVIDER_LABELS.trivy;
}

function effectiveTimelineStatus(
  status?: string | null,
  externalStatus?: string | null
): string | null {
  if (status === 'failed' && externalStatus === 'blocked_by_xray_policy') {
    return 'blocked_by_xray_policy';
  }
  return status ?? null;
}

function buildRuntimeWarning(
  activeKey: string,
  activeStepElapsedSeconds: number | null,
  latestOutput: string | null,
  scanProvider?: string | null
): RuntimeWarning | null {
  const normalizedOutput = (latestOutput ?? '').toLowerCase();

  if (normalizedOutput.includes('retry')) {
    return {
      title: 'Transient retry in progress',
      detail:
        latestOutput ?? 'The backend is retrying the active step after a transient provider error.',
    };
  }

  if (normalizedOutput.includes('timed out')) {
    return {
      title: 'Still waiting on the provider',
      detail:
        latestOutput ??
        'The active step is still running in the background. JustScan will keep polling until it finishes or goes stale.',
    };
  }

  if (activeStepElapsedSeconds === null) {
    return null;
  }

  if (
    (activeKey === 'queued' || activeKey === 'queued_in_xray') &&
    activeStepElapsedSeconds >= 90
  ) {
    return {
      title: 'Still waiting for execution capacity',
      detail:
        activeKey === 'queued_in_xray'
          ? 'The rescan request is still being sent or retried. Check the latest request log.'
          : 'The request is accepted, but a JustScan worker has not started the handoff yet.',
    };
  }

  if (activeKey === 'warming_cache' && activeStepElapsedSeconds >= 150) {
    return {
      title: 'Artifactory warm-up is slower than usual',
      detail:
        'The image is still being pulled through Artifactory so Xray can access and index it.',
    };
  }

  if (
    (activeKey === 'waiting_for_xray' || activeKey === 'indexing_artifact') &&
    activeStepElapsedSeconds >= 240
  ) {
    return {
      title: 'Still waiting on Xray',
      detail:
        'Xray has not published the final artifact summary yet. JustScan will import findings automatically when it does.',
    };
  }

  if (activeKey === 'scanning_image' && activeStepElapsedSeconds >= 300) {
    return {
      title: 'Image analysis is taking longer than usual',
      detail:
        'The local scanner is still working through the image contents. This is expected for larger images or slower registries and the scan remains active.',
    };
  }

  if (
    (activeKey === 'processing_results' || activeKey === 'importing_results') &&
    activeStepElapsedSeconds >= 150
  ) {
    return {
      title: 'Results processing is still active',
      detail:
        'The backend is still normalizing or importing findings before the report can be published.',
    };
  }

  return null;
}

function titleCaseStep(step: string): string {
  return step
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function describeStep(step: string): StepDefinition {
  const known = STEP_DEFINITION_MAP.get(step);
  if (known) {
    return known;
  }

  return {
    key: step,
    title: titleCaseStep(step),
    description: 'This step was recorded by the backend during scan execution.',
  };
}

function resolveCurrentStep(
  status: string,
  currentStep: string | null | undefined,
  scanProvider?: string | null
): string {
  const normalized = (currentStep ?? '').trim();
  if (normalized) {
    return normalized;
  }
  if (status === 'completed') return 'completed';
  if (status === 'failed') return 'failed';
  if (status === 'cancelled') return 'cancelled';
  if (scanProvider === 'artifactory_xray') return 'queued';
  return status === 'running' ? 'scanning_image' : 'queued';
}

function buildProgressModel(
  status: string,
  currentStep: string | null | undefined,
  scanProvider?: string | null,
  xrayMode?: 'full' | 'limited' | null,
  queuePosition?: number
): ProgressModel {
  const activeKey = resolveCurrentStep(status, currentStep, scanProvider);
  const xrayFlow = scanProvider === 'artifactory_xray' || XRAY_STEP_KEYS.has(activeKey);
  const steps = xrayFlow ? xrayProgressSteps(xrayMode) : LOCAL_PROGRESS_STEPS;
  const knownActiveIndex = steps.findIndex((step) => step.key === activeKey);
  const activeIndex = knownActiveIndex === -1 ? steps.length : Math.max(0, knownActiveIndex);
  const resolvedStep = {
    ...(knownActiveIndex === -1 ? describeStep(activeKey) : (steps[activeIndex] ?? steps[0])),
  };
  const stepViews: StepView[] = [
    ...steps.map((step, index): StepView => ({
      ...step,
      state: index < activeIndex ? 'complete' : index === activeIndex ? 'active' : 'pending',
    })),
    ...(knownActiveIndex === -1
      ? [
          {
            ...resolvedStep,
            key: activeKey,
            state: 'active' as const,
          },
        ]
      : []),
  ];

  if (status === 'pending' && queuePosition != null) {
    const title = `Queued in JustScan · ~#${queuePosition}`;
    resolvedStep.title = title;
    stepViews[0] = { ...stepViews[0], title };
  }

  return {
    activeKey: resolvedStep.key,
    eyebrow: `Stage ${Math.min(activeIndex + 1, stepViews.length)} of ${stepViews.length}`,
    title: resolvedStep.title,
    description: resolvedStep.description,
    steps: stepViews,
  };
}

export function ScannerDatabaseCard({
  label,
  updatedAt,
  downloadedAt,
}: {
  label: string;
  updatedAt?: string | null;
  downloadedAt?: string | null;
}) {
  return (
    <Card className="p-4">
      <Card.Content className="p-0">
        <p className="mb-1 text-xs text-muted-foreground">{label}</p>
        <p
          className="text-sm font-medium text-foreground"
          title={updatedAt ? fullDate(updatedAt) : ''}
        >
          {updatedAt ? `${timeAgo(updatedAt)} (${fullDate(updatedAt)})` : 'Unknown'}
        </p>
        <p
          className="mt-1 text-xs text-muted-foreground"
          title={downloadedAt ? fullDate(downloadedAt) : ''}
        >
          Downloaded {downloadedAt ? timeAgo(downloadedAt) : 'unknown'}
        </p>
      </Card.Content>
    </Card>
  );
}

type PipelineStepRuntime = StepView & {
  runtimeId: string;
  durationLabel: string;
  output: string[];
  startedAt?: string | null;
  completedAt?: string | null;
};

function scanStatusLabel(status: string): string {
  if (status === 'pending') return 'Queued in JustScan';
  if (status === 'running') return 'Running';
  return formatStatusLabel(status);
}

function pipelineStatusColor(
  status: string
): 'default' | 'accent' | 'success' | 'warning' | 'danger' {
  if (status === 'completed') return 'success';
  if (status === 'failed') return 'danger';
  if (status === 'blocked_by_xray_policy') return 'warning';
  if (status === 'pending' || status === 'cancelled') return 'default';
  return 'accent';
}

function resolvePipelineStepRuntime({
  progress,
  orderedLogs,
  completedAt,
  now,
}: {
  progress: ProgressModel;
  orderedLogs: ScanStepLog[];
  completedAt?: string | null;
  now: number;
}): PipelineStepRuntime[] {
  return progress.steps.map((step) => {
    const matchingLogs = orderedLogs.filter((stepLog) => stepLog.step === step.key);
    const stepLog = matchingLogs[matchingLogs.length - 1] ?? null;
    const stepLogIndex = stepLog
      ? orderedLogs.findIndex((candidate) => candidate.id === stepLog.id)
      : -1;
    const resolvedEnd =
      stepLog && stepLogIndex >= 0
        ? resolveStepLogEnd(stepLog, orderedLogs[stepLogIndex + 1], completedAt)
        : null;
    const startedAtMs = stepLog?.started_at ? new Date(stepLog.started_at).getTime() : null;
    const completedDurationMs =
      startedAtMs && resolvedEnd
        ? Math.max(0, new Date(resolvedEnd).getTime() - startedAtMs)
        : null;
    const activeDurationSeconds =
      step.state === 'active' && startedAtMs
        ? Math.max(0, Math.floor((now - startedAtMs) / 1000))
        : null;
    const durationLabel =
      completedDurationMs !== null
        ? formatDuration(completedDurationMs)
        : activeDurationSeconds !== null
          ? formatElapsed(activeDurationSeconds)
          : step.state === 'pending'
            ? 'Waiting'
            : step.state === 'complete'
              ? 'Done'
              : 'Starting';

    return {
      ...step,
      runtimeId: stepLog?.id ?? `${step.key}-${step.state}`,
      durationLabel,
      output: stepLog?.output ?? [],
      startedAt: stepLog?.started_at ?? null,
      completedAt: resolvedEnd,
    };
  });
}

function activeRuntimeStep(
  runtimeSteps: PipelineStepRuntime[],
  orderedLogs: ScanStepLog[]
): PipelineStepRuntime | null {
  return (
    runtimeSteps.find((step) => step.state === 'active') ??
    runtimeSteps[runtimeSteps.length - 1] ??
    (orderedLogs.length > 0
      ? {
          ...describeStep(orderedLogs[orderedLogs.length - 1].step),
          runtimeId: orderedLogs[orderedLogs.length - 1].id,
          state: 'active',
          durationLabel: 'Running',
          output: orderedLogs[orderedLogs.length - 1].output,
          startedAt: orderedLogs[orderedLogs.length - 1].started_at,
          completedAt: orderedLogs[orderedLogs.length - 1].completed_at,
        }
      : null)
  );
}

function resolveTimelinePipelineSteps({
  orderedLogs,
  completedAt,
  now,
}: {
  orderedLogs: ScanStepLog[];
  completedAt?: string | null;
  now: number;
}): PipelineStepRuntime[] {
  return orderedLogs.map((stepLog, index) => {
    const definition = describeStep(stepLog.step);
    const resolvedEnd = resolveStepLogEnd(stepLog, orderedLogs[index + 1], completedAt);
    const durationMs = resolvedEnd
      ? Math.max(0, new Date(resolvedEnd).getTime() - new Date(stepLog.started_at).getTime())
      : null;
    const activeDurationSeconds =
      durationMs === null
        ? Math.max(0, Math.floor((now - new Date(stepLog.started_at).getTime()) / 1000))
        : null;

    return {
      ...definition,
      runtimeId: stepLog.id,
      state: resolvedEnd ? 'complete' : 'active',
      durationLabel:
        durationMs !== null
          ? formatDuration(durationMs)
          : activeDurationSeconds !== null
            ? formatElapsed(activeDurationSeconds)
            : 'Starting',
      output: stepLog.output,
      startedAt: stepLog.started_at,
      completedAt: resolvedEnd,
    };
  });
}

function StageOutput({ output }: { output: string[] }) {
  return (
    <div className="rounded-lg border border-border bg-muted/30 p-3">
      {output.length > 0 ? (
        <ol className="max-h-96 space-y-1 overflow-y-auto text-xs text-foreground">
          {output.map((line, index) => (
            <li
              key={index}
              className="whitespace-pre-wrap font-mono leading-5 [overflow-wrap:anywhere]"
            >
              {formatScannerLog(line.replace(/^(\$|->)\s?/, ''))}
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-sm text-muted-foreground">No output was recorded for this stage.</p>
      )}
    </div>
  );
}

function PipelineHistoryCard({
  status,
  subtitle,
  providerName,
  elapsed,
  runtimeSteps,
  actions,
}: {
  status: string;
  subtitle?: string;
  providerName: string;
  elapsed: number;
  runtimeSteps: PipelineStepRuntime[];
  actions?: ReactNode;
}) {
  const durations = runtimeSteps.map((step) =>
    step.startedAt && step.completedAt
      ? Math.max(0, Date.parse(step.completedAt) - Date.parse(step.startedAt))
      : 0
  );
  const sum = durations.reduce((a, b) => a + b, 0);
  const failure = runtimeSteps.findIndex((step) => step.key === 'failed');
  const failedIndex =
    failure >= 0
      ? failure
      : status === 'failed' || status === 'blocked_by_xray_policy'
        ? runtimeSteps.length - 1
        : -1;
  // One hue in steps: only a failed stage may look like a warning.
  const color = (i: number) =>
    i === failedIndex
      ? 'var(--destructive)'
      : `color-mix(in oklab, var(--primary) ${Math.max(30, 100 - i * 16)}%, var(--muted))`;
  return (
    <Card className="overflow-hidden gap-0 py-0">
      <Card.Header className="flex flex-row flex-wrap items-start justify-between gap-3 p-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Card.Title className="text-sm font-medium">Execution timeline</Card.Title>
            <Chip size="sm" variant="soft">
              {providerName}
            </Chip>
            <Chip color={pipelineStatusColor(status)} size="sm" variant="soft">
              {scanStatusLabel(status)}
            </Chip>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">{subtitle}</p>
        </div>
        {actions}
      </Card.Header>
      {sum > 0 && (
        <div className="px-4 pb-4">
          <ShareBar
            animate
            className="h-3 w-full"
            parts={runtimeSteps.map((step, i) => ({
              key: step.runtimeId,
              value: durations[i],
              color: color(i),
            }))}
          />
        </div>
      )}
      <div className="divide-y border-y">
        {runtimeSteps.map((step, i) => (
          <details key={step.runtimeId} open={i === failedIndex} className="group">
            <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3 hover:bg-muted/40">
              <span
                className="text-muted-foreground transition-transform group-open:rotate-90"
                aria-hidden
              >
                ›
              </span>
              <span className="size-2 shrink-0 rounded-sm" style={{ backgroundColor: color(i) }} />
              <span className="flex-1 text-sm font-medium">{step.title}</span>
              {i === failedIndex && <span className="text-xs text-destructive">Failed</span>}
              <span className="hidden text-xs text-muted-foreground sm:inline">
                {step.output.length} {step.output.length === 1 ? 'event' : 'events'}
              </span>
              <span className="w-20 text-right text-sm tabular-nums">{step.durationLabel}</span>
            </summary>
            <div className="space-y-2 px-4 pb-4 sm:pl-12">
              {step.startedAt && (
                <p className="text-xs text-muted-foreground">Started {fullDate(step.startedAt)}</p>
              )}
              <StageOutput output={step.output} />
            </div>
          </details>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 p-3 text-xs text-muted-foreground">
        <span>{formatElapsed(elapsed)} elapsed</span>
        <span>{runtimeSteps.length} stages</span>
      </div>
    </Card>
  );
}

export function ScanningAnimation({
  status,
  startedAt,
  image,
  scanProvider,
  xrayMode,
  currentStep,
  stepLogs,
  queuePosition,
}: {
  status: string;
  startedAt: string | null;
  image?: string;
  scanProvider?: string | null;
  xrayMode?: 'full' | 'limited' | null;
  currentStep?: string | null;
  queuePosition?: number;
  stepLogs?: ScanStepLog[] | null;
}) {
  const startedAtMs = startedAt ? new Date(startedAt).getTime() : null;
  const [fallbackStart, setFallbackStart] = useState<number | null>(startedAtMs);
  const [now, setNow] = useState(() => startedAtMs ?? 0);

  useEffect(() => {
    const timer = setInterval(() => {
      const currentNow = Date.now();
      if (startedAtMs === null) {
        setFallbackStart((current) => current ?? currentNow);
      }
      setNow(currentNow);
    }, 1000);
    return () => clearInterval(timer);
  }, [startedAtMs]);

  const baseStart = startedAtMs ?? fallbackStart ?? now;
  const elapsed = Math.max(0, Math.floor((now - baseStart) / 1000));
  const progress = buildProgressModel(status, currentStep, scanProvider, xrayMode, queuePosition);
  const orderedLogs = orderStepLogs(stepLogs);
  const providerName = providerLabel(scanProvider, orderedLogs);
  const runtimeSteps = resolvePipelineStepRuntime({
    progress,
    orderedLogs,
    completedAt: null,
    now,
  });
  const activeStep = activeRuntimeStep(runtimeSteps, orderedLogs);
  const activeStepStartedAt = activeStep?.startedAt
    ? new Date(activeStep.startedAt).getTime()
    : null;
  const activeStepElapsed = activeStepStartedAt
    ? Math.max(0, Math.floor((now - activeStepStartedAt) / 1000))
    : null;
  const latestOutput =
    activeStep && activeStep.output.length > 0
      ? activeStep.output[activeStep.output.length - 1]
      : null;
  const runtimeWarning = buildRuntimeWarning(
    progress.activeKey,
    activeStepElapsed,
    latestOutput,
    scanProvider
  );

  return (
    <section className="space-y-4">
      <ScanLiveView
        activeKey={progress.activeKey}
        description={progress.description}
        elapsedLabel={formatElapsed(elapsed)}
        eyebrow={progress.eyebrow}
        note={
          status === 'pending' && queuePosition != null ? (
            <p className="text-xs text-muted-foreground">
              Approximate position among visible queued scans for this provider in the selected
              workspace. Start order can change.
            </p>
          ) : null
        }
        providerName={providerName}
        stages={runtimeSteps}
        title={progress.title}
      />

      {runtimeWarning ? (
        <Alert status="warning">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>{runtimeWarning.title}</Alert.Title>
            <Alert.Description>{runtimeWarning.detail}</Alert.Description>
          </Alert.Content>
        </Alert>
      ) : null}
    </section>
  );
}

export function ScanStepTimeline({
  stepLogs,
  completedAt,
  status,
  externalStatus,
  scanProvider,
  xrayMode,
  xrayProviderScannedAt,
  scanId,
}: {
  stepLogs?: ScanStepLog[] | null;
  completedAt?: string | null;
  status?: string | null;
  externalStatus?: string | null;
  scanProvider?: string | null;
  xrayMode?: 'full' | 'limited' | null;
  xrayProviderScannedAt?: string | null;
  scanId?: string | null;
}) {
  const [now, setNow] = useState(0);
  const xrayDebugModal = useOverlayState();
  const [xrayLogs, setXrayLogs] = useState<XRayRequestLog[]>([]);
  const [xrayLogsLoading, setXrayLogsLoading] = useState(false);
  const [xrayLogsError, setXrayLogsError] = useState<string | null>(null);
  const [selectedXrayLogID, setSelectedXrayLogID] = useState<string | null>(null);

  useEffect(() => {
    if (completedAt) return;
    const clock = window.setInterval(() => setNow(new Date().getTime()), 1000);
    return () => window.clearInterval(clock);
  }, [completedAt]);

  const orderedLogs = orderStepLogs(stepLogs);

  if (orderedLogs.length === 0) {
    return (
      <Card className="p-6 text-sm text-muted-foreground">
        No execution events were recorded for this scan.
      </Card>
    );
  }

  const finalTimestamp = completedAt ?? orderedLogs[orderedLogs.length - 1]?.completed_at ?? null;
  const firstStartedAt = orderedLogs[0]?.started_at ?? null;
  const totalDurationMs =
    firstStartedAt && finalTimestamp
      ? Math.max(0, new Date(finalTimestamp).getTime() - new Date(firstStartedAt).getTime())
      : null;
  const elapsedSeconds = totalDurationMs !== null ? Math.round(totalDurationMs / 1000) : 0;
  const providerName = providerLabel(scanProvider, orderedLogs);
  const effectiveStatus = effectiveTimelineStatus(status, externalStatus);
  const timelineSteps = resolveTimelinePipelineSteps({ orderedLogs, completedAt, now });
  const canShowXrayDebug = scanProvider === 'artifactory_xray' && Boolean(scanId);
  const selectedXrayLog =
    xrayLogs.find((entry) => entry.id === selectedXrayLogID) ??
    xrayLogs[xrayLogs.length - 1] ??
    null;

  const loadXrayLogs = async () => {
    if (!scanId) {
      return;
    }
    setXrayLogsLoading(true);
    setXrayLogsError(null);
    try {
      const entries = await getScanXrayRequestLogs(scanId, 400);
      setXrayLogs(entries);
      setSelectedXrayLogID(entries[entries.length - 1]?.id ?? null);
    } catch (error: unknown) {
      setXrayLogsError(error instanceof Error ? error.message : 'Failed to load Xray debug logs');
      setXrayLogs([]);
      setSelectedXrayLogID(null);
    } finally {
      setXrayLogsLoading(false);
    }
  };

  const handleOpenXrayDebug = async () => {
    xrayDebugModal.open();
    await loadXrayLogs();
  };

  return (
    <section className="space-y-4">
      <PipelineHistoryCard
        actions={
          canShowXrayDebug ? (
            <Button
              size="sm"
              variant="secondary"
              onPress={() => {
                void handleOpenXrayDebug();
              }}
            >
              Xray debug
            </Button>
          ) : null
        }
        elapsed={elapsedSeconds}
        providerName={providerName}
        runtimeSteps={timelineSteps}
        status={effectiveStatus ?? 'completed'}
        subtitle={finalTimestamp ? `Finished ${fullDate(finalTimestamp)}` : undefined}
      />

      {scanProvider === 'artifactory_xray' && xrayMode === 'limited' ? (
        <Alert status="warning">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>Limited Xray result</Alert.Title>
            <Alert.Description>
              Xray returned a readable provider-managed result; JustScan could not verify that it
              was freshly rescanned for this request.
              {xrayProviderScannedAt
                ? ` Provider completion: ${fullDate(xrayProviderScannedAt)}.`
                : ''}
            </Alert.Description>
          </Alert.Content>
        </Alert>
      ) : null}

      <DetailSheet state={xrayDebugModal}>
        <DetailSheet.Backdrop isDismissable={false}>
          <DetailSheet.Container size="full" placement="center">
            <DetailSheet.Dialog>
              <DetailSheet.Header>
                <DetailSheet.Heading className="text-base font-semibold text-foreground">
                  Xray request timeline debug
                </DetailSheet.Heading>
                <DetailSheet.CloseTrigger />
              </DetailSheet.Header>
              <DetailSheet.Body>
                <div className="grid min-h-0 grid-cols-1 lg:grid-cols-[320px_minmax(0,1fr)]">
                  <div
                    className="border-b p-3 lg:border-b-0 lg:border-r"
                    style={{ borderColor: 'var(--separator-secondary)' }}
                  >
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <p className="text-xs font-medium text-muted-foreground">
                        Requests ({xrayLogs.length})
                      </p>
                      <Button
                        size="sm"
                        variant="secondary"
                        onPress={() => {
                          void loadXrayLogs();
                        }}
                        isDisabled={xrayLogsLoading}
                      >
                        {xrayLogsLoading ? 'Refreshing…' : 'Refresh'}
                      </Button>
                    </div>
                    {xrayLogsError && (
                      <StatusAlert className="mb-2" status="danger" description={xrayLogsError} />
                    )}
                    <div className="max-h-[60vh] space-y-2 overflow-y-auto pr-1">
                      {xrayLogs.map((entry, index) => {
                        const isActive = selectedXrayLog?.id === entry.id;
                        return (
                          <button
                            key={entry.id}
                            type="button"
                            className={`w-full rounded-lg border px-2.5 py-2 text-left transition-colors ${
                              isActive
                                ? 'border-primary/40 bg-primary/10'
                                : 'border-border bg-muted/30 hover:bg-muted/50'
                            }`}
                            onClick={() => setSelectedXrayLogID(entry.id)}
                          >
                            <p className="text-xs font-medium text-muted-foreground">
                              #{index + 1} · {entry.method}
                            </p>
                            <p className="mt-0.5 line-clamp-2 text-xs font-medium text-foreground">
                              {entry.endpoint}
                            </p>
                            <p className="mt-1 text-xs text-muted-foreground">
                              HTTP {entry.status_code} · {entry.duration_ms} ms ·{' '}
                              {timeAgo(entry.created_at)}
                            </p>
                          </button>
                        );
                      })}
                      {!xrayLogsLoading && xrayLogs.length === 0 && (
                        <p
                          className="rounded-lg border px-3 py-2 text-xs text-muted-foreground"
                          style={{ borderColor: 'var(--surface-border)' }}
                        >
                          No Xray requests were logged for this scan yet.
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="min-h-0 overflow-y-auto p-4 md:p-5">
                    {selectedXrayLog ? (
                      <div className="space-y-3">
                        <Card variant="secondary">
                          <p className="text-xs font-medium text-muted-foreground">Request</p>
                          <p className="text-sm font-semibold text-foreground">
                            {selectedXrayLog.method} {selectedXrayLog.endpoint}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            URL: {selectedXrayLog.request_url || selectedXrayLog.endpoint}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {fullDate(selectedXrayLog.created_at)} - {selectedXrayLog.duration_ms}ms
                            - Status {selectedXrayLog.status_code}
                          </p>
                          {selectedXrayLog.error && (
                            <Alert status="danger">
                              <Alert.Indicator />
                              <Alert.Content>
                                <Alert.Title>Unable to connect to server</Alert.Title>
                                <Alert.Description>{selectedXrayLog.error}</Alert.Description>
                              </Alert.Content>
                            </Alert>
                          )}
                        </Card>

                        <Card variant="secondary">
                          <p className="text-xs font-medium text-muted-foreground">
                            Request headers
                          </p>
                          <pre
                            className="mt-2 overflow-x-auto whitespace-pre-wrap break-all rounded-lg border p-2 text-xs"
                            style={{ borderColor: 'var(--separator-tertiary)' }}
                          >
                            {prettyXrayValue(selectedXrayLog.request_headers ?? {})}
                          </pre>
                        </Card>

                        <Card variant="secondary">
                          <p className="text-xs font-medium text-muted-foreground">Request body</p>
                          <pre
                            className="mt-2 overflow-x-auto whitespace-pre-wrap break-all rounded-lg border p-2 text-xs"
                            style={{ borderColor: 'var(--separator-tertiary)' }}
                          >
                            {prettyXrayValue(selectedXrayLog.request_body ?? '')}
                          </pre>
                        </Card>

                        <Card variant="secondary">
                          <p className="text-xs font-medium text-muted-foreground">
                            Response headers
                          </p>
                          <pre
                            className="mt-2 overflow-x-auto whitespace-pre-wrap break-all rounded-lg border p-2 text-xs"
                            style={{ borderColor: 'var(--separator-tertiary)' }}
                          >
                            {prettyXrayValue(selectedXrayLog.response_headers ?? {})}
                          </pre>
                        </Card>

                        <Card variant="secondary">
                          <p className="text-xs font-medium text-muted-foreground">Response body</p>
                          <pre
                            className="mt-2 overflow-x-auto whitespace-pre-wrap break-all rounded-lg border p-2 text-xs"
                            style={{ borderColor: 'var(--separator-tertiary)' }}
                          >
                            {prettyXrayValue(selectedXrayLog.response_body ?? '')}
                          </pre>
                        </Card>
                      </div>
                    ) : (
                      <p className="text-sm text-muted-foreground">
                        Select a request to inspect full debug details.
                      </p>
                    )}
                  </div>
                </div>
              </DetailSheet.Body>
            </DetailSheet.Dialog>
          </DetailSheet.Container>
        </DetailSheet.Backdrop>
      </DetailSheet>
    </section>
  );
}
