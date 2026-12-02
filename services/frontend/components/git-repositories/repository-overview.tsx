'use client';

import { GitBranch, GitCommitHorizontal, ScanLine, SearchCheck } from 'lucide-react';
import { Button, Card } from '@/components/ui';
import { Progress } from '@/components/ui/progress';
import { StatusLabel } from '@/components/ui/status-dot';
import { SurfaceIcon } from '@/components/ui/surface-icon';
import { fullDate, timeAgo } from '@/lib/time';
import type { GitRepository, GitRepositoryRun, GitRepositoryDiscoveryChanges } from '@/lib/api';
import { repositoryDisplayName } from './repository-name';

export function RepositoryOverview({
  repository,
  discovery,
  latestScan,
  total,
  scanned,
  targets,
  pending,
  failing,
  blocked,
  changes,
  onReview,
  onFilter,
  onMissing,
}: {
  repository: GitRepository;
  discovery?: GitRepositoryRun;
  latestScan?: GitRepositoryRun;
  total: number;
  scanned: number;
  targets: number;
  pending: number;
  failing: number;
  blocked: number;
  changes: GitRepositoryDiscoveryChanges | null;
  onReview: () => void;
  onFilter: (filter: 'failing' | 'blocked') => void;
  onMissing: () => void;
}) {
  return (
    <Card className="gap-0 overflow-hidden py-0">
      <div className="flex items-start gap-3 p-5">
        <SurfaceIcon icon={<GitBranch size={20} />} size="md" tone="accent" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2
              className="truncate text-xl font-semibold tracking-tight"
              title={repositoryDisplayName(repository)}
            >
              {repositoryDisplayName(repository)}
            </h2>
            <span
              className="inline-flex max-w-full items-center gap-1.5 rounded-md bg-muted px-2 py-1 font-mono text-xs"
              title={repository.ref}
            >
              <GitBranch size={13} className="shrink-0" />
              <span className="truncate">{repository.ref}</span>
            </span>
          </div>
          <p className="mt-1 truncate text-sm text-muted-foreground" title={repository.clone_url}>
            {repository.clone_url}
          </p>
          <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted-foreground">
            <span
              className="inline-flex items-center gap-1.5"
              title={discovery?.completed_at ? fullDate(discovery.completed_at) : undefined}
            >
              <SearchCheck size={14} />
              Discovery: {discovery?.completed_at ? timeAgo(discovery.completed_at) : 'not run yet'}
            </span>
            <span
              className="inline-flex items-center gap-1.5"
              title={latestScan ? fullDate(latestScan.created_at) : undefined}
            >
              <ScanLine size={14} />
              Last scan run: {latestScan ? timeAgo(latestScan.created_at) : 'never'}
            </span>
            {discovery?.commit_sha ? (
              <span className="inline-flex items-center gap-1.5" title={discovery.commit_sha}>
                <GitCommitHorizontal size={14} />
                <code>{discovery.commit_sha.slice(0, 8)}</code>
              </span>
            ) : null}
            <span>{targets} deployment targets</span>
          </div>
        </div>
      </div>
      <div className="grid divide-y divide-border border-t border-border lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] lg:divide-x lg:divide-y-0">
        <div className="space-y-3 p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="text-sm font-medium">
              Scan coverage{' '}
              <span className="ml-2 tabular-nums text-muted-foreground">
                {scanned} of {total} images
              </span>
            </p>
            <span className="text-xs tabular-nums text-muted-foreground">
              {total ? Math.round((scanned / total) * 100) : 0}% completed
            </span>
          </div>
          <Progress
            value={total ? (scanned / total) * 100 : 0}
            aria-label="Images with a completed scan"
          />
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
            <span>{total - scanned} without a completed scan</span>
            {failing > 0 ? (
              <Button
                variant="link"
                size="sm"
                className="h-auto p-0 text-destructive"
                onPress={() => onFilter('failing')}
              >
                {failing} failing
              </Button>
            ) : null}
            {blocked > 0 ? (
              <Button
                variant="link"
                size="sm"
                className="h-auto p-0 text-destructive"
                onPress={() => onFilter('blocked')}
              >
                {blocked} policy blocked
              </Button>
            ) : null}
            {total > 0 && scanned === total && failing === 0 && blocked === 0 ? (
              <StatusLabel tone="success" label="All scans completed" />
            ) : null}
          </div>
        </div>
        <div className="flex flex-col items-start justify-center gap-2 p-5">
          {pending > 0 ? (
            <>
              <p className="text-sm font-medium">{pending} discovery markers need review</p>
              <p className="text-xs leading-5 text-muted-foreground">
                These paths may contain more images. You can scan the references already discovered.
              </p>
              <Button variant="secondary" size="sm" onPress={onReview}>
                Review {pending} markers
              </Button>
            </>
          ) : (
            <>
              <p className="text-sm font-medium">
                {discovery ? 'Discovery review is up to date' : 'Start with discovery'}
              </p>
              <p className="text-xs leading-5 text-muted-foreground">
                {discovery
                  ? 'No unresolved deployment markers in this snapshot.'
                  : 'Discover image references before choosing what to scan.'}
              </p>
            </>
          )}
        </div>
      </div>
      {changes?.previous_run ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border bg-muted/20 px-5 py-3 text-xs text-muted-foreground">
          <span
            title={fullDate(changes.previous_run.completed_at ?? changes.previous_run.created_at)}
          >
            Since previous discovery ·{' '}
            {timeAgo(changes.previous_run.completed_at ?? changes.previous_run.created_at)}
          </span>
          <span className={changes.added.length ? 'font-medium text-success' : ''}>
            +{changes.added.length} added
          </span>
          <button
            type="button"
            className="rounded-sm underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={onMissing}
          >
            {changes.removed.length} no longer found
          </button>
          <span>Compared by full reference on {discovery?.ref}</span>
        </div>
      ) : null}
    </Card>
  );
}
