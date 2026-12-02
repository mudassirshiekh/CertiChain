import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type {
  AdminWalletPermissions,
  InstitutionWalletState,
  PreparedTransaction,
  SigningMode,
} from '@/lib/types';

export const permissionKeys = {
  institution: ['wallet-permissions', 'institution'] as const,
  admin: ['wallet-permissions', 'admin'] as const,
};

// ───────────── Institution admin ─────────────

export function useInstitutionWalletState(enabled = true) {
  return useQuery({
    queryKey: permissionKeys.institution,
    queryFn: ({ signal }) =>
      api.get<InstitutionWalletState>('/api/institution/wallet-permissions', undefined, signal),
    enabled,
  });
}

function useRefreshInstitutionState() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: permissionKeys.institution });
}

export function useRequestWalletPermission() {
  const refresh = useRefreshInstitutionState();
  return useMutation({
    mutationFn: (walletId: string) => api.post('/api/institution/wallet-permissions', { walletId }),
    onSuccess: refresh,
  });
}

export function useWithdrawWalletPermission() {
  const refresh = useRefreshInstitutionState();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/api/institution/wallet-permissions/${id}`),
    onSuccess: refresh,
  });
}

export function useSetSigningMode() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (mode: SigningMode) =>
      api.put<InstitutionWalletState>('/api/institution/signing-mode', { mode }),
    onSuccess: (state) => qc.setQueryData(permissionKeys.institution, state),
  });
}

// ───────────── Platform admin ─────────────

export function useAdminWalletPermissions() {
  return useQuery({
    queryKey: permissionKeys.admin,
    queryFn: ({ signal }) =>
      api.get<AdminWalletPermissions>('/api/admin/wallet-permissions', undefined, signal),
  });
}

/** One on-chain action the platform admin signs in MetaMask, with the API verifying the result. */
export interface RegistryAction {
  prepare: () => Promise<PreparedTransaction>;
  confirm: (txHash: string) => Promise<unknown>;
}

export const adminActions = {
  /** Queues an ACTIVE wallet for on-chain removal (the institution can do the same). */
  queueRemoval: (id: string) => api.post(`/api/admin/wallet-permissions/${id}/remove`),
  grantOrRevoke: (id: string): RegistryAction => ({
    prepare: () => api.post(`/api/admin/wallet-permissions/${id}/prepare`),
    confirm: (txHash) => api.post(`/api/admin/wallet-permissions/${id}/confirm`, { txHash }),
  }),
  rotate: (id: string, newWalletId: string): RegistryAction => ({
    prepare: () => api.post(`/api/admin/wallet-permissions/${id}/rotate/prepare`, { newWalletId }),
    confirm: (txHash) =>
      api.post(`/api/admin/wallet-permissions/${id}/rotate/confirm`, { newWalletId, txHash }),
  }),
  suspension: (institutionId: string): RegistryAction => ({
    prepare: () => api.post(`/api/admin/institutions/${institutionId}/suspension/prepare`),
    confirm: (txHash) =>
      api.post(`/api/admin/institutions/${institutionId}/suspension/confirm`, { txHash }),
  }),
};

export function useRefreshAdminPermissions() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: permissionKeys.admin });
}
