import {
  createRecipientSchema,
  idParamSchema,
  recipientListQuerySchema,
  updateRecipientSchema,
} from '@certichain/shared';
import { Router } from 'express';
import { prisma } from '../../db/prisma';
import { parse } from '../../lib/http';
import { requireRole, tenantId } from '../../middleware/auth';
import {
  createRecipient,
  deleteRecipient,
  getRecipient,
  listRecipients,
  updateRecipient,
} from './recipients.service';

/** Mounted at /api/recipients. */
export function createRecipientsRouter() {
  const router = Router();
  router.use(requireRole('INSTITUTION_ADMIN', 'ISSUER'));

  router.get('/', async (req, res) => {
    res.json(await listRecipients(tenantId(req), parse(recipientListQuerySchema, req.query)));
  });

  router.post('/', async (req, res) => {
    tenantId(req);
    res
      .status(201)
      .json(await createRecipient(prisma, parse(createRecipientSchema, req.body), req));
  });

  router.get('/:id', async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    res.json(await getRecipient(tenantId(req), id));
  });

  router.patch('/:id', async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    res.json(await updateRecipient(id, parse(updateRecipientSchema, req.body), req));
  });

  router.delete('/:id', requireRole('INSTITUTION_ADMIN'), async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    await deleteRecipient(id, req);
    res.status(204).end();
  });

  return router;
}
