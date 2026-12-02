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

export function useTemplate(id: string) {
  return useQuery({
    queryKey: [...templateKeys.all, id],
    queryFn: ({ signal }) => api.get<Template>(`/api/templates/${id}`, undefined, signal),
    staleTime: 0,
  });
}

export function useCreateFromStarter() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { key: string; name?: string }) =>
      api.post<Template>('/api/templates/from-starter', input),
    onSuccess: () => qc.invalidateQueries({ queryKey: templateKeys.all }),
  });
}

export function useDuplicateTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post<Template>(`/api/templates/${id}/duplicate`),
    onSuccess: () => qc.invalidateQueries({ queryKey: templateKeys.all }),
  });
}

export function useUploadAsset() {
  return useMutation({
    mutationFn: (file: Blob) =>
      api.postFile<{ id: string; mimeType: string; sizeBytes: number }>(
        '/api/templates/assets',
        file,
      ),
  });
}

export function useUploadBackground() {
  return useMutation({
    mutationFn: (file: Blob) =>
      api.postFile<{ id: string; width: number; height: number; kind: string }>(
        '/api/templates/assets?kind=background',
        file,
      ),
  });
}

export function useImportBackground() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { assetId: string; name?: string; fit?: 'contain' | 'cover' | 'fill' }) =>
      api.post<Template>('/api/templates/import-background', input),
    onSuccess: () => qc.invalidateQueries({ queryKey: templateKeys.all }),
  });
}
