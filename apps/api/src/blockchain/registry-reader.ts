import { certiChainRegistryAbi } from '@certichain/shared';
import { Contract, id, Interface, JsonRpcProvider } from 'ethers';
import { env } from '../config/env';

/** Read-only access to the registry. It holds no key, so the platform admin's wallet signs everything. */
export interface RegistryReader {
  chainId: number;
  registryAddress: string;
  confirmations: number;
  iface: Interface;
  provider: JsonRpcProvider;
  walletAuthorization(wallet: string): Promise<{ issuerId: string; permissions: number }>;
  isIssuerSuspended(issuerId: string): Promise<boolean>;
  getCertificate(certIdHash: string): Promise<OnchainCertificate>;
  canIssue(account: string, issuerId: string): Promise<boolean>;
  canRevoke(account: string, issuerId: string): Promise<boolean>;
  /** True when the account holds any role (admin, relayer, manager, attester) on this registry. */
  holdsAnyRole(account: string): Promise<boolean>;
  /** The latest transaction that changed this wallet's authorisation, from the registry's own events. */
  findAuthorizationTransaction(
    wallet: string,
  ): Promise<{ txHash: string; blockNumber: number } | null>;
  /**
   * What the registry's own events say this wallet was authorised for at `blockNumber` (the last
   * WalletAuthorizationChanged at or before it). Null when no event exists. Never the current state.
   */
  authorizationAt(
    wallet: string,
    blockNumber: number,
  ): Promise<{ issuerId: string; permissions: number; blockNumber: number } | null>;
  /** Where a certificate's issuance / revocation transaction is, from the registry's own events. */
  findTransaction(
    kind: 'issued' | 'revoked',
    certIdHash: string,
  ): Promise<{ txHash: string; blockNumber: number } | null>;
}

export interface OnchainCertificate {
  dataHash: string;
  fileHash: string;
  issuerId: string;
  issuedAt: bigint;
  revokedAt: bigint;
}

const isStaleSocket = (err: unknown) =>
  ['ECONNRESET', 'EPIPE', 'ETIMEDOUT'].includes((err as { code?: string })?.code ?? '');

/**
 * Local nodes close idle keep-alive sockets; the next request on that socket fails with ECONNRESET
 * before anything is sent. Retrying once on a fresh connection is safe for every call we make
 * (reads, and transactions that never left the machine).
 */
class ResilientProvider extends JsonRpcProvider {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  override async _send(payload: any) {
    try {
      return await super._send(payload);
    } catch (err) {
      if (!isStaleSocket(err)) throw err;
      return super._send(payload);
    }
  }
}

const LOG_PAGE_BLOCKS = 1_000;
const LOG_MIN_PAGE_BLOCKS = 100;
const LOG_MAX_RETRIES = 8;
const LOG_RETRY_MS = 400;

export interface ReaderSettings {
  rpcUrl: string;
  chainId: number;
  registryAddress: string;
  confirmations: number;
  deployBlock: number;
  /** Log-search RPC used when the main node refuses eth_getLogs; defaults per chain. */
  logsRpcUrl?: string;
}

/** Public log-capable endpoints for the test chains whose official nodes disable eth_getLogs. */
const DEFAULT_LOGS_RPC: Record<number, string> = { 97: 'https://bsc-testnet-rpc.publicnode.com' };

const ROLE_HASHES = [
  '0x' + '00'.repeat(32), // DEFAULT_ADMIN_ROLE
  id('RELAYER_ROLE'),
  id('ISSUER_MANAGER_ROLE'),
  id('ATTESTER_ROLE'),
];

/** A read-only view of one registry deployment (its own RPC, chain and contract address). */
export function createRegistryReader(s: ReaderSettings): RegistryReader {
  // cacheTimeout -1: never reuse cached RPC reads (stale block numbers stall confirmations)
  const provider = new ResilientProvider(s.rpcUrl, s.chainId, {
    staticNetwork: true,
    cacheTimeout: -1,
  });
  const registry = new Contract(s.registryAddress, certiChainRegistryAbi, provider);
  // Log hits are only candidates (a tx hash); every caller re-verifies the receipt on the main node.
  const logsUrl = s.logsRpcUrl ?? DEFAULT_LOGS_RPC[s.chainId];
  const logsRegistry = logsUrl
    ? new Contract(
        s.registryAddress,
        certiChainRegistryAbi,
        new JsonRpcProvider(logsUrl, s.chainId, { staticNetwork: true, cacheTimeout: -1 }),
      )
    : null;
  async function logsIn(filter: Parameters<typeof registry.queryFilter>[0], a: number, b: number) {
    try {
      return await registry.queryFilter(filter, a, b);
    } catch (err) {
      if (!logsRegistry) throw err;
      return logsRegistry.queryFilter(filter, a, b);
    }
  }
  // Public RPC nodes cap a log query's block range and its rate. Pages shrink when the node says the
  // range is too large and retry after a short pause; newest-first scans can stop at the first hit.
  async function queryLogsPaged(
    filter: Parameters<typeof registry.queryFilter>[0],
    options: { newestFirst?: boolean; upTo?: number } = {},
  ) {
    const head = Math.min(await provider.getBlockNumber(), options.upTo ?? Number.MAX_SAFE_INTEGER);
    const found: Awaited<ReturnType<typeof registry.queryFilter>> = [];
    let page = LOG_PAGE_BLOCKS;
    let failures = 0;
    let from = options.newestFirst ? head : s.deployBlock;
    while (options.newestFirst ? from >= s.deployBlock : from <= head) {
      const start = options.newestFirst ? Math.max(s.deployBlock, from - page + 1) : from;
      const end = options.newestFirst ? from : Math.min(from + page - 1, head);
      try {
        const logs = await logsIn(filter, start, end);
        failures = 0;
        found.push(...logs);
        if (options.newestFirst && logs.length > 0) break;
        from = options.newestFirst ? start - 1 : end + 1;
      } catch (err) {
        if (++failures > LOG_MAX_RETRIES) throw err;
        page = Math.max(LOG_MIN_PAGE_BLOCKS, Math.floor(page / 2));
        await new Promise((r) => setTimeout(r, LOG_RETRY_MS * failures));
      }
    }
    return found;
  }
  return {
    chainId: s.chainId,
    registryAddress: s.registryAddress.toLowerCase(),
    confirmations: s.confirmations,
    iface: new Interface(certiChainRegistryAbi),
    provider,
    async walletAuthorization(wallet) {
      const r = await (
        registry.getFunction('walletAuthorization') as (w: string) => Promise<[string, bigint]>
      )(wallet);
      return { issuerId: String(r[0]).toLowerCase(), permissions: Number(r[1]) };
    },
    async getCertificate(certIdHash) {
      const r = await (
        registry.getFunction('getCertificate') as (h: string) => Promise<OnchainCertificate>
      )(certIdHash);
      return {
        dataHash: String(r.dataHash).toLowerCase(),
        fileHash: String(r.fileHash).toLowerCase(),
        issuerId: String(r.issuerId).toLowerCase(),
        issuedAt: r.issuedAt,
        revokedAt: r.revokedAt,
      };
    },
    async findTransaction(kind, certIdHash) {
      const filter =
        kind === 'issued'
          ? registry.filters.CertificateIssued!(certIdHash)
          : registry.filters.CertificateRevoked!(certIdHash);
      const log = (await queryLogsPaged(filter))[0];
      return log ? { txHash: log.transactionHash, blockNumber: log.blockNumber } : null;
    },
    async findAuthorizationTransaction(wallet) {
      const logs = await queryLogsPaged(registry.filters.WalletAuthorizationChanged!(wallet), {
        newestFirst: true,
      });
      const log = logs[logs.length - 1];
      return log ? { txHash: log.transactionHash, blockNumber: log.blockNumber } : null;
    },
    async authorizationAt(wallet, blockNumber) {
      const logs = await queryLogsPaged(registry.filters.WalletAuthorizationChanged!(wallet), {
        newestFirst: true,
        upTo: blockNumber,
      });
      const log = logs[logs.length - 1] as unknown as
        | { args: { issuerId: string; permissions: bigint | number }; blockNumber: number }
        | undefined;
      return log
        ? {
            issuerId: String(log.args.issuerId).toLowerCase(),
            permissions: Number(log.args.permissions),
            blockNumber: log.blockNumber,
          }
        : null;
    },
    async canIssue(account, issuerId) {
      return (registry.getFunction('canIssue') as (a: string, i: string) => Promise<boolean>)(
        account,
        issuerId,
      );
    },
    async canRevoke(account, issuerId) {
      return (registry.getFunction('canRevoke') as (a: string, i: string) => Promise<boolean>)(
        account,
        issuerId,
      );
    },
    async isIssuerSuspended(issuerId) {
      return (registry.getFunction('isIssuerSuspended') as (i: string) => Promise<boolean>)(
        issuerId,
      );
    },
    async holdsAnyRole(account) {
      for (const role of ROLE_HASHES) {
        const has = await (
          registry.getFunction('hasRole') as (r: string, a: string) => Promise<boolean>
        )(role, account);
        if (has) return true;
      }
      return false;
    },
  };
}

let cached: RegistryReader | null | undefined;

/** The production registry (CHAIN_RPC_URL + REGISTRY_ADDRESS), or null when not configured. */
export function getRegistryReader(): RegistryReader | null {
  if (cached !== undefined) return cached;
  if (!env.CHAIN_RPC_URL || !env.REGISTRY_ADDRESS) return (cached = null);
  return (cached = createRegistryReader({
    rpcUrl: env.CHAIN_RPC_URL,
    chainId: env.CHAIN_ID,
    registryAddress: env.REGISTRY_ADDRESS,
    confirmations: env.CHAIN_CONFIRMATIONS,
    deployBlock: env.REGISTRY_DEPLOY_BLOCK,
    logsRpcUrl: env.LOGS_RPC_URL,
  }));
}
