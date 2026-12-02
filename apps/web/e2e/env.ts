import { isolatedEnv, LOCAL_CHAIN_ID } from '../../api/test/isolation';
import { TEST_CHAIN } from '../../api/test/chain';
import { E2E } from './config';

/** The complete environment of each E2E service: nothing comes from `.env` files or the shell. */
export function apiEnv(databaseUrl: string, registry: string, hmacSecret: string) {
  return isolatedEnv({
    NODE_ENV: 'development',
    PORT: String(E2E.apiPort),
    WEB_ORIGIN: E2E.webUrl,
    APP_URL: E2E.webUrl,
    LOG_LEVEL: 'warn',
    MAIL_TRANSPORT: 'console',
    DATABASE_URL: databaseUrl,
    CHAIN_ID: String(LOCAL_CHAIN_ID),
    CHAIN_RPC_URL: E2E.rpcUrl,
    REGISTRY_ADDRESS: registry,
    REGISTRY_DEPLOY_BLOCK: '0',
    ISSUER_PRIVATE_KEY: TEST_CHAIN.issuerKey,
    WALLET_AUTH_CHAIN_IDS: String(LOCAL_CHAIN_ID),
    DEMO_MODE_ENABLED: 'false',
    DEMO_AUTO_AUTHORIZE_WALLETS: 'false',
    CHAIN_CONFIRMATIONS: '1',
    CHAIN_TX_TIMEOUT_SECONDS: '30',
    WORKER_INTERVAL_SECONDS: '1',
    AUTH_RATE_LIMIT_MAX: '10000',
    WALLET_RATE_LIMIT_MAX: '10000',
    SIGNING_RATE_LIMIT_PER_MINUTE: '100000',
    API_RATE_LIMIT_PER_MINUTE: '100000',
    PUBLIC_VERIFY_RATE_LIMIT_PER_MINUTE: '100000',
    VERIFICATION_IP_HMAC_SECRET: hmacSecret,
  });
}

/** Every `VITE_*` value the app reads is pinned, so `.env.local` cannot supply a real one. */
export function webEnv(registry: string) {
  return isolatedEnv({
    API_PROXY_TARGET: E2E.apiUrl,
    DEV_ALLOWED_HOSTS: '',
    VITE_API_URL: '',
    VITE_CHAIN_ID: String(LOCAL_CHAIN_ID),
    VITE_CHAIN_RPC_URL: E2E.rpcUrl,
    VITE_REGISTRY_ADDRESS: registry,
    VITE_EXTRA_REGISTRIES: '',
  });
}
