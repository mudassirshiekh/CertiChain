import { shortAddress } from '@certichain/shared';
import { KeyRound, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { CopyButton } from '@/components/controls';
import { FormError } from '@/components/form';
import { ErrorState, Panel } from '@/components/page';
import { WalletPermissionBadge } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { errorMessage } from '@/lib/api';
import { formatDate } from '@/lib/format';
import type { WalletPermission } from '@/lib/types';
import {
  useInstitutionWalletState,
  useRequestWalletPermission,
  useSetSigningMode,
  useWithdrawWalletPermission,
} from './permissionsApi';

const permissionText = (p: WalletPermission['permissions']) =>
  p.map((x) => (x === 'ISSUE' ? 'Issue' : 'Revoke')).join(' + ');

function PermissionRow({
  permission,
  onWithdraw,
  disabled,
}: {
  permission: WalletPermission;
  onWithdraw: () => void;
  disabled: boolean;
}) {
  const live = permission.status === 'PENDING_GRANT' || permission.status === 'ACTIVE';
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
      <div className="grid min-w-0 gap-0.5">
        <span className="flex flex-wrap items-center gap-2">
          <KeyRound className="size-4 text-muted-foreground" aria-hidden />
          <span className="font-mono text-sm" title={permission.address}>
            {shortAddress(permission.address)}
          </span>
          <CopyButton value={permission.address} label="Copy wallet address" />
          <WalletPermissionBadge status={permission.status} />
        </span>
        <span className="text-xs text-muted-foreground">
          {permission.user?.name ?? 'Former member'} · {permissionText(permission.permissions)} ·
          requested {formatDate(permission.createdAt)}
        </span>
      </div>
      {live && (
        <Button variant="outline" size="sm" disabled={disabled} onClick={onWithdraw}>
          {permission.status === 'PENDING_GRANT' ? 'Cancel request' : 'Remove access'}
        </Button>
      )}
    </li>
  );
}

/** Settings (institution admin): which team wallets may sign for this institution on-chain. */
export function WalletPermissionsPanel() {
  const state = useInstitutionWalletState();
  const request = useRequestWalletPermission();
  const withdraw = useWithdrawWalletPermission();
  const [confirming, setConfirming] = useState<WalletPermission | null>(null);
  const data = state.data;
  const visible = data?.permissions.filter((p) => p.status !== 'REVOKED') ?? [];

  return (
    <Panel
      title="Institution wallets"
      description="Team wallets the platform has authorised, on the blockchain, to sign certificate transactions for this institution only. Linking a wallet never grants this by itself."
      bodyClassName="p-0"
    >
      {state.isLoading ? (
        <div className="grid gap-2 p-5" aria-busy="true">
          <Skeleton className="h-10" />
        </div>
      ) : state.isError || !data ? (
        <ErrorState error={state.error} onRetry={() => void state.refetch()} />
      ) : (
        <>
          {visible.length === 0 ? (
            <p className="px-5 py-4 text-sm text-muted-foreground">
              No wallets are authorised yet. Team members link MetaMask in their own Settings, then
              you can request authorisation for them here.
            </p>
          ) : (
            <ul className="divide-y border-b">
              {visible.map((p) => (
                <PermissionRow
                  key={p.id}
                  permission={p}
                  disabled={withdraw.isPending}
                  onWithdraw={() => setConfirming(p)}
                />
              ))}
            </ul>
          )}
          {data.onchainSuspended && (
            <p role="alert" className="border-b px-5 py-3 text-sm text-destructive">
              This institution is suspended on-chain. Wallets cannot issue until the platform
              reinstates it.
            </p>
          )}
          <div className="grid gap-3 p-5">
            <FormError message={request.isError ? errorMessage(request.error) : null} />
            <h3 className="text-sm font-medium">Request authorisation</h3>
            {data.eligibleWallets.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No linked wallets are waiting. Team members can link MetaMask under Settings →
                MetaMask wallets.
              </p>
            ) : (
              <ul className="grid gap-2">
                {data.eligibleWallets.map((w) => (
                  <li
                    key={w.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3 py-2.5"
                  >
                    <span className="grid min-w-0 text-sm">
                      <span className="font-mono" title={w.address}>
                        {shortAddress(w.address)}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {w.user.name} · {permissionText(w.permissions)}
                      </span>
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={request.isPending || data.institutionStatus !== 'APPROVED'}
                      onClick={() =>
                        request.mutate(w.id, {
                          onSuccess: () => toast.success('Request sent to the platform'),
                        })
                      }
                    >
                      Request
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
      <ConfirmDialog
        open={confirming !== null}
        onOpenChange={(open) => !open && setConfirming(null)}
        title={confirming?.status === 'PENDING_GRANT' ? 'Cancel this request?' : 'Remove access?'}
        description={
          confirming?.status === 'PENDING_GRANT'
            ? 'The platform will no longer be asked to authorise this wallet.'
            : 'The platform will be asked to remove this wallet’s authorisation on-chain. Until it does, the wallet stays authorised.'
        }
        confirmLabel={confirming?.status === 'PENDING_GRANT' ? 'Cancel request' : 'Remove access'}
        destructive
        pending={withdraw.isPending}
        onConfirm={() => {
          if (!confirming) return;
          withdraw.mutate(confirming.id, {
            onSuccess: () => {
              toast.success(
                confirming.status === 'PENDING_GRANT' ? 'Request cancelled' : 'Removal requested',
              );
              setConfirming(null);
            },
            onError: (err) => {
              setConfirming(null);
              toast.error(errorMessage(err));
            },
          });
        }}
      />
    </Panel>
  );
}

/** Settings (institution admin): who signs certificate transactions. */
export function SigningModePanel() {
  const state = useInstitutionWalletState();
  const setMode = useSetSigningMode();
  const [confirmBack, setConfirmBack] = useState(false);
  const data = state.data;
  const changeMode = (mode: 'WALLET' | 'CUSTODIAL') =>
    setMode.mutate(mode, {
      onSuccess: () => toast.success('Signing mode updated'),
      onSettled: () => setConfirmBack(false),
    });
  const wallet = data?.signingMode === 'WALLET';

  return (
    <Panel
      title="Signing mode"
      description="Who signs the blockchain transactions for your certificates."
    >
      {state.isLoading ? (
        <Skeleton className="h-16" aria-busy="true" />
      ) : state.isError || !data ? (
        <ErrorState error={state.error} onRetry={() => void state.refetch()} />
      ) : (
        <div className="grid gap-3">
          <div className="flex items-start justify-between gap-4">
            <div className="grid gap-1">
              <span className="flex items-center gap-2 text-sm font-medium">
                <ShieldCheck className="size-4 text-primary" aria-hidden />
                {wallet ? 'Your institution wallets sign' : 'CertiChain signs for you'}
              </span>
              <p className="max-w-prose text-xs text-muted-foreground">
                {wallet
                  ? 'Certificates are anchored from an authorised team wallet in MetaMask. Your institution pays the network fee in test BNB.'
                  : 'The platform’s server wallet anchors certificates and pays the network fee. No wallet needed.'}
              </p>
            </div>
            <Switch
              aria-label="Use institution wallets to sign"
              checked={wallet}
              disabled={
                setMode.isPending ||
                (!wallet && (!data.walletSigningAvailable || data.activeIssuerWallets === 0))
              }
              onCheckedChange={(next) => {
                if (!next && data.awaitingSignatures > 0) {
                  setConfirmBack(true); // waiting signatures would move to the server: ask first
                  return;
                }
                changeMode(next ? 'WALLET' : 'CUSTODIAL');
              }}
            />
          </div>
          {!wallet && !data.walletSigningAvailable && (
            <p className="text-xs text-muted-foreground">
              Wallet signing is not available on this server yet.
            </p>
          )}
          {!wallet && data.walletSigningAvailable && data.activeIssuerWallets === 0 && (
            <p className="text-xs text-muted-foreground">
              Switching needs at least one wallet the platform has authorised for issuing.
            </p>
          )}
          {wallet && data.activeIssuerWallets === 0 && (
            <p role="alert" className="text-xs text-destructive">
              No authorised issuing wallet remains. Wallet signing cannot proceed until one is
              approved, or you switch back.
            </p>
          )}
          <FormError message={setMode.isError ? errorMessage(setMode.error) : null} />
        </div>
      )}
      <ConfirmDialog
        open={confirmBack}
        onOpenChange={setConfirmBack}
        title="Switch back to server signing?"
        description={`${data?.awaitingSignatures ?? 0} item(s) are waiting for a wallet signature. If you switch, CertiChain's server will sign and pay for them instead. Cancel to keep wallet signing.`}
        confirmLabel="Use server signing"
        pending={setMode.isPending}
        onConfirm={() => changeMode('CUSTODIAL')}
      />
    </Panel>
  );
}
