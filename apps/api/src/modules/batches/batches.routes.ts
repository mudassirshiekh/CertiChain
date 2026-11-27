import {
  batchListQuerySchema,
  batchValidateFieldsSchema,
  confirmBatchSchema,
  CSV_MAX_BYTES,
  idParamSchema,
} from '@certichain/shared';
import { Router } from 'express';
import multer from 'multer';
import { badRequest } from '../../lib/errors';
import { parse } from '../../lib/http';
import { requireApprovedInstitution, requireRole, tenantId } from '../../middleware/auth';
import {
  confirmBatch,
  CSV_TEMPLATE,
  getBatch,
  listBatches,
  validateBatch,
} from './batches.service';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: CSV_MAX_BYTES, files: 1, fields: 5 },
});

/** Mounted at /api/batches. */
export function createBatchesRouter() {
  const router = Router();
  router.use(requireRole('INSTITUTION_ADMIN', 'ISSUER'));

  router.get('/template.csv', (_req, res) => {
    res
      .type('text/csv')
      .set('Content-Disposition', 'attachment; filename="certichain-bulk-template.csv"')
      .send(CSV_TEMPLATE);
  });

  router.get('/', async (req, res) => {
    res.json(await listBatches(tenantId(req), parse(batchListQuerySchema, req.query)));
  });

  router.post('/validate', requireApprovedInstitution, upload.single('file'), async (req, res) => {
    if (!req.file) throw badRequest('Attach a CSV file in the "file" field', 'FILE_REQUIRED');
    const { templateId } = parse(batchValidateFieldsSchema, req.body ?? {});
    res.status(201).json(await validateBatch(req.file, templateId, req));
  });

  router.get('/:id', async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    res.json(await getBatch(tenantId(req), id));
  });

  router.post('/:id/confirm', requireApprovedInstitution, async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    const { skipInvalid } = parse(confirmBatchSchema, req.body ?? {});
    res.status(202).json(await confirmBatch(id, skipInvalid, req));
  });

  return router;
}
