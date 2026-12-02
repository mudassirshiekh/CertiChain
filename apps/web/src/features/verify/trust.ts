import { certIdHash } from '@certichain/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import type { ChainSettings, OnchainRecord } from '@/lib/chain';
import { api, isApiError } from '@/lib/api';
import { failureKind, withDeadline, type FailureKind } from '@/lib/availability';

/**
 * Fail-closed classification of a public verification result.
 *
 * The blockchain proves *integrity*: this ID or file fingerprint is registered, and whether it was
 * revoked there. It cannot say whether the issuer is a real, approved institution or a sandbox.
 * That is *authenticity*, and only a fresh, well-formed answer from CertiChain's server that matches
 * the record that was actually read can establish it. Anything missing means "not confirmed".
 */
const answerSchema = z.object({
  certificate: z.object({
    code: z.string(),
    status: z.enum(['VALID', 'EXPIRED', 'REVOKED']),
    demo: z.boolean(),
    // Absent from an older server: the record then stays unconfirmed
    institutionStanding: z
      .enum(['VERIFIED', 'PENDING', 'SUSPENDED', 'DEMO'])
      .optional()
      .catch(undefined),
    institutionName: z.string().optional(),
    institutionSlug: z.string().nullable().optional(),
    registry: z.object({ chainId: z.number(), address: z.string() }).nullable().optional(),
  }),
});

export type CertificateAnswer = z.infer<typeof answerSchema>['certificate'];

export type ServerEvidence =
  | { kind: 'checking' }
  /** `demo` keeps an earlier sandbox warning when a later check fails */
  | { kind: 'unavailable'; reason: FailureKind | 'invalid'; demo: boolean }
  /** The server answered that it has no public record */
  | { kind: 'unknown' }
  | { kind: 'confirmed'; certificate: CertificateAnswer };

const saysDemo = (c: CertificateAnswer | undefined) =>
  !!c && (c.demo || c.institutionStanding === 'DEMO');

export function useServerEvidence(lookup: { code: string } | { fileHash: string }) {
  const [kind, value] =
    'code' in lookup ? ['certificates', lookup.code] : ['files', lookup.fileHash];
  const queryKey = ['verify', 'meta', kind, value];
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) =>
      withDeadline(signal, async (s) => {
        const body = await api.get<unknown>(
          `/api/public/verify/${kind}/${encodeURIComponent(value)}`,
          undefined,
          s,
        );
        return answerSchema.parse(body).certificate;
      }),
    // Trust is never taken from an earlier visit: a status can change at any time
    staleTime: 0,
    gcTime: 0,
  });
  const qc = useQueryClient();
  const retry = async () => {
    await qc.cancelQueries({ queryKey });
    await qc.refetchQueries({ queryKey });
  };

  const failure = query.error ?? query.failureReason;
  let evidence: ServerEvidence;
  if (failure) {
    evidence =
      isApiError(failure) && failure.status === 404 && !saysDemo(query.data)
        ? { kind: 'unknown' }
        : {
            kind: 'unavailable',
            reason: failureKind(failure) ?? 'invalid',
            demo: saysDemo(query.data),
          };
  } else if (query.data) {
    evidence = { kind: 'confirmed', certificate: query.data };
  } else {
    evidence = { kind: 'checking' };
  }
  return { evidence, retry, retrying: query.isFetching };
}

export type Verdict =
  'genuine' | 'revoked' | 'demo' | 'checking' | 'unconfirmed' | 'expired' | 'untrusted';

export interface Classification {
  verdict: Verdict;
  /** 'server': CertiChain says sandbox. 'registry': only the registry holding it suggests so. */
  sandbox: 'server' | 'registry' | null;
  /** The server's record, only when it describes exactly the on-chain record that was read */
  matched: CertificateAnswer | null;
}

const sameRegistry = (s: ChainSettings, ref: { chainId: number; address: string }) =>
  s.chainId === ref.chainId && s.registryAddress.toLowerCase() === ref.address.toLowerCase();

export function classify(input: {
  record: OnchainRecord;
  /** keccak of the certificate ID under which the record was found */
  idHash: string | null;
  foundOn: ChainSettings;
  /** The registry for real credentials (the default one); others hold sandbox or historical records */
  primary: ChainSettings | undefined;
  server: ServerEvidence;
}): Classification {
  const { record, idHash, foundOn, primary, server } = input;
  const answer = server.kind === 'confirmed' ? server.certificate : null;
  const sameId =
    !!answer && !!idHash && certIdHash(answer.code).toLowerCase() === idHash.toLowerCase();
  const matched =
    sameId && answer.registry && sameRegistry(foundOn, answer.registry) ? answer : null;

  const secondary =
    !primary ||
    !sameRegistry(foundOn, { chainId: primary.chainId, address: primary.registryAddress });
  const sandbox =
    saysDemo(answer ?? undefined) || (server.kind === 'unavailable' && server.demo)
      ? 'server'
      : secondary && !(matched && !matched.demo)
        ? 'registry'
        : null;

  let verdict: Verdict;
  // Warnings come first: they never make a record look better than it is
  if (record.revokedAt || (sameId && answer.status === 'REVOKED')) verdict = 'revoked';
  else if (sandbox === 'server') verdict = 'demo';
  else if (server.kind === 'checking') verdict = 'checking';
  else if (!matched) verdict = 'unconfirmed';
  else if (matched.status === 'EXPIRED') verdict = 'expired';
  else if (!matched.institutionStanding) verdict = 'unconfirmed';
  else if (matched.institutionStanding !== 'VERIFIED') verdict = 'untrusted';
  else verdict = 'genuine';
  return { verdict, sandbox, matched };
}

/** Plain-language answer to "is the issuer who it claims to be, and does it stand by this?" */
export function authenticityText(c: Classification, server: ServerEvidence): string {
  if (c.sandbox === 'server') {
    return 'Not genuine: this is a sandbox (Demo Mode) record from an unverified institution.';
  }
  switch (c.verdict) {
    case 'genuine':
      return 'Confirmed: CertiChain reports an approved institution and an active certificate.';
    case 'revoked':
      return 'Not valid: the certificate was revoked.';
    case 'checking':
      return 'Checking the institution and certificate status with CertiChain’s server…';
    case 'expired':
      return 'Not currently valid: the institution’s record shows this certificate has expired.';
    case 'untrusted':
      return c.matched?.institutionStanding === 'SUSPENDED'
        ? 'Not confirmed: the issuing institution is currently suspended.'
        : 'Not confirmed: the issuing institution is not currently approved by CertiChain.';
    default:
      if (server.kind === 'unavailable') {
        return 'Not confirmed: CertiChain’s server is unavailable, so the institution, Demo status and current certificate status could not be checked.';
      }
      if (server.kind === 'unknown') {
        return 'Not confirmed: CertiChain has no public record that vouches for this blockchain entry.';
      }
      if (!c.matched) {
        return 'Not confirmed: CertiChain’s record does not match this blockchain entry.';
      }
      return 'Not confirmed: the institution’s standing was not reported.';
  }
}
