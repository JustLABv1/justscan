'use client';

import { ScanHologram, type HologramShape } from '@/components/scans/scan-hologram';
import { formatScannerLog } from '@/lib/labels';
import { cn } from '@/lib/utils';
import type { ReactNode } from 'react';

export type LiveStage = {
  key: string;
  title: string;
  state: 'pending' | 'active' | 'complete';
  durationLabel: string;
  output: string[];
};

const SHAPES: Record<string, HologramShape> = {
  queued: 'orbit',
  preparing_image: 'layers',
  warming_cache: 'layers',
  processing_results: 'vortex',
  importing_results: 'vortex',
  finalizing_report: 'report',
};

const RECENT_EVENTS = 3;

const cleanLine = (line: string) => formatScannerLog(line.replace(/^(\$|->)\s?/, ''));

/** The stages as one line. Narrow screens show the line only; the stage name is above it. */
function StageTrack({ stages }: { stages: LiveStage[] }) {
  return (
    <ol className="flex">
      {stages.map((stage, index) => (
        <li
          key={stage.key}
          aria-current={stage.state === 'active' ? 'step' : undefined}
          className={cn('min-w-0', index < stages.length - 1 ? 'flex-1' : 'lg:w-36')}
        >
          <span aria-hidden className="flex h-3 items-center">
            <span
              className={cn(
                'size-1.5 shrink-0 rounded-full',
                stage.state === 'pending' ? 'bg-foreground/20' : 'bg-chart-1',
                stage.state === 'active' && 'ring-4 ring-chart-1/20'
              )}
            />
            {index < stages.length - 1 ? (
              <span
                className={cn(
                  'mx-2 h-px flex-1',
                  stage.state === 'pending' && 'bg-foreground/10',
                  stage.state === 'complete' && 'bg-chart-1/60',
                  stage.state === 'active' &&
                    'bg-linear-to-r from-chart-1/15 via-chart-1 to-chart-1/15 bg-[length:200%_100%] motion-safe:animate-stage-sweep'
                )}
              />
            ) : null}
          </span>
          <span className="sr-only lg:not-sr-only lg:mt-3 lg:block lg:pr-4">
            <span
              className={cn(
                'block text-sm',
                stage.state === 'active' ? 'font-medium text-foreground' : 'text-muted-foreground'
              )}
            >
              {stage.title}
            </span>
            <span className="mt-0.5 block text-xs text-muted-foreground tabular-nums">
              {stage.state === 'pending' ? (
                <span className="sr-only">Waiting</span>
              ) : (
                stage.durationLabel
              )}
            </span>
          </span>
        </li>
      ))}
    </ol>
  );
}

/** A pending or running scan: what it is doing now, how far it is, what it reported. */
export function ScanLiveView({
  stages,
  activeKey,
  title,
  eyebrow,
  description,
  providerName,
  elapsedLabel,
  note,
}: {
  stages: LiveStage[];
  activeKey: string;
  title: string;
  /** Position in the pipeline, such as "Stage 2 of 5". */
  eyebrow: string;
  description: string;
  providerName: string;
  elapsedLabel: string;
  note?: ReactNode;
}) {
  const events = stages.flatMap((stage) =>
    stage.output.map((line, index) => ({ id: `${stage.key}-${index}`, text: cleanLine(line) }))
  );
  const recent = events.slice(-RECENT_EVENTS);
  const reported = stages.filter((stage) => stage.output.length > 0);

  return (
    <div className="relative isolate flex flex-col gap-10 lg:min-h-[clamp(34rem,calc(100dvh-13rem),50rem)]">
      {/* No frame: the picture fades into the page and reaches up behind the page header. */}
      <div
        aria-hidden
        className="pointer-events-none -z-10 -mx-4 h-80 [mask-image:radial-gradient(closest-side,black_72%,transparent)] sm:h-96 lg:absolute lg:-top-28 lg:-right-6 lg:bottom-16 lg:mx-0 lg:h-auto lg:w-2/3"
      >
        <ScanHologram shape={SHAPES[activeKey] ?? 'scan'} />
      </div>

      <div className="flex flex-1 flex-col gap-10 lg:w-2/5 lg:justify-center">
        <div>
          <p className="text-sm text-muted-foreground tabular-nums">
            {eyebrow} · {providerName} · {elapsedLabel}
          </p>
          <h2
            key={title}
            role="status"
            className="mt-3 text-4xl font-semibold tracking-tight text-balance motion-safe:animate-in motion-safe:duration-700 motion-safe:fade-in motion-safe:slide-in-from-bottom-2 lg:text-5xl"
          >
            {title}
          </h2>
          <p className="mt-4 max-w-md text-base text-muted-foreground">{description}</p>
          {note ? <div className="mt-3 max-w-md">{note}</div> : null}
        </div>

        {recent.length > 0 ? (
          <ol aria-label="Latest scanner events" className="max-w-md space-y-2 text-sm">
            {recent.map((event, index) => (
              <li
                key={event.id}
                className={cn(
                  'line-clamp-2 [overflow-wrap:anywhere] transition-colors duration-500 motion-safe:animate-in motion-safe:duration-500 motion-safe:fade-in motion-safe:slide-in-from-bottom-1',
                  index === recent.length - 1 ? 'text-foreground' : 'text-muted-foreground'
                )}
              >
                {event.text}
              </li>
            ))}
          </ol>
        ) : null}
      </div>

      <StageTrack stages={stages} />

      {events.length > 0 ? (
        <details className="text-sm">
          <summary className="w-fit cursor-pointer rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
            All scanner output <span className="tabular-nums">({events.length})</span>
          </summary>
          <div className="mt-4 max-h-96 space-y-4 overflow-y-auto">
            {reported.map((stage) => (
              <section key={stage.key}>
                <h3 className="text-xs font-medium text-muted-foreground">{stage.title}</h3>
                <ol className="mt-1.5 space-y-1 font-mono text-xs leading-5">
                  {stage.output.map((line, index) => (
                    <li key={index} className="whitespace-pre-wrap [overflow-wrap:anywhere]">
                      {cleanLine(line)}
                    </li>
                  ))}
                </ol>
              </section>
            ))}
          </div>
        </details>
      ) : null}
    </div>
  );
}
