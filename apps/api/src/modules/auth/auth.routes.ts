import { env } from '../../config/env';
import {
  acceptInvitationSchema,
  changePasswordSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  tokenParamSchema,
  invitationTokenSchema,
  loginSchema,
  registerSchema,
  setPasswordSchema,
  walletAcceptInvitationSchema,
  studentRegisterSchema,
  walletStudentRegisterSchema,
  claimTokenSchema,
  walletChallengeSchema,
  walletProofSchema,
  walletRegisterSchema,
} from '@certichain/shared';
import { Router, type RequestHandler } from 'express';
import { getAuth, requireAuth } from '../../middleware/auth';
import { parse } from '../../lib/http';
import { acceptInvitation, getInvitationByToken } from '../users/invitations.service';
import {
  createWalletChallenge,
  walletAcceptInvitation,
  walletAuthConfig,
  walletLogin,
  walletRegister,
  walletRegisterStudent,
} from '../wallet/wallet.service';
import { previewClaim } from '../student/claims.service';
import {
  changePassword,
  getMe,
  login,
  logout,
  registerInstitution,
  registerStudent,
  setPassword,
} from './auth.service';
import {
  requestPasswordReset,
  resetPassword,
  sendVerificationEmail,
  verifyEmail,
} from './email.service';
import { clearSessionCookie, setSessionCookie } from './session';

export function createAuthRouter(authLimiter: RequestHandler, walletLimiter: RequestHandler) {
  const router = Router();

  // Email verification and recovery. Public ones share the auth rate limit and never reveal accounts.
  router.post('/forgot-password', authLimiter, (req, res) => {
    const { email } = parse(forgotPasswordSchema, req.body);
    void requestPasswordReset(email, req); // answered before any lookup, identical for every address
    res.status(202).json({ ok: true });
  });
  router.post('/reset-password', authLimiter, async (req, res) => {
    const { token, password } = parse(resetPasswordSchema, req.body);
    await resetPassword(token, password, req);
    clearSessionCookie(res);
    res.json({ ok: true });
  });
  router.post('/verify-email', authLimiter, async (req, res) => {
    await verifyEmail(parse(tokenParamSchema, req.body).token, req);
    res.json({ ok: true });
  });
  router.post('/resend-verification', authLimiter, requireAuth, async (req, res) => {
    const result = await sendVerificationEmail(getAuth(req).user.id);
    res.status(result.outcome === 'cooldown' ? 429 : 202).json(result);
  });

  router.post('/register', authLimiter, async (req, res) => {
    const input = parse(registerSchema, req.body);
    const { token, user } = await registerInstitution(input, req);
    setSessionCookie(res, token);
    res.status(201).json(await getMe(user.id));
  });

  // Student accounts: personal, no institution, no admin rights
  router.post('/student/register', authLimiter, async (req, res) => {
    const { token, user } = await registerStudent(parse(studentRegisterSchema, req.body), req);
    setSessionCookie(res, token);
    res.status(201).json(await getMe(user.id));
  });

  router.post('/student/wallet-register', walletLimiter, async (req, res) => {
    const { token, user, institution, authMethods } = await walletRegisterStudent(
      parse(walletStudentRegisterSchema, req.body),
      req,
    );
    setSessionCookie(res, token);
    res.status(201).json({ user, institution, authMethods });
  });

  // What a claim link may reveal to whoever holds it: the institution and a hint of the invited email
  router.get('/claims/:token', authLimiter, async (req, res) => {
    res.json(await previewClaim(parse(claimTokenSchema, req.params.token)));
  });

  router.post('/login', authLimiter, async (req, res) => {
    const input = parse(loginSchema, req.body);
    const { token, user, institution, authMethods } = await login(input, req);
    setSessionCookie(res, token);
    res.json({ user, institution, authMethods });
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

  router.post('/set-password', requireAuth, authLimiter, async (req, res) => {
    await setPassword(parse(setPasswordSchema, req.body), req);
    res.status(204).end();
  });

  /** Public, non-sensitive switches the sign-up page needs to explain what will happen. */
  router.get('/config', (_req, res) => {
    res.json({ demoMode: env.DEMO_MODE_ENABLED });
  });

  // ── Wallet (MetaMask, Sign-In with Ethereum). Signing never sends a transaction. ──

  router.get('/wallet/config', (_req, res) => {
    res.json(walletAuthConfig());
  });

  router.post('/wallet/challenge', walletLimiter, async (req, res) => {
    res.status(201).json(await createWalletChallenge(parse(walletChallengeSchema, req.body), req));
  });

  router.post('/wallet/login', walletLimiter, async (req, res) => {
    const { token, user, institution, authMethods } = await walletLogin(
      parse(walletProofSchema, req.body),
      req,
    );
    setSessionCookie(res, token);
    res.json({ user, institution, authMethods });
  });

  router.post('/wallet/register', walletLimiter, async (req, res) => {
    const { token, user, institution, authMethods } = await walletRegister(
      parse(walletRegisterSchema, req.body),
      req,
    );
    setSessionCookie(res, token);
    res.status(201).json({ user, institution, authMethods });
  });

  router.post('/invitations/:token/accept-wallet', walletLimiter, async (req, res) => {
    const token = parse(invitationTokenSchema, req.params.token);
    const input = parse(walletAcceptInvitationSchema, req.body);
    const {
      token: sessionToken,
      user,
      institution,
      authMethods,
    } = await walletAcceptInvitation(token, input, req);
    setSessionCookie(res, sessionToken);
    res.status(201).json({ user, institution, authMethods });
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
