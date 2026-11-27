import { chainConfigFromEnv, createChainClient } from '../blockchain/client';
import { env } from '../config/env';
import { logger } from '../lib/logger';
import { processNextBlockchainJob, reclaimStaleJobs } from './anchoring';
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

  let running = false;
  let stopped = false;

  async function tick() {
    if (running || stopped) return;
    running = true;
    try {
      while (!stopped && (await generatePendingDocuments()) > 0);
      if (chain) {
        await reclaimStaleJobs(chain.config.txTimeoutMs + 5 * 60_000);
        while (!stopped && (await processNextBlockchainJob(chain)));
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
