import type { BlockchainProof, CertificateTimeline } from '@certichain/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

export type ProofSource = { kind: 'institution'; id: string } | { kind: 'public'; code: string };

export function useProof(source: ProofSource, enabled = true) {
  const url =
    source.kind === 'institution'
      ? `/api/certificates/${source.id}/proof`
      : `/api/public/verify/certificates/${encodeURIComponent(source.code)}/proof`;
  return useQuery({
    queryKey: ['proof', url],
    queryFn: ({ signal }) => api.get<BlockchainProof>(url, undefined, signal),
    enabled,
    retry: false,
    staleTime: 15_000,
  });
}

export function useTimeline(source: ProofSource, enabled = true) {
  const url =
    source.kind === 'institution'
      ? `/api/certificates/${source.id}/timeline`
      : `/api/public/verify/certificates/${encodeURIComponent(source.code)}/timeline`;
  return useQuery({
    queryKey: ['timeline', url],
    queryFn: ({ signal }) => api.get<CertificateTimeline>(url, undefined, signal),
    enabled,
    retry: false,
    staleTime: 15_000,
  });
}
