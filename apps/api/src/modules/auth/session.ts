import type { CookieOptions, Request, Response } from 'express';
import { env, isProduction } from '../../config/env';
import { prisma, type Db } from '../../db/prisma';
import type { InstitutionStatus, Role, UserStatus } from '../../generated/prisma/enums';
import { requestContext } from '../../lib/http';
import { generateToken, sha256Hex } from '../../lib/security';

// `__Host-` prefix: browser enforces Secure, Path=/ and no Domain (production only, needs HTTPS)
export const SESSION_COOKIE = isProduction ? '__Host-cc_session' : 'cc_session';

const HOUR = 60 * 60 * 1000;
const TOUCH_INTERVAL_MS = 5 * 60 * 1000;

export interface AuthContext {
  sessionId: string;
  user: {
    id: string;
    name: string;
    email: string;
    role: Role;
    status: UserStatus;
    institutionId: string | null;
  };
  institution: { id: string; name: string; slug: string; status: InstitutionStatus } | null;
}

const cookieOptions = (): CookieOptions => ({
  httpOnly: true,
  secure: isProduction,
  sameSite: 'lax',
  path: '/',
});

export async function createSession(db: Db, userId: string, req: Request): Promise<string> {
  const token = generateToken();
  const { ipAddress, userAgent } = requestContext(req);
  await db.session.create({
    data: {
      tokenHash: sha256Hex(token),
      userId,
      expiresAt: new Date(Date.now() + env.SESSION_TTL_HOURS * HOUR),
      ipAddress,
      userAgent,
    },
  });
  return token;
}

export function setSessionCookie(res: Response, token: string) {
  res.cookie(SESSION_COOKIE, token, { ...cookieOptions(), maxAge: env.SESSION_TTL_HOURS * HOUR });
}

export function clearSessionCookie(res: Response) {
  res.clearCookie(SESSION_COOKIE, cookieOptions());
}

/** Institutions in these states may not use the app at all. */
export const BLOCKED_INSTITUTION_STATUSES: readonly InstitutionStatus[] = ['SUSPENDED', 'REJECTED'];

/** Returns the auth context for a raw cookie token, or null if invalid/expired. */
export async function resolveSession(token: string): Promise<AuthContext | null> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;

  const session = await prisma.session.findUnique({
    where: { tokenHash: sha256Hex(token) },
    include: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          status: true,
          institutionId: true,
          institution: { select: { id: true, name: true, slug: true, status: true } },
        },
      },
    },
  });
  if (!session) return null;

  const now = Date.now();
  const idleExpired = now - session.lastUsedAt.getTime() > env.SESSION_IDLE_TIMEOUT_HOURS * HOUR;
  const { institution, ...user } = session.user;
  const blocked =
    user.status !== 'ACTIVE' ||
    (institution !== null && BLOCKED_INSTITUTION_STATUSES.includes(institution.status));

  if (session.expiresAt.getTime() <= now || idleExpired || blocked) {
    await prisma.session.deleteMany({ where: { id: session.id } });
    return null;
  }

  if (now - session.lastUsedAt.getTime() > TOUCH_INTERVAL_MS) {
    await prisma.session.update({ where: { id: session.id }, data: { lastUsedAt: new Date() } });
  }

  return { sessionId: session.id, user, institution };
}

export async function revokeUserSessions(db: Db, userId: string, exceptSessionId?: string) {
  await db.session.deleteMany({
    where: { userId, ...(exceptSessionId && { id: { not: exceptSessionId } }) },
  });
}

export async function deleteExpiredSessions() {
  const idleCutoff = new Date(Date.now() - env.SESSION_IDLE_TIMEOUT_HOURS * HOUR);
  const { count } = await prisma.session.deleteMany({
    where: { OR: [{ expiresAt: { lte: new Date() } }, { lastUsedAt: { lt: idleCutoff } }] },
  });
  return count;
}
