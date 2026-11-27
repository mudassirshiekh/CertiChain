import { certiChainRegistryAbi } from '@certichain/shared';
import { Contract, JsonRpcProvider, Wallet } from 'ethers';
import { env } from '../config/env';

export interface ChainConfig {
  chainId: number;
  rpcUrl: string;
  registryAddress: string;
  issuerPrivateKey: string;
  deployBlock: number;
  confirmations: number;
  batchSize: number;
  txTimeoutMs: number;
  maxAttempts: number;
  pollingIntervalMs?: number;
}

export interface OnchainRecord {
  dataHash: string;
  fileHash: string;
  issuerId: string;
  issuedAt: bigint;
  revokedAt: bigint;
}

export interface ChainClient {
  config: ChainConfig;
  provider: JsonRpcProvider;
  issuerAddress: string;
  getCertificate(certIdHash: string): Promise<OnchainRecord>;
  issue(item: IssueItem): Promise<{ hash: string }>;
  issueBatch(items: IssueItem[]): Promise<{ hash: string }>;
  revoke(certIdHash: string): Promise<{ hash: string }>;
  findIssuedEvent(certIdHash: string): Promise<{ txHash: string; blockNumber: number } | null>;
}

export interface IssueItem {
  certIdHash: string;
  dataHash: string;
  fileHash: string;
  issuerId: string;
}

/** Returns chain settings when anchoring is fully configured, otherwise null. */
export function chainConfigFromEnv(): ChainConfig | null {
  if (!env.CHAIN_RPC_URL || !env.REGISTRY_ADDRESS || !env.ISSUER_PRIVATE_KEY) return null;
  return {
    chainId: env.CHAIN_ID,
    rpcUrl: env.CHAIN_RPC_URL,
    registryAddress: env.REGISTRY_ADDRESS,
    issuerPrivateKey: env.ISSUER_PRIVATE_KEY,
    deployBlock: env.REGISTRY_DEPLOY_BLOCK,
    confirmations: env.CHAIN_CONFIRMATIONS,
    batchSize: env.CHAIN_BATCH_SIZE,
    txTimeoutMs: env.CHAIN_TX_TIMEOUT_SECONDS * 1000,
    maxAttempts: env.CHAIN_MAX_ATTEMPTS,
  };
}

export function createChainClient(config: ChainConfig): ChainClient {
  // cacheTimeout -1: never reuse cached RPC reads. A cached "pending" nonce or block number
  // would make back-to-back transactions collide or confirmations stall.
  const provider = new JsonRpcProvider(config.rpcUrl, config.chainId, {
    staticNetwork: true,
    cacheTimeout: -1,
  });
  if (config.pollingIntervalMs) provider.pollingInterval = config.pollingIntervalMs;
  const wallet = new Wallet(config.issuerPrivateKey, provider);
  const registry = new Contract(config.registryAddress, certiChainRegistryAbi, wallet);

  const call = <T>(name: string, ...args: unknown[]) =>
    (registry.getFunction(name) as (...a: unknown[]) => Promise<T>)(...args);

  return {
    config,
    provider,
    issuerAddress: wallet.address,
    async getCertificate(certIdHash) {
      const r = await call<OnchainRecord>('getCertificate', certIdHash);
      return {
        dataHash: r.dataHash,
        fileHash: r.fileHash,
        issuerId: r.issuerId,
        issuedAt: r.issuedAt,
        revokedAt: r.revokedAt,
      };
    },
    issue: (i) => call('issue', i.certIdHash, i.dataHash, i.fileHash, i.issuerId),
    issueBatch: (items) => call('issueBatch', items),
    revoke: (certIdHash) => call('revoke', certIdHash),
    async findIssuedEvent(certIdHash) {
      const filter = registry.filters.CertificateIssued!(certIdHash);
      const logs = await registry.queryFilter(filter, config.deployBlock, 'latest');
      const log = logs[0];
      return log ? { txHash: log.transactionHash, blockNumber: log.blockNumber } : null;
    },
  };
}

/** Block explorer link for a transaction, when the chain has a public explorer. */
export function explorerTxUrl(chainId: number | null, txHash: string | null): string | null {
  if (!txHash) return null;
  if (chainId === 11155111) return `https://sepolia.etherscan.io/tx/${txHash}`;
  if (chainId === 1) return `https://etherscan.io/tx/${txHash}`;
  return null;
}
