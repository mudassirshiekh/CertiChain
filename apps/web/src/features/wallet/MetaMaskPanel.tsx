import { MetaMaskIcon } from '@/components/brand/MetaMaskIcon';
import { shortAddress } from '@certichain/shared';
import { AlertTriangle, ExternalLink, Loader2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { FormError } from '@/components/form';
import { Button } from '@/components/ui/button';
import { errorMessage } from '@/lib/api';
import { cn } from '@/lib/utils';
import { chainName, METAMASK_DOWNLOAD_URL, WalletError } from '@/lib/wallet';
import { WalletErrorNotice } from './WalletErrorNotice';
import { toWalletProblem, type WalletProblem } from './walletProblem';
import { useSlow } from '@/lib/availability';
import { requestChallenge, useWalletConfig, type WalletProof, type WalletPurpose } from './api';
import { timing } from './timing';
import { useMetaMask } from './useMetaMask';

type Phase = 'idle' | 'connecting' | 'switching' | 'signing' | 'verifying';

const PHASE_LABEL: Record<Exclude<Phase, 'idle'>, string> = {
  connecting: 'Connecting to MetaMask…',
  switching: 'Switching network in MetaMask…',
  signing: 'Check MetaMask to sign…',
  verifying: 'Verifying signature…',
};

interface Props {
  purpose: WalletPurpose;
  /** Main button label, e.g. "Sign in with MetaMask". */
  actionLabel: string;
  /** Runs before MetaMask opens (e.g. form validation). Return false to stop. */
  beforeStart?: () => Promise<boolean> | boolean;
  /** Receives the signed sign-in message. Throw to show an error. */
  onProof: (proof: WalletProof) => Promise<void>;
  /** Return true when the error was handled by the caller (it is then not shown here). */
  onError?: (err: unknown) => boolean;
  className?: string;
}

/**
 * Connect MetaMask, make sure it is on a supported network, then sign a one-time
 * Sign-In with Ethereum message. Signing is free: no transaction is sent.
 */
export function MetaMaskPanel({
  purpose,
  actionLabel,
  beforeStart,
  onProof,
  onError,
  className,
}: Props) {
  const wallet = useMetaMask();
  const config = useWalletConfig();
  const waitingForServer = useSlow(config.isLoading);
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<WalletProblem | null>(null);
  const busy = phase !== 'idle';
  // Each attempt gets an id. A cancelled or replaced attempt is ignored if its wallet prompt answers late.
  const attempt = useRef(0);
  const [slow, setSlow] = useState(false);
  // Set synchronously: the button is only disabled after `beforeStart` and a re-render
  const inFlight = useRef(false);

  useEffect(() => {
    if (phase !== 'connecting' && phase !== 'signing') return;
    const timer = setTimeout(() => setSlow(true), timing.slowAfterMs);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [phase]);

  function cancel() {
    attempt.current++;
    inFlight.current = false;
    setPhase('idle');
    setError(null);
  }

  const allowed = config.data?.chainIds ?? [];
  const onSupportedNetwork = wallet.chainId !== null && allowed.includes(wallet.chainId);

  /** `mobile`: no extension here, so MetaMask Connect opens the MetaMask app or shows a QR code. */
  async function run(via: 'extension' | 'mobile' = 'extension') {
    // A second click must not start a second request. Switching to the app route may.
    if (via === 'extension' && inFlight.current) return;
    inFlight.current = true;
    setError(null);
    if ((beforeStart && !(await beforeStart())) || !config.data) {
      inFlight.current = false;
      return;
    }
    const id = ++attempt.current;
    const stale = () => id !== attempt.current;
    try {
      setPhase('connecting');
      const connection =
        via === 'mobile'
          ? await wallet.connectMobile(config.data.defaultChainId)
          : await wallet.ensureConnection();
      if (stale()) return;
      const address = connection.address;
      let chainId = connection.chainId;
      if (!config.data.chainIds.includes(chainId)) {
        setPhase('switching');
        chainId = await wallet.switchNetwork(config.data.defaultChainId);
        if (stale()) return;
        if (!config.data.chainIds.includes(chainId)) {
          throw new WalletError('UNSUPPORTED_CHAIN', 'Switch MetaMask to a supported network.');
        }
      }
      setPhase('signing');
      const { message } = await requestChallenge(address, chainId, purpose);
      if (stale()) return;
      const signature = await wallet.sign(address, message);
      if (stale()) return;
      setPhase('verifying');
      await onProof({ message, signature });
    } catch (err) {
      if (stale()) return;
      if (!onError?.(err)) setError(toWalletProblem(err));
    } finally {
      if (!stale()) {
        inFlight.current = false;
        setPhase('idle');
      }
    }
  }

  async function switchTo(target: number) {
    setError(null);
    setPhase('switching');
    try {
      await wallet.switchNetwork(target);
    } catch (err) {
      setError(toWalletProblem(err));
    } finally {
      setPhase('idle');
    }
  }

  const configError = config.isError && (
    <div className="grid justify-items-start gap-2">
      <FormError message={errorMessage(config.error)} />
      <Button type="button" size="sm" variant="outline" onClick={() => void config.refetch()}>
        Retry MetaMask setup
      </Button>
    </div>
  );

  if (wallet.status === 'detecting' || config.isLoading) {
    return (
      <div className={cn('flex items-center gap-2 text-sm text-muted-foreground', className)}>
        <Loader2 className="size-4 animate-spin" aria-hidden />{' '}
        {waitingForServer ? 'Waiting for the server to enable MetaMask…' : 'Checking for MetaMask…'}
      </div>
    );
  }

  if (wallet.status === 'unavailable') {
    return (
      <div className={cn('grid gap-3 rounded-lg border bg-muted/40 p-3 text-sm', className)}>
        <p className="text-muted-foreground">
          {wallet.otherWallets.length > 0
            ? `CertiChain works with MetaMask. We found ${wallet.otherWallets.join(', ')}, which can’t be used here. `
            : 'MetaMask isn’t available in this browser. '}
          Install the extension and reload, or connect the MetaMask app on your phone (QR code on a
          computer, or open the app directly on a phone).
        </p>
        <WalletErrorNotice problem={error} />
        {configError}
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            disabled={busy || !config.data}
            onClick={() => void run('mobile')}
          >
            {busy ? (
              <>
                <Loader2 className="animate-spin" aria-hidden />
                {PHASE_LABEL[phase as Exclude<Phase, 'idle'>]}
              </>
            ) : (
              'Connect with the MetaMask app'
            )}
          </Button>
          <Button asChild variant="outline" size="sm">
            <a href={METAMASK_DOWNLOAD_URL} target="_blank" rel="noreferrer noopener">
              Install MetaMask <ExternalLink aria-hidden />
            </a>
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className={cn('grid gap-3', className)}>
      {configError}
      {wallet.status === 'connected' && wallet.address && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
          <span className="flex min-w-0 items-center gap-2">
            <MetaMaskIcon className="size-4" />
            <span className="font-mono text-xs" title={wallet.address}>
              {shortAddress(wallet.address)}
            </span>
            <span className="text-muted-foreground">·</span>
            <span className={cn('text-xs', !onSupportedNetwork && 'text-destructive')}>
              {wallet.chainId !== null ? chainName(wallet.chainId) : 'Unknown network'}
            </span>
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7"
            disabled={busy}
            onClick={() => void wallet.disconnect()}
          >
            Disconnect
          </Button>
        </div>
      )}
      {wallet.status === 'connected' && !onSupportedNetwork && (
        <div
          role="alert"
          className="grid gap-2 rounded-lg border border-amber/30 bg-amber-soft px-3 py-2.5 text-sm"
        >
          <p className="flex items-center gap-2">
            <AlertTriangle className="size-4 shrink-0" aria-hidden />
            This network isn’t supported. Switch MetaMask to:
          </p>
          <div className="flex flex-wrap gap-2">
            {allowed.map((id) => (
              <Button
                key={id}
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => void switchTo(id)}
              >
                {chainName(id)}
              </Button>
            ))}
          </div>
        </div>
      )}
      <WalletErrorNotice problem={error} />
      <Button
        type="button"
        variant="outline"
        className="h-10 gap-2 border-[#FF5C16]/40 bg-[#FF5C16]/5 text-sm font-medium hover:bg-[#FF5C16]/10"
        disabled={busy || !config.data}
        onClick={() => void run()}
      >
        {busy ? (
          <>
            <Loader2 className="animate-spin" aria-hidden />{' '}
            {PHASE_LABEL[phase as Exclude<Phase, 'idle'>]}
          </>
        ) : (
          <>
            <MetaMaskIcon /> {actionLabel}
          </>
        )}
      </Button>
      <p className="text-xs text-muted-foreground" aria-live="polite">
        {busy
          ? PHASE_LABEL[phase as Exclude<Phase, 'idle'>]
          : 'You sign a message in MetaMask. No transaction is sent and it costs no gas.'}
      </p>
      {!busy && (
        <p className="text-xs text-muted-foreground">
          {purpose === 'LINK'
            ? 'If MetaMask shows a security warning about this site, choose Cancel. Your account is not changed.'
            : 'If MetaMask shows a security warning about this site, choose Cancel and use your email and password instead.'}
        </p>
      )}
      {busy && slow && (
        <div role="status" className="grid gap-2 rounded-lg border bg-muted/40 p-3 text-sm">
          <p className="text-muted-foreground">
            Nothing happening? Click the MetaMask icon in your browser toolbar: it may be locked or
            waiting for you. If MetaMask itself can’t sign you in (for example a Google sign-in
            error inside the extension), use the MetaMask app instead.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" onClick={cancel}>
              Cancel
            </Button>
            <Button type="button" size="sm" onClick={() => void run('mobile')}>
              Use the MetaMask app
            </Button>
          </div>
        </div>
      )}
      {!busy && (
        <button
          type="button"
          className="justify-self-start text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          onClick={() => void run('mobile')}
        >
          Extension not working? Use the MetaMask app instead
        </button>
      )}
    </div>
  );
}
