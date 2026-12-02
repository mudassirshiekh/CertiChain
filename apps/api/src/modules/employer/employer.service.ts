import {
  EMPLOYER_STATUSES,
  type AnalysisVerdict,
  type EmployerBatchResponse,
  type EmployerResult,
  type EmployerStatus,
  type EmployerVerifyInput,
  type SecurityAnalysis,
} from '@certichain/shared';
import { prisma } from '../../db/prisma';
import { standingOf } from '../institutions/profile.service';
import { analysePublicly } from '../proof/analysis.service';

/** Checks run a few at a time so one bulk request cannot monopolise the database or the RPC. */
const CONCURRENCY = 4;

const LIMITATIONS = [
  'Each result summarises evidence read from the blockchain and CertiChain’s records at the time shown. It is not a legal determination or a background check.',
  'A credential is only treated as valid when its record is registered on the blockchain and has not been revoked or expired. Demo (sandbox) credentials are test data and are never treated as valid.',
  '“No matching record” and “Could not be checked” are not findings of fraud. The ID may be mistyped, the credential may come from another system, or the network may have been unreachable.',
  'Confirming that a PDF is the original needs its fingerprint, which is computed on your device. Without it, only the registration of the ID is checked, not any particular document.',
  'Verification does not confirm who is holding a credential. Confirm identity separately with the candidate.',
];

const VERDICT_STATUS: Record<AnalysisVerdict, EmployerStatus | 'VALIDISH'> = {
  ORIGINAL: 'VALIDISH',
  REGISTERED_ID_ONLY: 'VALIDISH',
  MODIFIED: 'MODIFIED',
  REVOKED: 'REVOKED',
  EXPIRED: 'EXPIRED',
  PENDING: 'PENDING',
  UNKNOWN: 'UNKNOWN',
  INCONSISTENT: 'INCONCLUSIVE',
  INCONCLUSIVE: 'INCONCLUSIVE',
};

export function employerStatus(
  a: Pick<SecurityAnalysis, 'verdict' | 'demo' | 'checks'>,
): EmployerStatus {
  const s = VERDICT_STATUS[a.verdict];
  if (s !== 'VALIDISH') return s;
  if (a.demo) return 'DEMO'; // sandbox is never a real achievement
  // An intact record is only valid while the issuer's standing is positively established
  const trusted = a.checks.some((c) => c.id === 'issuer' && c.status === 'PASSED');
  return trusted ? 'VALID' : 'INCONCLUSIVE';
}

async function mapPool<T, R>(items: T[], size: number, fn: (item: T, i: number) => Promise<R>) {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!, i);
      }
    }),
  );
  return out;
}

/** Only records the public already sees (anchored, issued or revoked) are described. */
async function context(code: string) {
  const row = await prisma.certificate.findFirst({
    where: { code, anchoredAt: { not: null }, status: { in: ['ISSUED', 'REVOKED'] } },
    select: {
      chainId: true,
      contractAddress: true,
      txHash: true,
      revokeTxHash: true,
      institution: {
        select: {
          name: true,
          isDemo: true,
          status: true,
          onchainSuspended: true,
          slug: true,
          publicProfileEnabled: true,
        },
      },
    },
  });
  if (!row) return { institution: null, chain: null };
  return {
    institution: {
      name: row.institution.name,
      standing: standingOf(row.institution),
      profileSlug: row.institution.publicProfileEnabled ? row.institution.slug : null,
    },
    chain:
      row.chainId !== null && row.contractAddress
        ? {
            chainId: row.chainId,
            registryAddress: row.contractAddress.toLowerCase(),
            issueTxHash: row.txHash,
            revokeTxHash: row.revokeTxHash,
          }
        : null,
  };
}

async function verifyOne(
  item: EmployerVerifyInput['items'][number],
  index: number,
): Promise<EmployerResult> {
  const base = {
    index,
    label: item.label ?? null,
    inputCode: item.code ?? null,
    pdfProvided: !!item.fileHash,
  };
  try {
    // The existing analysis does every blockchain read and decides; nothing is re-implemented here
    const analysis = await analysePublicly({ code: item.code, fileHash: item.fileHash });
    const ctx = analysis.code ? await context(analysis.code) : { institution: null, chain: null };
    return {
      ...base,
      status: employerStatus(analysis),
      pdfMatched: analysis.verdict === 'ORIGINAL',
      analysis,
      code: analysis.code,
      institution: ctx.institution,
      chain: ctx.chain,
      error: null,
    };
  } catch {
    // Never invent a result: say plainly that this one could not be checked
    return {
      ...base,
      status: 'INCONCLUSIVE',
      pdfMatched: false,
      analysis: null,
      code: null,
      institution: null,
      chain: null,
      error: 'This credential could not be checked right now. Please try again later.',
    };
  }
}

export async function verifyBatch(input: EmployerVerifyInput): Promise<EmployerBatchResponse> {
  // The same ID + fingerprint pair is checked once and shared by its duplicates
  const unique = new Map<string, number>();
  const work: EmployerVerifyInput['items'] = [];
  const slot = input.items.map((it) => {
    const key = `${it.code ?? ''}|${it.fileHash ?? ''}`;
    if (!unique.has(key)) {
      unique.set(key, work.length);
      work.push(it);
    }
    return unique.get(key)!;
  });
  const checked = await mapPool(work, CONCURRENCY, (it, i) => verifyOne(it, i));
  const results = input.items.map((it, i) => ({
    ...checked[slot[i]!]!,
    index: i,
    label: it.label ?? null,
  }));
  const summary = Object.fromEntries(EMPLOYER_STATUSES.map((s) => [s, 0])) as Record<
    EmployerStatus,
    number
  >;
  for (const r of results) summary[r.status] += 1;
  return { generatedAt: new Date().toISOString(), results, summary, limitations: LIMITATIONS };
}
