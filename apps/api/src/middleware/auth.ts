import { env } from '../config/env';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { Role } from '../generated/prisma/enums';
import { forbidden, unauthorized } from '../lib/errors';
import {
  clearSessionCookie,
  resolveSession,
  SESSION_COOKIE,
  type AuthContext,
} from '../modules/auth/session';

/** Attaches `req.auth` when a valid session cookie is present. Never rejects by itself. */
export const authenticate: RequestHandler = async (req, res, next) => {
  const token: unknown = req.cookies?.[SESSION_COOKIE];
  if (typeof token === 'string' && token) {
    const auth = await resolveSession(token);
    if (auth) req.auth = auth;
    else clearSessionCookie(res);
  }
  next();
};

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  if (!req.auth) throw unauthorized();
  next();
}

export const requireRole =
  (...roles: Role[]): RequestHandler =>
  (req, _res, next) => {
    if (!req.auth) throw unauthorized();
    if (!roles.includes(req.auth.user.role)) throw forbidden();
    next();
  };

/** Blocks institution users whose institution has not been approved by a platform admin yet. */
export const requireApprovedInstitution: RequestHandler = (req, _res, next) => {
  if (!req.auth) throw unauthorized();
  if (req.auth.institution?.status !== 'APPROVED') {
    throw forbidden(
      'Your institution is awaiting approval. This action is available once it is approved.',
      'INSTITUTION_NOT_APPROVED',
    );
  }
  // Sandbox institutions only work while the server's Demo Mode is on
  if (req.auth.institution.isDemo && !env.DEMO_MODE_ENABLED) {
    throw forbidden(
      'Demo Mode is turned off on this server, so demo institutions cannot issue.',
      'DEMO_MODE_DISABLED',
    );
  }
  next();
};

/** Authenticated context, for handlers placed behind `requireAuth`. */
export function getAuth(req: Request): AuthContext {
  if (!req.auth) throw unauthorized();
  return req.auth;
}

/**
 * The caller's institution id. Every institution-scoped query MUST filter by this value.
 * Platform admins have no institution and are rejected here.
 */
export function tenantId(req: Request): string {
  const id = getAuth(req).user.institutionId;
  if (!id) throw forbidden('This action requires an institution account');
  return id;
}
