import { createApp } from './app';
import { env, publicUrlProblem } from './config/env';
import { prisma } from './db/prisma';
import {
  configuredRegistries,
  getRegistryContext,
  sandboxConfigured,
} from './blockchain/registries';
import { logger } from './lib/logger';
import { deleteExpiredSessions } from './modules/auth/session';
import { purgeExpiredVerifierIpHashes } from './modules/verification/verification.service';
import { deleteExpiredWalletChallenges } from './modules/wallet/wallet.service';
import { startWorker } from './worker';

const server = createApp().listen(env.PORT, () => {
  logger.info(`API listening on http://localhost:${env.PORT}`);
});

const urlProblem = publicUrlProblem(env.APP_URL);
if (urlProblem) {
  logger.warn(
    `APP_URL (${env.APP_URL}) is ${urlProblem}: QR codes and links in NEW certificate PDFs will point there. Set APP_URL to the public https address before issuing certificates people will scan. Existing PDFs are never changed.`,
  );
}

// Log the registries in use (addresses are public; keys are never logged)
logger.info({ registries: configuredRegistries() }, 'Registries configured');
if (sandboxConfigured()) {
  getRegistryContext('SANDBOX').catch((err: unknown) =>
    logger.error(
      { err },
      'Sandbox registry failed its isolation check; demo institutions are paused',
    ),
  );
}

const worker = startWorker();

/** Hourly housekeeping: expired sessions and wallet challenges, verifier IP hash retention. */
function housekeeping() {
  deleteExpiredSessions()
    .then((count) => count && logger.info({ count }, 'Removed expired sessions'))
    .catch((err: unknown) => logger.error({ err }, 'Session cleanup failed'));
  deleteExpiredWalletChallenges()
    .then((count) => count && logger.info({ count }, 'Removed expired wallet challenges'))
    .catch((err: unknown) => logger.error({ err }, 'Wallet challenge cleanup failed'));
  purgeExpiredVerifierIpHashes()
    .then((count) => count && logger.info({ count }, 'Erased expired verifier IP hashes'))
    .catch((err: unknown) => logger.error({ err }, 'Verification retention cleanup failed'));
}

housekeeping();
const cleanup = setInterval(housekeeping, 60 * 60 * 1000);
cleanup.unref();

function shutdown(signal: string) {
  logger.info(`${signal} received, shutting down`);
  clearInterval(cleanup);
  worker.stop();
  server.close(() => {
    prisma.$disconnect().finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
