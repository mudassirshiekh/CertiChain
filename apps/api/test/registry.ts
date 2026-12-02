import { execSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ContractFactory, JsonRpcProvider, Wallet } from 'ethers';
import { assertLocalNode } from './isolation';
import { TEST_CHAIN } from './chain';

export const contractsDir = fileURLToPath(new URL('../../../packages/contracts', import.meta.url));
export const hardhatCli = fileURLToPath(
  new URL('../../../node_modules/hardhat/dist/src/cli.js', import.meta.url),
);
const artifactPath = (name: string) =>
  `${contractsDir}/artifacts/contracts/${name}.sol/${name}.json`;

export async function waitForRpc(url: string, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }),
      });
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Hardhat node did not start on ${url}`);
}

/** Compiles the contracts if needed (artifacts are git-ignored). */
export function ensureRegistryArtifact() {
  if (!['CertiChainRegistry', 'CertiChainRegistryV2'].every((n) => existsSync(artifactPath(n))))
    execSync('npx hardhat build', { cwd: contractsDir, stdio: 'pipe' });
}

/** Deploys a compiled registry contract with the given constructor arguments. */
async function deploy(
  rpcUrl: string,
  name: string,
  args: (wallets: { admin: string; issuer: string }) => string[],
) {
  await assertLocalNode(rpcUrl);
  ensureRegistryArtifact();
  const provider = new JsonRpcProvider(rpcUrl, TEST_CHAIN.chainId, { staticNetwork: true });
  try {
    const admin = new Wallet(TEST_CHAIN.adminKey, provider);
    const issuer = new Wallet(TEST_CHAIN.issuerKey);
    const artifact = JSON.parse(readFileSync(artifactPath(name), 'utf8')) as {
      abi: [];
      bytecode: string;
    };
    const contract = await new ContractFactory(artifact.abi, artifact.bytecode, admin).deploy(
      ...args({ admin: admin.address, issuer: issuer.address }),
    );
    await contract.waitForDeployment();
    return await contract.getAddress();
  } finally {
    provider.destroy();
  }
}

/**
 * Deploys the real CertiChainRegistryV2 to a local Hardhat chain using Hardhat's public dev keys:
 * admin = account #0, relayer (the API's custodial signer) = account #1, issuer manager = #2,
 * attester = #3. Returns the registry address.
 */
export const deployRegistry = (rpcUrl: string) =>
  deploy(rpcUrl, 'CertiChainRegistryV2', (w) => [
    w.admin,
    w.issuer,
    TEST_CHAIN.issuerManagerAddress,
    TEST_CHAIN.attesterAddress,
  ]);

/** Deploys the separate sandbox registry (same contract, its own relayer, manager and attester). */
export const deploySandboxRegistry = (rpcUrl: string) =>
  deploy(rpcUrl, 'CertiChainRegistryV2', (w) => [
    w.admin,
    TEST_CHAIN.sandboxIssuerAddress,
    TEST_CHAIN.sandboxManagerAddress,
    TEST_CHAIN.sandboxAttesterAddress,
  ]);

/** Deploys the original v1 registry (admin = #0, issuer = #1), for backward-compatibility tests. */
export const deployRegistryV1 = (rpcUrl: string) =>
  deploy(rpcUrl, 'CertiChainRegistry', (w) => [w.admin, w.issuer]);
