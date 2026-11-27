import type { RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { env } from '../config/env';
import { forbidden, tooManyRequests } from '../lib/errors';
import { SESSION_COOKIE } from '../modules/auth/session';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF defence for cookie-authenticated requests. State-changing requests must come from
 * an allowed origin. Requests without Origin/Referer are only accepted when they carry no
 * session cookie (e.g. server-to-server or CLI usage), so they cannot ride a user's session.
 */
export const originCheck =
  (allowedOrigins: readonly string[]): RequestHandler =>
  (req, _res, next) => {
    if (SAFE_METHODS.has(req.method)) return next();

    let origin = req.get('origin');
    if (!origin) {
      const referer = req.get('referer');
      if (referer) {
        try {
          origin = new URL(referer).origin;
        } catch {
          origin = 'invalid';
        }
      }
    }

    if (origin) {
      if (!allowedOrigins.includes(origin)) throw forbidden('Origin not allowed', 'BAD_ORIGIN');
    } else if (req.cookies?.[SESSION_COOKIE]) {
      throw forbidden('Missing request origin', 'BAD_ORIGIN');
    }
    next();
  };

export interface RateLimitOptions {
  authMax?: number;
  authWindowMs?: number;
  apiPerMinute?: number;
}

const limiter = (windowMs: number, limit: number, message: string) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, _res, next) => next(tooManyRequests(message)),
  });

/** Created per app instance so each instance (and each test) has its own counters. */
export function createRateLimiters(options: RateLimitOptions = {}) {
  return {
    api: limiter(
      60_000,
      options.apiPerMinute ?? env.API_RATE_LIMIT_PER_MINUTE,
      'Too many requests. Please slow down.',
    ),
    auth: limiter(
      options.authWindowMs ?? env.AUTH_RATE_LIMIT_WINDOW_MINUTES * 60_000,
      options.authMax ?? env.AUTH_RATE_LIMIT_MAX,
      'Too many attempts. Please wait a few minutes and try again.',
    ),
  };
}
