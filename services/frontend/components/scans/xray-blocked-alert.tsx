import { StatusAlert } from '@/components/ui/form-alert';
import {
  formatIgnoreRuleStatusLabel,
  getBlockedPolicyDetails,
  type BlockedPolicyDetailsView,
} from '@/lib/blocked-policy';
import type { Scan } from '@/lib/api';
import { pluralize } from '@/lib/labels';
import type { ReactNode } from 'react';

import { findings } from './scan-findings';

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-x-4 sm:grid-cols-[9rem_1fr]">
      <dt>{label}</dt>
      <dd className="min-w-0 text-foreground [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

function hasEvidence(details: BlockedPolicyDetailsView) {
  return Boolean(
    details.blockingPolicies.length ||
    details.matchedPolicies.length ||
    details.matchedWatches.length ||
    details.matchedIssues.length ||
    details.artifact ||
    details.manifest
  );
}

/** Why Xray refused the image, and how much of the result is known. */
export function XrayBlockedAlert({ scan }: { scan: Scan }) {
  const details = getBlockedPolicyDetails(
    scan.external_status,
    scan.blocked_policy_details,
    scan.error_message
  );
  const total = findings(scan);
  // Policies that only warn are listed apart from the ones that caused the block.
  const otherPolicies = (details?.matchedPolicies ?? []).filter(
    (name) => !details?.blockingPolicies.includes(name)
  );

  return (
    <StatusAlert
      status="warning"
      title="Xray blocked the download of this image"
      description={
        <>
          <p>
            A download blocking policy in Artifactory rejected it.{' '}
            {total > 0
              ? `Xray still reported ${pluralize(total, 'finding')}; the full list may be longer.`
              : 'No findings were reported, so the vulnerabilities of this image are unknown.'}
          </p>
          {details && hasEvidence(details) ? (
            <dl className="mt-3 space-y-1.5">
              {details.blockingPolicies.length > 0 ? (
                <Row label="Blocking policies">{details.blockingPolicies.join(', ')}</Row>
              ) : null}
              {otherPolicies.length > 0 ? (
                <Row label="Other policies">{otherPolicies.join(', ')}</Row>
              ) : null}
              {details.matchedWatches.length > 0 ? (
                <Row label="Watches">
                  {details.matchedWatches
                    .map((watch) =>
                      watch.ignoreRuleStatus === 'no_ignore'
                        ? watch.name
                        : `${watch.name} (${formatIgnoreRuleStatusLabel(watch.ignoreRuleStatus).toLowerCase()})`
                    )
                    .join(', ')}
                </Row>
              ) : null}
              {details.matchedIssues.length > 0 ? (
                <Row label="Issues">
                  {details.matchedIssues.join(', ')}
                  {details.totalViolations && details.totalViolations > details.matchedIssues.length
                    ? ` (${pluralize(details.totalViolations, 'violation')} in total)`
                    : ''}
                </Row>
              ) : null}
              {details.artifact ? <Row label="Artifact">{details.artifact}</Row> : null}
              {!details.artifact && details.manifest ? (
                <Row label="Manifest">{details.manifest}</Row>
              ) : null}
            </dl>
          ) : null}
        </>
      }
    />
  );
}
