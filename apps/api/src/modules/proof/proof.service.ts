import {
  certIdHash as hashOfCode,
  explorerAddressUrl,
  explorerTxUrl,
  getChain,
  type BlockchainProof,
  type ProofEvent,
  type TransactionProof,
} from '@certichain/shared';
import { formatEther } from 'ethers';
import {
  getRegistryContext,
  targetOfRecord,
  type RegistryContext,
} from '../../blockchain/registries';
import { prisma } from '../../db/prisma';
import { notFound } from '../../lib/errors';
import { logger } from '../../lib/logger';
import { NO_MATCH_MESSAGE } from '../verification/verification.service';

/**
 * Blockchain Proof Explorer: re-reads the evidence for a certificate straight from its own registry
 * (never another one) and reports exactly what was found. `verified` is true only for a successful
 * receipt addressed to that registry that contains this certificate's own event with the stored
 * hashes. Anything unavailable, pending or inconsistent is labelled as such. No personal data.
 */
const proofSelect = {
  id: true,
  code: true,
  status: true,
  dataHash: true,
  fileHash: true,
  chainId: true,
  contractAddress: true,
  txHash: true,
  blockNumber: true,
  anchoredAt: true,
  revokedAt: true,
  revokeTxHash: true,
  revokeBlockNumber: true,
  institution: { select: { isDemo: true } },
} as const;

type Row = NonNullable<Awaited<ReturnType<typeof loadRow>>>;

const loadRow = (where: { id: string; institutionId: string } | { code: string }) =>
  prisma.certificate.findFirst({ where, select: proofSelect });

function blank(
  kind: TransactionProof['kind'],
  status: TransactionProof['status'],
  note: string,
  txHash: string | null = null,
  chainId: number | null = null,
): TransactionProof {
  return {
    kind,
    status,
    verified: false,
    note,
    txHash,
    explorerUrl: explorerTxUrl(chainId, txHash),
    blockNumber: null,
    blockTimestamp: null,
    confirmations: null,
    requiredConfirmations: null,
    signer: null,
    signerUrl: null,
    signingMethod: null,
    gasUsed: null,
    gasPriceWei: null,
    feeWei: null,
    feeNative: null,
    nativeSymbol: null,
    batchSize: null,
    events: [],
  };
}

async function readTransaction(
  kind: TransactionProof['kind'],
  ctx: RegistryContext | null,
  row: Row,
  txHash: string,
  method: TransactionProof['signingMethod'],
  expected: { blockNumber: bigint | null; dataHash?: string | null; fileHash?: string | null },
): Promise<TransactionProof> {
  if (!ctx) {
    return blank(
      kind,
      'UNAVAILABLE',
      'This record is on a registry this server is not configured to read, so it could not be checked. It is not being treated as verified.',
      txHash,
      row.chainId,
    );
  }
  const base = blank(kind, 'UNAVAILABLE', '', txHash, ctx.chainId);
  const { provider, iface } = ctx.reader;
  try {
    const receipt = await provider.getTransactionReceipt(txHash);
    if (!receipt) {
      return {
        ...base,
        status: 'PENDING',
        note: 'The blockchain has not returned a receipt for this transaction yet (still being mined, or the network node is behind). Nothing is verified until it does.',
      };
    }
    const [tx, block, head] = await Promise.all([
      provider.getTransaction(txHash),
      provider.getBlock(receipt.blockNumber),
      provider.getBlockNumber(),
    ]);
    const gasPrice = receipt.gasPrice ?? 0n;
    const fee = receipt.gasUsed * gasPrice;
    const confirmations = Math.max(0, head - receipt.blockNumber + 1);
    const signer = (tx?.from ?? receipt.from).toLowerCase();
    const shown: TransactionProof = {
      ...base,
      blockNumber: String(receipt.blockNumber),
      blockTimestamp: block ? new Date(block.timestamp * 1000).toISOString() : null,
      confirmations,
      requiredConfirmations: ctx.reader.confirmations,
      signer,
      signerUrl: explorerAddressUrl(ctx.chainId, signer),
      signingMethod: method,
      gasUsed: receipt.gasUsed.toString(),
      gasPriceWei: gasPrice.toString(),
      feeWei: fee.toString(),
      feeNative: formatEther(fee),
      nativeSymbol: getChain(ctx.chainId)?.nativeCurrency.symbol ?? null,
    };
    if (receipt.status !== 1) {
      return {
        ...shown,
        status: 'FAILED',
        note: 'The transaction was mined but failed on-chain. It did not change the registry.',
      };
    }
    if (receipt.to?.toLowerCase() !== ctx.registryAddress) {
      return {
        ...shown,
        status: 'MISMATCH',
        note: 'This transaction was not sent to the certificate’s registry, so it is not accepted as proof.',
      };
    }

    const wanted = hashOfCode(row.code).toLowerCase();
    const wantedName = kind === 'ISSUANCE' ? 'CertificateIssued' : 'CertificateRevoked';
    const events: ProofEvent[] = [];
    let issuedInTx = 0;
    let consistent = true;
    for (const log of receipt.logs) {
      if (log.address.toLowerCase() !== ctx.registryAddress) continue;
      const parsed = iface.parseLog({ topics: [...log.topics], data: log.data });
      if (!parsed) continue;
      if (parsed.name === 'CertificateIssued') issuedInTx++;
      if (parsed.name !== wantedName || String(parsed.args.certIdHash).toLowerCase() !== wanted) {
        continue;
      }
      const args: Record<string, string> = {};
      for (const input of parsed.fragment.inputs) {
        const value = parsed.args[input.name];
        args[input.name] = input.name.endsWith('At')
          ? new Date(Number(value) * 1000).toISOString()
          : String(value).toLowerCase();
      }
      if (kind === 'ISSUANCE') {
        if (expected.dataHash && args.dataHash !== expected.dataHash.toLowerCase()) {
          consistent = false;
        }
        if (expected.fileHash && args.fileHash !== expected.fileHash.toLowerCase()) {
          consistent = false;
        }
      }
      events.push({ name: parsed.name, args, logIndex: log.index });
    }
    const withEvents: TransactionProof = {
      ...shown,
      events,
      batchSize: kind === 'ISSUANCE' && issuedInTx > 1 ? issuedInTx : null,
    };
    if (events.length === 0) {
      return {
        ...withEvents,
        status: 'MISMATCH',
        note: `The transaction does not contain a ${wantedName} event for this certificate, so it is not accepted as proof.`,
      };
    }
    const wrongBlock =
      expected.blockNumber !== null && expected.blockNumber !== BigInt(receipt.blockNumber);
    if (!consistent || wrongBlock) {
      return {
        ...withEvents,
        status: 'MISMATCH',
        note: 'The on-chain event does not match CertiChain’s stored fingerprints or block, so it is not accepted as proof.',
      };
    }
    if (confirmations < ctx.reader.confirmations) {
      return {
        ...withEvents,
        status: 'PENDING',
        note: `Mined, waiting for confirmations (${confirmations} of ${ctx.reader.confirmations}).`,
      };
    }
    return {
      ...withEvents,
      status: 'CONFIRMED',
      verified: true,
      note:
        kind === 'ISSUANCE'
          ? 'Verified: this server read the receipt from the registry and found this certificate’s issuance event with matching fingerprints.'
          : 'Verified: this server read the receipt from the registry and found this certificate’s revocation event.',
    };
  } catch (err) {
    logger.warn({ err, txHash }, 'Proof explorer could not read the chain');
    return {
      ...base,
      note: 'The blockchain network could not be reached just now. This is not a verification result; try again shortly.',
    };
  }
}

// The explorer and the timeline both need the proof for one page view: share one read for a few seconds
const recent = new Map<string, { at: number; value: Promise<BlockchainProof> }>();
const RECENT_MS = 10_000;

function build(row: Row, scope: 'institution' | 'public'): Promise<BlockchainProof> {
  const key = [
    scope,
    row.id,
    row.txHash,
    row.revokeTxHash,
    row.dataHash,
    row.contractAddress,
    row.revokedAt?.getTime(),
  ].join(':');
  const hit = recent.get(key);
  if (hit && Date.now() - hit.at < RECENT_MS) return hit.value;
  for (const [k, v] of recent) if (Date.now() - v.at >= RECENT_MS) recent.delete(k);
  const value = read(row, scope);
  recent.set(key, { at: Date.now(), value });
  value.catch(() => recent.delete(key));
  return value;
}

async function read(row: Row, scope: 'institution' | 'public'): Promise<BlockchainProof> {
  const target = targetOfRecord(row.chainId, row.contractAddress);
  let ctx: RegistryContext | null = null;
  if (target) {
    try {
      ctx = await getRegistryContext(target);
    } catch {
      ctx = null; // fails closed: reported as unavailable, never read from another registry
    }
  }
  const jobs = await prisma.blockchainJob.findMany({
    where: { certificateIds: { has: row.id }, status: { not: 'FAILED' } },
    orderBy: { createdAt: 'desc' },
    select: { type: true, signingMode: true, txHash: true },
  });
  const issueJob = jobs.find((j) => j.type !== 'REVOKE');
  const revokeJob = jobs.find((j) => j.type === 'REVOKE');

  const issuance = row.txHash
    ? await readTransaction('ISSUANCE', ctx, row, row.txHash, issueJob?.signingMode ?? null, {
        blockNumber: row.blockNumber,
        dataHash: row.dataHash,
        fileHash: row.fileHash,
      })
    : blank(
        'ISSUANCE',
        'NOT_RECORDED',
        'This certificate has not been written to the blockchain yet.',
      );

  let revocation: TransactionProof | null = null;
  if (row.revokedAt && row.txHash) {
    // A wallet transaction that is not confirmed yet is shown to the institution only
    const hash = row.revokeTxHash ?? (scope === 'institution' ? (revokeJob?.txHash ?? null) : null);
    revocation = hash
      ? await readTransaction('REVOCATION', ctx, row, hash, revokeJob?.signingMode ?? null, {
          blockNumber: row.revokeBlockNumber,
        })
      : blank(
          'REVOCATION',
          'PENDING',
          'Revocation requested, but it is not on the blockchain yet: the registry still shows this certificate as valid until the revocation transaction is confirmed.',
        );
  }

  return {
    code: row.code,
    demo: row.institution.isDemo,
    registry: {
      chainId: row.chainId,
      chainName: getChain(row.chainId)?.name ?? null,
      address: row.contractAddress?.toLowerCase() ?? null,
      addressUrl: explorerAddressUrl(row.chainId, row.contractAddress),
      type: target ?? 'UNKNOWN',
    },
    fingerprints: {
      certIdHash: hashOfCode(row.code),
      dataHash: row.dataHash,
      fileHash: row.fileHash,
    },
    issuance,
    revocation,
    checkedAt: new Date().toISOString(),
  };
}

/** For signed-in institution users: scoped to the caller's institution. */
export async function getInstitutionProof(institutionId: string, id: string) {
  const row = await loadRow({ id, institutionId });
  if (!row) throw notFound('Certificate not found');
  return build(row, 'institution');
}

/** For anyone: only anchored, issued or revoked certificates exist publicly (like verification). */
export async function getPublicProof(code: string) {
  const row = await loadRow({ code });
  if (!row || row.anchoredAt === null || (row.status !== 'ISSUED' && row.status !== 'REVOKED')) {
    throw notFound(NO_MATCH_MESSAGE);
  }
  return build(row, 'public');
}
