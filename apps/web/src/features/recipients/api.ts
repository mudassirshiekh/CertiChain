import type { CreateRecipientInput, UpdateRecipientInput } from '@certichain/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { Paginated, Recipient } from '@/lib/types';

export const recipientKeys = {
  all: ['recipients'] as const,
  list: (q: { page: number; pageSize: number; search?: string }) =>
    ['recipients', 'list', q] as const,
};

export function useRecipients(
  q: { page: number; pageSize: number; search?: string },
  enabled = true,
) {
  return useQuery({
    queryKey: recipientKeys.list(q),
    queryFn: ({ signal }) => api.get<Paginated<Recipient>>('/api/recipients', q, signal),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useSaveRecipient() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      input,
    }: {
      id?: string;
      input: CreateRecipientInput | UpdateRecipientInput;
    }) =>
      id
        ? api.patch<Recipient>(`/api/recipients/${id}`, input)
        : api.post<Recipient>('/api/recipients', input),
    onSuccess: () => qc.invalidateQueries({ queryKey: recipientKeys.all }),
  });
}

export function useDeleteRecipient() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/api/recipients/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: recipientKeys.all }),
  });
}
