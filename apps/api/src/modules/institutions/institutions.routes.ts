import {
  confirmWalletTransactionSchema,
  idParamSchema,
  institutionListQuerySchema,
  requestWalletPermissionSchema,
  rotateWalletConfirmSchema,
  rotateWalletPrepareSchema,
  updateSigningModeSchema,
  walletPermissionListQuerySchema,
  updateInstitutionSchema,
  updateInstitutionStatusSchema,
  verifiedIdentityChangeSchema,
} from '@certichain/shared';
import express, { Router } from 'express';
import { requireRole, tenantId } from '../../middleware/auth';
import { parse } from '../../lib/http';
import { logger } from '../../lib/logger';
import {
  changeInstitutionStatus,
  changeVerifiedIdentity,
  getInstitution,
  getInstitutionForAdmin,
  listInstitutions,
  updateOwnInstitution,
} from './institutions.service';
import { MAX_LOGO_BYTES, getOwnLogo, removeOwnLogo, setOwnLogo } from './profile.service';
import {
  autoAuthorizeDemoRequest,
  confirmSuspensionSync,
  confirmWalletRotation,
  confirmWalletTransaction,
  getInstitutionWalletState,
  listAdminWalletPermissions,
  prepareSuspensionSync,
  queueWalletRemoval,
  prepareWalletRotation,
  prepareWalletTransaction,
  requestWalletPermission,
  setSigningMode,
  withdrawWalletPermission,
} from '../wallet/permissions.service';

/** The caller's own institution. */
export function createInstitutionRouter() {
  const router = Router();

  router.get('/', requireRole('INSTITUTION_ADMIN', 'ISSUER'), async (req, res) => {
    res.json(await getInstitution(tenantId(req)));
  });

  router.patch('/', requireRole('INSTITUTION_ADMIN'), async (req, res) => {
    res.json(await updateOwnInstitution(parse(updateInstitutionSchema, req.body), req));
  });

  // Logo for the public profile: raw PNG/JPEG body, sniffed server-side, admins only
  router.get('/logo', requireRole('INSTITUTION_ADMIN'), async (req, res) => {
    const logo = await getOwnLogo(tenantId(req));
    res.type(logo.mime).set('Cache-Control', 'no-store').send(logo.bytes);
  });
  router.put(
    '/logo',
    requireRole('INSTITUTION_ADMIN'),
    express.raw({ type: () => true, limit: MAX_LOGO_BYTES + 1024 }),
    async (req, res) => {
      res.json(await setOwnLogo(req.body, req));
    },
  );
  router.delete('/logo', requireRole('INSTITUTION_ADMIN'), async (req, res) => {
    res.json(await removeOwnLogo(req));
  });

  // On-chain wallet permissions and signing mode (institution admins only, scoped to the caller's institution)
  router.get('/wallet-permissions', requireRole('INSTITUTION_ADMIN'), async (req, res) => {
    // A sandbox authorisation that was mined but not yet recorded (lagging RPC) is finished here
    // through the normal verifier; nothing is sent and the database is never edited directly.
    const before = await getInstitutionWalletState(tenantId(req));
    const stuck = before.permissions.filter((i) => i.status === 'PENDING_GRANT').slice(0, 3);
    let healed = false;
    for (const item of stuck) {
      try {
        healed = !!(await autoAuthorizeDemoRequest(item.id, req, { healOnly: true })) || healed;
      } catch (err) {
        logger.warn({ err }, 'Could not finish a mined sandbox authorisation');
      }
    }
    res.json(healed ? await getInstitutionWalletState(tenantId(req)) : before);
  });

  router.post('/wallet-permissions', requireRole('INSTITUTION_ADMIN'), async (req, res) => {
    const { walletId } = parse(requestWalletPermissionSchema, req.body);
    const requested = await requestWalletPermission(walletId, req);
    let result: unknown = requested;
    try {
      // Local demo sandbox only (off unless configured); a failure leaves the normal request in place
      result = (await autoAuthorizeDemoRequest(requested.id, req)) ?? requested;
    } catch (err) {
      logger.warn({ err }, 'Automatic demo wallet authorisation failed');
    }
    res.status(201).json(result);
  });

  router.delete('/wallet-permissions/:id', requireRole('INSTITUTION_ADMIN'), async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    res.json(await withdrawWalletPermission(id, req));
  });

  router.put('/signing-mode', requireRole('INSTITUTION_ADMIN'), async (req, res) => {
    res.json(await setSigningMode(parse(updateSigningModeSchema, req.body).mode, req));
  });

  return router;
}

/** Platform-admin institution management. */
export function createAdminRouter() {
  const router = Router();
  router.use(requireRole('PLATFORM_ADMIN'));

  router.get('/institutions', async (req, res) => {
    res.json(await listInstitutions(parse(institutionListQuerySchema, req.query)));
  });

  router.get('/institutions/:id', async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    res.json(await getInstitutionForAdmin(id));
  });

  router.patch('/institutions/:id/identity', async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    res.json(await changeVerifiedIdentity(id, parse(verifiedIdentityChangeSchema, req.body), req));
  });

  router.patch('/institutions/:id/status', async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    res.json(
      await changeInstitutionStatus(id, parse(updateInstitutionStatusSchema, req.body), req),
    );
  });

  // On-chain wallet management: the API prepares transactions and verifies them; the admin signs in MetaMask
  router.get('/wallet-permissions', async (req, res) => {
    res.json(await listAdminWalletPermissions(parse(walletPermissionListQuerySchema, req.query)));
  });

  router.post('/wallet-permissions/:id/remove', async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    res.json(await queueWalletRemoval(id, req));
  });

  router.post('/wallet-permissions/:id/prepare', async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    res.json(await prepareWalletTransaction(id));
  });

  router.post('/wallet-permissions/:id/confirm', async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    res.json(
      await confirmWalletTransaction(
        id,
        parse(confirmWalletTransactionSchema, req.body).txHash,
        req,
      ),
    );
  });

  router.post('/wallet-permissions/:id/rotate/prepare', async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    res.json(
      await prepareWalletRotation(id, parse(rotateWalletPrepareSchema, req.body).newWalletId),
    );
  });

  router.post('/wallet-permissions/:id/rotate/confirm', async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    const body = parse(rotateWalletConfirmSchema, req.body);
    res.json(await confirmWalletRotation(id, body.newWalletId, body.txHash, req));
  });

  router.post('/institutions/:id/suspension/prepare', async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    res.json(await prepareSuspensionSync(id));
  });

  router.post('/institutions/:id/suspension/confirm', async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    res.json(
      await confirmSuspensionSync(id, parse(confirmWalletTransactionSchema, req.body).txHash, req),
    );
  });

  return router;
}
