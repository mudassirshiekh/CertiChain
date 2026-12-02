import {
  certificateListQuerySchema,
  createCertificateSchema,
  idParamSchema,
  reissueCertificateSchema,
  revokeCertificateSchema,
} from '@certichain/shared';
import { Router } from 'express';
import { parse } from '../../lib/http';
import { requireApprovedInstitution, requireRole, tenantId } from '../../middleware/auth';
import { reportsForCertificate } from '../proof/reports.service';
import { getInstitutionProof } from '../proof/proof.service';
import { getInstitutionTimeline } from '../proof/timeline.service';
import {
  createCertificate,
  getCertificate,
  getCertificatePdf,
  listCertificates,
  reissueCertificate,
  retryAnchoring,
  revokeCertificate,
} from './certificates.service';

/** Mounted at /api/certificates. */
export function createCertificatesRouter() {
  const router = Router();
  router.use(requireRole('INSTITUTION_ADMIN', 'ISSUER'));
  const adminOnly = [requireRole('INSTITUTION_ADMIN'), requireApprovedInstitution];

  router.get('/', async (req, res) => {
    res.json(await listCertificates(tenantId(req), parse(certificateListQuerySchema, req.query)));
  });

  router.post('/', requireApprovedInstitution, async (req, res) => {
    res.status(201).json(await createCertificate(parse(createCertificateSchema, req.body), req));
  });

  router.get('/:id', async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    res.json(await getCertificate(tenantId(req), id));
  });

  router.get('/:id/proof', async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    res.json(await getInstitutionProof(tenantId(req), id));
  });

  router.get('/:id/reports', async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    await getCertificate(tenantId(req), id); // 404 for another institution's certificate
    res.json(await reportsForCertificate(tenantId(req), id));
  });

  router.get('/:id/timeline', async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    res.json(await getInstitutionTimeline(tenantId(req), id));
  });

  router.get('/:id/pdf', async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    const { code, content } = await getCertificatePdf(tenantId(req), id);
    res
      .status(200)
      .type('application/pdf')
      .set('Content-Disposition', `attachment; filename="${code}.pdf"`)
      .set('Cache-Control', 'private, no-store')
      .send(content);
  });

  router.post('/:id/revoke', ...adminOnly, async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    const { reason } = parse(revokeCertificateSchema, req.body);
    res.json(await revokeCertificate(id, reason, req));
  });

  router.post('/:id/reissue', ...adminOnly, async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    res
      .status(201)
      .json(await reissueCertificate(id, parse(reissueCertificateSchema, req.body), req));
  });

  router.post('/:id/retry-anchor', ...adminOnly, async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    res.json(await retryAnchoring(id, req));
  });

  return router;
}
