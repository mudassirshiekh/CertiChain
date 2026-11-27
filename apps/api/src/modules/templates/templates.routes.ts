import { createTemplateSchema, idParamSchema, updateTemplateSchema } from '@certichain/shared';
import { Router } from 'express';
import { parse } from '../../lib/http';
import { requireRole, tenantId } from '../../middleware/auth';
import {
  createTemplate,
  deleteTemplate,
  getTemplate,
  listTemplates,
  renderTemplatePreview,
  updateTemplate,
} from './templates.service';

/** Mounted at /api/templates. */
export function createTemplatesRouter() {
  const router = Router();
  router.use(requireRole('INSTITUTION_ADMIN', 'ISSUER'));
  const adminOnly = requireRole('INSTITUTION_ADMIN');

  router.get('/', async (req, res) => {
    res.json({ data: await listTemplates(tenantId(req)) });
  });

  router.post('/', adminOnly, async (req, res) => {
    tenantId(req);
    res.status(201).json(await createTemplate(parse(createTemplateSchema, req.body), req));
  });

  router.get('/:id', async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    res.json(await getTemplate(tenantId(req), id));
  });

  router.get('/:id/preview', async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    const pdf = await renderTemplatePreview(tenantId(req), id);
    res
      .type('application/pdf')
      .set('Content-Disposition', 'inline; filename="template-preview.pdf"')
      .set('Cache-Control', 'private, no-store')
      .send(pdf);
  });

  router.patch('/:id', adminOnly, async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    res.json(await updateTemplate(id, parse(updateTemplateSchema, req.body), req));
  });

  router.delete('/:id', adminOnly, async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    await deleteTemplate(id, req);
    res.status(204).end();
  });

  return router;
}
