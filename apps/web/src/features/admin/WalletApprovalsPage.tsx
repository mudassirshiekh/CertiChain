import { shortAddress } from '@certichain/shared';
import { ExternalLink, KeyRound, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { CopyButton } from '@/components/controls';
import { EmptyState, ErrorState, PageHeader, Panel, TableSkeleton } from '@/components/page';
import { WalletPermissionBadge } from '@/components/status';
import { Button } from '@/components/ui/button';
import {
  adminActions,
  useAdminWalletPermissions,
  useRefreshAdminPermissions,
} from '@/features/wallet/permissionsApi';
import type { RegistryAction } from '@/features/wallet/permissionsApi';
import { useMetaMask } from '@/features/wallet/useMetaMask';
import { errorMessage, isApiError } from '@/lib/api';
import { explorerTxUrl } from '@certichain/shared';
import { formatDate } from '@/lib/format';
import type { AdminWalletPermission, PreparedTransaction } from '@/lib/types';
import { chainName, toWalletError, WalletError } from '@/lib/wallet';

const POLL_MS = 2000;
const MAX_POLLS = 45;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The API checks the receipt and event; while the transaction is still confirming it answers TX_PENDING. */
async function confirmWhenMined(action: RegistryAction, txHash: string) {
  for (let i = 0; ; i++) {
    try {
      return await action.confirm(txHash);
    } catch (err) {
      const pending = isApiError(err) && err.code === 'TX_PENDING';
      if (!pending || i >= MAX_POLLS) throw err;
      await sleep(POLL_MS);
    }
  }
}

interface Review {
  title: string;
  confirmLabel: string;
  tx: PreparedTransaction;
  action: RegistryAction;
  rotate?: { rowId: string; options: AdminWalletPermission['rotationCandidates'] };
}

type Phase = 'idle' | 'preparing' | 'review' | 'signing' | 'verifying';

/**
 * Prepare (API builds the unsigned call) → review the exact change → sign it in MetaMask →
 * the API verifies receipt and event, and only then updates its records.
 */
function useRegistryActions() {
  const mm = useMetaMask();
  const refresh = useRefreshAdminPermissions();
  const [phase, setPhase] = useState<Phase>('idle');
  const [review, setReview] = useState<Review | null>(null);

  async function start(
    title: string,
    confirmLabel: string,
    action: RegistryAction,
    rotate?: Review['rotate'],
  ) {
    setPhase('preparing');
    try {
      const tx = await action.prepare();
      setReview({ title, confirmLabel, tx, action, rotate });
      setPhase('review');
    } catch (err) {
      setPhase('idle');
      toast.error(errorMessage(err));
    }
  }

  async function sign(action: RegistryAction, tx: PreparedTransaction) {
    setPhase('signing');
    try {
      const { address, chainId } = await mm.connect();
      if (chainId !== tx.chainId) await mm.switchNetwork(tx.chainId);
      const hash = await mm.sendTx(address, tx);
      setPhase('verifying');
      await confirmWhenMined(action, hash);
      toast.success('Confirmed on-chain and updated');
      await refresh();
      setReview(null);
    } catch (err) {
      if (err instanceof WalletError) {
        toast.error(err.message, err.details ? { description: err.details } : undefined);
      } else {
        toast.error(errorMessage(toWalletErrorOrApi(err)));
      }
    } finally {
      setPhase('idle');
    }
  }

  return { mm, phase, review, setReview, start, sign };
}

const toWalletErrorOrApi = (err: unknown) => (isApiError(err) ? err : toWalletError(err));

function describePhase(phase: Phase) {
  if (phase === 'signing') return 'Waiting for MetaMask…';
  if (phase === 'verifying') return 'Verifying on the blockchain…';
  return null;
}

function Row({
  item,
  busy,
  onApprove,
  onRemove,
  onRotate,
  chainId,
}: {
  item: AdminWalletPermission;
  busy: boolean;
  onApprove: () => void;
  onRemove: () => void;
  onRotate: () => void;
  chainId: number | null;
}) {
  const explorer = item.txHash ? explorerTxUrl(chainId, item.txHash) : null;
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
      <div className="grid min-w-0 gap-0.5">
        <span className="flex flex-wrap items-center gap-2">
          <KeyRound className="size-4 text-muted-foreground" aria-hidden />
          <span className="text-sm font-medium">
            {item.institution?.name ?? 'Unknown institution'}
          </span>
          <WalletPermissionBadge status={item.status} />
        </span>
        <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          <span className="font-mono" title={item.address}>
            {shortAddress(item.address)}
          </span>
          <CopyButton value={item.address} label="Copy wallet address" />·{' '}
          {item.user?.name ?? 'Former member'} · {item.permissions.join(' + ').toLowerCase()} ·{' '}
          {formatDate(item.createdAt)}
          {explorer && (
            <a
              href={explorer}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-primary hover:underline"
            >
              Transaction <ExternalLink className="size-3" aria-hidden />
            </a>
          )}
        </span>
      </div>
      <div className="flex gap-2">
        {item.status === 'PENDING_GRANT' && (
          <Button size="sm" disabled={busy} onClick={onApprove}>
            Authorise on-chain
          </Button>
        )}
        {item.status === 'PENDING_REVOKE' && (
          <Button size="sm" variant="destructive" disabled={busy} onClick={onRemove}>
            Remove on-chain
          </Button>
        )}
        {item.status === 'ACTIVE' && (
          <>
            <Button
              size="sm"
              variant="outline"
              disabled={busy || item.rotationCandidates.length === 0}
              title={item.rotationCandidates.length === 0 ? 'No other eligible wallet' : undefined}
              onClick={onRotate}
            >
              Rotate
            </Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={onRemove}>
              Remove
            </Button>
          </>
        )}
      </div>
    </li>
  );
}

/** Platform admin: authorise, remove, rotate institution wallets and sync suspensions on-chain. */
export function WalletApprovalsPage() {
  const list = useAdminWalletPermissions();
  const { mm, phase, review, setReview, start, sign } = useRegistryActions();
  const [rotateTo, setRotateTo] = useState('');
  const data = list.data;
  const busy = phase !== 'idle';
  const chainId = data?.chain?.chainId ?? null;

  return (
    <>
      <PageHeader
        title="Institution wallets"
        description="Authorise team wallets on-chain, remove them, or move them to another wallet. Each change is signed in MetaMask with the platform manager wallet and verified by the server before it takes effect."
      />
      <div className="grid gap-6">
        {data && !data.chain && (
          <p role="alert" className="flex items-center gap-2 text-sm text-destructive">
            <ShieldAlert className="size-4" aria-hidden />
            The blockchain connection is not configured on this server.
          </p>
        )}
        {data?.chain && (
          <p className="text-xs text-muted-foreground">
            Network: {chainName(data.chain.chainId)} · Registry{' '}
            <span className="font-mono">{shortAddress(data.chain.registryAddress)}</span>
            {mm.address && (
              <>
                {' '}
                · Your wallet <span className="font-mono">{shortAddress(mm.address)}</span>
              </>
            )}
          </p>
        )}
        <Panel title="Pending and active wallets" bodyClassName="p-0">
          {list.isLoading ? (
            <TableSkeleton rows={3} columns={3} />
          ) : list.isError || !data ? (
            <ErrorState error={list.error} onRetry={() => void list.refetch()} />
          ) : data.items.length === 0 ? (
            <EmptyState
              icon={KeyRound}
              title="No wallet requests"
              description="Requests from institution admins appear here."
            />
          ) : (
            <ul className="divide-y">
              {data.items.map((item) => (
                <Row
                  key={item.id}
                  item={item}
                  busy={busy}
                  chainId={item.chainId ?? chainId}
                  onApprove={() =>
                    void start(
                      'Authorise this wallet?',
                      'Sign in MetaMask',
                      adminActions.grantOrRevoke(item.id),
                    )
                  }
                  onRemove={() => {
                    // An ACTIVE row is first queued for removal; then the on-chain call is prepared
                    void (async () => {
                      try {
                        if (item.status === 'ACTIVE') await adminActions.queueRemoval(item.id);
                      } catch (err) {
                        toast.error(errorMessage(err));
                        return;
                      }
                      await start(
                        'Remove this wallet on-chain?',
                        'Sign in MetaMask',
                        adminActions.grantOrRevoke(item.id),
                      );
                    })();
                  }}
                  onRotate={() => {
                    setRotateTo(item.rotationCandidates[0]?.id ?? '');
                    setReview({
                      title: 'Move permissions to another wallet',
                      confirmLabel: 'Prepare',
                      tx: { chainId: chainId ?? 0, to: '', data: '', summary: '' },
                      action: adminActions.rotate(item.id, ''),
                      rotate: { rowId: item.id, options: item.rotationCandidates },
                    });
                  }}
                />
              ))}
            </ul>
          )}
        </Panel>

        {data && data.suspensionTasks.length > 0 && (
          <Panel
            title="Suspensions to sync on-chain"
            description="These institutions’ status changed. Until the registry matches, their wallets can still act."
            bodyClassName="p-0"
          >
            <ul className="divide-y">
              {data.suspensionTasks.map((task) => (
                <li
                  key={task.institutionId}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5"
                >
                  <span className="text-sm">
                    <span className="font-medium">{task.institutionName}</span>{' '}
                    <span className="text-muted-foreground">
                      ({task.institutionStatus.toLowerCase()})
                    </span>
                  </span>
                  <Button
                    size="sm"
                    variant={task.action === 'SUSPEND' ? 'destructive' : 'outline'}
                    disabled={busy}
                    onClick={() =>
                      void start(
                        task.action === 'SUSPEND' ? 'Suspend on-chain?' : 'Reinstate on-chain?',
                        'Sign in MetaMask',
                        adminActions.suspension(task.institutionId),
                      )
                    }
                  >
                    {task.action === 'SUSPEND' ? 'Suspend on-chain' : 'Reinstate on-chain'}
                  </Button>
                </li>
              ))}
            </ul>
          </Panel>
        )}
      </div>

      <ConfirmDialog
        open={review !== null}
        onOpenChange={(open) => !open && phase === 'idle' && setReview(null)}
        title={review?.title ?? ''}
        description={
          describePhase(phase) ??
          (review?.rotate
            ? 'Choose the wallet that takes over. The old wallet loses access in the same transaction.'
            : (review?.tx.summary ?? ''))
        }
        confirmLabel={review?.confirmLabel ?? 'Confirm'}
        pending={phase === 'signing' || phase === 'verifying' || phase === 'preparing'}
        onConfirm={() => {
          if (!review) return;
          if (review.rotate) {
            if (!rotateTo) return;
            // Step 2: the API builds the exact rotate call, shown for review before MetaMask opens
            void start(
              review.title,
              'Sign in MetaMask',
              adminActions.rotate(review.rotate.rowId, rotateTo),
            );
            return;
          }
          void sign(review.action, review.tx);
        }}
      >
        {review?.rotate && (
          <label className="grid gap-1.5 text-sm">
            <span className="font-medium">Replacement wallet</span>
            <select
              className="h-9 rounded-lg border bg-background px-2 text-sm"
              value={rotateTo}
              onChange={(e) => setRotateTo(e.target.value)}
            >
              {review.rotate.options.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.userName} · {shortAddress(o.address)}
                </option>
              ))}
            </select>
          </label>
        )}
      </ConfirmDialog>
    </>
  );
}
