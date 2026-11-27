import {
  createInvitationSchema,
  idParamSchema,
  invitationListQuerySchema,
  updateUserSchema,
  userListQuerySchema,
} from '@certichain/shared';
import { Router } from 'express';
import { requireApprovedInstitution, requireRole, tenantId } from '../../middleware/auth';
import { parse } from '../../lib/http';
import { createInvitation, listInvitations, revokeInvitation } from './invitations.service';
import { listUsers, updateUser } from './users.service';

/** Mounted at /api/users. Institution admins manage their own institution's users. */
export function createUsersRouter() {
  const router = Router();
  router.use(requireRole('INSTITUTION_ADMIN'));

  router.get('/', async (req, res) => {
    res.json(await listUsers(tenantId(req), parse(userListQuerySchema, req.query)));
  });

  router.patch('/:id', async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    res.json(await updateUser(id, parse(updateUserSchema, req.body), req));
  });

  return router;
}

/** Mounted at /api/invitations. */
export function createInvitationsRouter() {
  const router = Router();
  router.use(requireRole('INSTITUTION_ADMIN'));

  router.get('/', async (req, res) => {
    res.json(await listInvitations(tenantId(req), parse(invitationListQuerySchema, req.query)));
  });

  // Unapproved institutions cannot invite people (abuse prevention)
  router.post('/', requireApprovedInstitution, async (req, res) => {
    res.status(201).json(await createInvitation(parse(createInvitationSchema, req.body), req));
  });

  router.delete('/:id', async (req, res) => {
    const { id } = parse(idParamSchema, req.params);
    res.json(await revokeInvitation(id, req));
  });

  return router;
}
