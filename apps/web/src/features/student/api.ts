import type {
  ClaimInvitationView,
  ClaimPreview,
  StudentCertificate,
  StudentCertificateState,
  StudentSummary,
} from '@certichain/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { Paginated } from '@/lib/types';

export const studentKeys = {
  all: ['student'] as const,
  summary: ['student', 'summary'] as const,
  list: (q: StudentListQuery) => ['student', 'certificates', q] as const,
  detail: (id: string) => ['student', 'certificate', id] as const,
};

export interface StudentListQuery {
  search?: string;
  status?: StudentCertificateState;
  institutionId?: string;
  page: number;
}

export const useStudentSummary = () =>
  useQuery({
    queryKey: studentKeys.summary,
    queryFn: ({ signal }) => api.get<StudentSummary>('/api/student/summary', undefined, signal),
  });

export const useStudentCertificates = (q: StudentListQuery) =>
  useQuery({
    queryKey: studentKeys.list(q),
    queryFn: ({ signal }) =>
      api.get<Paginated<StudentCertificate>>(
        '/api/student/certificates',
        { ...q, pageSize: 12 },
        signal,
      ),
    placeholderData: keepPreviousData,
  });

export const useStudentCertificate = (id: string) =>
  useQuery({
    queryKey: studentKeys.detail(id),
    queryFn: ({ signal }) =>
      api.get<StudentCertificate>(`/api/student/certificates/${id}`, undefined, signal),
    retry: false,
    // Revocation is live: re-read while the page is open
    refetchInterval: 30_000,
  });

export const useClaimPreview = (token: string) =>
  useQuery({
    queryKey: ['claim', token],
    queryFn: ({ signal }) => api.get<ClaimPreview>(`/api/auth/claims/${token}`, undefined, signal),
    retry: false,
  });

export function useRedeemClaim() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (token: string) =>
      api.post<{ institutionName: string; certificates: number }>('/api/student/claims', {
        token,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: studentKeys.all }),
  });
}

// ── Institution side: claim invitations for a recipient ──
export interface ClaimList {
  claimed: boolean;
  claimedAt: string | null;
  invitations: ClaimInvitationView[];
}
export const claimKeys = (recipientId: string) => ['claim-invitations', recipientId] as const;

export const useClaimInvitations = (recipientId: string, enabled: boolean) =>
  useQuery({
    queryKey: claimKeys(recipientId),
    queryFn: ({ signal }) =>
      api.get<ClaimList>(`/api/recipients/${recipientId}/claim-invitations`, undefined, signal),
    enabled,
  });

export function useCreateClaimInvitation(recipientId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      api.post<{ id: string; token: string; url: string; expiresAt: string }>(
        `/api/recipients/${recipientId}/claim-invitations`,
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: claimKeys(recipientId) }),
  });
}

export function useInvalidateClaimInvitation(recipientId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete<void>(`/api/recipients/claim-invitations/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: claimKeys(recipientId) }),
  });
}
