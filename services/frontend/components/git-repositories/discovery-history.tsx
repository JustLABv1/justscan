'use client';

import Link from 'next/link';
import { ArrowUpRight, FileCode2 } from 'lucide-react';
import { Accordion, Card } from '@/components/ui';
import { EmptyState } from '@/components/ui/empty-state';
import { ImageReference } from './image-reference';
import { fullDate, timeAgo } from '@/lib/time';
import type { GitRepositoryDiscoveryChanges, GitRepositoryLatestImageScan } from '@/lib/api';

export function DiscoveryHistory({
  changes,
  scans,
  query,
}: {
  changes: GitRepositoryDiscoveryChanges;
  scans: Map<string, GitRepositoryLatestImageScan>;
  query: string;
}) {
  const items = changes.not_found.filter((image) =>
    image.full_ref.toLowerCase().includes(query.trim().toLowerCase())
  );
  return (
    <Card className="gap-0 overflow-hidden rounded-none border-0 py-0 shadow-none ring-0">
      <Card.Header className="border-b border-border p-4">
        <Card.Title>No longer found</Card.Title>
        <Card.Description>
          References found in earlier successful discoveries of this Git ref, but absent from the
          current snapshot. Changes to discovery settings can also change this list. Previous scan
          results are retained.
        </Card.Description>
      </Card.Header>
      {items.length === 0 ? (
        <div className="p-6">
          <EmptyState
            icon={<FileCode2 />}
            title="No missing references"
            description={
              query
                ? 'No historical references match your search.'
                : 'All previously discovered references are still present.'
            }
          />
        </div>
      ) : (
        <Accordion allowsMultipleExpanded className="divide-y divide-border">
          {items.map((image) => {
            const scan = scans.get(image.full_ref);
            return (
              <Accordion.Item key={image.full_ref} id={image.full_ref}>
                <div className="grid items-center gap-3 p-4 md:grid-cols-[minmax(0,1fr)_auto_auto]">
                  <ImageReference fullRef={image.full_ref} />
                  <span
                    className="text-xs text-muted-foreground"
                    title={fullDate(image.last_seen_at)}
                  >
                    Last found {timeAgo(image.last_seen_at)}
                  </span>
                  <Accordion.Heading>
                    <Accordion.Trigger className="gap-2 text-sm">
                      Previous locations <Accordion.Indicator />
                    </Accordion.Trigger>
                  </Accordion.Heading>
                </div>
                <Accordion.Panel>
                  <Accordion.Body className="space-y-3 bg-muted/20 p-4">
                    <ul className="space-y-2">
                      {(image.locations.items ?? []).map((location, index) => (
                        <li
                          key={`${location.file}:${location.path}:${index}`}
                          className="flex min-w-0 items-start gap-2 text-xs text-muted-foreground"
                        >
                          <FileCode2 className="size-4 shrink-0" />
                          <span className="break-all font-mono">
                            {location.target ?? location.file} · {location.path}
                          </span>
                        </li>
                      ))}
                    </ul>
                    {scan ? (
                      <Link
                        className="inline-flex items-center gap-1 text-sm font-medium underline underline-offset-4"
                        href={`/scans/details/${scan.scan_id}`}
                      >
                        Open retained scan <ArrowUpRight size={14} />
                      </Link>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        No previous scan for this reference.
                      </p>
                    )}
                  </Accordion.Body>
                </Accordion.Panel>
              </Accordion.Item>
            );
          })}
        </Accordion>
      )}
    </Card>
  );
}
