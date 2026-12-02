import { Wallet } from 'ethers';
import { env } from '../config/env';
import type { RegistryTarget } from '../generated/prisma/enums';
import { HttpError } from '../lib/errors';
import { chainConfigFromEnv, type ChainConfig } from './client';
import { createRegistryReader, getRegistryReader, type RegistryReader } from './registry-reader';

/**
 * Per-institution registry routing. Each institution is bound to one registry deployment when it is
 * created (`institutions.registry_target`): real institutions to the production registry, demo
 * institutions to the sandbox registry once one is configured. Every chain operation (issue, revoke,
 * verify, authorise) takes its chain, contract, relayer, co-signer and manager key from that
 * institution's context, never from a global, so a sandbox record can never reach the production
 * registry and the reverse. If a target is not configured or fails the isolation check, operations
 * for it fail closed (503); they are never redirected to the other registry.
 */
export type { RegistryTarget };

export interface RegistryContext {
  target: RegistryTarget;
  chainId: number;
  registryAddress: string;
  reader: RegistryReader;
  /** ATTESTER_ROLE key that co-signs wallet issuance on THIS registry. */
  attesterKey: string | undefined;
  /** Relayer settings for server-signed (custodial) anchoring on THIS registry. */
  chainConfig: ChainConfig | null;
}

export const sandboxConfigured = () =>
  !!(
    env.SANDBOX_CHAIN_ID !== undefined &&
    env.SANDBOX_RPC_URL &&
    env.SANDBOX_REGISTRY_ADDRESS &&
    env.SANDBOX_ISSUER_PRIVATE_KEY &&
    env.SANDBOX_ATTESTER_PRIVATE_KEY &&
    env.DEMO_AUTHORIZER_PRIVATE_KEY
  );

/** New demo institutions go to the sandbox registry when one is configured; everyone else to production. */
export const registryTargetForNewInstitution = (isDemo: boolean): RegistryTarget =>
  isDemo && env.DEMO_MODE_ENABLED && sandboxConfigured() ? 'SANDBOX' : 'PRODUCTION';

const sandboxReaders = new Map<string, RegistryReader>();
function sandboxReader(): RegistryReader {
  const key = `${env.SANDBOX_RPC_URL}|${env.SANDBOX_REGISTRY_ADDRESS}|${env.SANDBOX_CHAIN_ID}`;
  let reader = sandboxReaders.get(key);
  if (!reader) {
    reader = createRegistryReader({
      rpcUrl: env.SANDBOX_RPC_URL!,
      chainId: env.SANDBOX_CHAIN_ID!,
      registryAddress: env.SANDBOX_REGISTRY_ADDRESS!,
      confirmations: env.CHAIN_CONFIRMATIONS,
      deployBlock: env.SANDBOX_REGISTRY_DEPLOY_BLOCK,
      logsRpcUrl: env.SANDBOX_LOGS_RPC_URL,
    });
    sandboxReaders.set(key, reader);
  }
  return reader;
}

const addressOf = (key: string | undefined) => (key ? new Wallet(key).address.toLowerCase() : null);

/**
 * Cross-registry isolation. Returns what is wrong, by variable name only (never key values):
 * an RPC that reports another chain, a registry that is not deployed there, or any key that holds
 * a role on the other registry. On the throwaway local chain (31337) role sharing is tolerated, as
 * the whole chain is disposable; everywhere else it is a violation.
 */
export async function findIsolationViolations(
  production: RegistryReader,
  sandbox: RegistryReader,
  options: { enforceRoles?: boolean } = {},
): Promise<string[]> {
  const enforce = options.enforceRoles ?? production.chainId !== 31337;
  const problems: string[] = [];
  for (const [name, reader] of [
    ['production', production],
    ['sandbox', sandbox],
  ] as const) {
    try {
      const reported = Number(BigInt(await reader.provider.send('eth_chainId', [])));
      if (reported !== reader.chainId) {
        problems.push(
          `The ${name} RPC reports chain ${reported}, not the configured ${reader.chainId}`,
        );
      }
      const code = await reader.provider.getCode(reader.registryAddress);
      if (code === '0x') problems.push(`No contract is deployed at the ${name} registry address`);
    } catch {
      problems.push(`The ${name} registry could not be reached`);
    }
  }
  if (
    production.chainId === sandbox.chainId &&
    production.registryAddress === sandbox.registryAddress
  ) {
    problems.push('The sandbox and production registries are the same contract');
  }
  if (!enforce || problems.length > 0) return problems;

  const sandboxKeys = {
    SANDBOX_ISSUER_PRIVATE_KEY: env.SANDBOX_ISSUER_PRIVATE_KEY,
    SANDBOX_ATTESTER_PRIVATE_KEY: env.SANDBOX_ATTESTER_PRIVATE_KEY,
    DEMO_AUTHORIZER_PRIVATE_KEY: env.DEMO_AUTHORIZER_PRIVATE_KEY,
  };
  for (const [name, key] of Object.entries(sandboxKeys)) {
    const address = addressOf(key);
    if (address && (await production.holdsAnyRole(address))) {
      problems.push(`${name} holds a role on the production registry`);
    }
  }
  const productionKeys = {
    ISSUER_PRIVATE_KEY: env.ISSUER_PRIVATE_KEY,
    ATTESTER_PRIVATE_KEY: env.ATTESTER_PRIVATE_KEY,
  };
  for (const [name, key] of Object.entries(productionKeys)) {
    const address = addressOf(key);
    if (address && (await sandbox.holdsAnyRole(address))) {
      problems.push(`${name} holds a role on the sandbox registry`);
    }
  }
  return problems;
}

const ISOLATION_TTL_MS = 5 * 60_000;
let isolation: { key: string; at: number; problems: string[] } | null = null;

async function assertSandboxIsolated(production: RegistryReader | null, sandbox: RegistryReader) {
  const key = `${sandbox.registryAddress}|${sandbox.chainId}`;
  if (!production) {
    throw new HttpError(503, 'CHAIN_NOT_CONFIGURED', 'The production registry is not configured');
  }
  if (!isolation || isolation.key !== key || Date.now() - isolation.at > ISOLATION_TTL_MS) {
    isolation = {
      key,
      at: Date.now(),
      problems: await findIsolationViolations(production, sandbox),
    };
  }
  if (isolation.problems.length > 0) {
    throw new HttpError(
      503,
      'SANDBOX_REGISTRY_UNSAFE',
      'The sandbox registry is disabled until its configuration is fixed',
      { problems: isolation.problems },
    );
  }
}

/** Test hook: forget the cached isolation verdict. */
export const resetIsolationCache = () => {
  isolation = null;
};

export async function getRegistryContext(target: RegistryTarget): Promise<RegistryContext> {
  if (target === 'SANDBOX') {
    if (!sandboxConfigured()) {
      throw new HttpError(
        503,
        'SANDBOX_NOT_CONFIGURED',
        'The sandbox registry is not configured on this server',
      );
    }
    const reader = sandboxReader();
    await assertSandboxIsolated(getRegistryReader(), reader);
    return {
      target,
      chainId: reader.chainId,
      registryAddress: reader.registryAddress,
      reader,
      attesterKey: env.SANDBOX_ATTESTER_PRIVATE_KEY,
      chainConfig: {
        chainId: reader.chainId,
        rpcUrl: env.SANDBOX_RPC_URL!,
        registryAddress: env.SANDBOX_REGISTRY_ADDRESS!,
        issuerPrivateKey: env.SANDBOX_ISSUER_PRIVATE_KEY!,
        deployBlock: env.SANDBOX_REGISTRY_DEPLOY_BLOCK,
        confirmations: env.CHAIN_CONFIRMATIONS,
        batchSize: env.CHAIN_BATCH_SIZE,
        txTimeoutMs: env.CHAIN_TX_TIMEOUT_SECONDS * 1000,
        maxAttempts: env.CHAIN_MAX_ATTEMPTS,
      },
    };
  }
  const reader = getRegistryReader();
  if (!reader) {
    throw new HttpError(503, 'CHAIN_NOT_CONFIGURED', 'The blockchain connection is not configured');
  }
  return {
    target,
    chainId: reader.chainId,
    registryAddress: reader.registryAddress,
    reader,
    attesterKey: env.ATTESTER_PRIVATE_KEY,
    chainConfig: chainConfigFromEnv(),
  };
}

/** The context for an institution, from its stored target. */
export const contextForInstitution = (institution: { registryTarget: RegistryTarget }) =>
  getRegistryContext(institution.registryTarget);

/**
 * Which configured registry holds a recorded certificate (chain id + contract address as stored on
 * the certificate). Null when the record points at a deployment this server does not know, in which
 * case it is shown as it is stored and never re-targeted.
 */
export function targetOfRecord(
  chainId: number | null,
  address: string | null,
): RegistryTarget | null {
  if (chainId === null || !address) return null;
  const a = address.toLowerCase();
  if (env.REGISTRY_ADDRESS?.toLowerCase() === a && env.CHAIN_ID === chainId) return 'PRODUCTION';
  if (
    sandboxConfigured() &&
    env.SANDBOX_REGISTRY_ADDRESS!.toLowerCase() === a &&
    env.SANDBOX_CHAIN_ID === chainId
  ) {
    return 'SANDBOX';
  }
  return null;
}

/** The chain id an institution's target uses (configuration only; no network call). */
export function chainIdForTarget(target: RegistryTarget): number {
  return (
    configuredRegistries().find((r) => r.target === target)?.chainId ??
    (target === 'SANDBOX' ? (env.SANDBOX_CHAIN_ID ?? env.CHAIN_ID) : env.CHAIN_ID)
  );
}

/** Chain/contract refs of every configured registry (for read-only tools). */
export function configuredRegistries() {
  const out: { target: RegistryTarget; chainId: number; registryAddress: string }[] = [];
  const prod = getRegistryReader();
  if (prod)
    out.push({
      target: 'PRODUCTION',
      chainId: prod.chainId,
      registryAddress: prod.registryAddress,
    });
  if (sandboxConfigured()) {
    out.push({
      target: 'SANDBOX',
      chainId: env.SANDBOX_CHAIN_ID!,
      registryAddress: env.SANDBOX_REGISTRY_ADDRESS!.toLowerCase(),
    });
  }
  return out;
}
