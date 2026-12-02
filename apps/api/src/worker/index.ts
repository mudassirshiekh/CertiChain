import { chainConfigFromEnv, createChainClient, type ChainClient } from '../blockchain/client';
import { getRegistryContext, sandboxConfigured } from '../blockchain/registries';
import { env } from '../config/env';
import { logger } from '../lib/logger';
import { processNextBlockchainJob, reclaimStaleJobs } from './anchoring';
import { reconcileWalletJobs } from '../modules/anchoring/anchoring.service';
import { generatePendingDocuments } from './documents';

/**
 * In-process background worker: renders bulk-issued PDFs and anchors certificates on-chain.
 * Without chain configuration certificates stay PENDING. Nothing is ever marked as anchored
 * without a confirmed transaction.
 */
export function startWorker() {
  const config = chainConfigFromEnv();
  const chain = config ? createChainClient(config) : null;
  if (chain) {
    logger.info(
      { chainId: config!.chainId, registry: config!.registryAddress, issuer: chain.issuerAddress },
      'Blockchain anchoring enabled',
    );
  } else {
    logger.warn(
      'Blockchain anchoring disabled: set CHAIN_RPC_URL, REGISTRY_ADDRESS and ISSUER_PRIVATE_KEY',
    );
  }

  // The sandbox registry has its own relayer key and contract; it is only used when it passes the
  // isolation check, and a failure there never redirects its jobs to the production registry.
  let sandboxClient: ChainClient | null = null;
  async function sandbox(): Promise<ChainClient | null> {
    if (!sandboxConfigured()) return null;
    try {
      const ctx = await getRegistryContext('SANDBOX');
      return (sandboxClient ??= createChainClient(ctx.chainConfig!));
    } catch (err) {
      logger.error({ err }, 'Sandbox registry unavailable; its jobs wait');
      return null;
    }
  }

  let running = false;
  let stopped = false;
  let ticks = 0;

  async function tick() {
    if (running || stopped) return;
    running = true;
    try {
      while (!stopped && (await generatePendingDocuments()) > 0);
      // Wallet-signed jobs: verify submitted transactions every tick; look for lost ones about once a minute
      await reconcileWalletJobs(ticks++ % 12 === 0);
      const sb = await sandbox();
      if (chain || sb) {
        await reclaimStaleJobs((chain ?? sb)!.config.txTimeoutMs + 5 * 60_000);
        while (!stopped && (await processNextBlockchainJob(chain, sb)));
      }
    } catch (err) {
      logger.error({ err }, 'Worker tick failed');
    } finally {
      running = false;
    }
  }

  const timer = setInterval(() => void tick(), env.WORKER_INTERVAL_SECONDS * 1000);
  timer.unref();
  void tick();

  return {
    stop() {
      stopped = true;
      clearInterval(timer);
    },
  };
}
