import type { SecurityAnalysis, SuspiciousReportResult, REPORT_REASONS } from '@certichain/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

export interface AnalysisInput {
  code?: string;
  /** SHA-256 of the PDF, computed on the verifier's device. The file itself is never sent. */
  fileHash?: string;
}

export function useAnalysis(input: AnalysisInput, enabled: boolean) {
  return useQuery({
    queryKey: ['analysis', input.code ?? '', input.fileHash ?? ''],
    queryFn: ({ signal }) =>
      api.get<SecurityAnalysis>(
        '/api/public/verify/analysis',
        { code: input.code, fileHash: input.fileHash },
        signal,
      ),
    enabled,
    retry: false,
    staleTime: 15_000,
    gcTime: 0,
  });
}

export function useReportSuspicious() {
  return useMutation({
    mutationFn: (
      body: AnalysisInput & { reason: (typeof REPORT_REASONS)[number]; note?: string },
    ) => api.post<SuspiciousReportResult>('/api/public/verify/report', body),
  });
}

/** The downloadable report: only what the analysis itself returned (no recipient details, no PDF). */
export function reportFile(a: SecurityAnalysis) {
  const body = {
    report: 'CertiChain certificate security analysis',
    generatedAt: a.generatedAt,
    certificateId: a.code,
    institution: a.institutionName,
    demo: a.demo,
    inputsProvided: a.inputs,
    verdict: a.verdict,
    headline: a.headline,
    summary: a.summary,
    checks: a.checks,
    verifierReportsOnRecord: a.reports,
    disclaimer: a.disclaimer,
  };
  return new Blob([JSON.stringify(body, null, 2)], { type: 'application/json' });
}
