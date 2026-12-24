import { Copy } from 'lucide-react';
import type { Scan } from '@/lib/api';
import { splitImageRef } from '@/lib/labels';
import { fullDate } from '@/lib/time';
import { Button, Card } from '@/components/ui';
import { useToast } from '@/components/toast';

export function ScanFacts({ scan }: { scan: Scan }) {
  const toast = useToast();
  const { host, name } = splitImageRef(scan.image_name);
  const seconds =
    scan.started_at && scan.completed_at
      ? Math.max(
          0,
          Math.round((Date.parse(scan.completed_at) - Date.parse(scan.started_at)) / 1000)
        )
      : null;
  const groups = [
    {
      title: 'Image',
      items: [
        ['Registry', host],
        ['Repository', name],
        ['Tag', scan.image_tag],
        ['Digest', scan.image_digest],
        ['Architecture', scan.architecture],
        ['Operating system', [scan.os_family, scan.os_name].filter(Boolean).join(' ')],
      ],
    },
    {
      title: 'Execution',
      items: [
        ['Scan ID', scan.id],
        ['Queued', fullDate(scan.created_at)],
        ['Started', fullDate(scan.started_at)],
        ['Finished', fullDate(scan.completed_at)],
        [
          'Duration',
          seconds === null
            ? ''
            : seconds < 60
              ? `${seconds}s`
              : `${Math.floor(seconds / 60)}m ${seconds % 60}s`,
        ],
      ],
    },
  ] as const;
  return (
    <>
      {groups.map((group) => (
        <Card key={group.title} className="min-w-0 gap-3 p-4">
          <h2 className="text-sm font-medium">{group.title}</h2>
          <dl className="divide-y">
            {group.items.map(([label, value]) => (
              <div
                key={label}
                className="grid grid-cols-[7rem_minmax(0,1fr)] items-center gap-2 py-2 text-sm"
              >
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="flex items-center justify-between gap-1">
                  <span className="truncate" title={value || undefined}>
                    {value || '—'}
                  </span>
                  {value &&
                    ['Scan ID', 'Digest', 'Repository', 'Tag', 'Registry'].includes(label) && (
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={`Copy ${label}`}
                        onPress={async () => {
                          try {
                            await navigator.clipboard.writeText(value);
                            toast.success(`${label} copied`);
                          } catch {
                            toast.error('Copy failed');
                          }
                        }}
                      >
                        <Copy className="size-3.5" />
                      </Button>
                    )}
                </dd>
              </div>
            ))}
          </dl>
        </Card>
      ))}
    </>
  );
}
