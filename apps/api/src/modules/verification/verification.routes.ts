import {
  analysisQuerySchema,
  suspiciousReportSchema,
  certificateCodeSchema,
  fileHashSchema,
  publicVerificationQuerySchema,
} from '@certichain/shared';
import express, { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { parse } from '../../lib/http';
import { hashVerifierIp } from '../../lib/privacy';
import { labExamples } from '../proof/lab.service';
import { analysePublicly } from '../proof/analysis.service';
import { getPublicProof } from '../proof/proof.service';
import { submitSuspiciousReport } from '../proof/reports.service';
import { getPublicTimeline } from '../proof/timeline.service';
import { verifyPublicly } from './verification.service';

/**
 * Mounted at /api/public/verify. No authentication, no session lookup, no audit log
 * (audit entries store raw IPs). Rate-limited separately in app.ts.
 */
export function createPublicVerificationRouter(reportLimiter?: RequestHandler) {
  const router = Router();

  router.use((_req, res, next) => {
    // Status can change (revocation, expiry) and every lookup is counted: never cache
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/certificates/:code', async (req, res) => {
    const { code } = parse(z.object({ code: certificateCodeSchema }), req.params);
    const { via } = parse(publicVerificationQuerySchema, req.query);
    res.json(await verifyPublicly({ code }, via === 'qr' ? 'QR' : 'ID', hashVerifierIp(req.ip)));
  });

  // Evidence read live from the record's own registry; does not count as a verification
  router.get('/certificates/:code/proof', async (req, res) => {
    const { code } = parse(z.object({ code: certificateCodeSchema }), req.params);
    res.json(await getPublicProof(code));
  });

  router.get('/certificates/:code/timeline', async (req, res) => {
    const { code } = parse(z.object({ code: certificateCodeSchema }), req.params);
    res.json(await getPublicTimeline(code));
  });

  // Evidence-based analysis from an ID, a client-computed PDF fingerprint, or both. Not a verification event.
  router.get('/analysis', async (req, res) => {
    res.json(await analysePublicly(parse(analysisQuerySchema, req.query)));
  });

  // The only public route with a body: tiny, and parsed here so the rest stay body-free
  router.post(
    '/report',
    ...(reportLimiter ? [reportLimiter] : []),
    express.json({ limit: '4kb' }),
    async (req, res) => {
      res
        .status(201)
        .json(await submitSuspiciousReport(parse(suspiciousReportSchema, req.body), req.ip));
    },
  );

  // Demo certificates the public Blockchain Lab reads live (Demo Mode only)
  router.get('/lab/examples', async (_req, res) => {
    res.json({ data: await labExamples() });
  });

  router.get('/files/:fileHash', async (req, res) => {
    const { fileHash } = parse(z.object({ fileHash: fileHashSchema }), req.params);
    res.json(await verifyPublicly({ fileHash }, 'UPLOAD', hashVerifierIp(req.ip)));
  });

  return router;
}
