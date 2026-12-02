import type { HealthResponse } from '@certichain/shared';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { env } from './config/env';
import { prisma } from './db/prisma';
import { logger } from './lib/logger';
import { serializeRequestForLog } from './lib/privacy';
import { authenticate, requireAuth } from './middleware/auth';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { createRateLimiters, originCheck, type RateLimitOptions } from './middleware/security';
import { outbox, mailMode } from './lib/mailer';
import { rpcReachable } from './blockchain/probe';
import { createAnalyticsRouter } from './modules/analytics/analytics.routes';
import { createBadgesRouter } from './modules/badges/badges.routes';
import { createPublicBadgeRouter } from './modules/badges/public.routes';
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
import { createStudentRouter } from './modules/student/student.routes';
import { createEmployerRouter } from './modules/employer/employer.routes';
import { createPublicInstitutionRouter } from './modules/institutions/profile.routes';
import { createPublicVerificationRouter } from './modules/verification/verification.routes';
import { createAnchoringRouter } from './modules/anchoring/anchoring.routes';
import { createWalletsRouter } from './modules/wallet/wallet.routes';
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
  app.set('trust proxy', env.TRUST_PROXY_HOPS);

  app.use(helmet());
  app.use(cors({ origin: env.WEB_ORIGIN, credentials: true }));
  app.use(
    pinoHttp({
      logger,
      autoLogging: { ignore: (req) => req.url === '/api/health' },
      serializers: { req: serializeRequestForLog },
    }),
  );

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
        ? {
            enabled: true,
            chainId: chain.chainId,
            registryAddress: chain.registryAddress,
            reachable: await rpcReachable(),
          }
        : { enabled: false, chainId: null, registryAddress: null, reachable: null },
      email: mailMode(),
      time: new Date().toISOString(),
    };
    res.status(database === 'ok' ? 200 : 503).json(body);
  });

  // Public verification: own HMAC-keyed limiter, no session, no body parsing, no audit log.
  // Mounted before the general limiter so raw IPs never key any counter for these requests.
  app.use(
    '/api/public/verify',
    limiters.publicVerify,
    createPublicVerificationRouter(limiters.report),
  );

  app.use('/api/public/employer', limiters.employer, createEmployerRouter());
  app.use('/api/public/institutions', limiters.publicVerify, createPublicInstitutionRouter());
  app.use('/api/public/badges', limiters.publicVerify, createPublicBadgeRouter());

  app.use('/api', limiters.api);
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  app.use('/api', originCheck(env.WEB_ORIGIN));
  app.use('/api', authenticate);

  // Development only: the SIMULATED mailbox. Absent whenever email is real (smtp) or disabled, and in production.
  if (env.NODE_ENV !== 'production' && env.MAIL_TRANSPORT === 'console') {
    app.get('/api/dev/outbox', (req, res) => {
      const to = typeof req.query.to === 'string' ? req.query.to.toLowerCase() : null;
      res.json({
        simulated: true,
        data: outbox.filter((m) => !to || m.to.toLowerCase() === to).slice(-10),
      });
    });
  }
  app.use('/api/auth', createAuthRouter(limiters.auth, limiters.wallet));
  app.use('/api/student', requireAuth, createStudentRouter(limiters.auth));
  app.use('/api/institution', requireAuth, createInstitutionRouter());
  app.use('/api/admin', requireAuth, createAdminRouter());
  app.use('/api/audit-logs', requireAuth, createAuditRouter());
  app.use('/api/users', requireAuth, createUsersRouter());
  app.use('/api/wallets', requireAuth, createWalletsRouter(limiters.auth));
  app.use('/api/anchoring', requireAuth, createAnchoringRouter(limiters.signing));
  app.use('/api/invitations', requireAuth, createInvitationsRouter());
  app.use('/api/recipients', requireAuth, createRecipientsRouter());
  app.use('/api/templates', requireAuth, createTemplatesRouter());
  app.use('/api/certificates', requireAuth, createCertificatesRouter());
  app.use('/api/batches', requireAuth, createBatchesRouter());
  app.use('/api/analytics', requireAuth, createAnalyticsRouter());
  app.use('/api/badges', requireAuth, createBadgesRouter());

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
