/**
 * Read-only: compares the certificates the database believes are anchored with what the configured
 * registry actually holds. A local Hardhat node keeps its state in memory only (Hardhat 3 / EDR has
 * no dump or load), so after a restart the database can be ahead of the chain. This reports the gap;
 * it never writes to the database or the chain.
 *
 *   npm run chain:drift -w @certichain/api
 */
import { certIdHash } from '@certichain/shared';
import { getRegistryContext, targetOfRecord } from '../blockchain/registries';
import { getRegistryReader } from '../blockchain/registry-reader';
import { env } from '../config/env';
import { prisma } from '../db/prisma';

type Verdict = 'on-chain' | 'missing' | 'mismatch';

async function main() {
  const reader = getRegistryReader();
  if (!reader) throw new Error('The blockchain connection is not configured');
  const sandbox = await getRegistryContext('SANDBOX').then(
    (c) => c.reader,
    () => null,
  );
  const head = await reader.provider.getBlockNumber();
  const certs = await prisma.certificate.findMany({
    where: { txHash: { not: null } },
    select: {
      code: true,
      status: true,
      dataHash: true,
      fileHash: true,
      chainId: true,
      contractAddress: true,
      institution: { select: { isDemo: true, signingMode: true } },
    },
  });

  const tally: Record<string, Record<Verdict | 'unknown-registry', number>> = {};
  const samples: string[] = [];
  for (let i = 0; i < certs.length; i += 25) {
    const slice = certs.slice(i, i + 25);
    // Each certificate is read from the registry it is recorded on; unknown ones are only counted
    const readerOf = (c: (typeof slice)[number]) => {
      if (c.contractAddress === null) return reader; // older rows without a recorded contract
      const target = targetOfRecord(c.chainId, c.contractAddress);
      return target === 'SANDBOX' ? sandbox : target === 'PRODUCTION' ? reader : null;
    };
    const records = await Promise.all(
      slice.map((c) => readerOf(c)?.getCertificate(certIdHash(c.code)) ?? null),
    );
    slice.forEach((c, k) => {
      const r = records[k];
      const verdict: Verdict | 'unknown-registry' = !r
        ? 'unknown-registry'
        : r.issuedAt === 0n
          ? 'missing'
          : r.dataHash === c.dataHash?.toLowerCase() && r.fileHash === c.fileHash?.toLowerCase()
            ? 'on-chain'
            : 'mismatch';
      const key = `${c.institution.isDemo ? 'demo' : 'real'}/${c.institution.signingMode}/chain ${c.chainId}`;
      (tally[key] ??= { 'on-chain': 0, missing: 0, mismatch: 0, 'unknown-registry': 0 })[verdict]++;
      if (verdict !== 'on-chain' && samples.length < 10) samples.push(`${c.code} (${verdict})`);
    });
  }
  console.log(
    JSON.stringify(
      {
        registry: reader.registryAddress,
        configuredChainId: env.CHAIN_ID,
        headBlock: head,
        certificatesWithAnchor: certs.length,
        byGroup: tally,
        sample: samples,
        note:
          head < 100 && certs.length > 0
            ? 'Few blocks on this chain but many anchored certificates: the local node was probably restarted. Records are intact in the database; they are not on this chain.'
            : undefined,
      },
      null,
      2,
    ),
  );
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
