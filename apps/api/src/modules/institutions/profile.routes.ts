import { institutionSlugSchema, profileLookupQuerySchema } from '@certichain/shared';
import { Router } from 'express';
import { z } from 'zod';
import { parse } from '../../lib/http';
import {
  getPublicInstitutionLogo,
  getPublicInstitutionProfile,
  lookupInstitutionCertificate,
} from './profile.service';

/**
 * Mounted at /api/public/institutions. No session, no body, no audit log. Only institutions that
 * explicitly published a profile exist here; everything else is a plain 404.
 */
export function createPublicInstitutionRouter() {
  const router = Router();
  const slugParam = z.object({ slug: institutionSlugSchema });

  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/:slug', async (req, res) => {
    const { slug } = parse(slugParam, req.params);
    res.json(await getPublicInstitutionProfile(slug));
  });

  router.get('/:slug/logo', async (req, res) => {
    const { slug } = parse(slugParam, req.params);
    const logo = await getPublicInstitutionLogo(slug);
    res.type(logo.mime).send(logo.bytes);
  });

  // Scoped verification search: does this public ID belong to this institution?
  router.get('/:slug/certificates', async (req, res) => {
    const { slug } = parse(slugParam, req.params);
    const { code } = parse(profileLookupQuerySchema, req.query);
    res.json(await lookupInstitutionCertificate(slug, code));
  });

  return router;
}
