import {
  idParamSchema,
  institutionListQuerySchema,
  updateInstitutionSchema,
  updateInstitutionStatusSchema,
} from '@certichain/shared';
import { Router } from 'express';
import { requireRole, tenantId } from '../../middleware/auth';
import { parse } from '../../lib/http';
import {
  changeInstitutionStatus,
  getInstitution,
  getInstitutionForAdmin,
  listInstitutions,
  updateOwnInstitution,
} from './institutions.service';

/** The caller's own institution. */
export function createInstitutionRouter() {
  const router = Router();

  router.get('/', requireRole('INSTITUTION_ADMIN', 'ISSUER'), async (req, res) => {
    res.json(await getInstitution(tenantId(req)));
  });

  router.patch('/', requireRole('INSTITUTION_ADMIN'), async (req, res) => {
    res.json(await updateOwnInstitution(parse(updateInstitutionSchema, req.body), req));
  });

  return router;
}

/** Platform-admin institution management. */
export function createAdminRouter() {
  const router = Router();
  router.use(requireRole('PLATFORM_ADMIN'));

  router.get('/institutions', async (req, res) => {
    res.json(await listInstitutions(parse(institutionListQuerySchema, req.query)));
  });

  router.get('/institutions/:id', async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    res.json(await getInstitutionForAdmin(id));
  });

  router.patch('/institutions/:id/status', async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    res.json(
      await changeInstitutionStatus(id, parse(updateInstitutionStatusSchema, req.body), req),
    );
  });

  return router;
}
