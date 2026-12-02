import { prisma } from '../db/prisma';
import { logger } from '../lib/logger';

interface ReceiptLike {
  gasUsed: bigint;
  /** ethers v6: the effective price actually paid per gas */
  gasPrice: bigint;
}
interface ReceiptProvider {
  getTransactionReceipt(hash: string): Promise<ReceiptLike | null>;
}

/**
 * Stores what a confirmed transaction really cost, once per (chain, transaction). A batch
 * transaction shared by many certificates therefore has exactly one row. Best effort: a failure
 * here must never affect anchoring, and analytics reports transactions without a row as
 * "fee not recorded" rather than guessing.
 */
export async function recordTxFee(
  provider: ReceiptProvider,
  chainId: number,
  txHash: string,
): Promise<void> {
  try {
    const receipt = await provider.getTransactionReceipt(txHash);
    if (!receipt || receipt.gasUsed < 0n || receipt.gasPrice < 0n) return;
    await prisma.chainTxFee.upsert({
      where: { chainId_txHash: { chainId, txHash: txHash.toLowerCase() } },
      create: {
        chainId,
        txHash: txHash.toLowerCase(),
        gasUsed: receipt.gasUsed,
        feeWei: receipt.gasUsed * receipt.gasPrice,
      },
      update: {},
    });
  } catch (err) {
    logger.warn({ err, txHash }, 'Could not record the transaction fee');
  }
}
