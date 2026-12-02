import { idParamSchema, walletProofSchema } from '@certichain/shared';
import { Router, type RequestHandler } from 'express';
import { parse } from '../../lib/http';
import { linkWallet, listWallets, unlinkWallet } from './wallet.service';

/**
 * Mounted at /api/wallets (requires a session). Manages the signed-in user's own wallets only.
 * Linking and unlinking require a recent sign-in (step-up), enforced in the service.
 */
export function createWalletsRouter(authLimiter: RequestHandler) {
  const router = Router();

  router.get('/', async (req, res) => {
    res.json(await listWallets(req));
  });

  router.post('/', authLimiter, async (req, res) => {
    res.status(201).json(await linkWallet(parse(walletProofSchema, req.body), req));
  });

  router.delete('/:id', authLimiter, async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    res.json(await unlinkWallet(id, req));
  });

  return router;
}
