import { useRef, useState } from 'react';
import { useMetaMask } from '@/features/wallet/useMetaMask';
import { errorMessage, isApiError } from '@/lib/api';
import { WalletError } from '@/lib/wallet';
import {
  prepareSigning,
  recheckSigning,
  submitSigning,
  type PreparedWalletTransaction,
} from './api';

export type SignPhase = 'idle' | 'connecting' | 'preparing' | 'approve' | 'sending' | 'confirming';

export const PHASE_TEXT: Record<Exclude<SignPhase, 'idle'>, string> = {
  connecting: 'Connecting to MetaMask…',
  preparing: 'Preparing the transaction…',
  approve: 'Approve the transaction in MetaMask…',
  sending: 'Sending to CertiChain for verification…',
  confirming: 'Waiting for the blockchain to confirm…',
};

export type SignOutcome = 'confirmed' | 'pending' | 'released' | 'failed';

/** "0.0123 BNB-ish": wei as a short decimal (the native coin's symbol is the network's, not ours). */
export function formatNative(wei: string | undefined) {
  if (!wei) return null;
  const v = BigInt(wei);
  const whole = v / 10n ** 18n;
  const frac = (v % 10n ** 18n).toString().padStart(18, '0').slice(0, 6);
  return `${whole}.${frac}`.replace(/\.?0+$/, '') || '0';
}

/**
 * The one place that walks a wallet-signed request through MetaMask: connect, ask the server to
 * prepare the call, switch network, approve, then report the hash. The server re-verifies everything
 * on-chain; a lost connection after sending only ever re-reports the same hash (never sends again).
 */
export function useSignJob(refresh: () => Promise<unknown>) {
  const wallet = useMetaMask();
  const [phase, setPhase] = useState<SignPhase>('idle');
  const [error, setError] = useState<string | null>(null);
  // Sanitised wallet detail for the last wallet failure (support only)
  const [errorDetails, setErrorDetails] = useState<string | null>(null);
  const [sentHash, setSentHash] = useState<{ jobId: string; hash: string } | null>(null);
  const [estimate, setEstimate] = useState<PreparedWalletTransaction | null>(null);
  const run = useRef(0);

  async function report(jobId: string, hash: string): Promise<SignOutcome> {
    setPhase('sending');
    const result = await submitSigning(jobId, hash);
    await refresh();
    if (result.status === 'AWAITING_SIGNATURE') {
      setSentHash(null);
      setError(result.lastError ?? 'The transaction could not be verified. You can sign again.');
      return 'released';
    }
    if (result.status === 'CONFIRMED') {
      setSentHash(null);
      return 'confirmed';
    }
    setPhase('confirming');
    return 'pending';
  }

  async function sign(jobId: string): Promise<SignOutcome> {
    setError(null);
    setErrorDetails(null);
    setEstimate(null);
    const id = ++run.current;
    const stale = () => id !== run.current;
    try {
      setPhase('connecting');
      const connection = await wallet.ensureConnection();
      if (stale()) return 'failed';
      setPhase('preparing');
      const prepared = await prepareSigning(jobId, connection.address);
      if (stale()) return 'failed';
      setEstimate(prepared);
      if (connection.chainId !== prepared.chainId) await wallet.switchNetwork(prepared.chainId);
      setPhase('approve');
      const hash = await wallet.sendTx(connection.address, prepared);
      if (stale()) return 'failed';
      setSentHash({ jobId, hash });
      return await report(jobId, hash);
    } catch (err) {
      if (stale()) return 'failed';
      setError(err instanceof WalletError ? err.message : errorMessage(err));
      setErrorDetails(err instanceof WalletError ? (err.details ?? null) : null);
      await refresh().catch(() => undefined);
      return 'failed';
    } finally {
      if (!stale()) setPhase('idle');
    }
  }

  async function retryReport(): Promise<SignOutcome> {
    if (!sentHash) return 'failed';
    setError(null);
    try {
      return await report(sentHash.jobId, sentHash.hash);
    } catch (err) {
      setError(isApiError(err) ? err.message : errorMessage(err));
      return 'failed';
    } finally {
      setPhase('idle');
    }
  }

  /** Waits (bounded) for a reported transaction to be confirmed on-chain. */
  async function waitConfirmed(jobId: string, timeoutMs = 90_000): Promise<boolean> {
    const until = Date.now() + timeoutMs;
    while (Date.now() < until) {
      try {
        const job = await recheckSigning(jobId);
        if (job.status === 'CONFIRMED') {
          await refresh();
          return true;
        }
        if (job.status === 'AWAITING_SIGNATURE') {
          await refresh();
          setError(job.lastError ?? 'The transaction was not accepted. You can sign again.');
          return false;
        }
      } catch {
        // keep looking until the deadline
      }
      await new Promise((r) => setTimeout(r, 2000));
    }
    return false;
  }

  return {
    phase,
    error,
    errorDetails,
    setError,
    sentHash,
    estimate,
    sign,
    retryReport,
    waitConfirmed,
  };
}
