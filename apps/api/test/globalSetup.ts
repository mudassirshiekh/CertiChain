import { execSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { TEST_CHAIN } from './chain';
import { assertIsolatedEnv, isolatedEnv } from './isolation';
import {
  contractsDir,
  deployRegistry,
  deploySandboxRegistry,
  ensureRegistryArtifact,
  hardhatCli,
  waitForRpc,
} from './registry';

const apiDir = fileURLToPath(new URL('..', import.meta.url));

/**
 * 1. Applies migrations to the test database.
 * 2. Starts a throwaway local Hardhat chain and deploys the real CertiChainRegistry to it,
 *    so anchoring tests exercise actual transactions (no mocked blockchain).
 */
export default async function setup(project: { config: { env: Record<string, string> } }) {
  // Fail before touching anything if the test configuration is not purely local
  assertIsolatedEnv(project.config.env);
  const databaseUrl = project.config.env.DATABASE_URL!;
  execSync('npx prisma migrate deploy', {
    cwd: apiDir,
    env: isolatedEnv({ DATABASE_URL: databaseUrl }),
    stdio: 'pipe',
  });

  ensureRegistryArtifact();

  const node = spawn(process.execPath, [hardhatCli, 'node', '--port', String(TEST_CHAIN.port)], {
    cwd: contractsDir,
    env: isolatedEnv(),
    stdio: 'ignore',
  });
  await waitForRpc(TEST_CHAIN.rpcUrl, 60_000);

  const address = await deployRegistry(TEST_CHAIN.rpcUrl);
  if (address.toLowerCase() !== TEST_CHAIN.registryAddress.toLowerCase()) {
    node.kill();
    throw new Error(
      `Registry deployed at ${address}, expected ${TEST_CHAIN.registryAddress}. ` +
        `Is another process already using port ${TEST_CHAIN.port}?`,
    );
  }

  const sandbox = await deploySandboxRegistry(TEST_CHAIN.rpcUrl);
  if (sandbox.toLowerCase() !== TEST_CHAIN.sandboxRegistryAddress.toLowerCase()) {
    node.kill();
    throw new Error(
      `Sandbox registry deployed at ${sandbox}, expected ${TEST_CHAIN.sandboxRegistryAddress}`,
    );
  }

  return () => {
    node.kill();
  };
}
