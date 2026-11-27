import type {
  CertificateListQuery,
  CreateCertificateInput,
  ReissueCertificateInput,
} from '@certichain/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { Certificate, CertificateDetail, Paginated } from '@/lib/types';

export type CertificateFilters = Partial<CertificateListQuery>;

export const certificateKeys = {
  all: ['certificates'] as const,
  list: (f: CertificateFilters) => ['certificates', 'list', f] as const,
  detail: (id: string) => ['certificates', 'detail', id] as const,
};

export function useCertificates(filters: CertificateFilters, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: certificateKeys.list(filters),
    queryFn: ({ signal }) => api.get<Paginated<Certificate>>('/api/certificates', filters, signal),
    placeholderData: keepPreviousData,
    ...options,
  });
}

/** Certificate detail. Polls while blockchain work is still in progress. */
export function useCertificate(id: string) {
  return useQuery({
    queryKey: certificateKeys.detail(id),
    queryFn: ({ signal }) =>
      api.get<CertificateDetail>(`/api/certificates/${id}`, undefined, signal),
    refetchInterval: (q) => {
      const c = q.state.data;
      if (!c) return false;
      const inFlight =
        c.status === 'PENDING' ||
        (c.status === 'REVOKED' &&
          c.revocation &&
          !c.revocation.confirmedAt &&
          c.anchoring?.status !== 'FAILED');
      return inFlight ? 5000 : false;
    },
  });
}

function useInvalidate() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: certificateKeys.all });
}

export function useIssueCertificate() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: CreateCertificateInput) =>
      api.post<CertificateDetail>('/api/certificates', input),
    onSuccess: invalidate,
  });
}

export function useRevokeCertificate(id: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (reason: string) =>
      api.post<CertificateDetail>(`/api/certificates/${id}/revoke`, { reason }),
    onSuccess: invalidate,
  });
}

export function useReissueCertificate(id: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: ReissueCertificateInput) =>
      api.post<CertificateDetail>(`/api/certificates/${id}/reissue`, input),
    onSuccess: invalidate,
  });
}

export function useRetryAnchoring(id: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: () => api.post<CertificateDetail>(`/api/certificates/${id}/retry-anchor`),
    onSuccess: invalidate,
  });
}
