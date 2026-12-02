import { idParamSchema, walletAddressSchema } from '@certichain/shared';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { parse } from '../../lib/http';
import { requireApprovedInstitution, requireRole, tenantId } from '../../middleware/auth';
import {
  getJob,
  listOpenJobs,
  prepareJobTransaction,
  recheckJob,
  submitJobTransaction,
} from './anchoring.service';

const prepareSchema = z.object({ wallet: walletAddressSchema });
const submitSchema = z.object({
  txHash: z
    .string()
    .regex(/^0x[0-9a-fA-F]{64}$/, 'Enter a valid transaction hash')
    .transform((v) => v.toLowerCase()),
});

/**
 * Wallet-signed anchoring (institutions in WALLET signing mode). The server prepares the
 * transaction from its own records and verifies what the wallet sent; it never signs for the
 * institution. Every route is scoped to the caller's institution.
 */
export function createAnchoringRouter(signingLimiter: RequestHandler) {
  const router = Router();
  router.use(requireRole('INSTITUTION_ADMIN', 'ISSUER'));
  router.use(signingLimiter);

  router.get('/jobs', async (req, res) => {
    res.json(await listOpenJobs(tenantId(req)));
  });

  router.get('/jobs/:id', async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    res.json(await getJob(id, tenantId(req)));
  });

  // POST: preparing issuance creates a platform co-signature (audited), so it is not a safe GET
  router.post('/jobs/:id/transaction', requireApprovedInstitution, async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    const { wallet } = parse(prepareSchema, req.body);
    res.json(await prepareJobTransaction(id, wallet, req));
  });

  router.post('/jobs/:id/submitted', requireApprovedInstitution, async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    res.json(await submitJobTransaction(id, parse(submitSchema, req.body).txHash, req));
  });

  router.post('/jobs/:id/verify', async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    res.json(await recheckJob(id, tenantId(req)));
  });

  return router;
}
