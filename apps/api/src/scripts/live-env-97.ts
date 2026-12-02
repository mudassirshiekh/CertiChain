import { Wallet } from 'ethers';

/** Read-only environment for checking BSC Testnet records (throwaway keys, nothing is ever signed). */
const REGISTRY = '0x51e3118ad088fd65fc8c43312d93552866d56a64';
// The records live on a registry that this tool treats as the "production" registry of chain 97, so the
// exact verification code (registry reads, receipts, events, verdict) runs on live data. Throwaway keys.
process.env.DEMO_MODE_ENABLED = 'false';
process.env.CHAIN_ID = '97';
process.env.CHAIN_RPC_URL =
  process.env.LIVE_RPC_URL ?? 'https://data-seed-prebsc-1-s1.bnbchain.org:8545';
process.env.REGISTRY_ADDRESS = REGISTRY;
process.env.REGISTRY_DEPLOY_BLOCK = process.env.LIVE_DEPLOY_BLOCK ?? '145800000'; // just before the first record
process.env.ISSUER_PRIVATE_KEY = Wallet.createRandom().privateKey;
process.env.ATTESTER_PRIVATE_KEY = Wallet.createRandom().privateKey;
for (const k of [
  'SANDBOX_CHAIN_ID',
  'SANDBOX_RPC_URL',
  'SANDBOX_REGISTRY_ADDRESS',
  'SANDBOX_ISSUER_PRIVATE_KEY',
  'SANDBOX_ATTESTER_PRIVATE_KEY',
  'DEMO_AUTHORIZER_PRIVATE_KEY',
])
  process.env[k] = '';
process.env.DEMO_AUTO_AUTHORIZE_WALLETS = 'false';
