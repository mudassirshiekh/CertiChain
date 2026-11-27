import { execSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ContractFactory, JsonRpcProvider, Wallet } from 'ethers';
import { TEST_CHAIN } from './chain';

export const contractsDir = fileURLToPath(new URL('../../../packages/contracts', import.meta.url));
export const hardhatCli = fileURLToPath(
  new URL('../../../node_modules/hardhat/dist/src/cli.js', import.meta.url),
);
const artifactPath = `${contractsDir}/artifacts/contracts/CertiChainRegistry.sol/CertiChainRegistry.json`;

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
  if (!existsSync(artifactPath))
    execSync('npx hardhat build', { cwd: contractsDir, stdio: 'pipe' });
}

/**
 * Deploys the real CertiChainRegistry to a local Hardhat chain using Hardhat's public dev keys
 * (admin = account #0, issuer = account #1). Returns the registry address.
 */
export async function deployRegistry(rpcUrl: string): Promise<string> {
  ensureRegistryArtifact();
  const provider = new JsonRpcProvider(rpcUrl, TEST_CHAIN.chainId, { staticNetwork: true });
  try {
    const admin = new Wallet(TEST_CHAIN.adminKey, provider);
    const issuer = new Wallet(TEST_CHAIN.issuerKey);
    const artifact = JSON.parse(readFileSync(artifactPath, 'utf8')) as {
      abi: [];
      bytecode: string;
    };
    const contract = await new ContractFactory(artifact.abi, artifact.bytecode, admin).deploy(
      admin.address,
      issuer.address,
    );
    await contract.waitForDeployment();
    return await contract.getAddress();
  } finally {
    provider.destroy();
  }
}
