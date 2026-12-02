import {
  explorerTxUrl,
  type BlockchainProof,
  type CertificateTimeline,
  type LifecycleEvent,
  type TransactionProof,
} from '@certichain/shared';
import { prisma } from '../../db/prisma';
import { notFound } from '../../lib/errors';
import { NO_MATCH_MESSAGE } from '../verification/verification.service';
import { getInstitutionProof, getPublicProof } from './proof.service';

/**
 * Lifecycle timeline = recorded facts only. On-chain entries come from the Proof Explorer (verified
 * only when it verified them); off-chain entries come from the certificate row, its jobs and the
 * existing audit log. Nothing is inferred for records that predate an event: they just have fewer
 * entries, and `historyIncomplete` says so. The public timeline never carries actors or audit data.
 */
const rowSelect = {
  id: true,
  code: true,
  institutionId: true,
  batchId: true,
  fileHash: true,
  createdAt: true,
  anchoredAt: true,
  revokedAt: true,
  revocationReason: true,
  revokeConfirmedAt: true,
  txHash: true,
  revokeTxHash: true,
  file: { select: { createdAt: true } },
  revokedBy: { select: { name: true, role: true } },
  issuedBy: { select: { name: true, role: true } },
  replaces: { select: { code: true } },
  replacedBy: { select: { code: true, createdAt: true } },
} as const;

type Actor = { name: string; role: string } | null;

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

function ev(
  e: Partial<LifecycleEvent> & Pick<LifecycleEvent, 'id' | 'kind' | 'title' | 'at' | 'source'>,
): LifecycleEvent {
  return {
    verified: false,
    detail: null,
    actor: null,
    txHash: null,
    blockNumber: null,
    explorerUrl: null,
    relatedCode: null,
    ...e,
  };
}

function onChainEvent(
  kind: 'ISSUED_ON_CHAIN' | 'REVOKED_ON_CHAIN',
  title: string,
  tx: TransactionProof,
  fallbackAt: Date | null,
  actor: Actor,
): LifecycleEvent {
  const readable = tx.blockTimestamp !== null;
  return ev({
    id: kind,
    kind,
    title,
    // The chain's own block time when it was read; otherwise CertiChain's record, labelled as such
    at: tx.blockTimestamp ?? iso(fallbackAt),
    source: 'ONCHAIN',
    verified: tx.verified,
    detail: tx.verified
      ? null
      : readable
        ? tx.note
        : `Recorded by CertiChain; the chain could not confirm it just now. ${tx.note}`,
    actor,
    txHash: tx.txHash,
    blockNumber: tx.blockNumber,
    explorerUrl: tx.explorerUrl,
  });
}

async function build(
  row: NonNullable<Awaited<ReturnType<typeof load>>>,
  proof: BlockchainProof,
  scope: 'institution' | 'public',
): Promise<CertificateTimeline> {
  const events: LifecycleEvent[] = [];
  const institution = scope === 'institution';
  let offchainHistory = false;

  const jobs = await prisma.blockchainJob.findMany({
    where: { certificateIds: { has: row.id } },
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      type: true,
      signingMode: true,
      txHash: true,
      createdAt: true,
      submittedAt: true,
    },
  });
  const audits = institution
    ? await prisma.auditLog.findMany({
        where: {
          institutionId: row.institutionId,
          OR: [
            { entityId: row.id },
            ...(row.batchId ? [{ entityId: row.batchId }] : []),
            { metadata: { path: ['codes'], array_contains: row.code } },
          ],
        },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          action: true,
          createdAt: true,
          metadata: true,
          actor: { select: { name: true, role: true } },
        },
      })
    : [];
  const actorOf = (a: { actor: { name: string; role: string } | null }): Actor => a.actor;

  // Creation (and, for bulk uploads, the validated CSV)
  const created = audits.find((a) => a.action === 'CERTIFICATE_ISSUED');
  const confirmed = audits.find((a) => a.action === 'BATCH_CONFIRMED');
  events.push(
    ev({
      id: 'created',
      kind: 'CREATED',
      title: row.batchId ? 'Certificate created by bulk issuance' : 'Certificate created',
      at: iso(row.createdAt),
      source: 'OFFCHAIN',
      actor: institution
        ? ((created && actorOf(created)) ?? (confirmed && actorOf(confirmed)) ?? row.issuedBy)
        : null,
    }),
  );
  const validated = audits.find((a) => a.action === 'BATCH_VALIDATED');
  if (validated) {
    offchainHistory = true;
    events.push(
      ev({
        id: 'batch-validated',
        kind: 'BATCH_VALIDATED',
        title: 'CSV upload validated',
        at: iso(validated.createdAt),
        source: 'OFFCHAIN',
        actor: actorOf(validated),
      }),
    );
  }
  if (row.file && row.fileHash) {
    events.push(
      ev({
        id: 'fingerprint',
        kind: 'FINGERPRINTED',
        title: 'PDF generated and its SHA-256 fingerprint recorded',
        at: iso(row.file.createdAt),
        source: 'OFFCHAIN',
        detail: row.fileHash,
      }),
    );
  }

  // Wallet signature requests, transaction submissions (from the jobs; actors from the audit log)
  for (const job of jobs) {
    const revoke = job.type === 'REVOKE';
    if (job.signingMode === 'WALLET') {
      const attestation = audits.find(
        (a) =>
          a.action === 'CERTIFICATE_ATTESTATION_ISSUED' &&
          (a.metadata as { jobId?: string } | null)?.jobId === job.id,
      );
      if (revoke || attestation) {
        events.push(
          ev({
            id: `sign-${job.id}`,
            kind: 'SIGNATURE_REQUESTED',
            title: revoke
              ? 'Wallet signature requested for the revocation'
              : 'Wallet signature requested (CertiChain attestation prepared)',
            at: iso(attestation?.createdAt ?? job.createdAt),
            source: 'OFFCHAIN',
            actor: attestation ? actorOf(attestation) : null,
          }),
        );
        if (attestation) offchainHistory = true;
      }
    }
    if (job.txHash && job.submittedAt) {
      const submitted = audits.find(
        (a) =>
          a.action === 'CERTIFICATE_SIGNATURE_SUBMITTED' &&
          (a.metadata as { txHash?: string } | null)?.txHash === job.txHash,
      );
      if (submitted) offchainHistory = true;
      events.push(
        ev({
          id: `submit-${job.id}`,
          kind: 'TRANSACTION_SUBMITTED',
          title: revoke
            ? 'Revocation transaction hash recorded by CertiChain'
            : 'Issuance transaction hash recorded by CertiChain',
          at: iso(job.submittedAt),
          source: 'OFFCHAIN',
          detail:
            job.signingMode === 'WALLET'
              ? 'Signed by an institution wallet. This is when CertiChain recorded the hash, which can be after the transaction was mined; the block time is on the on-chain entry.'
              : 'Sent by the CertiChain relayer. This is when CertiChain recorded the hash; the block time is on the on-chain entry.',
          actor: institution && submitted ? actorOf(submitted) : null,
          // The hash is public chain data, but an unconfirmed one is shown to the institution only
          txHash:
            institution || job.txHash === row.txHash || job.txHash === row.revokeTxHash
              ? job.txHash
              : null,
          explorerUrl:
            institution || job.txHash === row.txHash || job.txHash === row.revokeTxHash
              ? explorerTxUrl(proof.registry.chainId, job.txHash)
              : null,
        }),
      );
    }
  }

  // Failures and retries (institution only: the audit log is internal)
  for (const a of audits) {
    if (a.action !== 'CERTIFICATE_ANCHOR_FAILED' && a.action !== 'CERTIFICATE_ANCHOR_RETRIED') {
      continue;
    }
    offchainHistory = true;
    const failed = a.action === 'CERTIFICATE_ANCHOR_FAILED';
    const m = (a.metadata ?? {}) as { error?: unknown; reason?: unknown; type?: unknown };
    const why =
      typeof m.error === 'string' ? m.error : typeof m.reason === 'string' ? m.reason : null;
    events.push(
      ev({
        id: a.id,
        kind: failed ? 'ANCHOR_FAILED' : 'ANCHOR_RETRIED',
        title: failed
          ? 'Blockchain anchoring attempt failed'
          : m.type === 'REVOKE'
            ? 'Revocation anchoring retried'
            : 'Blockchain anchoring retried',
        at: iso(a.createdAt),
        source: 'OFFCHAIN',
        detail: why ? why.slice(0, 200) : null,
        actor: actorOf(a),
      }),
    );
  }

  // On-chain facts, as the Proof Explorer verified (or could not verify) them
  if (proof.issuance.txHash) {
    events.push(
      onChainEvent(
        'ISSUED_ON_CHAIN',
        'Recorded on the blockchain',
        proof.issuance,
        row.anchoredAt,
        null,
      ),
    );
  }
  if (row.revokedAt) {
    const revoked = audits.find((a) => a.action === 'CERTIFICATE_REVOKED');
    if (institution) offchainHistory = offchainHistory || !!revoked;
    events.push(
      ev({
        id: 'revocation-requested',
        kind: 'REVOCATION_REQUESTED',
        title: 'Revocation requested',
        at: iso(row.revokedAt),
        source: 'OFFCHAIN',
        detail: institution ? row.revocationReason : null,
        actor: institution ? ((revoked && actorOf(revoked)) ?? row.revokedBy) : null,
      }),
    );
    if (proof.revocation?.txHash) {
      events.push(
        onChainEvent(
          'REVOKED_ON_CHAIN',
          'Revocation recorded on the blockchain',
          proof.revocation,
          row.revokeConfirmedAt,
          null,
        ),
      );
    } else if (row.txHash) {
      events.push(
        ev({
          id: 'revocation-pending',
          kind: 'REVOKED_ON_CHAIN',
          title: 'Revocation not on the blockchain yet',
          at: null,
          source: 'ONCHAIN',
          detail:
            'The registry still shows this certificate as valid until the revocation transaction is confirmed.',
        }),
      );
    }
  }

  // Reissue links
  if (row.replaces) {
    events.push(
      ev({
        id: 'replaces',
        kind: 'REPLACES',
        title: 'Reissued as a replacement',
        at: iso(row.createdAt),
        source: 'OFFCHAIN',
        relatedCode: row.replaces.code,
        detail: 'Replaces the earlier certificate',
      }),
    );
  }
  if (row.replacedBy) {
    events.push(
      ev({
        id: 'replaced-by',
        kind: 'REISSUED',
        title: 'Replaced by a corrected certificate',
        at: iso(row.replacedBy.createdAt),
        source: 'OFFCHAIN',
        relatedCode: row.replacedBy.code,
      }),
    );
  }

  // Chronological; an expected-but-missing on-chain step has no time and goes last
  events.sort((a, b) => {
    if (a.at === null) return 1;
    if (b.at === null) return -1;
    return a.at.localeCompare(b.at);
  });
  return {
    code: row.code,
    demo: proof.demo,
    events,
    historyIncomplete: institution && !offchainHistory,
    checkedAt: new Date().toISOString(),
  };
}

const load = (where: { id: string; institutionId: string } | { code: string }) =>
  prisma.certificate.findFirst({ where, select: rowSelect });

export async function getInstitutionTimeline(institutionId: string, id: string) {
  const row = await load({ id, institutionId });
  if (!row) throw notFound('Certificate not found');
  return build(row, await getInstitutionProof(institutionId, id), 'institution');
}

export async function getPublicTimeline(code: string) {
  const proof = await getPublicProof(code); // same visibility rules as the proof and verification
  const row = await load({ code });
  if (!row) throw notFound(NO_MATCH_MESSAGE);
  return build(row, proof, 'public');
}
