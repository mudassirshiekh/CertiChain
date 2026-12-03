import { recordTxFee } from '../../blockchain/fees';
import {
  certIdHash,
  explorerTxUrl,
  WALLET_PERMISSION_ISSUE,
  WALLET_PERMISSION_REVOKE,
  type PreparedTransaction,
} from '@certichain/shared';
import type { Request } from 'express';
import {
  configuredRegistries,
  getRegistryContext,
  type RegistryContext,
} from '../../blockchain/registries';
import { type RegistryReader } from '../../blockchain/registry-reader';
import { DEMO_CHAIN_IDS, env } from '../../config/env';
import { prisma } from '../../db/prisma';
import type { BlockchainJob } from '../../generated/prisma/client';
import type { Role } from '../../generated/prisma/enums';
import { formatUnits } from 'ethers';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors';
import { markAnchored, sanitizeError } from '../../worker/anchoring';
import { recordAudit } from '../audit/audit.service';
import { refreshBatchStatus } from '../batches/batches.service';
import { HELD_ISSUANCE_MESSAGE, isIssuanceHeld } from '../institutions/holds';
import { allowedPermissions } from '../wallet/permissions.service';
import { hashItems, signIssueAuthorization, type AttestedItem } from './attestation';

/** A submitted transaction that the node has never heard of is released for re-signing after this. */
const UNKNOWN_TX_GRACE_MS = 5 * 60_000;

/** The registry this institution is bound to (never a global, never the other registry). */
async function contextOf(institutionId: string) {
  const inst = await prisma.institution.findUniqueOrThrow({
    where: { id: institutionId },
    select: { registryTarget: true },
  });
  return getRegistryContext(inst.registryTarget);
}

const lower = (v: string) => v.toLowerCase();

// ───────────────────────────── Views ──────────────────────────────

const certSelect = {
  id: true,
  code: true,
  title: true,
  recipientName: true,
  status: true,
  txHash: true,
  blockNumber: true,
  anchoredAt: true,
  chainId: true,
  revokeTxHash: true,
  revokeConfirmedAt: true,
} as const;

async function view(job: BlockchainJob) {
  const cert = await prisma.certificate.findFirst({
    where: { id: { in: job.certificateIds } },
    select: certSelect,
  });
  const inst = await prisma.institution.findUnique({
    where: { id: job.institutionId ?? '' },
    select: { registryTarget: true },
  });
  const chainId =
    cert?.chainId ??
    configuredRegistries().find((r) => r.target === (inst?.registryTarget ?? 'PRODUCTION'))
      ?.chainId ??
    env.CHAIN_ID;
  return {
    id: job.id,
    type: job.type,
    status: job.status,
    signingMode: job.signingMode,
    certificateCount: job.certificateIds.length,
    txHash: job.txHash,
    signerAddress: job.signerAddress,
    lastError: job.lastError,
    createdAt: job.createdAt,
    submittedAt: job.submittedAt,
    chainId,
    explorerUrl: explorerTxUrl(chainId, job.txHash),
    certificate: cert && {
      id: cert.id,
      code: cert.code,
      title: cert.title,
      recipientName: cert.recipientName,
      status: cert.status,
      blockNumber: cert.blockNumber === null ? null : Number(cert.blockNumber),
      anchoredAt: cert.anchoredAt,
    },
  };
}

/** Open wallet jobs of the caller's institution (waiting to be signed, or being confirmed). */
export async function listOpenJobs(institutionId: string) {
  const jobs = await prisma.blockchainJob.findMany({
    where: {
      institutionId,
      signingMode: 'WALLET',
      status: { in: ['AWAITING_SIGNATURE', 'SUBMITTED'] },
    },
    orderBy: { createdAt: 'asc' },
    take: 100,
  });
  return { data: await Promise.all(jobs.map(view)) };
}

async function loadJob(id: string, institutionId: string) {
  const job = await prisma.blockchainJob.findFirst({
    where: { id, institutionId, signingMode: 'WALLET' },
  });
  if (!job) throw notFound('Signing request not found');
  return job;
}

export async function getJob(id: string, institutionId: string) {
  return view(await loadJob(id, institutionId));
}

// ───────────────────────────── Authorisation ──────────────────────────────

const bitFor = (type: BlockchainJob['type']) =>
  type === 'REVOKE' ? WALLET_PERMISSION_REVOKE : WALLET_PERMISSION_ISSUE;

/** The connected wallet must be linked to this user AND hold an ACTIVE permission covering the action. */
async function assertUserWallet(
  userId: string,
  role: Role,
  institutionId: string,
  address: string,
  bit: number,
) {
  if ((allowedPermissions(role, 'ACTIVE') & bit) === 0) {
    throw forbidden('Your role cannot sign this kind of transaction', 'FORBIDDEN');
  }
  const linked = await prisma.userWallet.findFirst({ where: { userId, address } });
  if (!linked) {
    throw forbidden('This wallet is not linked to your account', 'WALLET_NOT_LINKED');
  }
  const perm = await prisma.walletPermission.findFirst({
    where: { institutionId, userId, address, status: 'ACTIVE' },
  });
  if (!perm || (perm.permissions & bit) === 0) {
    throw forbidden(
      'This wallet has not been authorised for this action by the platform yet',
      'WALLET_NOT_AUTHORIZED',
    );
  }
}

// ───────────────────────────── Prepare ──────────────────────────────

/**
 * Builds the transaction an authorised institution wallet must send. Everything is computed from
 * the database: the browser never supplies or edits hashes. Issuance includes a short-lived platform
 * co-signature bound to this wallet, institution and exact items.
 */
export async function prepareJobTransaction(jobId: string, walletInput: string, req: Request) {
  const auth = req.auth!;
  const institutionId = auth.user.institutionId!;
  const wallet = lower(walletInput);
  const job = await loadJob(jobId, institutionId);
  const ctx = await contextOf(institutionId);
  const reader = ctx.reader;

  if (job.status !== 'AWAITING_SIGNATURE') {
    throw conflict(
      job.status === 'SUBMITTED'
        ? 'A transaction for this request is already being confirmed'
        : 'This request is not waiting for a signature',
      'NOT_AWAITING_SIGNATURE',
    );
  }
  const institution = await prisma.institution.findUniqueOrThrow({
    where: { id: institutionId },
    select: { onchainIssuerId: true, signingMode: true, onchainSuspended: true, isDemo: true },
  });
  if (institution.isDemo && !DEMO_CHAIN_IDS.includes(reader.chainId)) {
    // Demo records must never reach a chain that could hold real certificates
    throw conflict('Demo institutions can only anchor on a test chain', 'DEMO_CHAIN_FORBIDDEN');
  }
  if (institution.signingMode !== 'WALLET') {
    throw conflict('This institution is not in wallet-signing mode', 'NOT_WALLET_MODE');
  }
  await assertUserWallet(auth.user.id, auth.user.role, institutionId, wallet, bitFor(job.type));
  const issuerId = lower(institution.onchainIssuerId);

  if (await reader.isIssuerSuspended(issuerId)) {
    throw conflict('This institution is suspended on-chain', 'ISSUER_SUSPENDED');
  }
  const allowedOnChain =
    job.type === 'REVOKE'
      ? await reader.canRevoke(wallet, issuerId)
      : await reader.canIssue(wallet, issuerId);
  if (!allowedOnChain) {
    throw conflict(
      'The registry does not recognise this wallet for your institution yet. Ask the platform to complete the on-chain authorisation.',
      'WALLET_NOT_AUTHORIZED_ONCHAIN',
    );
  }

  if (job.type === 'ISSUE_BATCH') {
    return prepareBatchChunk(job, wallet, issuerId, ctx, req);
  }

  const cert = await prisma.certificate.findFirst({
    where: { id: { in: job.certificateIds }, institutionId },
  });
  if (!cert || !cert.dataHash || !cert.fileHash) {
    throw conflict('This certificate is not ready to be anchored', 'NOT_READY');
  }
  const idHash = certIdHash(cert.code);
  const record = await reader.getCertificate(idHash);

  if (job.type === 'REVOKE') {
    if (cert.status !== 'REVOKED') throw conflict('This certificate is not revoked', 'NOT_REVOKED');
    if (record.issuedAt === 0n) {
      await finishWithoutTransaction(job, 'Never anchored: nothing to revoke on-chain');
      throw conflict(
        'This certificate was never anchored, so there is nothing to revoke on-chain',
        'NOTHING_TO_DO',
      );
    }
    if (record.revokedAt !== 0n) {
      await tryReconcile(job);
      throw conflict('This certificate is already revoked on-chain', 'ALREADY_ANCHORED');
    }
    if (
      cert.contractAddress &&
      cert.chainId !== null &&
      (cert.chainId !== ctx.chainId || cert.contractAddress.toLowerCase() !== ctx.registryAddress)
    ) {
      // A record lives on exactly one registry; never send its revocation to another
      throw conflict(
        'This certificate is recorded on a different registry than this institution uses',
        'REGISTRY_MISMATCH',
      );
    }
    const data = reader.iface.encodeFunctionData('revoke', [idHash]);
    return {
      chainId: reader.chainId,
      to: reader.registryAddress,
      data,
      summary: `Revoke certificate ${cert.code} on-chain`,
      wallet,
      deadline: null,
      ...(await estimateCost(reader, wallet, data)),
    } satisfies PreparedTransaction & { wallet: string; deadline: null };
  }

  // ISSUE
  if (cert.status === 'REVOKED' && record.issuedAt === 0n) {
    // Revoked before it was ever anchored: there is nothing to put on-chain
    await finishWithoutTransaction(job, 'Revoked before anchoring: nothing to issue on-chain');
    throw conflict('This certificate was revoked before it was anchored', 'NOTHING_TO_DO');
  }
  if (cert.status !== 'PENDING') {
    throw conflict('This certificate is no longer waiting to be anchored', 'NOT_PENDING');
  }
  const item: AttestedItem = {
    certIdHash: idHash,
    dataHash: lower(cert.dataHash),
    fileHash: lower(cert.fileHash),
    issuerId,
  };
  if (record.issuedAt !== 0n) {
    const same =
      record.dataHash === item.dataHash &&
      record.fileHash === item.fileHash &&
      record.issuerId === item.issuerId;
    if (same) await tryReconcile(job);
    throw conflict(
      same
        ? 'This certificate is already on-chain; its status is being updated'
        : 'A different record already exists on-chain for this certificate ID',
      same ? 'ALREADY_ANCHORED' : 'ONCHAIN_MISMATCH',
    );
  }

  return attestedIssue({
    job,
    wallet,
    issuerId,
    reader,
    ctx,
    req,
    items: [item],
    summary: `Anchor certificate ${cert.code} on-chain`,
    entityId: cert.id,
    codes: [cert.code],
  });
}

class GasLimitExceeded extends Error {}

/** Builds the attested issueBatchAttested call for a set of items, with a gas and balance check. */
async function attestedIssue(args: {
  job: BlockchainJob;
  wallet: string;
  issuerId: string;
  reader: RegistryReader;
  ctx: RegistryContext;
  req: Request;
  items: AttestedItem[];
  summary: string;
  entityId: string;
  codes: string[];
  maxGas?: bigint;
}) {
  const { job, wallet, issuerId, reader, req, items } = args;
  const auth = req.auth!;
  const deadline = Math.floor(Date.now() / 1000) + env.ATTESTATION_TTL_MINUTES * 60;
  const { v, r, s } = await signIssueAuthorization({
    attesterKey: args.ctx.attesterKey,
    chainId: reader.chainId,
    registryAddress: reader.registryAddress,
    wallet,
    issuerId,
    items,
    deadline,
  });
  const data = reader.iface.encodeFunctionData('issueBatchAttested', [
    items.map((i) => [i.certIdHash, i.dataHash, i.fileHash, i.issuerId]),
    deadline,
    v,
    r,
    s,
  ]);
  const cost = await estimateCost(reader, wallet, data, args.maxGas);
  // An attestation is only recorded once the transaction is known to be sendable
  await recordAudit(prisma, {
    action: 'CERTIFICATE_ATTESTATION_ISSUED',
    actorUserId: auth.user.id,
    institutionId: job.institutionId!,
    entityType: 'certificate',
    entityId: args.entityId,
    metadata: {
      jobId: job.id,
      wallet,
      deadline,
      count: items.length,
      itemsHash: hashItems(items),
      codes: args.codes.slice(0, 100),
    },
    req,
  });
  return {
    chainId: reader.chainId,
    to: reader.registryAddress,
    data,
    summary: args.summary,
    wallet,
    deadline: new Date(deadline * 1000).toISOString(),
    count: items.length,
    ...cost,
  };
}

/** Gas needed and wallet balance, measured on the chain itself. Refuses a send that cannot succeed. */
async function estimateCost(reader: RegistryReader, wallet: string, data: string, maxGas?: bigint) {
  let gas: bigint;
  try {
    gas = await reader.provider.estimateGas({ from: wallet, to: reader.registryAddress, data });
  } catch (err) {
    throw conflict(
      `The network rejected this transaction when it was simulated, so nothing was sent: ${sanitizeError(err)}`,
      'SIMULATION_FAILED',
    );
  }
  if (maxGas !== undefined && gas > maxGas) throw new GasLimitExceeded();
  const gasLimit = (gas * 12n) / 10n;
  const fees = await reader.provider.getFeeData();
  const price = fees.maxFeePerGas ?? fees.gasPrice ?? 0n;
  const balance = await reader.provider.getBalance(wallet);
  const maxFee = gasLimit * price;
  if (balance < maxFee) {
    throw conflict(
      `This wallet does not hold enough funds for the network fee (needs about ${formatUnits(maxFee, 18)} of the native coin, has ${formatUnits(balance, 18)}).`,
      'INSUFFICIENT_FUNDS',
    );
  }
  return {
    gas: gas.toString(),
    gasLimit: gasLimit.toString(),
    maxFeeWei: maxFee.toString(),
    balanceWei: balance.toString(),
  };
}

// ───────────────────────────── Bulk chunks (W6) ──────────────────────────────

/** Splits a waiting chunk in two (the second half becomes a new waiting job). */
async function splitChunk(job: BlockchainJob): Promise<boolean> {
  if (job.certificateIds.length < 2) return false;
  const mid = Math.ceil(job.certificateIds.length / 2);
  return prisma.$transaction(async (tx) => {
    const { count } = await tx.blockchainJob.updateMany({
      where: {
        id: job.id,
        status: 'AWAITING_SIGNATURE',
        certificateIds: { equals: job.certificateIds },
      },
      data: { certificateIds: job.certificateIds.slice(0, mid) },
    });
    if (count !== 1) return false;
    await tx.blockchainJob.create({
      data: {
        type: 'ISSUE_BATCH',
        certificateIds: job.certificateIds.slice(mid),
        maxAttempts: job.maxAttempts,
        status: 'AWAITING_SIGNATURE',
        signingMode: 'WALLET',
        institutionId: job.institutionId,
      },
    });
    return true;
  });
}

/**
 * One chunk of a bulk batch, built from the database only. Certificates that were revoked or failed
 * since the chunk was queued are left out; ones already on-chain with identical hashes are left to
 * the reconciler; a different on-chain record for a certificate ID blocks the chunk. A chunk whose
 * measured gas is above WALLET_MAX_TX_GAS is split in two first, so no transaction is oversized.
 */
async function prepareBatchChunk(
  initial: BlockchainJob,
  wallet: string,
  issuerId: string,
  ctx: RegistryContext,
  req: Request,
) {
  const reader = ctx.reader;
  const institutionId = initial.institutionId!;
  let job = initial;
  for (let round = 0; round < 8; round++) {
    const certs = await prisma.certificate.findMany({
      where: { id: { in: job.certificateIds }, institutionId },
    });
    const order = new Map(job.certificateIds.map((id, i) => [id, i]));
    certs.sort((a, b) => order.get(a.id)! - order.get(b.id)!);

    const items: AttestedItem[] = [];
    const codes: string[] = [];
    let onChain = 0;
    const waiting = certs.filter((c) => c.status === 'PENDING');
    // Registry reads in small parallel groups (a chunk can hold 100 certificates)
    const records = new Map<string, Awaited<ReturnType<typeof reader.getCertificate>>>();
    for (let i = 0; i < waiting.length; i += 20) {
      await Promise.all(
        waiting.slice(i, i + 20).map(async (c) => {
          records.set(c.id, await reader.getCertificate(certIdHash(c.code)));
        }),
      );
    }
    for (const cert of waiting) {
      if (!cert.dataHash || !cert.fileHash) {
        throw conflict('Some certificates in this chunk are not ready yet', 'NOT_READY');
      }
      const item: AttestedItem = {
        certIdHash: certIdHash(cert.code),
        dataHash: lower(cert.dataHash),
        fileHash: lower(cert.fileHash),
        issuerId,
      };
      const record = records.get(cert.id)!;
      if (record.issuedAt === 0n) {
        items.push(item);
        codes.push(cert.code);
      } else if (
        record.dataHash === item.dataHash &&
        record.fileHash === item.fileHash &&
        record.issuerId === item.issuerId
      ) {
        onChain++;
      } else {
        throw conflict(
          `A different record already exists on-chain for certificate ${cert.code}`,
          'ONCHAIN_MISMATCH',
        );
      }
    }
    if (items.length === 0) {
      if (onChain > 0) {
        await tryReconcile(job);
        throw conflict(
          'These certificates are already on-chain; their status is being updated',
          'ALREADY_ANCHORED',
        );
      }
      await finishWithoutTransaction(job, 'Nothing left to anchor in this chunk');
      throw conflict('Nothing in this chunk needs anchoring any more', 'NOTHING_TO_DO');
    }

    try {
      return await attestedIssue({
        job,
        wallet,
        issuerId,
        reader,
        ctx,
        req,
        items,
        summary: `Anchor ${items.length} certificate${items.length === 1 ? '' : 's'} on-chain`,
        entityId: certs[0]!.id,
        codes,
        maxGas: BigInt(env.WALLET_MAX_TX_GAS),
      });
    } catch (err) {
      if (!(err instanceof GasLimitExceeded)) throw err;
      if (!(await splitChunk(job))) {
        throw conflict('This chunk is too large to send in one transaction', 'CHUNK_TOO_LARGE');
      }
      job = await prisma.blockchainJob.findUniqueOrThrow({ where: { id: job.id } });
    }
  }
  throw conflict('This chunk could not be split to a sendable size', 'CHUNK_TOO_LARGE');
}

// ───────────────────────────── Submit & verify ──────────────────────────────

/**
 * The wallet reports the hash it sent. Nothing is marked issued here: the server first reads the
 * transaction from its own RPC and verifies everything (see verifyWalletJob).
 */
export async function submitJobTransaction(jobId: string, txHash: string, req: Request) {
  const auth = req.auth!;
  const institutionId = auth.user.institutionId!;
  const job = await loadJob(jobId, institutionId);
  if (job.type === 'REVOKE' && auth.user.role !== 'INSTITUTION_ADMIN') throw forbidden();
  const { count } = await prisma.blockchainJob.updateMany({
    where: { id: jobId, institutionId, status: { in: ['AWAITING_SIGNATURE', 'SUBMITTED'] } },
    data: { status: 'SUBMITTED', txHash, submittedAt: new Date(), lastError: null },
  });
  if (count === 0)
    throw conflict('This request is no longer waiting for a transaction', 'NOT_AWAITING_SIGNATURE');
  await recordAudit(prisma, {
    action: 'CERTIFICATE_SIGNATURE_SUBMITTED',
    actorUserId: auth.user.id,
    institutionId,
    entityType: 'certificate',
    entityId: job.certificateIds[0],
    metadata: { txHash, jobType: job.type },
    req,
  });
  await verifyWalletJob(jobId);
  return getJob(jobId, institutionId);
}

/** Re-checks a submitted job against the chain (the client polls this while MetaMask confirms). */
export async function recheckJob(jobId: string, institutionId: string) {
  const job = await loadJob(jobId, institutionId);
  if (job.status === 'SUBMITTED') await verifyWalletJob(jobId);
  return getJob(jobId, institutionId);
}

async function release(job: BlockchainJob, reason: string) {
  // Back to "sign again": the transaction did not do what this request needs
  await prisma.blockchainJob.updateMany({
    where: { id: job.id, status: 'SUBMITTED' },
    data: {
      status: 'AWAITING_SIGNATURE',
      txHash: null,
      submittedAt: null,
      lastError: reason.slice(0, 2000),
    },
  });
}

async function finishWithoutTransaction(job: BlockchainJob, note: string) {
  await prisma.blockchainJob.updateMany({
    where: { id: job.id, status: 'AWAITING_SIGNATURE' },
    data: { status: 'CONFIRMED', lastError: note },
  });
}

export type VerifyOutcome = 'CONFIRMED' | 'PENDING' | 'RELEASED';

/**
 * Confirms a wallet-signed job only when ALL hold: the transaction targets this registry on this
 * chain; its sender is a wallet linked to an active user of the job's institution with an ACTIVE
 * permission for the action; it was mined successfully with enough confirmations; the calldata and
 * the registry's events cover exactly this job's certificate hashes; and the on-chain record now
 * matches the database. Anything else releases the job for re-signing; nothing is applied.
 */
export async function verifyWalletJob(jobId: string): Promise<VerifyOutcome> {
  const job = await prisma.blockchainJob.findUnique({ where: { id: jobId } });
  if (!job || job.signingMode !== 'WALLET' || job.status !== 'SUBMITTED' || !job.txHash) {
    return 'PENDING';
  }
  const institutionId = job.institutionId!;
  const reader = (await contextOf(institutionId)).reader;
  try {
    const [tx, receipt] = await Promise.all([
      reader.provider.getTransaction(job.txHash),
      reader.provider.getTransactionReceipt(job.txHash),
    ]);
    if (!tx) {
      const age = Date.now() - (job.submittedAt?.getTime() ?? Date.now());
      if (age > UNKNOWN_TX_GRACE_MS) {
        await release(
          job,
          'The transaction was not found on-chain (dropped or replaced). Sign again.',
        );
        return 'RELEASED';
      }
      return 'PENDING';
    }
    if (!receipt) return 'PENDING';
    if (receipt.status !== 1) {
      await release(
        job,
        'The transaction was reverted on-chain. Nothing was recorded. Sign again.',
      );
      return 'RELEASED';
    }
    const head = await reader.provider.getBlockNumber();
    if (head - receipt.blockNumber + 1 < reader.confirmations) return 'PENDING';

    if (Number(tx.chainId) !== reader.chainId || lower(tx.to ?? '') !== reader.registryAddress) {
      await release(
        job,
        'The transaction was not sent to the CertiChain registry on this network.',
      );
      return 'RELEASED';
    }
    const signer = lower(receipt.from);
    const bit = bitFor(job.type);
    const holders = await prisma.walletPermission.findMany({
      where: { institutionId, address: signer, status: 'ACTIVE' },
    });
    let permitted = false;
    for (const h of holders) {
      if ((h.permissions & bit) === 0) continue;
      const user = await prisma.user.findFirst({
        where: { id: h.userId, institutionId, status: 'ACTIVE' },
        select: {
          role: true,
          status: true,
          wallets: { where: { address: signer }, select: { id: true } },
        },
      });
      if (
        user &&
        user.wallets.length > 0 &&
        (allowedPermissions(user.role, user.status) & bit) !== 0
      ) {
        permitted = true;
      }
    }
    if (!permitted) {
      await release(
        job,
        'The transaction was signed by a wallet that is not authorised for this institution.',
      );
      return 'RELEASED';
    }

    const call = reader.iface.parseTransaction({ data: tx.data });
    const events = receipt.logs
      .filter((l) => lower(l.address) === reader.registryAddress)
      .map((l) => reader.iface.parseLog({ topics: [...l.topics], data: l.data }))
      .filter((e): e is NonNullable<typeof e> => e !== null);

    const block = await reader.provider.getBlock(receipt.blockNumber);
    await recordTxFee(reader.provider, reader.chainId, job.txHash);
    const info = {
      txHash: job.txHash,
      blockNumber: receipt.blockNumber,
      timestamp: new Date((block?.timestamp ?? Math.floor(Date.now() / 1000)) * 1000),
    };

    if (job.type !== 'REVOKE') {
      // A signature prepared before a suspension cannot complete issuance: the job stays submitted,
      // the certificate stays pending, and it is applied only if the institution is reinstated
      if (await isIssuanceHeld([institutionId])) {
        await prisma.blockchainJob.update({
          where: { id: job.id },
          data: { lastError: HELD_ISSUANCE_MESSAGE },
        });
        return 'PENDING';
      }
      return confirmIssue(job, reader, signer, call, events, info);
    }

    const cert = await prisma.certificate.findFirst({
      where: { id: { in: job.certificateIds }, institutionId },
      include: { institution: { select: { onchainIssuerId: true } } },
    });
    if (!cert) return 'PENDING';
    const idHash = certIdHash(cert.code);
    const issuerId = lower(cert.institution.onchainIssuerId);

    // REVOKE
    const revoked = events.filter((e) => e.name === 'CertificateRevoked');
    const revokeOk =
      call?.name === 'revoke' &&
      lower(String(call.args[0])) === idHash &&
      revoked.length === 1 &&
      events.length === 1 &&
      lower(String(revoked[0]!.args.certIdHash)) === idHash &&
      lower(String(revoked[0]!.args.issuerId)) === issuerId;
    if (!revokeOk || cert.status !== 'REVOKED') {
      await release(
        job,
        'The transaction does not match this revocation. Nothing was applied. Sign again.',
      );
      return 'RELEASED';
    }
    const record = await reader.getCertificate(idHash);
    if (record.revokedAt === 0n || record.issuerId !== issuerId) {
      await release(job, 'The on-chain record does not show this certificate as revoked.');
      return 'RELEASED';
    }
    const { count } = await prisma.blockchainJob.updateMany({
      where: { id: job.id, status: 'SUBMITTED', txHash: job.txHash },
      data: { status: 'CONFIRMED', signerAddress: signer, lastError: null },
    });
    if (count === 0) return 'PENDING';
    await prisma.certificate.update({
      where: { id: cert.id },
      data: {
        revokeTxHash: job.txHash,
        revokeConfirmedAt: info.timestamp,
        revokeBlockNumber: BigInt(info.blockNumber),
      },
    });
    await recordAudit(prisma, {
      action: 'CERTIFICATE_REVOCATION_ANCHORED',
      institutionId,
      entityType: 'certificate',
      entityId: cert.id,
      metadata: { code: cert.code, txHash: job.txHash, signer, mode: 'WALLET' },
    });
    return 'CONFIRMED';
  } catch (err) {
    // RPC trouble is not a verdict: keep the job as it is and look again later
    await prisma.blockchainJob.updateMany({
      where: { id: job.id, status: 'SUBMITTED' },
      data: { lastError: sanitizeError(err) },
    });
    return 'PENDING';
  }
}

type ParsedCall = ReturnType<RegistryReader['iface']['parseTransaction']>;
type ParsedEvents = NonNullable<ReturnType<RegistryReader['iface']['parseLog']>>[];

/**
 * Confirms a wallet-signed issuance (one certificate or a bulk chunk). The transaction must cover
 * only certificates this institution has waiting for a wallet signature, with exactly the database
 * hashes in both the calldata and the registry's events, and the on-chain records must match. The
 * certificates in the transaction are marked issued; any that were left out of it (revoked in the
 * meantime, or split off) stay waiting in a job of their own, so a partial chunk never completes
 * silently and nothing is anchored twice.
 */
async function confirmIssue(
  job: BlockchainJob,
  reader: RegistryReader,
  signer: string,
  call: ParsedCall,
  events: ParsedEvents,
  info: { txHash: string; blockNumber: number; timestamp: Date },
): Promise<VerifyOutcome> {
  const institutionId = job.institutionId!;
  // Everything this institution currently has waiting for a wallet signature
  const open = await prisma.blockchainJob.findMany({
    where: {
      institutionId,
      signingMode: 'WALLET',
      type: { in: ['ISSUE', 'ISSUE_BATCH'] },
      status: { in: ['AWAITING_SIGNATURE', 'SUBMITTED'] },
    },
    select: { id: true, certificateIds: true },
  });
  const poolIds = [...new Set([...job.certificateIds, ...open.flatMap((o) => o.certificateIds)])];
  const certs = await prisma.certificate.findMany({
    where: { id: { in: poolIds }, institutionId },
    include: { institution: { select: { onchainIssuerId: true } } },
  });
  const byHash = new Map<string, (typeof certs)[number]>(
    certs.filter((c) => c.dataHash && c.fileHash).map((c) => [certIdHash(c.code), c] as const),
  );

  const args = call?.name === 'issueBatchAttested' ? (call.args[0] as unknown[][]) : null;
  const issued = events.filter((e) => e.name === 'CertificateIssued');
  const mismatch = async (why: string) => {
    await release(job, `${why} Nothing was applied. Sign again.`);
    return 'RELEASED' as const;
  };
  if (!args || args.length === 0) return mismatch('The transaction does not match this request.');
  if (issued.length !== args.length || events.length !== args.length) {
    return mismatch('The transaction recorded unexpected events.');
  }

  const anchored: typeof certs = [];
  const seen = new Set<string>();
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    const idHash = lower(String(a[0]));
    const cert = byHash.get(idHash);
    const expected = cert && {
      dataHash: lower(cert.dataHash!),
      fileHash: lower(cert.fileHash!),
      issuerId: lower(cert.institution.onchainIssuerId),
    };
    const ev = issued[i]!.args;
    if (
      !cert ||
      !expected ||
      seen.has(idHash) ||
      lower(String(a[1])) !== expected.dataHash ||
      lower(String(a[2])) !== expected.fileHash ||
      lower(String(a[3])) !== expected.issuerId ||
      lower(String(ev.certIdHash)) !== idHash ||
      lower(String(ev.dataHash)) !== expected.dataHash ||
      lower(String(ev.fileHash)) !== expected.fileHash ||
      lower(String(ev.issuerId)) !== expected.issuerId
    ) {
      return mismatch('The transaction does not match the certificates waiting to be signed.');
    }
    seen.add(idHash);
    anchored.push(cert);
  }
  // The job's own certificates must be among them (a transaction for other work cannot confirm it)
  if (!anchored.some((c) => job.certificateIds.includes(c.id))) {
    return mismatch('The transaction does not match this request.');
  }

  for (let i = 0; i < anchored.length; i += 25) {
    const records = await Promise.all(
      anchored.slice(i, i + 25).map((c) => reader.getCertificate(certIdHash(c.code))),
    );
    for (const [k, record] of records.entries()) {
      const c = anchored[i + k]!;
      if (
        record.issuedAt === 0n ||
        record.dataHash !== lower(c.dataHash!) ||
        record.fileHash !== lower(c.fileHash!) ||
        record.issuerId !== lower(c.institution.onchainIssuerId)
      ) {
        await release(
          job,
          'The on-chain record does not match these certificates. Nothing was applied.',
        );
        return 'RELEASED';
      }
    }
  }

  const anchoredIds = new Set(anchored.map((c) => c.id));
  const own = new Set(job.certificateIds);
  // Certificates of this job that the transaction did not cover and that still need anchoring
  const leftover = certs
    .filter((c) => own.has(c.id) && !anchoredIds.has(c.id) && c.status === 'PENDING')
    .map((c) => c.id);

  const done = await prisma.$transaction(async (tx) => {
    const { count } = await tx.blockchainJob.updateMany({
      where: { id: job.id, status: 'SUBMITTED', txHash: job.txHash },
      data: {
        status: 'CONFIRMED',
        signerAddress: signer,
        lastError: null,
        certificateIds: job.certificateIds.filter((id) => anchoredIds.has(id)),
      },
    });
    if (count === 0) return false; // another verifier got there first
    if (leftover.length) {
      await tx.blockchainJob.create({
        data: {
          type: job.type === 'ISSUE' ? 'ISSUE' : 'ISSUE_BATCH',
          certificateIds: leftover,
          maxAttempts: job.maxAttempts,
          status: 'AWAITING_SIGNATURE',
          signingMode: 'WALLET',
          institutionId,
        },
      });
    }
    // Other open requests that this transaction happened to cover are no longer needed
    for (const o of open) {
      if (o.id === job.id) continue;
      const rest = o.certificateIds.filter((id) => !anchoredIds.has(id));
      if (rest.length === o.certificateIds.length) continue;
      await tx.blockchainJob.updateMany({
        where: { id: o.id, status: 'AWAITING_SIGNATURE' },
        data:
          rest.length === 0
            ? { status: 'CONFIRMED', lastError: 'Anchored by another transaction' }
            : { certificateIds: rest },
      });
    }
    return true;
  });
  if (!done) return 'PENDING';

  await markAnchored(
    { chainId: reader.chainId, registryAddress: reader.registryAddress },
    [...anchoredIds],
    info,
  );
  // Bulk batches show their progress from their certificates
  for (const batchId of new Set(anchored.map((c) => c.batchId).filter((b): b is string => !!b))) {
    await refreshBatchStatus(prisma, batchId);
  }
  await recordAudit(prisma, {
    action: 'CERTIFICATE_ANCHORED',
    institutionId,
    entityType: 'certificate',
    entityId: anchored[0]!.id,
    metadata: {
      count: anchored.length,
      txHash: job.txHash,
      signer,
      mode: 'WALLET',
      codes: anchored.slice(0, 100).map((c) => c.code),
      leftover: leftover.length,
    },
  });
  return 'CONFIRMED';
}

/** Finds the transaction for a job whose submit call was lost (closed tab, speed-up, cancel). */
async function tryReconcile(job: BlockchainJob) {
  const reader = (await contextOf(job.institutionId!)).reader;
  const certs = await prisma.certificate.findMany({ where: { id: { in: job.certificateIds } } });
  let found: { txHash: string } | null = null;
  for (const cert of certs) {
    const idHash = certIdHash(cert.code);
    // Only search the logs for certificates the registry already knows about
    const record = await reader.getCertificate(idHash);
    if (record.issuedAt === 0n || (job.type === 'REVOKE' && record.revokedAt === 0n)) continue;
    found = await reader.findTransaction(job.type === 'REVOKE' ? 'revoked' : 'issued', idHash);
    if (found) break;
  }
  if (!found) return;
  await prisma.blockchainJob.updateMany({
    where: { id: job.id, status: 'AWAITING_SIGNATURE' },
    data: { status: 'SUBMITTED', txHash: found.txHash, submittedAt: new Date() },
  });
  await verifyWalletJob(job.id);
}

/**
 * Periodic pass (worker): verifies submitted wallet jobs, and looks for on-chain records of jobs that
 * are still "awaiting signature" (a transaction that was sent but never reported).
 */
export async function reconcileWalletJobs(includeAwaiting = true): Promise<number> {
  if (configuredRegistries().length === 0) return 0;
  const jobs = await prisma.blockchainJob.findMany({
    where: {
      signingMode: 'WALLET',
      OR: [
        { status: 'SUBMITTED' },
        // Only look for lost transactions once a request has been waiting a while (log queries are costly)
        ...(includeAwaiting
          ? [
              {
                status: 'AWAITING_SIGNATURE' as const,
                updatedAt: { lt: new Date(Date.now() - 2 * 60_000) },
              },
            ]
          : []),
      ],
    },
    orderBy: { updatedAt: 'asc' },
    take: 25,
  });
  for (const job of jobs) {
    try {
      if (job.status === 'SUBMITTED') await verifyWalletJob(job.id);
      else await tryReconcile(job);
    } catch (err) {
      await prisma.blockchainJob.updateMany({
        where: { id: job.id },
        data: { lastError: sanitizeError(err) },
      });
    }
  }
  return jobs.length;
}

export const txHashPattern = /^0x[0-9a-fA-F]{64}$/;
export function parseTxHash(value: unknown) {
  if (typeof value !== 'string' || !txHashPattern.test(value)) {
    throw badRequest('Enter a valid transaction hash', 'VALIDATION_ERROR');
  }
  return value.toLowerCase();
}
