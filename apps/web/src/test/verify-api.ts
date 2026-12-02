import { http, HttpResponse } from 'msw';
import { chainSettings } from '@/lib/chain';
import { API, apiError, server } from './server';

/** A public verification answer as the API sends it: an approved, active, non-demo record. */
export function certificateAnswer(code: string, extra: Record<string, unknown> = {}) {
  const main = chainSettings()!;
  return {
    certificate: {
      code,
      status: 'VALID',
      demo: false,
      institutionStanding: 'VERIFIED',
      institutionName: 'Alpha University',
      institutionSlug: null,
      registry: { chainId: main.chainId, address: main.registryAddress },
      ...extra,
    },
  };
}

const paths = (code: string, fileHash: string) => [
  API(`/api/public/verify/certificates/${code}`),
  API(`/api/public/verify/files/${fileHash}`),
];

/** The same answer to the ID lookup and the PDF fingerprint lookup. */
export function mockVerifyApi(code: string, fileHash: string, extra: Record<string, unknown> = {}) {
  server.use(
    ...paths(code, fileHash).map((p) =>
      http.get(p, () => HttpResponse.json(certificateAnswer(code, extra))),
    ),
  );
}

export function mockVerifyApiFailure(
  code: string,
  fileHash: string,
  answer: () => Response | Promise<Response>,
) {
  server.use(...paths(code, fileHash).map((p) => http.get(p, answer)));
}

export const noPublicRecord = () => apiError(404, 'NOT_FOUND', 'No issued certificate matches.');
