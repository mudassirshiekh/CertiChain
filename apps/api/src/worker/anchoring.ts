import type { ChainClient, IssueItem } from '../blockchain/client';
import { recordTxFee } from '../blockchain/fees';
import { DEMO_CHAIN_IDS } from '../config/env';
import { prisma } from '../db/prisma';
import type { BlockchainJob, Certificate } from '../generated/prisma/client';
import { recordAudit } from '../modules/audit/audit.service';
import { refreshBatchStatus } from '../modules/batches/batches.service';
import { HELD_ISSUANCE_MESSAGE, isIssuanceHeld } from '../modules/institutions/holds';
import { certIdHash } from '../modules/certificates/issuance';

const BACKOFF_BASE_MS = 30_000;
const BACKOFF_MAX_MS = 30 * 60_000;
const PENDING_TX_RECHECK_MS = 15_000;
const HELD_RECHECK_MS = 60_000;

/** The institution lost its right to issue between claiming a job and sending it. */
class IssuerHeldError extends Error {}

type Outcome = 'DONE' | 'PENDING_TX';

/** Short, safe error text: never includes RPC URLs (which may embed API keys). */
export function sanitizeError(err: unknown): string {
  const e = err as { shortMessage?: string; message?: string };
  const text = e?.shortMessage ?? e?.message ?? String(err);
  return text.replace(/https?:\/\/\S+/g, '[rpc]').slice(0, 2000);
}

export interface TxInfo {
  txHash: string;
  blockNumber: number;
  timestamp: Date;
}

async function txInfo(client: ChainClient, txHash: string, blockNumber: number): Promise<TxInfo> {
  const block = await client.provider.getBlock(blockNumber);
  await recordTxFee(client.provider, client.config.chainId, txHash);
  return {
    txHash,
    blockNumber,
    timestamp: new Date((block?.timestamp ?? Date.now() / 1000) * 1000),
  };
}

/**
 * Polls until the transaction has the configured number of confirmations. Explicit polling is
 * used because ethers' waitForTransaction compares against a cached block number and can stall
 * until the next block arrives, which never happens on chains that only mine on demand.
 */
async function waitForConfirmations(client: ChainClient, txHash: string) {
  const deadline = Date.now() + client.config.txTimeoutMs;
  const interval = client.config.pollingIntervalMs ?? 4000;
  while (Date.now() < deadline) {
    const receipt = await client.provider.getTransactionReceipt(txHash);
    if (receipt) {
      const latest = await client.provider.getBlockNumber();
      if (latest - receipt.blockNumber + 1 >= client.config.confirmations) return receipt;
    }
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
  return null;
}

/** Sends a transaction, records its hash immediately, then waits for confirmation. */
async function sendAndConfirm(
  client: ChainClient,
  job: BlockchainJob,
  send: () => Promise<{ hash: string }>,
) {
  const tx = await send();
  await prisma.blockchainJob.update({ where: { id: job.id }, data: { txHash: tx.hash } });
  const receipt = await waitForConfirmations(client, tx.hash);
  if (!receipt) throw new Error('Timed out waiting for the transaction to be confirmed');
  if (receipt.status !== 1) throw new Error(`Transaction ${tx.hash} reverted`);
  return txInfo(client, tx.hash, receipt.blockNumber);
}

/**
 * If an earlier attempt broadcast a transaction, never send another while it may still be mined.
 * Returns the confirmed receipt info, 'PENDING' if still in the mempool, or null if dropped/reverted.
 */
async function previousTransaction(client: ChainClient, job: BlockchainJob) {
  if (!job.txHash) return null;
  const receipt = await client.provider.getTransactionReceipt(job.txHash);
  if (receipt) return receipt.status === 1 ? txInfo(client, job.txHash, receipt.blockNumber) : null;
  return (await client.provider.getTransaction(job.txHash)) ? ('PENDING' as const) : null;
}

export async function markAnchored(
  chain: { chainId: number; registryAddress: string },
  ids: string[],
  info: TxInfo,
) {
  const anchoring = {
    chainId: chain.chainId,
    contractAddress: chain.registryAddress.toLowerCase(),
    txHash: info.txHash,
    blockNumber: BigInt(info.blockNumber),
    anchoredAt: info.timestamp,
  };
  await prisma.$transaction([
    prisma.certificate.updateMany({
      where: { id: { in: ids }, status: 'PENDING' },
      data: { ...anchoring, status: 'ISSUED' },
    }),
    // Revoked while the transaction was in flight: record the anchor; the queued REVOKE job follows
    prisma.certificate.updateMany({
      where: { id: { in: ids }, status: 'REVOKED' },
      data: anchoring,
    }),
  ]);
}

async function runIssue(client: ChainClient, job: BlockchainJob): Promise<Outcome> {
  const certificates = await prisma.certificate.findMany({
    where: { id: { in: job.certificateIds }, status: 'PENDING' },
    include: { institution: { select: { onchainIssuerId: true } } },
  });

  const toSend: { cert: Certificate; item: IssueItem }[] = [];
  const alreadyOnChain: Certificate[] = [];

  for (const cert of certificates) {
    if (!cert.dataHash || !cert.fileHash)
      throw new Error(`Certificate ${cert.code} has no fingerprints yet`);
    const item: IssueItem = {
      certIdHash: certIdHash(cert.code),
      dataHash: cert.dataHash,
      fileHash: cert.fileHash,
      issuerId: cert.institution.onchainIssuerId,
    };
    const record = await client.getCertificate(item.certIdHash);
    if (record.issuedAt === 0n) {
      toSend.push({ cert, item });
    } else if (
      record.dataHash === item.dataHash &&
      record.fileHash === item.fileHash &&
      record.issuerId === item.issuerId
    ) {
      alreadyOnChain.push(cert); // a previous attempt succeeded: reconcile, do not resend
    } else {
      // Never overwrite or "fix" an on-chain record. Flag it for investigation.
      await prisma.certificate.update({ where: { id: cert.id }, data: { status: 'FAILED' } });
      await recordAudit(prisma, {
        action: 'CERTIFICATE_ANCHOR_FAILED',
        institutionId: cert.institutionId,
        entityType: 'certificate',
        entityId: cert.id,
        metadata: { code: cert.code, reason: 'ON_CHAIN_MISMATCH' },
      });
    }
  }

  const previous = await previousTransaction(client, job);
  if (previous === 'PENDING') return 'PENDING_TX';

  if (alreadyOnChain.length) {
    let info: TxInfo | null = previous;
    if (!info) {
      const event = await client.findIssuedEvent(certIdHash(alreadyOnChain[0]!.code));
      if (event) info = await txInfo(client, event.txHash, event.blockNumber);
    }
    if (!info) throw new Error('Certificate is on-chain but its transaction could not be located');
    await markAnchored(
      client.config,
      alreadyOnChain.map((c) => c.id),
      info,
    );
  }

  let sent: TxInfo | null = null;
  if (toSend.length) {
    // Checked again at the last moment: nothing new is ever sent for a suspended institution
    if (await isIssuanceHeld(toSend.map((t) => t.cert.institutionId))) throw new IssuerHeldError();
    sent = await sendAndConfirm(client, job, () =>
      toSend.length === 1
        ? client.issue(toSend[0]!.item)
        : client.issueBatch(toSend.map((t) => t.item)),
    );
    await markAnchored(
      client.config,
      toSend.map((t) => t.cert.id),
      sent,
    );
  }

  const anchored = [...alreadyOnChain, ...toSend.map((t) => t.cert)];
  if (anchored.length) {
    await recordAudit(prisma, {
      action: 'CERTIFICATE_ANCHORED',
      institutionId: anchored[0]!.institutionId,
      entityType: anchored.length === 1 ? 'certificate' : 'batch',
      entityId: anchored.length === 1 ? anchored[0]!.id : (anchored[0]!.batchId ?? undefined),
      metadata: {
        count: anchored.length,
        txHash: sent?.txHash ?? job.txHash ?? null,
        codes: anchored.slice(0, 100).map((c) => c.code),
      },
    });
  }
  for (const batchId of new Set(
    certificates.map((c) => c.batchId).filter((b): b is string => !!b),
  )) {
    await refreshBatchStatus(prisma, batchId);
  }
  return 'DONE';
}

async function runRevoke(client: ChainClient, job: BlockchainJob): Promise<Outcome> {
  const cert = await prisma.certificate.findFirst({
    where: { id: { in: job.certificateIds }, status: 'REVOKED' },
  });
  if (!cert || cert.revokeConfirmedAt) return 'DONE';

  const id = certIdHash(cert.code);
  const record = await client.getCertificate(id);
  if (record.issuedAt === 0n) return 'DONE'; // never anchored: nothing to revoke on-chain

  let info: TxInfo;
  if (record.revokedAt !== 0n) {
    info = {
      txHash: job.txHash ?? cert.revokeTxHash ?? '',
      blockNumber: 0,
      timestamp: new Date(Number(record.revokedAt) * 1000),
    };
  } else {
    const previous = await previousTransaction(client, job);
    if (previous === 'PENDING') return 'PENDING_TX';
    info = previous ?? (await sendAndConfirm(client, job, () => client.revoke(id)));
  }

  await prisma.certificate.update({
    where: { id: cert.id },
    data: {
      revokeTxHash: info.txHash || null,
      revokeConfirmedAt: info.timestamp,
      revokeBlockNumber: info.blockNumber ? BigInt(info.blockNumber) : null,
    },
  });
  await recordAudit(prisma, {
    action: 'CERTIFICATE_REVOCATION_ANCHORED',
    institutionId: cert.institutionId,
    entityType: 'certificate',
    entityId: cert.id,
    metadata: { code: cert.code, txHash: info.txHash || null },
  });
  return 'DONE';
}

/** Thrown (never retried) when a job cannot be sent to the registry its institution is bound to. */
class RegistryRoutingError extends Error {}

/**
 * A job runs only against the registry its institution is bound to (production or sandbox). If that
 * registry has no client here, or the institution's certificates disagree, the job fails closed: it is
 * never sent to the other registry.
 */
async function clientForJob(
  job: BlockchainJob,
  production: ChainClient | null,
  sandbox: ChainClient | null,
): Promise<ChainClient> {
  const institutions = await prisma.institution.findMany({
    where: { certificates: { some: { id: { in: job.certificateIds } } } },
    select: { registryTarget: true },
  });
  const targets = new Set(institutions.map((i) => i.registryTarget));
  if (targets.size !== 1) {
    throw new RegistryRoutingError('This job does not belong to exactly one registry');
  }
  const client = targets.has('SANDBOX') ? sandbox : production;
  if (!client) {
    throw new RegistryRoutingError(
      `The ${targets.has('SANDBOX') ? 'sandbox' : 'production'} registry is not available on this server`,
    );
  }
  return client;
}

/** Thrown (never retried) when a demo record would be sent to a chain other than a test chain. */
class DemoChainError extends Error {}

/** Demo (sandbox) certificates may only be anchored on local Hardhat or BSC Testnet. */
async function assertDemoChainAllowed(client: ChainClient, job: BlockchainJob) {
  if (DEMO_CHAIN_IDS.includes(client.config.chainId)) return;
  const demo = await prisma.certificate.count({
    where: { id: { in: job.certificateIds }, institution: { isDemo: true } },
  });
  if (demo > 0) {
    throw new DemoChainError(
      `Demo records can only be anchored on a test chain (${DEMO_CHAIN_IDS.join(', ')})`,
    );
  }
}

async function handleFailure(job: BlockchainJob, err: unknown) {
  const lastError = sanitizeError(err);
  if (job.attempts < job.maxAttempts) {
    const delay = Math.min(BACKOFF_BASE_MS * 2 ** (job.attempts - 1), BACKOFF_MAX_MS);
    await prisma.blockchainJob.update({
      where: { id: job.id },
      data: { status: 'QUEUED', lastError, lockedAt: null, runAfter: new Date(Date.now() + delay) },
    });
    return;
  }

  await prisma.blockchainJob.update({
    where: { id: job.id },
    data: { status: 'FAILED', lastError, lockedAt: null },
  });
  if (job.type === 'REVOKE') return; // the certificate stays revoked in CertiChain; admins can retry

  const affected = await prisma.certificate.findMany({
    where: { id: { in: job.certificateIds }, status: 'PENDING' },
    select: { id: true, code: true, institutionId: true, batchId: true },
  });
  if (affected.length === 0) return;
  await prisma.certificate.updateMany({
    where: { id: { in: affected.map((c) => c.id) }, status: 'PENDING' },
    data: { status: 'FAILED' },
  });
  await recordAudit(prisma, {
    action: 'CERTIFICATE_ANCHOR_FAILED',
    institutionId: affected[0]!.institutionId,
    entityType: affected.length === 1 ? 'certificate' : 'batch',
    entityId: affected.length === 1 ? affected[0]!.id : (affected[0]!.batchId ?? undefined),
    metadata: { count: affected.length, attempts: job.attempts, error: lastError },
  });
  for (const batchId of new Set(affected.map((c) => c.batchId).filter((b): b is string => !!b))) {
    await refreshBatchStatus(prisma, batchId);
  }
}

/**
 * Claims and processes the next due job. Jobs run one at a time (single issuer wallet → no
 * nonce races). Every step is idempotent: on-chain state is checked before anything is sent.
 * Returns false when there was nothing to do.
 */
export async function processNextBlockchainJob(
  production: ChainClient | null,
  sandbox: ChainClient | null = null,
): Promise<boolean> {
  // Columns are UTC timestamps without a time zone, so pass the clock in: SQL now() would
  // follow the database session's time zone and make future jobs look due.
  const now = new Date();
  const claimed = await prisma.$queryRaw<{ id: string }[]>`
    UPDATE blockchain_jobs
    SET status = 'SUBMITTED', locked_at = ${now}, attempts = attempts + 1, updated_at = ${now}
    WHERE id = (
      SELECT id FROM blockchain_jobs AS j
      WHERE status = 'QUEUED' AND signing_mode = 'CUSTODIAL' AND run_after <= ${now}
        -- Issuance waits, unclaimed, while its institution may not issue. Revocations always run,
        -- and a job that already broadcast is picked up so that the chain's outcome is recorded.
        AND (type = 'REVOKE' OR tx_hash IS NOT NULL OR NOT EXISTS (
          SELECT 1 FROM certificates c JOIN institutions i ON i.id = c.institution_id
          WHERE c.id = ANY(j.certificate_ids) AND (i.status <> 'APPROVED' OR i.onchain_suspended)
        ))
      ORDER BY created_at ASC
      FOR UPDATE SKIP LOCKED
      LIMIT 1
    )
    RETURNING id`;
  if (!claimed[0]) return false;
  const job = await prisma.blockchainJob.findUniqueOrThrow({ where: { id: claimed[0].id } });

  try {
    const client = await clientForJob(job, production, sandbox);
    await assertDemoChainAllowed(client, job);
    const outcome =
      job.type === 'REVOKE' ? await runRevoke(client, job) : await runIssue(client, job);
    if (outcome === 'PENDING_TX') {
      await prisma.blockchainJob.update({
        where: { id: job.id },
        data: {
          status: 'QUEUED',
          attempts: { decrement: 1 }, // waiting on the mempool is not a failure
          lockedAt: null,
          runAfter: new Date(Date.now() + PENDING_TX_RECHECK_MS),
        },
      });
    } else {
      await prisma.blockchainJob.update({
        where: { id: job.id },
        data: { status: 'CONFIRMED', lockedAt: null, lastError: null },
      });
    }
  } catch (err) {
    if (err instanceof IssuerHeldError) {
      await prisma.blockchainJob.update({
        where: { id: job.id },
        data: {
          status: 'QUEUED',
          attempts: { decrement: 1 }, // waiting for reinstatement is not a failure
          lockedAt: null,
          lastError: HELD_ISSUANCE_MESSAGE,
          runAfter: new Date(Date.now() + HELD_RECHECK_MS),
        },
      });
      return true;
    }
    await handleFailure(
      err instanceof DemoChainError || err instanceof RegistryRoutingError
        ? { ...job, attempts: job.maxAttempts }
        : job,
      err,
    );
  }
  return true;
}

/** Returns jobs abandoned mid-flight (e.g. process crash) to the queue. Safe due to reconciliation. */
export async function reclaimStaleJobs(staleAfterMs: number) {
  const { count } = await prisma.blockchainJob.updateMany({
    where: {
      status: 'SUBMITTED',
      signingMode: 'CUSTODIAL',
      lockedAt: { lt: new Date(Date.now() - staleAfterMs) },
    },
    data: { status: 'QUEUED', lockedAt: null },
  });
  return count;
}
