import { useState } from 'react';
import { toast } from 'sonner';
import { CopyButton } from '@/components/controls';
import { Pill } from '@/components/status';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { errorMessage } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import type { Recipient } from '@/lib/types';
import { useClaimInvitations, useCreateClaimInvitation, useInvalidateClaimInvitation } from './api';

const TONE = { ACTIVE: 'teal', USED: 'navy', EXPIRED: 'neutral', INVALIDATED: 'neutral' } as const;

/**
 * Institution admins hand a recipient a one-time claim link. The link is shown once, here: only a hash
 * is kept, so it cannot be looked up again, only replaced or cancelled.
 */
export function ClaimInvitationDialog({
  recipient,
  onClose,
}: {
  recipient: Recipient | null;
  onClose: () => void;
}) {
  const id = recipient?.id ?? '';
  const list = useClaimInvitations(id, !!recipient);
  const create = useCreateClaimInvitation(id);
  const invalidate = useInvalidateClaimInvitation(id);
  const [issued, setIssued] = useState<{ url: string; expiresAt: string } | null>(null);
  const close = () => {
    setIssued(null);
    onClose();
  };
  return (
    <Dialog open={!!recipient} onOpenChange={(o) => !o && close()}>
      <DialogContent className="max-h-[90dvh] max-w-[calc(100%-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Claim link for {recipient?.fullName}</DialogTitle>
          <DialogDescription className="break-words">
            Send this one-time link to the recipient. They sign in with a student account that uses{' '}
            <strong className="break-all">{recipient?.email}</strong> and the certificates are bound
            to that account. The certificate ID or the email alone never grants ownership.
          </DialogDescription>
        </DialogHeader>
        {list.data?.claimed ? (
          <p role="status" className="text-sm">
            Already claimed
            {list.data.claimedAt ? ` on ${formatDateTime(list.data.claimedAt)}` : ''}. No new link
            can be created.
          </p>
        ) : (
          <div className="grid gap-3">
            {issued && (
              <div className="grid gap-1 rounded-lg border bg-muted/40 p-3 text-sm">
                <p className="font-medium">Copy the link now: it will not be shown again.</p>
                <div className="flex min-w-0 items-start gap-1">
                  <code
                    className="min-w-0 flex-1 rounded border bg-background p-2 font-mono text-xs break-all"
                    data-testid="claim-url"
                  >
                    {issued.url}
                  </code>
                  <CopyButton value={issued.url} label="Copy claim link" className="shrink-0" />
                </div>
                <p className="text-xs text-muted-foreground">
                  Works once and expires {formatDateTime(issued.expiresAt)}.
                </p>
              </div>
            )}
            {create.isError && (
              <p role="alert" className="text-sm text-destructive">
                {errorMessage(create.error)}
              </p>
            )}
            <div>
              <Button
                size="sm"
                disabled={create.isPending}
                onClick={() =>
                  create.mutate(undefined, {
                    onSuccess: (r) => setIssued({ url: r.url, expiresAt: r.expiresAt }),
                  })
                }
              >
                {issued ? 'Generate a new link (cancels the old one)' : 'Generate claim link'}
              </Button>
            </div>
          </div>
        )}
        {list.data && list.data.invitations.length > 0 && (
          <ul aria-label="Claim invitations" className="grid gap-2 text-sm">
            {list.data.invitations.map((i) => (
              <li
                key={i.id}
                className="flex items-center justify-between gap-2 rounded-md border p-2"
              >
                <span className="text-xs text-muted-foreground">
                  Created {formatDateTime(i.createdAt)} · expires {formatDateTime(i.expiresAt)}
                </span>
                <span className="flex items-center gap-2">
                  <Pill tone={TONE[i.state]}>{i.state.toLowerCase()}</Pill>
                  {i.state === 'ACTIVE' && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={invalidate.isPending}
                      onClick={() =>
                        invalidate.mutate(i.id, {
                          onSuccess: () => {
                            setIssued(null);
                            toast.success('Claim link cancelled');
                          },
                          onError: (e) => toast.error(errorMessage(e)),
                        })
                      }
                    >
                      Cancel link
                    </Button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
