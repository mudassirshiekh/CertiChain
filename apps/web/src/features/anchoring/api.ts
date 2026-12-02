import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { PreparedTransaction, SigningJob } from '@/lib/types';

export const anchoringKeys = { open: ['anchoring', 'open'] as const };

/** Certificates and revocations waiting for a wallet signature (or being confirmed). */
export function useOpenSigningJobs(enabled: boolean) {
  return useQuery({
    queryKey: anchoringKeys.open,
    queryFn: ({ signal }) =>
      api.get<{ data: SigningJob[] }>('/api/anchoring/jobs', undefined, signal),
    enabled,
    refetchInterval: 30_000,
  });
}

export type PreparedWalletTransaction = PreparedTransaction & {
  wallet: string;
  deadline: string | null;
  /** Measured by the server on the network (absent for older responses) */
  count?: number;
  gas?: string;
  gasLimit?: string;
  maxFeeWei?: string;
  balanceWei?: string;
};

/** The server builds the call (and the platform co-signature) from its own records. */
export const prepareSigning = (jobId: string, wallet: string) =>
  api.post<PreparedWalletTransaction>(`/api/anchoring/jobs/${jobId}/transaction`, { wallet });

/** Reports the hash MetaMask returned. The server verifies it on-chain before anything changes. */
export const submitSigning = (jobId: string, txHash: string) =>
  api.post<SigningJob>(`/api/anchoring/jobs/${jobId}/submitted`, { txHash });

export const recheckSigning = (jobId: string) =>
  api.post<SigningJob>(`/api/anchoring/jobs/${jobId}/verify`);
