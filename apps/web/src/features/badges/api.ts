import type {
  BadgeAwardView,
  BadgeDefinitionView,
  PublicBadge,
  StudentBadge,
  createBadgeSchema,
} from '@certichain/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { z } from 'zod';
import { api } from '@/lib/api';

export type BadgeInput = z.input<typeof createBadgeSchema>;

export const badgeKeys = {
  all: ['badges'] as const,
  awards: (id: string) => ['badges', 'awards', id] as const,
  mine: ['student', 'badges'] as const,
  public: (code: string) => ['public-badge', code] as const,
};

export const useBadges = () =>
  useQuery({
    queryKey: badgeKeys.all,
    queryFn: async ({ signal }) =>
      (await api.get<{ data: BadgeDefinitionView[] }>('/api/badges', undefined, signal)).data,
  });

export const useBadgeAwards = (id: string | null) =>
  useQuery({
    queryKey: badgeKeys.awards(id ?? ''),
    enabled: id !== null,
    queryFn: async ({ signal }) =>
      (await api.get<{ data: BadgeAwardView[] }>(`/api/badges/${id}/awards`, undefined, signal))
        .data,
  });

export function useSaveBadge() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      body,
    }: {
      id?: string;
      body: Partial<Omit<BadgeInput, 'category'>> & { category?: string; status?: string };
    }) =>
      id
        ? api.patch<BadgeDefinitionView>(`/api/badges/${id}`, body)
        : api.post<BadgeDefinitionView>('/api/badges', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: badgeKeys.all }),
  });
}

export function useUploadBadgeImage() {
  return useMutation({
    mutationFn: (file: Blob) =>
      api.postFile<{ id: string; url: string }>('/api/badges/images', file),
  });
}

export function useAwardBadge(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { recipientIds: string[]; certificateId?: string }) =>
      api.post<{ awarded: BadgeAwardView[]; skipped: { recipientId: string; reason: string }[] }>(
        `/api/badges/${id}/awards`,
        body,
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: badgeKeys.all }),
  });
}

export function useRevokeAward() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      api.post<BadgeAwardView>(`/api/badges/awards/${id}/revoke`, { reason }),
    onSuccess: () => qc.invalidateQueries({ queryKey: badgeKeys.all }),
  });
}

export const useStudentBadges = () =>
  useQuery({
    queryKey: badgeKeys.mine,
    queryFn: async ({ signal }) =>
      (await api.get<{ data: StudentBadge[] }>('/api/student/badges', undefined, signal)).data,
  });

export function useShareConsent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, consent }: { id: string; consent: boolean }) =>
      api.put<StudentBadge>(`/api/student/badges/${id}/share-consent`, { consent }),
    onSuccess: () => qc.invalidateQueries({ queryKey: badgeKeys.mine }),
  });
}

export const usePublicBadge = (code: string) =>
  useQuery({
    queryKey: badgeKeys.public(code),
    queryFn: ({ signal }) =>
      api.get<PublicBadge>(`/api/public/badges/${encodeURIComponent(code)}`, undefined, signal),
    retry: false,
    // A badge can be revoked at any time: never show an earlier visit's answer
    staleTime: 0,
    gcTime: 0,
  });
