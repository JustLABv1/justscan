'use client';

import type { ScanIntelligencePolicyImpactResponse } from '@/lib/api';
import { Button } from '@/components/ui';
import { StatusAlert } from '@/components/ui/form-alert';
import { pluralize } from '@/lib/labels';
import Link from 'next/link';

interface IntelligencePolicyImpactBannerProps {
  impact: ScanIntelligencePolicyImpactResponse;
  canRescan: boolean;
  rescanPending?: boolean;
  rescanDisabledReason?: string;
  onRescan: () => void;
}

function impactPriority(impact: string) {
  switch (impact) {
    case 'needs_validation':
      return 3;
    case 'new_failure':
    case 'still_failed':
      return 2;
    case 'resolved':
      return 1;
    default:
      return 0;
  }
}

function impactMeta(impact: string) {
  switch (impact) {
    case 'resolved':
      return {
        status: 'default' as const,
        title: 'Policy would pass with current vulnerability data',
        description: 'Re-scan to confirm. Until then the failed result stays in place.',
      };
    case 'new_failure':
      return {
        status: 'danger' as const,
        title: 'Policy would fail with current vulnerability data',
        description: 'Vulnerability data changed after this scan. Re-scan to confirm.',
      };
    case 'still_failed':
      return {
        status: 'danger' as const,
        title: 'Policy still fails with current vulnerability data',
        description: 'Vulnerability data changed after this scan. Re-scan to update the result.',
      };
    default:
      return {
        status: 'warning' as const,
        title: 'Policy result may be out of date',
        description:
          'Vulnerability data changed after this scan. Re-scan to check the policy again.',
      };
  }
}

function formatStatus(status: string) {
  switch (status) {
    case 'needs_validation':
      return 'Unclear';
    case 'pass':
      return 'Pass';
    case 'fail':
      return 'Fail';
    default:
      return status.replaceAll('_', ' ');
  }
}

export function IntelligencePolicyImpactBanner({
  impact,
  canRescan,
  rescanPending = false,
  rescanDisabledReason,
  onRescan,
}: IntelligencePolicyImpactBannerProps) {
  if (!impact.has_impact || impact.policies.length === 0) {
    return null;
  }

  const primaryImpact = impact.policies.reduce<string>((current, policy) => {
    return impactPriority(policy.impact) > impactPriority(current) ? policy.impact : current;
  }, impact.policies[0]?.impact ?? 'needs_validation');
  const meta = impactMeta(primaryImpact);
  const cves = Array.from(
    new Set(impact.policies.flatMap((policy) => policy.changed_cves).filter(Boolean))
  );
  return (
    <StatusAlert
      status={meta.status}
      title={meta.title}
      description={
        <>
          <p>{meta.description}</p>
          <details className="mt-1">
            <summary className="w-fit cursor-pointer font-medium text-foreground">
              {pluralize(impact.policies.length, 'policy', 'policies')},{' '}
              {pluralize(cves.length, 'changed CVE')}
            </summary>
            <ul className="mt-2 space-y-2">
              {impact.policies.map((policy) => (
                <li key={`${policy.org_id}-${policy.policy_id}`}>
                  <span className="font-medium text-foreground">{policy.policy_name}</span>{' '}
                  {formatStatus(policy.historical_status)} → {formatStatus(policy.current_status)}
                  <p className="max-h-32 overflow-auto [overflow-wrap:anywhere]">{policy.reason}</p>
                </li>
              ))}
            </ul>
            {cves.length > 0 ? (
              <p className="mt-2 flex max-h-32 flex-wrap gap-x-3 gap-y-1 overflow-auto">
                {cves.map((cve) => (
                  <Link
                    key={cve}
                    className="font-mono text-xs text-foreground hover:underline"
                    href={`/vulnkb/${encodeURIComponent(cve)}`}
                  >
                    {cve}
                  </Link>
                ))}
              </p>
            ) : null}
          </details>
          {!canRescan && rescanDisabledReason ? (
            <p className="mt-1">{rescanDisabledReason}</p>
          ) : null}
        </>
      }
      action={
        canRescan ? (
          <Button isPending={rescanPending} onPress={onRescan} size="sm" variant="secondary">
            {rescanPending ? 'Queueing…' : 'Re-scan'}
          </Button>
        ) : undefined
      }
    />
  );
}
