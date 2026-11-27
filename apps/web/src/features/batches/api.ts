import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { Batch, BatchDetail, BatchValidation, Paginated } from '@/lib/types';
import { certificateKeys } from '../certificates/api';

export const batchKeys = {
  all: ['batches'] as const,
  list: (page: number) => ['batches', 'list', page] as const,
  detail: (id: string) => ['batches', 'detail', id] as const,
};

export function useBatches(page: number) {
  return useQuery({
    queryKey: batchKeys.list(page),
    queryFn: ({ signal }) =>
      api.get<Paginated<Batch>>('/api/batches', { page, pageSize: 20 }, signal),
    placeholderData: keepPreviousData,
  });
}

/** Batch progress; polls while certificates are still being generated or anchored. */
export function useBatch(id: string) {
  return useQuery({
    queryKey: batchKeys.detail(id),
    queryFn: ({ signal }) => api.get<BatchDetail>(`/api/batches/${id}`, undefined, signal),
    refetchInterval: (q) => (q.state.data?.status === 'PROCESSING' ? 4000 : false),
  });
}

export function useValidateBatch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ file, templateId }: { file: File; templateId?: string }) => {
      const form = new FormData();
      form.append('file', file);
      if (templateId) form.append('templateId', templateId);
      return api.post<BatchValidation>('/api/batches/validate', form);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: batchKeys.all }),
  });
}

export function useConfirmBatch(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (skipInvalid: boolean) =>
      api.post<BatchDetail>(`/api/batches/${id}/confirm`, { skipInvalid }),
    onSuccess: (data) => {
      qc.setQueryData(batchKeys.detail(id), data);
      void qc.invalidateQueries({ queryKey: batchKeys.all });
      void qc.invalidateQueries({ queryKey: certificateKeys.all });
    },
  });
}
