import {
  certIdHash as hashOfCode,
  type AnalysisCheck,
  type AnalysisVerdict,
  type BlockchainProof,
  type CheckStatus,
  type SecurityAnalysis,
  type TransactionProof,
} from '@certichain/shared';
import {
  getRegistryContext,
  targetOfRecord,
  type RegistryContext,
} from '../../blockchain/registries';
import type { OnchainCertificate } from '../../blockchain/registry-reader';
import { prisma } from '../../db/prisma';
import { todayDate } from '../../lib/dates';
import { getPublicProof } from './proof.service';

/**
 * Certificate Security Analysis for public verification. Each check is judged only from evidence
 * this server read just now (the chain through the Proof Explorer, the registry's own state, and
 * CertiChain's records); what could not be read is "Unavailable", what was not supplied is "Not
 * checked". The verdict follows from the checks; there are no scores. Unknown never means fraud,
 * a certificate ID alone never proves the PDF, and present-day wallet permissions are never used
 * as evidence of past authorisation.
 */
const rowSelect = {
  id: true,
  code: true,
  status: true,
  anchoredAt: true,
  expiryDate: true,
  dataHash: true,
  fileHash: true,
  chainId: true,
  contractAddress: true,
  revokedAt: true,
  institution: {
    select: { name: true, isDemo: true, status: true, onchainIssuerId: true },
  },
} as const;

type Row = NonNullable<Awaited<ReturnType<typeof find>>>;
const find = (where: { code: string } | { fileHash: string }) =>
  prisma.certificate.findUnique({ where, select: rowSelect });

const DISCLAIMER =
  'This report summarises evidence read from the blockchain and CertiChain’s records at the time shown. It is not a legal determination. “No matching record” does not by itself mean a certificate is fraudulent.';

const visible = (r: Row | null): r is Row =>
  !!r && r.anchoredAt !== null && (r.status === 'ISSUED' || r.status === 'REVOKED');

const check = (
  id: AnalysisCheck['id'],
  title: string,
  status: CheckStatus,
  explanation: string,
  evidence: string[] = [],
): AnalysisCheck => ({ id, title, status, explanation, evidence });

const short = (h: string | null) => (h ? `${h.slice(0, 10)}…${h.slice(-6)}` : '—');
const FROM_PROOF: Record<TransactionProof['status'], CheckStatus> = {
  CONFIRMED: 'PASSED',
  PENDING: 'WARNING',
  UNAVAILABLE: 'UNAVAILABLE',
  FAILED: 'FAILED',
  MISMATCH: 'FAILED',
  NOT_RECORDED: 'FAILED',
};

function txEvidence(tx: TransactionProof): string[] {
  return [
    tx.txHash && `Transaction ${short(tx.txHash)}`,
    tx.blockNumber && `Block ${tx.blockNumber}`,
    tx.confirmations !== null && `${tx.confirmations} confirmations`,
  ].filter((v): v is string => !!v);
}

async function authorizationCheck(
  ctx: RegistryContext | null,
  row: Row,
  tx: TransactionProof,
): Promise<AnalysisCheck> {
  const title = 'Issuer authorisation at the time of issuance';
  if (!tx.verified || !tx.signer || !tx.blockNumber) {
    return check(
      'authorization',
      title,
      'NOT_CHECKED',
      'The issuance transaction was not verified, so the authorisation behind it was not examined.',
    );
  }
  if (tx.signingMethod !== 'WALLET') {
    return check(
      'authorization',
      title,
      'NOT_CHECKED',
      'This certificate was sent by CertiChain’s relayer. Historical grants of that role are not checked here, and current permissions are never used as proof of past authorisation.',
      [`Sent by ${short(tx.signer)}`],
    );
  }
  if (!ctx) {
    return check('authorization', title, 'UNAVAILABLE', 'The registry could not be read.');
  }
  try {
    const at = await ctx.reader.authorizationAt(tx.signer, Number(tx.blockNumber));
    const issuer = row.institution.onchainIssuerId.toLowerCase();
    const ev = [`Wallet ${short(tx.signer)}`, `Issued in block ${tx.blockNumber}`];
    if (!at) {
      return check(
        'authorization',
        title,
        'WARNING',
        'The registry’s event history shows no authorisation for this wallet at or before the issuance block.',
        ev,
      );
    }
    ev.push(`Authorisation event in block ${at.blockNumber}`);
    if (at.issuerId === issuer && (at.permissions & 1) === 1) {
      return check(
        'authorization',
        title,
        'PASSED',
        'The registry’s own event history shows this wallet was authorised to issue for this institution when the certificate was issued.',
        ev,
      );
    }
    return check(
      'authorization',
      title,
      'FAILED',
      'The latest authorisation event before issuance does not allow this wallet to issue for this institution.',
      ev,
    );
  } catch {
    return check(
      'authorization',
      title,
      'UNAVAILABLE',
      'The registry’s event history could not be read just now, so no conclusion is drawn.',
    );
  }
}

async function analyseRecord(
  row: Row,
  other: Row | null,
  input: { code: boolean; fileHash: string | null },
): Promise<Omit<SecurityAnalysis, 'inputs' | 'generatedAt' | 'disclaimer' | 'reports'>> {
  const proof: BlockchainProof = await getPublicProof(row.code);
  const target = targetOfRecord(row.chainId, row.contractAddress);
  let ctx: RegistryContext | null = null;
  if (target) {
    try {
      ctx = await getRegistryContext(target);
    } catch {
      ctx = null;
    }
  }
  const issuance = proof.issuance;
  const issuer = row.institution.onchainIssuerId.toLowerCase();

  // The registry's own current state for this certificate and issuer (best-effort, never guessed)
  let onchain: OnchainCertificate | null = null;
  let suspended: boolean | null = null;
  let readFailed = false;
  if (ctx) {
    try {
      onchain = await ctx.reader.getCertificate(hashOfCode(row.code));
      suspended = await ctx.reader.isIssuerSuspended(issuer);
    } catch {
      readFailed = true;
    }
  }
  const exists = !!onchain && onchain.issuedAt > 0n;

  const checks: AnalysisCheck[] = [];
  checks.push(
    check(
      'record',
      'Certificate record',
      'PASSED',
      'CertiChain holds a record of this certificate.',
      [`Institution: ${row.institution.name}`],
    ),
  );
  checks.push(
    check(
      'registration',
      'Blockchain registration',
      FROM_PROOF[issuance.status],
      issuance.status === 'CONFIRMED'
        ? 'The certificate is registered on the blockchain.'
        : issuance.note,
      txEvidence(issuance),
    ),
  );
  checks.push(
    check(
      'receipt',
      'Transaction receipt',
      FROM_PROOF[issuance.status],
      issuance.status === 'CONFIRMED'
        ? 'The registering transaction succeeded and was sent to the certificate’s registry.'
        : issuance.status === 'UNAVAILABLE'
          ? 'The receipt could not be read just now, so no conclusion is drawn.'
          : issuance.note,
      [issuance.blockTimestamp && `Block time ${issuance.blockTimestamp}`].filter(
        (v): v is string => !!v,
      ),
    ),
  );
  checks.push(
    check(
      'events',
      'Contract event',
      issuance.verified
        ? 'PASSED'
        : issuance.status === 'UNAVAILABLE'
          ? 'UNAVAILABLE'
          : issuance.status === 'PENDING'
            ? 'WARNING'
            : 'FAILED',
      issuance.verified
        ? 'The registry emitted this certificate’s own issuance event, and its fingerprints match.'
        : issuance.status === 'UNAVAILABLE'
          ? 'The event could not be read just now.'
          : issuance.note,
      issuance.events.map((e) => `${e.name} (log ${e.logIndex})`),
    ),
  );

  const known = ctx && proof.registry.type !== 'UNKNOWN';
  let registryStatus: CheckStatus = 'UNAVAILABLE';
  let registryText = 'This certificate is on a registry this site is not configured to read.';
  if (known && readFailed) {
    registryText = 'The registry could not be read just now, so no conclusion is drawn.';
  } else if (known && onchain) {
    const consistent =
      exists &&
      onchain.fileHash.toLowerCase() === (row.fileHash ?? '').toLowerCase() &&
      onchain.dataHash.toLowerCase() === (row.dataHash ?? '').toLowerCase() &&
      onchain.issuerId.toLowerCase() === issuer;
    registryStatus = consistent ? 'PASSED' : 'FAILED';
    registryText = consistent
      ? 'The registry’s own record matches CertiChain’s fingerprints and issuer.'
      : 'The registry’s record and CertiChain’s record do not agree.';
  }
  checks.push(
    check(
      'registry',
      'Registry consistency',
      registryStatus,
      registryText,
      [
        proof.registry.chainName && `${proof.registry.chainName} (chain ${proof.registry.chainId})`,
        proof.registry.address && `Registry ${short(proof.registry.address)}`,
        `Registry type: ${proof.registry.type.toLowerCase()}`,
      ].filter((v): v is string => !!v),
    ),
  );

  // PDF integrity: only ever judged from a fingerprint the verifier supplied
  let pdfMatches: boolean | null = null;
  if (!input.fileHash) {
    checks.push(
      check(
        'pdf',
        'PDF integrity',
        'NOT_CHECKED',
        'Only the certificate ID was provided, so the PDF was not compared. The ID alone cannot show that a PDF is unmodified.',
      ),
    );
  } else {
    const registered = (onchain?.fileHash ?? row.fileHash ?? '').toLowerCase();
    pdfMatches = input.fileHash.toLowerCase() === registered;
    const differentCert = !pdfMatches && other && other.id !== row.id ? other.code : null;
    checks.push(
      check(
        'pdf',
        'PDF integrity',
        pdfMatches ? (issuance.verified ? 'PASSED' : 'WARNING') : 'FAILED',
        pdfMatches
          ? issuance.verified
            ? 'The PDF’s fingerprint, computed on the verifier’s device, exactly matches the registered original.'
            : 'The fingerprint matches CertiChain’s record, but the blockchain evidence behind it is not confirmed.'
          : differentCert
            ? `This PDF is not this certificate’s original: it matches a different certificate (${differentCert}).`
            : 'This PDF does not match the registered original. It may have been edited, re-saved or exported again.',
        [`Provided ${short(input.fileHash)}`, `Registered ${short(registered)}`],
      ),
    );
  }

  const chainRevoked = !!onchain && onchain.revokedAt > 0n;
  const dbRevoked = row.status === 'REVOKED' || row.revokedAt !== null;
  let revStatus: CheckStatus = 'PASSED';
  let revText = 'The registry shows no revocation for this certificate.';
  if (readFailed || (!onchain && !!ctx) || !ctx) {
    revStatus = 'UNAVAILABLE';
    revText = 'The registry could not be read just now, so revocation could not be checked.';
  } else if (chainRevoked) {
    revStatus = 'FAILED';
    revText = 'The registry shows this certificate was revoked by its issuer.';
  } else if (dbRevoked) {
    revStatus = 'WARNING';
    revText =
      'The issuer has requested revocation, but it is not on the blockchain yet; the registry still shows the certificate as active.';
  }
  checks.push(
    check(
      'revocation',
      'Revocation',
      revStatus,
      revText,
      proof.revocation ? txEvidence(proof.revocation) : [],
    ),
  );

  const expired = row.expiryDate !== null && row.expiryDate < todayDate();
  checks.push(
    check(
      'expiry',
      'Expiry',
      expired ? 'WARNING' : 'NOT_CHECKED',
      row.expiryDate === null
        ? 'This certificate has no expiry date.'
        : expired
          ? 'The expiry date has passed according to CertiChain’s record. Expiry is not stored on the blockchain, so this is CertiChain’s record rather than independent proof.'
          : 'Not expired according to CertiChain’s record. Expiry is not stored on the blockchain, so it cannot be independently verified.',
      row.expiryDate ? [`Expiry date ${row.expiryDate.toISOString().slice(0, 10)}`] : [],
    ),
  );

  let issuerStatus: CheckStatus = 'PASSED';
  let issuerText =
    'The issuing institution is approved by CertiChain and not suspended on the registry.';
  if (suspended === true) {
    issuerStatus = 'FAILED';
    issuerText = 'The registry shows this issuer is suspended.';
  } else if (row.institution.status !== 'APPROVED') {
    issuerStatus = 'WARNING';
    issuerText = 'The issuing institution is not currently approved by CertiChain.';
  } else if (suspended === null) {
    issuerStatus = 'UNAVAILABLE';
    issuerText = 'The registry could not be read, so the issuer’s on-chain standing is unknown.';
  } else if (row.institution.isDemo) {
    issuerStatus = 'WARNING';
    issuerText =
      'Demo institution: an unverified sandbox account issuing test data, not a real credential.';
  }
  checks.push(
    check('issuer', 'Issuer trust', issuerStatus, issuerText, [
      `Institution status: ${row.institution.status.toLowerCase()}`,
      row.institution.isDemo ? 'Sandbox (demo) institution' : 'Production institution',
    ]),
  );
  checks.push(await authorizationCheck(ctx, row, issuance));

  // Verdict from the evidence, strongest concern first
  const failed = (id: AnalysisCheck['id']) => checks.find((c) => c.id === id)?.status === 'FAILED';
  let verdict: AnalysisVerdict;
  let headline: string;
  let summary: string;
  // The registry's own state (a plain contract read) is stronger evidence of revocation than the
  // receipt/log lookups behind the issuance check, which public RPCs often fail or prune. A revoked
  // reading can never make a certificate look valid, so it is reported even when those lookups fail.
  if ((issuance.status === 'UNAVAILABLE' || readFailed) && !chainRevoked) {
    verdict = 'INCONCLUSIVE';
    headline = 'The blockchain could not be read';
    summary =
      'CertiChain holds a record of this certificate, but the blockchain could not be read just now. No verdict is given either way; try again shortly.';
  } else if (issuance.status === 'PENDING' && !chainRevoked) {
    verdict = 'PENDING';
    headline = 'Registration is still being confirmed';
    summary =
      'The certificate’s transaction has not finished confirming on the blockchain yet. Check again in a few minutes.';
  } else if (failed('registration') || failed('registry') || failed('events')) {
    verdict = 'INCONSISTENT';
    headline = 'The records do not agree';
    summary =
      'CertiChain’s record and the blockchain disagree about this certificate. It is not being treated as verified; contact the issuing institution.';
  } else if (pdfMatches === false) {
    verdict = 'MODIFIED';
    headline = 'This PDF does not match the registered original';
    summary =
      'The certificate ID is registered, but the PDF you provided is not the file that was registered. It may have been edited, re-saved or exported again; compare it with the institution’s original.';
  } else if (chainRevoked) {
    verdict = 'REVOKED';
    headline = 'This certificate has been revoked';
    summary =
      'The issuing institution revoked this certificate on the blockchain. It is no longer valid.';
  } else if (dbRevoked) {
    // Not proven on the chain yet, so not a revoked verdict; but never a pass either
    verdict = 'INCONCLUSIVE';
    headline = 'Revocation requested, not yet on the blockchain';
    summary =
      'The issuing institution has asked to revoke this certificate and the blockchain has not caught up. Do not rely on it; contact the institution or check again later.';
  } else if (expired) {
    verdict = 'EXPIRED';
    headline = 'This certificate has expired';
    summary =
      'It is registered on the blockchain and was not revoked, but its expiry date has passed according to CertiChain’s record.';
  } else if (pdfMatches) {
    verdict = 'ORIGINAL';
    headline = 'Original, unmodified certificate';
    summary =
      'The certificate is registered on the blockchain, has not been revoked, and the PDF you provided exactly matches the registered original.';
  } else {
    verdict = 'REGISTERED_ID_ONLY';
    headline = 'Registered and not revoked (PDF not checked)';
    summary =
      'The certificate ID is registered on the blockchain and has not been revoked. Because no PDF was provided, this does not show that a particular PDF is genuine; upload it to check.';
  }
  return {
    verdict,
    headline,
    summary,
    demo: row.institution.isDemo,
    code: row.code,
    institutionName: row.institution.name,
    checks,
  };
}

/** Public analysis from a certificate ID, a PDF fingerprint (hashed on the verifier's device), or both. */
export async function analysePublicly(input: {
  code?: string;
  fileHash?: string;
}): Promise<SecurityAnalysis> {
  const fileHash = input.fileHash?.toLowerCase() ?? null;
  const byCode = input.code ? await find({ code: input.code }) : null;
  const byFile = fileHash ? await find({ fileHash }) : null;
  const primary = input.code ? byCode : byFile;
  const base = {
    inputs: { certificateId: !!input.code, pdfFingerprint: !!fileHash },
    generatedAt: new Date().toISOString(),
    disclaimer: DISCLAIMER,
  };

  if (!visible(primary)) {
    // Unanchored or unknown records are indistinguishable here, exactly as in public verification
    const other = visible(byFile) ? byFile : null;
    const checks: AnalysisCheck[] = [
      check(
        'record',
        'Certificate record',
        'WARNING',
        'No matching certificate was found in CertiChain.',
        input.code ? [`Certificate ID ${input.code}`] : [],
      ),
    ];
    if (fileHash) {
      checks.push(
        check(
          'pdf',
          'PDF integrity',
          'WARNING',
          other
            ? `The PDF’s fingerprint belongs to a different certificate (${other.code}), not the ID you entered.`
            : 'This PDF’s fingerprint is not registered with CertiChain. It may be an edited copy, or a document that was never issued through CertiChain.',
          [`Provided ${short(fileHash)}`],
        ),
      );
    }
    for (const [id, title] of [
      ['registration', 'Blockchain registration'],
      ['revocation', 'Revocation'],
      ['issuer', 'Issuer trust'],
    ] as const) {
      checks.push(check(id, title, 'NOT_CHECKED', 'There is no matching record to check.'));
    }
    return {
      ...base,
      verdict: 'UNKNOWN',
      headline: 'No matching record found',
      summary:
        'CertiChain has no record of this certificate. That is not proof of fraud: the ID may be mistyped, the document may come from another system, or an issued PDF may have been altered. Ask the issuer to confirm.',
      demo: false,
      code: null,
      institutionName: null,
      checks,
      reports: 0,
    } satisfies Omit<SecurityAnalysis, never>;
  }

  const result = await analyseRecord(primary, visible(byFile) ? byFile : null, {
    code: !!input.code,
    fileHash,
  });
  const reports = await prisma.suspiciousReport.count({ where: { certificateId: primary.id } });
  return { ...base, ...result, reports };
}
