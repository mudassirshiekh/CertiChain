import { defineConfig } from 'vitest/config';
import { TEST_CHAIN } from './test/chain.ts';
import { scrubProcessEnv } from './test/isolation.ts';
import { resolveTestDatabaseUrl } from './test/testDb.ts';

// Shell and `.env` settings never reach a test: only the database URL is derived from them
const databaseUrl = resolveTestDatabaseUrl();
scrubProcessEnv();

export default defineConfig({
  test: {
    environment: 'node',
    globalSetup: ['./test/globalSetup.ts'],
    setupFiles: ['./test/setup.ts'],
    // Integration tests share one database and one local chain, so run files sequentially
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 120_000,
    env: {
      NODE_ENV: 'test',
      // Never real email
      MAIL_TRANSPORT: 'console',
      DATABASE_URL: databaseUrl,
      // A second, HTTPS origin stands in for an authorised dev tunnel
      WEB_ORIGIN: 'http://localhost:5173,https://dev-tunnel.example.test',
      APP_URL: 'http://localhost:5173',
      AUTH_RATE_LIMIT_MAX: '10000',
      WALLET_RATE_LIMIT_MAX: '10000',
      SIGNING_RATE_LIMIT_PER_MINUTE: '100000',
      API_RATE_LIMIT_PER_MINUTE: '100000',
      CHAIN_ID: String(TEST_CHAIN.chainId),
      CHAIN_RPC_URL: TEST_CHAIN.rpcUrl,
      REGISTRY_ADDRESS: TEST_CHAIN.registryAddress,
      ISSUER_PRIVATE_KEY: TEST_CHAIN.issuerKey,
      CHAIN_TX_TIMEOUT_SECONDS: '30',
      CHAIN_BATCH_SIZE: '50',
      WALLET_SIGNING_ENABLED: 'true',
      // Pinned so tests never depend on a developer's settings
      DEMO_MODE_ENABLED: 'false',
      DEMO_AUTO_AUTHORIZE_WALLETS: 'false',
      DEMO_AUTHORIZER_PRIVATE_KEY: '',
      // No sandbox registry unless a test configures its own
      SANDBOX_CHAIN_ID: '',
      SANDBOX_RPC_URL: '',
      SANDBOX_REGISTRY_ADDRESS: '',
      SANDBOX_REGISTRY_DEPLOY_BLOCK: '0',
      SANDBOX_ISSUER_PRIVATE_KEY: '',
      SANDBOX_ATTESTER_PRIVATE_KEY: '',
      // Hardhat account #3 (public development key): the registry's ATTESTER_ROLE holder in tests
      ATTESTER_PRIVATE_KEY: TEST_CHAIN.attesterKey,
      // Fixed test-only key so tests can assert exact verifier IP hashes
      VERIFICATION_IP_HMAC_SECRET: 'test-only-verification-ip-hmac-key-0123456789',
    },
  },
});
