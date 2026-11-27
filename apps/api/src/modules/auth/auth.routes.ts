import {
  acceptInvitationSchema,
  changePasswordSchema,
  invitationTokenSchema,
  loginSchema,
  registerSchema,
} from '@certichain/shared';
import { Router, type RequestHandler } from 'express';
import { getAuth, requireAuth } from '../../middleware/auth';
import { parse } from '../../lib/http';
import { acceptInvitation, getInvitationByToken } from '../users/invitations.service';
import { changePassword, getMe, login, logout, registerInstitution } from './auth.service';
import { clearSessionCookie, setSessionCookie } from './session';

export function createAuthRouter(authLimiter: RequestHandler) {
  const router = Router();

  router.post('/register', authLimiter, async (req, res) => {
    const input = parse(registerSchema, req.body);
    const { token, user, institution } = await registerInstitution(input, req);
    setSessionCookie(res, token);
    res.status(201).json({ user, institution });
  });

  router.post('/login', authLimiter, async (req, res) => {
    const input = parse(loginSchema, req.body);
    const { token, user, institution } = await login(input, req);
    setSessionCookie(res, token);
    res.json({ user, institution });
  });

  router.post('/logout', async (req, res) => {
    await logout(req);
    clearSessionCookie(res);
    res.status(204).end();
  });

  router.get('/me', requireAuth, async (req, res) => {
    res.json(await getMe(getAuth(req).user.id));
  });

  router.post('/change-password', requireAuth, authLimiter, async (req, res) => {
    await changePassword(parse(changePasswordSchema, req.body), req);
    res.status(204).end();
  });

  router.get('/invitations/:token', async (req, res) => {
    const token = parse(invitationTokenSchema, req.params.token);
    res.json(await getInvitationByToken(token));
  });

  router.post('/invitations/:token/accept', authLimiter, async (req, res) => {
    const token = parse(invitationTokenSchema, req.params.token);
    const input = parse(acceptInvitationSchema, req.body);
    const { token: sessionToken, user } = await acceptInvitation(token, input, req);
    setSessionCookie(res, sessionToken);
    res.status(201).json(await getMe(user.id));
  });

  return router;
}
