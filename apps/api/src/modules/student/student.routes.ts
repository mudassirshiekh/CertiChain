import {
  badgeConsentSchema,
  idParamSchema,
  redeemClaimSchema,
  studentCertificateQuerySchema,
} from '@certichain/shared';
import { Router, type RequestHandler } from 'express';
import { parse } from '../../lib/http';
import { requireRole } from '../../middleware/auth';
import { getStudentBadge, listStudentBadges, setShareConsent } from '../badges/badges.service';
import { redeemClaim } from './claims.service';
import {
  getStudentCertificate,
  getStudentPdf,
  listStudentCertificates,
  studentSummary,
} from './student.service';

/**
 * Mounted at /api/student. Only STUDENT accounts, and only their own claimed certificates: institution
 * staff and platform admins are refused here, and students are refused everywhere else.
 */
export function createStudentRouter(claimLimiter: RequestHandler) {
  const router = Router();
  router.use(requireRole('STUDENT'));

  router.get('/summary', async (req, res) => {
    res.json(await studentSummary(req));
  });

  router.get('/certificates', async (req, res) => {
    res.json(await listStudentCertificates(parse(studentCertificateQuerySchema, req.query), req));
  });

  router.get('/certificates/:id', async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    res.json(await getStudentCertificate(id, req));
  });

  router.get('/certificates/:id/pdf', async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    const { code, content } = await getStudentPdf(id, req);
    res
      .status(200)
      .type('application/pdf')
      .set('Content-Disposition', `attachment; filename="${code}.pdf"`)
      .set('Cache-Control', 'private, no-store')
      .send(content);
  });

  router.get('/badges', async (req, res) => {
    res.json({ data: await listStudentBadges(req) });
  });
  router.get('/badges/:id', async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    res.json(await getStudentBadge(id, req));
  });
  router.put('/badges/:id/share-consent', async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    res.json(await setShareConsent(id, parse(badgeConsentSchema, req.body).consent, req));
  });

  router.post('/claims', claimLimiter, async (req, res) => {
    const { token } = parse(redeemClaimSchema, req.body);
    res.status(201).json(await redeemClaim(token, req));
  });

  return router;
}
