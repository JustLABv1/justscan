'use client';

import { useState } from 'react';
import { Clock, GitCommitHorizontal, ScanLine, SearchCheck } from 'lucide-react';
import { Button, Card } from '@/components/ui';
import { FilterChips } from '@/components/ui/filter-chips';
import { StatusTag } from '@/components/ui/status-dot';
import { EmptyState } from '@/components/ui/empty-state';
import { labelFor, pluralize, summarizeError } from '@/lib/labels';
import { fullDate, timeAgo } from '@/lib/time';
import type { GitRepositoryRun } from '@/lib/api';
import { GIT_RUN_STATUS_LABELS, GIT_RUN_TRIGGER_LABELS, gitRunTone } from './repository-name';

export function RepositoryActivity({ runs }: { runs: GitRepositoryRun[] }) {
  const [filter, setFilter] = useState('all');
  const [limit, setLimit] = useState(10);
  const filtered = runs.filter(
    (run) =>
      filter === 'all' ||
      (filter === 'discovery' ? run.trigger === 'dry_run' : run.trigger !== 'dry_run')
  );
  return (
    <Card className="gap-0 overflow-hidden py-0">
      <Card.Header className="border-b border-border p-4">
        <Card.Title>Repository activity</Card.Title>
        <Card.Description>
          Discovery snapshots and scan runs, newest first. Discovery does not create image scans.
        </Card.Description>
      </Card.Header>
      <FilterChips
        className="border-b border-border p-3"
        label="Filter repository activity"
        onSelect={(value) => {
          setFilter(value);
          setLimit(10);
        }}
        items={[
          { id: 'all', label: 'All runs', count: runs.length, active: filter === 'all' },
          {
            id: 'discovery',
            label: 'Discovery',
            count: runs.filter((run) => run.trigger === 'dry_run').length,
            active: filter === 'discovery',
          },
          {
            id: 'scans',
            label: 'Scans',
            count: runs.filter((run) => run.trigger !== 'dry_run').length,
            active: filter === 'scans',
          },
        ]}
      />
      {filtered.length === 0 ? (
        <div className="p-8">
          <EmptyState
            icon={<Clock />}
            title="No runs in this view"
            description="Discoveries and repository scans will appear here as you run them."
          />
        </div>
      ) : (
        <ol className="divide-y divide-border">
          {filtered.slice(0, limit).map((run) => {
            const Icon = run.trigger === 'dry_run' ? SearchCheck : ScanLine;
            return (
              <li key={run.id} className="flex items-start gap-3 p-4">
                <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
                  <Icon size={16} />
                </span>
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-medium">
                      {labelFor(GIT_RUN_TRIGGER_LABELS, run.trigger)}
                    </p>
                    <StatusTag tone={gitRunTone(run.status)}>
                      {labelFor(GIT_RUN_STATUS_LABELS, run.status)}
                    </StatusTag>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    <span className="break-all font-mono">{run.ref}</span>
                    {run.commit_sha ? (
                      <span className="inline-flex items-center gap-1" title={run.commit_sha}>
                        <GitCommitHorizontal size={13} />
                        {run.commit_sha.slice(0, 8)}
                      </span>
                    ) : null}
                    <span>
                      {pluralize(run.image_count, 'image')} ·{' '}
                      {run.trigger === 'dry_run'
                        ? `${run.unresolved_count} markers to review`
                        : pluralize(run.scan_count, 'scan')}
                    </span>
                    <time dateTime={run.created_at} title={fullDate(run.created_at)}>
                      {timeAgo(run.created_at)}
                    </time>
                  </div>
                  {run.error_message ? (
                    <p className="break-words text-xs text-destructive" title={run.error_message}>
                      {summarizeError(run.error_message)}
                    </p>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {filtered.length > limit ? (
        <div className="border-t border-border p-3 text-center">
          <Button size="sm" variant="secondary" onPress={() => setLimit((value) => value + 10)}>
            Show more runs ({filtered.length - limit} remaining)
          </Button>
        </div>
      ) : null}
    </Card>
  );
}
