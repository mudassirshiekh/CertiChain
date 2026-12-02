import { PasswordInput } from '@/components/ui/password-input';
import { PASSWORD_MIN_LENGTH, setPasswordSchema, shortAddress } from '@certichain/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { ShieldAlert } from 'lucide-react';
import { MetaMaskIcon } from '@/components/brand/MetaMaskIcon';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { z } from 'zod';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { CopyButton } from '@/components/controls';
import { Field, FormError } from '@/components/form';
import { ErrorState, Panel } from '@/components/page';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth, useLogout } from '@/features/auth/auth';
import { applyApiErrors } from '@/lib/formErrors';
import { errorMessage, isApiError } from '@/lib/api';
import { formatDate, formatRelative } from '@/lib/format';
import type { LinkedWallet } from '@/lib/types';
import { useLinkWallet, useSetPassword, useUnlinkWallet, useWallets } from './api';
import { MetaMaskPanel } from './MetaMaskPanel';

const isRecentAuthError = (err: unknown) => isApiError(err) && err.code === 'RECENT_AUTH_REQUIRED';

/** Shown when a sign-in method change needs a fresh sign-in (step-up). */
function ReauthNotice({ viaWallet = false }: { viaWallet?: boolean }) {
  const logout = useLogout();
  const navigate = useNavigate();
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber/30 bg-amber-soft px-3 py-2.5 text-sm"
    >
      <span className="flex items-center gap-2">
        <ShieldAlert className="size-4 shrink-0" aria-hidden />
        {viaWallet
          ? 'For your security, sign in again with MetaMask (this account has no password yet), then set your password.'
          : 'For your security, sign in again before changing how you sign in.'}
      </span>
      <Button
        size="sm"
        variant="outline"
        disabled={logout.isPending}
        onClick={() =>
          logout.mutate(undefined, {
            onSettled: () => navigate('/login?next=%2Fsettings', { replace: true }),
          })
        }
      >
        Sign in again
      </Button>
    </div>
  );
}

function WalletRow({
  wallet,
  onUnlink,
  disabled,
  lastMethod,
}: {
  wallet: LinkedWallet;
  onUnlink: () => void;
  disabled: boolean;
  /** The only way to sign in: unlinking would lock the account out */
  lastMethod: boolean;
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
      <div className="grid min-w-0 gap-0.5">
        <span className="flex items-center gap-2">
          <MetaMaskIcon className="size-4" />
          <span className="font-mono text-sm" title={wallet.address}>
            {shortAddress(wallet.address)}
          </span>
          <CopyButton value={wallet.address} label="Copy wallet address" />
          {wallet.currentSession && <Badge variant="secondary">This session</Badge>}
        </span>
        <span className="text-xs text-muted-foreground">
          Linked {formatDate(wallet.createdAt)}
          {wallet.lastUsedAt
            ? ` · last used ${formatRelative(wallet.lastUsedAt)}`
            : ' · never used to sign in'}
        </span>
      </div>
      <Button
        variant="outline"
        size="sm"
        disabled={disabled || lastMethod}
        title={lastMethod ? 'Set a password or link another wallet first' : undefined}
        onClick={onUnlink}
      >
        Unlink
      </Button>
    </li>
  );
}

/** Settings: MetaMask wallets that can sign in to this account. */
export function WalletsPanel() {
  const wallets = useWallets();
  const link = useLinkWallet();
  const unlink = useUnlinkWallet();
  const [confirming, setConfirming] = useState<LinkedWallet | null>(null);
  const [needsReauth, setNeedsReauth] = useState(false);
  const data = wallets.data;
  const onlyMethod = data ? !data.hasPassword && data.wallets.length <= 1 : false;

  return (
    <Panel
      title="MetaMask wallets"
      description="Wallets you can sign in with. Linking a wallet proves it is yours; it never grants extra permissions."
      bodyClassName="p-0"
    >
      {wallets.isLoading ? (
        <div className="grid gap-2 p-5" aria-busy="true">
          <Skeleton className="h-10" />
        </div>
      ) : wallets.isError || !data ? (
        <ErrorState error={wallets.error} onRetry={() => void wallets.refetch()} />
      ) : (
        <>
          {data.wallets.length === 0 ? (
            <p className="px-5 py-4 text-sm text-muted-foreground">
              No wallets linked yet. Link MetaMask to sign in without a password.
            </p>
          ) : (
            <ul className="divide-y border-b">
              {data.wallets.map((w) => (
                <WalletRow
                  key={w.id}
                  wallet={w}
                  disabled={unlink.isPending}
                  lastMethod={onlyMethod}
                  onUnlink={() => setConfirming(w)}
                />
              ))}
            </ul>
          )}
          {onlyMethod && (
            <p className="border-b px-5 py-3 text-sm text-muted-foreground" role="note">
              This wallet is your only way to sign in, so it cannot be unlinked. Set a password or
              link another wallet first.
            </p>
          )}
          <div className="grid gap-4 p-5 sm:max-w-md">
            {needsReauth && <ReauthNotice />}
            <FormError
              message={
                unlink.isError && !isRecentAuthError(unlink.error)
                  ? errorMessage(unlink.error)
                  : null
              }
            />
            {data.wallets.length < data.maxWallets ? (
              <MetaMaskPanel
                purpose="LINK"
                actionLabel="Link a MetaMask wallet"
                onProof={async (proof) => {
                  await link.mutateAsync(proof);
                  setNeedsReauth(false);
                  toast.success('Wallet linked. You can now sign in with MetaMask.');
                }}
                onError={(err) => {
                  if (!isRecentAuthError(err)) return false;
                  setNeedsReauth(true);
                  return true;
                }}
              />
            ) : (
              <p className="text-sm text-muted-foreground">
                You’ve linked the maximum of {data.maxWallets} wallets. Unlink one to add another.
              </p>
            )}
          </div>
        </>
      )}
      <ConfirmDialog
        open={confirming !== null}
        onOpenChange={(open) => !open && setConfirming(null)}
        title="Unlink this wallet?"
        description={
          onlyMethod
            ? 'This wallet is your only way to sign in. Set a password or link another wallet first.'
            : `You will no longer be able to sign in with ${confirming ? shortAddress(confirming.address) : 'this wallet'}. Other sessions signed in with it will be signed out.`
        }
        confirmLabel="Unlink wallet"
        destructive
        pending={unlink.isPending}
        onConfirm={() => {
          if (!confirming) return;
          unlink.mutate(confirming.id, {
            onSuccess: () => {
              toast.success('Wallet unlinked');
              setConfirming(null);
            },
            onError: (err) => {
              setConfirming(null);
              if (isRecentAuthError(err)) setNeedsReauth(true);
            },
          });
        }}
      />
    </Panel>
  );
}

type SetPasswordValues = z.input<typeof setPasswordSchema> & { confirm: string };

/** Settings: first password for an account that signs in with MetaMask only. */
export function SetPasswordPanel() {
  const { user } = useAuth();
  const set = useSetPassword(user?.email);
  const [needsReauth, setNeedsReauth] = useState(false);
  const schema = setPasswordSchema
    .and(z.object({ confirm: z.string() }))
    .refine((v) => v.confirm === v.newPassword, {
      path: ['confirm'],
      message: 'Passwords do not match',
    });
  const form = useForm<SetPasswordValues>({
    resolver: zodResolver(schema),
    defaultValues: { newPassword: '', confirm: '' },
  });
  const { errors } = form.formState;

  return (
    <Panel
      title="Password"
      description="Your account signs in with MetaMask only. Add a password as a backup way to sign in."
    >
      <form
        noValidate
        className="grid gap-4 sm:max-w-md"
        onSubmit={form.handleSubmit(({ newPassword }) => {
          if (set.isPending) return; // no double submission
          set.mutate(newPassword, {
            onSuccess: () => form.reset(),
            onError: (err) => {
              if (isRecentAuthError(err)) setNeedsReauth(true);
              else applyApiErrors(err, form.setError, { newPassword: 'newPassword' });
            },
          });
        })}
      >
        {needsReauth && <ReauthNotice viaWallet />}
        {user && (
          <>
            <p className="text-sm text-muted-foreground">
              You will sign in with{' '}
              <span className="font-medium text-foreground">{user.email}</span> (your account email,
              not the institution contact email).
            </p>
            {/* Lets the browser save the password for the right email */}
            <input
              type="text"
              name="username"
              autoComplete="username"
              value={user.email}
              readOnly
              tabIndex={-1}
              aria-hidden
              className="sr-only"
            />
          </>
        )}
        <Field
          label="New password"
          error={errors.newPassword?.message}
          hint={`At least ${PASSWORD_MIN_LENGTH} characters.`}
        >
          <PasswordInput autoComplete="new-password" {...form.register('newPassword')} />
        </Field>
        <Field label="Confirm password" error={errors.confirm?.message}>
          <PasswordInput autoComplete="new-password" {...form.register('confirm')} />
        </Field>
        <FormError
          message={
            set.isError &&
            !isRecentAuthError(set.error) &&
            !(isApiError(set.error) && set.error.fieldIssues.length)
              ? errorMessage(set.error)
              : null
          }
        />
        <div>
          <Button type="submit" disabled={set.isPending}>
            {set.isPending ? 'Saving…' : 'Set password'}
          </Button>
        </div>
      </form>
    </Panel>
  );
}
