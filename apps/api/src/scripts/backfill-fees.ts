/**
 * Fills `chain_tx_fees` for anchoring/revocation transactions confirmed before fees were recorded.
 * Strictly read-only towards the chain (eth_getTransactionReceipt only) and additive in the database:
 * a row is written only when a receipt was fetched, succeeded (status 1) and was mined in the
 * recorded block on the recorded registry's chain. Anything else is skipped and reported; nothing is
 * estimated. Dry run by default.
 *
 *   npm run chain:backfill-fees -w @certichain/api            (report only)
 *   npm run chain:backfill-fees -w @certichain/api -- --apply (write verified rows)
 */
import { getRegistryContext, targetOfRecord } from '../blockchain/registries';
import { getRegistryReader } from '../blockchain/registry-reader';
import { prisma } from '../db/prisma';

interface Wanted {
  chainId: number;
  txHash: string;
  block: bigint | null;
  contract: string | null;
}

async function main() {
  const apply = process.argv.includes('--apply');
  const production = getRegistryReader();
  if (!production) throw new Error('The blockchain connection is not configured');
  const sandbox = await getRegistryContext('SANDBOX').then(
    (c) => c.reader,
    () => null,
  );
  const certs = await prisma.certificate.findMany({
    where: { OR: [{ txHash: { not: null } }, { revokeTxHash: { not: null } }] },
    select: {
      chainId: true,
      contractAddress: true,
      txHash: true,
      blockNumber: true,
      revokeTxHash: true,
      revokeBlockNumber: true,
    },
  });
  const wanted = new Map<string, Wanted>();
  for (const c of certs) {
    if (c.chainId === null) continue;
    for (const [hash, block] of [
      [c.txHash, c.blockNumber],
      [c.revokeTxHash, c.revokeBlockNumber],
    ] as const) {
      if (!hash) continue;
      const txHash = hash.toLowerCase();
      wanted.set(`${c.chainId}:${txHash}`, {
        chainId: c.chainId,
        txHash,
        block,
        contract: c.contractAddress,
      });
    }
  }
  const have = new Set(
    (await prisma.chainTxFee.findMany({ select: { chainId: true, txHash: true } })).map(
      (f) => `${f.chainId}:${f.txHash}`,
    ),
  );
  const out = { candidates: 0, written: 0, wouldWrite: 0, skipped: {} as Record<string, number> };
  const skip = (why: string) => (out.skipped[why] = (out.skipped[why] ?? 0) + 1);

  for (const [key, t] of wanted) {
    if (have.has(key)) continue;
    out.candidates++;
    const target = t.contract === null ? 'PRODUCTION' : targetOfRecord(t.chainId, t.contract);
    const reader = target === 'SANDBOX' ? sandbox : target === 'PRODUCTION' ? production : null;
    if (!reader) {
      skip('registry not configured');
      continue;
    }
    if (reader.chainId !== t.chainId) {
      skip('configured chain differs from the record');
      continue;
    }
    try {
      const receipt = await reader.provider.getTransactionReceipt(t.txHash);
      if (!receipt) skip('receipt not available from the RPC');
      else if (receipt.status !== 1) skip('transaction did not succeed');
      else if (t.block !== null && BigInt(receipt.blockNumber) !== t.block) {
        skip('block differs from the record');
      } else if (!apply) out.wouldWrite++;
      else {
        await prisma.chainTxFee.upsert({
          where: { chainId_txHash: { chainId: t.chainId, txHash: t.txHash } },
          create: {
            chainId: t.chainId,
            txHash: t.txHash,
            gasUsed: receipt.gasUsed,
            feeWei: receipt.gasUsed * receipt.gasPrice,
          },
          update: {},
        });
        out.written++;
      }
    } catch {
      skip('RPC error');
    }
  }
  console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', ...out }, null, 2));
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
