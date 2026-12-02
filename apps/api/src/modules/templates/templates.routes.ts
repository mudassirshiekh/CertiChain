import { createTemplateSchema, idParamSchema, updateTemplateSchema } from '@certichain/shared';
import express, { Router } from 'express';
import { z } from 'zod';
import { DESIGN_LIMITS } from '@certichain/shared';
import { parse } from '../../lib/http';
import { requireRole, tenantId } from '../../middleware/auth';
import {
  createFromBackground,
  createFromStarter,
  createTemplate,
  deleteTemplate,
  duplicateTemplate,
  getTemplate,
  getTemplateAsset,
  listTemplates,
  renderTemplatePreview,
  updateTemplate,
  uploadTemplateAsset,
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

  // Design images: raw PNG/JPEG body, sniffed server-side, scoped to the institution
  router.post(
    '/assets',
    adminOnly,
    express.raw({ type: () => true, limit: DESIGN_LIMITS.maxBackgroundBytes + 1024 }),
    async (req, res) => {
      tenantId(req);
      const kind = req.query.kind === 'background' ? 'BACKGROUND' : 'IMAGE';
      res.status(201).json(await uploadTemplateAsset(req.body, req, kind));
    },
  );
  router.get('/assets/:id', async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    const asset = await getTemplateAsset(tenantId(req), id);
    res
      .type(asset.mime)
      .set('Cache-Control', 'private, max-age=3600')
      .set('Content-Security-Policy', "default-src 'none'")
      .send(asset.bytes);
  });

  router.post('/from-starter', adminOnly, async (req, res) => {
    tenantId(req);
    const body = parse(
      z.object({ key: z.string().max(40), name: z.string().trim().min(2).max(120).optional() }),
      req.body,
    );
    res.status(201).json(await createFromStarter(body.key, body.name, req));
  });

  router.post('/import-background', adminOnly, async (req, res) => {
    tenantId(req);
    const body = parse(
      z.object({
        assetId: z.string().uuid(),
        name: z.string().trim().min(2).max(120).optional(),
        fit: z.enum(['contain', 'cover', 'fill']).optional(),
      }),
      req.body,
    );
    res.status(201).json(await createFromBackground(body, req));
  });

  router.post('/:id/duplicate', adminOnly, async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    tenantId(req);
    res.status(201).json(await duplicateTemplate(id, req));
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
