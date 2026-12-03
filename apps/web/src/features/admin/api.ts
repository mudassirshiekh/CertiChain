import type {
  CreateInvitationInput,
  UpdateInstitutionInput,
  UpdateInstitutionStatusInput,
  UpdateUserInput,
  VerifiedIdentityChangeInput,
} from '@certichain/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api, errorMessage } from '@/lib/api';
import { ME_KEY } from '@/lib/queryClient';
import type {
  AdminInstitution,
  AuditLog,
  Institution,
  InstitutionStatus,
  Invitation,
  InvitationStatus,
  Paginated,
  User,
} from '@/lib/types';

// ─── Own institution ───
export function useUpdateInstitution() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateInstitutionInput) =>
      api.patch<Institution>('/api/institution', input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ME_KEY }),
  });
}

export function useUploadLogo() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (file: Blob) => api.putFile<{ hasLogo: boolean }>('/api/institution/logo', file),
    onSuccess: () => qc.invalidateQueries({ queryKey: ME_KEY }),
  });
}

export function useRemoveLogo() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.delete<{ hasLogo: boolean }>('/api/institution/logo'),
    onSuccess: () => qc.invalidateQueries({ queryKey: ME_KEY }),
  });
}

export function useChangePassword() {
  return useMutation({
    mutationFn: (input: { currentPassword: string; newPassword: string }) =>
      api.post<void>('/api/auth/change-password', input),
    onSuccess: () =>
      toast.success('Password changed successfully.', {
        description: 'Your other devices were signed out.',
        duration: 10_000,
      }),
    onError: (err) =>
      toast.error(`Password not changed. ${errorMessage(err)}`, { duration: 10_000 }),
  });
}

// ─── Team ───
export const teamKeys = {
  users: ['team', 'users'] as const,
  invitations: ['team', 'invitations'] as const,
};

export function useUsers(q: { page: number; search?: string }) {
  return useQuery({
    queryKey: [...teamKeys.users, q],
    queryFn: ({ signal }) => api.get<Paginated<User>>('/api/users', { ...q, pageSize: 20 }, signal),
    placeholderData: keepPreviousData,
  });
}

export function useUpdateUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateUserInput }) =>
      api.patch<User>(`/api/users/${id}`, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: teamKeys.users }),
  });
}

export function useInvitations(status?: InvitationStatus) {
  return useQuery({
    queryKey: [...teamKeys.invitations, status],
    queryFn: ({ signal }) =>
      api.get<Paginated<Invitation>>('/api/invitations', { status, pageSize: 50 }, signal),
  });
}

export function useCreateInvitation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateInvitationInput) =>
      api.post<{ invitation: Invitation; inviteUrl: string }>('/api/invitations', input),
    onSuccess: () => qc.invalidateQueries({ queryKey: teamKeys.invitations }),
  });
}

export function useRevokeInvitation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete<Invitation>(`/api/invitations/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: teamKeys.invitations }),
  });
}

// ─── Audit log ───
export function useAuditLogs(q: {
  page: number;
  action?: string;
  from?: string;
  to?: string;
  institutionId?: string;
}) {
  return useQuery({
    queryKey: ['audit', q],
    queryFn: ({ signal }) =>
      api.get<Paginated<AuditLog>>('/api/audit-logs', { ...q, pageSize: 25 }, signal),
    placeholderData: keepPreviousData,
  });
}

// ─── Platform admin ───
export const institutionKeys = { all: ['admin', 'institutions'] as const };

export function useInstitutions(q: { page: number; status?: InstitutionStatus; search?: string }) {
  return useQuery({
    queryKey: [...institutionKeys.all, q],
    queryFn: ({ signal }) =>
      api.get<Paginated<AdminInstitution>>(
        '/api/admin/institutions',
        { ...q, pageSize: 20 },
        signal,
      ),
    placeholderData: keepPreviousData,
  });
}

export function useChangeInstitutionStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateInstitutionStatusInput }) =>
      api.patch<Institution>(`/api/admin/institutions/${id}/status`, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: institutionKeys.all }),
  });
}

export function useChangeVerifiedIdentity() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: VerifiedIdentityChangeInput }) =>
      api.patch<Institution>(`/api/admin/institutions/${id}/identity`, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: institutionKeys.all }),
  });
}
