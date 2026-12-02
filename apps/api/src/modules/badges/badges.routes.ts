import {
  awardBadgeSchema,
  BADGE_LIMITS,
  createBadgeSchema,
  idParamSchema,
  revokeBadgeAwardSchema,
  updateBadgeSchema,
} from '@certichain/shared';
import express, { Router } from 'express';
import { parse } from '../../lib/http';
import { requireApprovedInstitution, requireRole, tenantId } from '../../middleware/auth';
import {
  awardBadge,
  createBadge,
  getBadge,
  getBadgeImage,
  listAwards,
  listBadges,
  revokeAward,
  updateBadge,
  uploadBadgeImage,
} from './badges.service';

/** Mounted at /api/badges. Institution staff read; only institution admins create, award, revoke. */
export function createBadgesRouter() {
  const router = Router();
  router.use(requireRole('INSTITUTION_ADMIN', 'ISSUER'));
  const adminOnly = [requireRole('INSTITUTION_ADMIN'), requireApprovedInstitution];

  router.get('/', async (req, res) => {
    res.json({ data: await listBadges(tenantId(req)) });
  });

  router.post(
    '/images',
    ...adminOnly,
    express.raw({ type: () => true, limit: BADGE_LIMITS.maxImageBytes + 1024 }),
    async (req, res) => {
      res.status(201).json(await uploadBadgeImage(req.body, req));
    },
  );
  router.get('/images/:id', async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    const img = await getBadgeImage(tenantId(req), id);
    res.type(img.mime).set('Cache-Control', 'private, max-age=3600').send(img.bytes);
  });

  router.post('/', ...adminOnly, async (req, res) => {
    res.status(201).json(await createBadge(parse(createBadgeSchema, req.body), req));
  });
  router.post('/awards/:id/revoke', ...adminOnly, async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    res.json(await revokeAward(id, parse(revokeBadgeAwardSchema, req.body), req));
  });
  router.get('/:id', async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    res.json(await getBadge(tenantId(req), id));
  });
  router.patch('/:id', ...adminOnly, async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    res.json(await updateBadge(id, parse(updateBadgeSchema, req.body), req));
  });
  router.get('/:id/awards', async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    res.json({ data: await listAwards(tenantId(req), id) });
  });
  router.post('/:id/awards', ...adminOnly, async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    res.status(201).json(await awardBadge(id, parse(awardBadgeSchema, req.body), req));
  });

  return router;
}
