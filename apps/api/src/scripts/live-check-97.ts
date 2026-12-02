import { Contract, JsonRpcProvider } from 'ethers';
import { certiChainRegistryAbi, certIdHash } from '@certichain/shared';
import { prisma } from '../db/prisma';
const RPCS = [
  'https://data-seed-prebsc-1-s1.bnbchain.org:8545',
  'https://bsc-testnet-rpc.publicnode.com',
];
const REG = '0x51e3118ad088fd65fc8c43312d93552866d56a64';
const rows = await prisma.certificate.findMany({
  where: { chainId: 97 },
  select: { code: true, status: true, txHash: true, blockNumber: true, revokeTxHash: true },
});
for (const url of RPCS) {
  const host = new URL(url).host;
  const p = new JsonRpcProvider(url, 97, { staticNetwork: true });
  const t = async <T>(f: () => Promise<T>) => {
    try {
      return await Promise.race([
        f(),
        new Promise<never>((_, r) => setTimeout(() => r(new Error('timeout 8s')), 8000)),
      ]);
    } catch (e) {
      return `ERR ${(e as Error).message.slice(0, 80)}`;
    }
  };
  console.log(`== ${host}`);
  console.log('head', await t(() => p.getBlockNumber()));
  console.log(
    'code@registry',
    await t(async () => ((await p.getCode(REG)).length > 2 ? 'contract present' : 'NO CODE')),
  );
  const c = new Contract(REG, certiChainRegistryAbi, p) as unknown as {
    getCertificate(h: string): Promise<{ issuedAt: bigint; revokedAt: bigint }>;
  };
  for (const r of rows) {
    const rec = await t(async () => {
      const x = await c.getCertificate(certIdHash(r.code));
      return `issuedAt=${x.issuedAt} revokedAt=${x.revokedAt}`;
    });
    const rc = await t(async () => {
      const x = await p.getTransactionReceipt(r.txHash!);
      return x
        ? `status=${x.status} block=${x.blockNumber} dbBlock=${r.blockNumber} gasUsed=${x.gasUsed}`
        : 'null receipt';
    });
    const rv = r.revokeTxHash
      ? await t(async () => {
          const x = await p.getTransactionReceipt(r.revokeTxHash!);
          return x ? `status=${x.status} block=${x.blockNumber}` : 'null receipt';
        })
      : '-';
    console.log(r.code, r.status, '| registry:', rec, '| issueRx:', rc, '| revokeRx:', rv);
  }
}
await prisma.$disconnect();
