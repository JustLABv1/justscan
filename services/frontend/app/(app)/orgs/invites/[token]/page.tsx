'use client';

import { FormAlert } from '@/components/ui/form-alert';
import { PageContainer, PageHeader } from '@/components/ui/page-header';
import { fullDate } from '@/lib/time';
import { labelFor, ROLE_LABELS } from '@/lib/labels';
import { acceptOrgInviteByToken, listMyOrgInvites, type OrgInvite } from '@/lib/api';
import { Button, Card, buttonVariants } from '@/components/ui';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

export default function AcceptOrgInvitePage() {
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [accepted, setAccepted] = useState<{
    orgId: string;
    orgName?: string;
    role: string;
  } | null>(null);
  // Only invites sent to this account's address are listed, so the details are optional.
  const [invite, setInvite] = useState<OrgInvite | null>(null);

  useEffect(() => {
    let active = true;
    listMyOrgInvites()
      .then((invites) => {
        if (active) setInvite(invites.find((item) => item.token === token) ?? null);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [token]);

  async function handleAccept() {
    setLoading(true);
    setError('');
    try {
      const result = await acceptOrgInviteByToken(token);
      setAccepted({ orgId: result.org_id, orgName: result.org_name, role: result.role });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to accept organization invite');
    } finally {
      setLoading(false);
    }
  }

  return (
    <PageContainer size="narrow">
      <PageHeader
        title={invite?.org_name ? `Join ${invite.org_name}` : 'Organization invite'}
        description="Members share scans, policies and registries."
        breadcrumbs={[{ label: 'Organizations', href: '/orgs' }, { label: 'Invite' }]}
      />

      {error ? <FormAlert title="The invite could not be accepted" description={error} /> : null}

      <Card>
        <Card.Content className="space-y-4">
          {accepted ? (
            <>
              <p className="text-sm text-muted-foreground">
                You joined {accepted.orgName || 'the organization'} as{' '}
                {labelFor(ROLE_LABELS, accepted.role).toLowerCase()}.
              </p>
              <div className="flex gap-3">
                <Button onPress={() => router.push(`/orgs/${accepted.orgId}`)}>
                  Open organization
                </Button>
                <Link href="/orgs" className={buttonVariants({ variant: 'secondary' })}>
                  Back to organizations
                </Link>
              </div>
            </>
          ) : (
            <>
              <p className="text-sm text-muted-foreground">
                {invite
                  ? `${invite.invited_by_username || 'A member'} invited you to join as ${labelFor(ROLE_LABELS, invite.role).toLowerCase()}. The invite expires ${fullDate(invite.expires_at)}.`
                  : 'You will join with the account you are signed in to.'}
              </p>
              <div className="flex gap-3">
                <Button
                  isPending={loading}
                  onPress={() => {
                    void handleAccept();
                  }}
                >
                  Accept invite
                </Button>
                <Link href="/orgs" className={buttonVariants({ variant: 'secondary' })}>
                  Cancel
                </Link>
              </div>
            </>
          )}
        </Card.Content>
      </Card>
    </PageContainer>
  );
}
