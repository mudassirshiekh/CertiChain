import { defineConfig } from 'vitest/config';
import { TEST_CHAIN } from './test/chain.ts';
import { resolveTestDatabaseUrl } from './test/testDb.ts';

export default defineConfig({
  test: {
    environment: 'node',
    globalSetup: ['./test/globalSetup.ts'],
    // Integration tests share one database and one local chain, so run files sequentially
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 120_000,
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: resolveTestDatabaseUrl(),
      WEB_ORIGIN: 'http://localhost:5173',
      APP_URL: 'http://localhost:5173',
      AUTH_RATE_LIMIT_MAX: '10000',
      API_RATE_LIMIT_PER_MINUTE: '100000',
      CHAIN_ID: String(TEST_CHAIN.chainId),
      CHAIN_RPC_URL: TEST_CHAIN.rpcUrl,
      REGISTRY_ADDRESS: TEST_CHAIN.registryAddress,
      ISSUER_PRIVATE_KEY: TEST_CHAIN.issuerKey,
      CHAIN_TX_TIMEOUT_SECONDS: '30',
      CHAIN_BATCH_SIZE: '50',
    },
  },
});
