import { analyticsQuerySchema } from '@certichain/shared';
import { Router } from 'express';
import { parse } from '../../lib/http';
import { requireRole, tenantId } from '../../middleware/auth';
import { analyticsCsv, getAnalytics } from './analytics.service';

/** Mounted at /api/analytics. Staff of one institution, only ever that institution's data. */
export function createAnalyticsRouter() {
  const router = Router();
  router.use(requireRole('INSTITUTION_ADMIN', 'ISSUER'));

  router.get('/', async (req, res) => {
    const q = parse(analyticsQuerySchema, req.query);
    res.set('Cache-Control', 'private, no-store').json(await getAnalytics(tenantId(req), q));
  });

  router.get('/export.csv', async (req, res) => {
    const q = parse(analyticsQuerySchema, req.query);
    const csv = analyticsCsv(await getAnalytics(tenantId(req), q));
    res
      .type('text/csv; charset=utf-8')
      .set('Content-Disposition', 'attachment; filename="certichain-analytics.csv"')
      .set('Cache-Control', 'private, no-store')
      .send(csv);
  });

  return router;
}
