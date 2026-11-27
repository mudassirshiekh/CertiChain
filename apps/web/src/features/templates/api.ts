import type { CreateTemplateInput, UpdateTemplateInput } from '@certichain/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { Template } from '@/lib/types';

export const templateKeys = { all: ['templates'] as const };

export function useTemplates() {
  return useQuery({
    queryKey: templateKeys.all,
    queryFn: async ({ signal }) =>
      (await api.get<{ data: Template[] }>('/api/templates', undefined, signal)).data,
    staleTime: 60_000,
  });
}

export function useSaveTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      input,
    }: {
      id?: string;
      input: CreateTemplateInput | UpdateTemplateInput;
    }) =>
      id
        ? api.patch<Template>(`/api/templates/${id}`, input)
        : api.post<Template>('/api/templates', input),
    onSuccess: () => qc.invalidateQueries({ queryKey: templateKeys.all }),
  });
}

export function useDeleteTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/api/templates/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: templateKeys.all }),
  });
}
