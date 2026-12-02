import { badgeCodeSchema } from '@certichain/shared';
import { Router } from 'express';
import { z } from 'zod';
import { parse } from '../../lib/http';
import { getPublicBadge, getPublicBadgeImage } from './badges.service';

/** Mounted at /api/public/badges. No session, no body, no audit log; recipient shown masked. */
export function createPublicBadgeRouter() {
  const router = Router();
  const param = z.object({ code: badgeCodeSchema });
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.get('/:code', async (req, res) => {
    res.json(await getPublicBadge(parse(param, req.params).code));
  });
  router.get('/:code/image', async (req, res) => {
    const img = await getPublicBadgeImage(parse(param, req.params).code);
    res.type(img.mime).set('Cache-Control', 'public, max-age=300').send(img.bytes);
  });
  return router;
}
