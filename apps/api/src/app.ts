import type { HealthResponse } from '@certichain/shared';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { env } from './config/env';
import { prisma } from './db/prisma';
import { logger } from './lib/logger';
import { authenticate, requireAuth } from './middleware/auth';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { createRateLimiters, originCheck, type RateLimitOptions } from './middleware/security';
import { createAuditRouter } from './modules/audit/audit.routes';
import { createAuthRouter } from './modules/auth/auth.routes';
import {
  createAdminRouter,
  createInstitutionRouter,
} from './modules/institutions/institutions.routes';
import { createBatchesRouter } from './modules/batches/batches.routes';
import { createCertificatesRouter } from './modules/certificates/certificates.routes';
import { createRecipientsRouter } from './modules/recipients/recipients.routes';
import { createTemplatesRouter } from './modules/templates/templates.routes';
import { createInvitationsRouter, createUsersRouter } from './modules/users/users.routes';
import { chainConfigFromEnv } from './blockchain/client';

export interface AppOptions {
  rateLimit?: RateLimitOptions;
}

export function createApp(options: AppOptions = {}) {
  const app = express();
  const limiters = createRateLimiters(options.rateLimit);
  const chain = chainConfigFromEnv();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(helmet());
  app.use(cors({ origin: env.WEB_ORIGIN, credentials: true }));
  app.use(pinoHttp({ logger, autoLogging: { ignore: (req) => req.url === '/api/health' } }));

  app.get('/api/health', async (_req, res) => {
    let database: HealthResponse['database'] = 'ok';
    try {
      await prisma.$queryRaw`SELECT 1`;
    } catch {
      database = 'error';
    }
    const body: HealthResponse = {
      status: database === 'ok' ? 'ok' : 'degraded',
      service: 'certichain-api',
      version: '0.1.0',
      database,
      blockchain: chain
        ? { enabled: true, chainId: chain.chainId, registryAddress: chain.registryAddress }
        : { enabled: false, chainId: null, registryAddress: null },
      time: new Date().toISOString(),
    };
    res.status(database === 'ok' ? 200 : 503).json(body);
  });

  app.use('/api', limiters.api);
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  app.use('/api', originCheck(env.WEB_ORIGIN));
  app.use('/api', authenticate);

  app.use('/api/auth', createAuthRouter(limiters.auth));
  app.use('/api/institution', requireAuth, createInstitutionRouter());
  app.use('/api/admin', requireAuth, createAdminRouter());
  app.use('/api/audit-logs', requireAuth, createAuditRouter());
  app.use('/api/users', requireAuth, createUsersRouter());
  app.use('/api/invitations', requireAuth, createInvitationsRouter());
  app.use('/api/recipients', requireAuth, createRecipientsRouter());
  app.use('/api/templates', requireAuth, createTemplatesRouter());
  app.use('/api/certificates', requireAuth, createCertificatesRouter());
  app.use('/api/batches', requireAuth, createBatchesRouter());

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
