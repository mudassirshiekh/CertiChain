import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api, errorMessage, isApiError } from '@/lib/api';
import { ME_KEY } from '@/lib/queryClient';
import { withDeadline } from '@/lib/availability';
import type { Me, WalletConfig, WalletList } from '@/lib/types';

export interface WalletProof {
  message: string;
  signature: string;
}

export type WalletPurpose = 'LOGIN' | 'SIGNUP' | 'LINK';

export const walletKeys = {
  config: ['wallet', 'config'] as const,
  list: ['wallet', 'list'] as const,
};

export function useWalletConfig() {
  return useQuery({
    queryKey: walletKeys.config,
    queryFn: ({ signal }) =>
      withDeadline(signal, (s) => api.get<WalletConfig>('/api/auth/wallet/config', undefined, s)),
    staleTime: Infinity,
  });
}

/** Asks the API for a one-time EIP-4361 message for this wallet, network and purpose. */
export const requestChallenge = (address: string, chainId: number, purpose: WalletPurpose) =>
  api.post<{ message: string; expiresAt: string }>('/api/auth/wallet/challenge', {
    address,
    chainId,
    purpose,
  });

export const walletLogin = (proof: WalletProof) => api.post<Me>('/api/auth/wallet/login', proof);

export function useWallets(enabled = true) {
  return useQuery({
    queryKey: walletKeys.list,
    queryFn: ({ signal }) => api.get<WalletList>('/api/wallets', undefined, signal),
    enabled,
  });
}

/** After a sign-in method change, refresh the wallet list and the account's sign-in methods. */
function useRefreshSignInMethods() {
  const qc = useQueryClient();
  return (list?: WalletList) => {
    if (list) qc.setQueryData(walletKeys.list, list);
    void qc.invalidateQueries({ queryKey: walletKeys.list });
    void qc.invalidateQueries({ queryKey: ME_KEY });
  };
}

export function useLinkWallet() {
  const refresh = useRefreshSignInMethods();
  return useMutation({
    mutationFn: (proof: WalletProof) => api.post<WalletList>('/api/wallets', proof),
    onSuccess: refresh,
  });
}

export function useUnlinkWallet() {
  const refresh = useRefreshSignInMethods();
  return useMutation({
    mutationFn: (id: string) => api.delete<WalletList>(`/api/wallets/${encodeURIComponent(id)}`),
    onSuccess: refresh,
  });
}

/**
 * Notifications live here, not in the component: saving the password flips the account to
 * "has a password", which replaces the set-password panel. A callback passed to mutate() would be
 * dropped when that panel unmounts, so the user would see no message at all.
 */
export function useSetPassword(accountEmail?: string) {
  const refresh = useRefreshSignInMethods();
  return useMutation({
    mutationFn: (newPassword: string) => api.post<void>('/api/auth/set-password', { newPassword }),
    onSuccess: () => {
      toast.success('Password set successfully.', {
        description: accountEmail
          ? `Sign in with ${accountEmail} and this password. Your other devices were signed out.`
          : 'Your other devices were signed out.',
        duration: 10_000,
      });
      refresh();
    },
    onError: (err) => {
      toast.error(
        isApiError(err) && err.code === 'RECENT_AUTH_REQUIRED'
          ? 'For your security, sign in again with MetaMask, then set your password.'
          : `Password not saved. ${errorMessage(err)}`,
        { duration: 10_000 },
      );
    },
  });
}
