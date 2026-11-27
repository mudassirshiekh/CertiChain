import { createApp } from './app';
import { env } from './config/env';
import { prisma } from './db/prisma';
import { logger } from './lib/logger';
import { deleteExpiredSessions } from './modules/auth/session';
import { startWorker } from './worker';

const server = createApp().listen(env.PORT, () => {
  logger.info(`API listening on http://localhost:${env.PORT}`);
});

const worker = startWorker();

const cleanup = setInterval(
  () => {
    deleteExpiredSessions()
      .then((count) => count && logger.info({ count }, 'Removed expired sessions'))
      .catch((err: unknown) => logger.error({ err }, 'Session cleanup failed'));
  },
  60 * 60 * 1000,
);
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
