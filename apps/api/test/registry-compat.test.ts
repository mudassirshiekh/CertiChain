import { certIdHash, certiChainRegistryAbi } from '@certichain/shared';
import { Contract } from 'ethers';
import { beforeEach, describe, expect, it } from 'vitest';
import { processNextBlockchainJob } from '../src/worker/anchoring';
import { TEST_CHAIN } from './chain';
import {
  chainClient,
  issueCertificate,
  loginAs,
  makeApp,
  prisma,
  resetDb,
  seedTenants,
} from './helpers';
import { deployRegistryV1 } from './registry';

/**
 * Registry versioning: the API's custodial (server-signed) workflow must work unchanged against
 * registry v2 (what every other test file uses) AND against an existing v1 deployment.
 */
const app = makeApp();
let t: Awaited<ReturnType<typeof seedTenants>>;

beforeEach(async () => {
  await resetDb();
  t = await seedTenants();
});

async function drain(client: ReturnType<typeof chainClient>) {
  let n = 0;
  while (await processNextBlockchainJob(client)) n++;
  return n;
}

describe('registry v2 on the test chain', () => {
  it('is the deployed version, with the API wallet as relayer and separate role holders', async () => {
    const client = chainClient();
    const registry = new Contract(
      TEST_CHAIN.registryAddress,
      certiChainRegistryAbi,
      client.provider,
    );
    expect(await registry.getFunction('VERSION')()).toBe(2n);
    const has = (role: string, account: string) => registry.getFunction('hasRole')(role, account);
    const RELAYER = await registry.getFunction('RELAYER_ROLE')();
    const MANAGER = await registry.getFunction('ISSUER_MANAGER_ROLE')();
    const ADMIN = await registry.getFunction('DEFAULT_ADMIN_ROLE')();
    expect(await has(RELAYER, client.issuerAddress)).toBe(true);
    expect(await has(ADMIN, client.issuerAddress)).toBe(false);
    expect(await has(MANAGER, client.issuerAddress)).toBe(false);
    expect(await has(MANAGER, TEST_CHAIN.issuerManagerAddress)).toBe(true);
    const ATTESTER = await registry.getFunction('ATTESTER_ROLE')();
    expect(await has(ATTESTER, TEST_CHAIN.attesterAddress)).toBe(true);
    expect(await has(ATTESTER, client.issuerAddress)).toBe(false);
  });
});

describe('backward compatibility with an existing v1 deployment', () => {
  it('anchors, reconciles and revokes through v1 with the unchanged worker', async () => {
    const v1Address = await deployRegistryV1(TEST_CHAIN.rpcUrl);
    const v1 = chainClient({ registryAddress: v1Address });
    const v1Contract = new Contract(v1Address, certiChainRegistryAbi, v1.provider);
    await expect(v1Contract.getFunction('VERSION')()).rejects.toThrow(); // really v1

    const a = await loginAs(app, t.adminA.email);

    // 1. Normal anchoring
    const issued = await issueCertificate(a);
    expect(await drain(v1)).toBe(1);
    const row = await prisma.certificate.findUniqueOrThrow({ where: { id: issued.id } });
    expect(row).toMatchObject({ status: 'ISSUED', contractAddress: v1Address.toLowerCase() });
    const record = await v1.getCertificate(certIdHash(issued.code));
    expect(record.fileHash).toBe(row.fileHash);
    expect(record.issuerId).toBe(t.instA.onchainIssuerId);

    // 2. Crash recovery: already on-chain, transaction located through the v1 event log
    const second = await issueCertificate(a, {
      recipient: { fullName: 'Ada Lovelace', email: 'ada@example.com' },
    });
    const secondRow = await prisma.certificate.findUniqueOrThrow({ where: { id: second.id } });
    const sent = await v1.issue({
      certIdHash: certIdHash(second.code),
      dataHash: secondRow.dataHash!,
      fileHash: secondRow.fileHash!,
      issuerId: t.instA.onchainIssuerId,
    });
    await v1.provider.waitForTransaction(sent.hash);
    expect(await drain(v1)).toBe(1);
    expect(await prisma.certificate.findUniqueOrThrow({ where: { id: second.id } })).toMatchObject({
      status: 'ISSUED',
      txHash: sent.hash,
    });

    // 3. Revocation
    await a.post(`/api/certificates/${issued.id}/revoke`).send({ reason: 'Issued in error' });
    expect(await drain(v1)).toBe(1);
    expect((await v1.getCertificate(certIdHash(issued.code))).revokedAt).toBeGreaterThan(0n);
    const revoked = await prisma.certificate.findUniqueOrThrow({ where: { id: issued.id } });
    expect(revoked.revokeConfirmedAt).not.toBeNull();
  });
});
