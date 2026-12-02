import { employerVerifySchema } from '@certichain/shared';
import express, { Router } from 'express';
import { parse } from '../../lib/http';
import { verifyBatch } from './employer.service';

/**
 * Mounted at /api/public/employer. Public and anonymous: no session, no audit log, no stored
 * results. It takes only certificate IDs and PDF fingerprints (computed on the verifier's device),
 * so it cannot be used to look up recipients or list certificates.
 */
export function createEmployerRouter() {
  const router = Router();
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  // 50 items x (label + ID + fingerprint) is well under 16 kb
  router.post('/verify', express.json({ limit: '16kb' }), async (req, res) => {
    res.json(await verifyBatch(parse(employerVerifySchema, req.body)));
  });
  return router;
}
