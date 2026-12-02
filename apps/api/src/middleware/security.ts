import type { RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { env, isProduction } from '../config/env';
import { forbidden, tooManyRequests } from '../lib/errors';
import { rateLimitKey } from '../lib/privacy';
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
      if (!allowedOrigins.includes(origin)) {
        // Development only: tell the developer exactly what to configure (e.g. an HTTPS dev tunnel)
        throw forbidden(
          isProduction
            ? 'Origin not allowed'
            : `Origin not allowed. To use ${origin} in development, add it to WEB_ORIGIN in apps/api/.env and restart the API.`,
          'BAD_ORIGIN',
        );
      }
    } else if (req.cookies?.[SESSION_COOKIE]) {
      throw forbidden('Missing request origin', 'BAD_ORIGIN');
    }
    next();
  };

export interface RateLimitOptions {
  authMax?: number;
  authWindowMs?: number;
  walletMax?: number;
  signingPerMinute?: number;
  apiPerMinute?: number;
  publicVerifyPerMinute?: number;
  reportsPerHour?: number;
  employerPer10Min?: number;
}

const limiter = (
  windowMs: number,
  limit: number,
  message: string,
  extra: Partial<Parameters<typeof rateLimit>[0]> = {},
) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, _res, next) => next(tooManyRequests(message)),
    ...extra,
  });

/**
 * Production is strict (10 password attempts, 20 wallet attempts per window and IP). Development and
 * tests share one localhost IP across many manual attempts, so the defaults are far higher there.
 * Explicit settings always win.
 */
export function effectiveAuthLimits(nodeEnv = env.NODE_ENV) {
  const strict = nodeEnv === 'production';
  return {
    auth: env.AUTH_RATE_LIMIT_MAX ?? (strict ? 10 : 200),
    wallet: env.WALLET_RATE_LIMIT_MAX ?? (strict ? 20 : 200),
  };
}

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
      options.authMax ?? effectiveAuthLimits().auth,
      'Too many attempts. Please wait a few minutes and try again.',
    ),
    wallet: limiter(
      options.authWindowMs ?? env.AUTH_RATE_LIMIT_WINDOW_MINUTES * 60_000,
      options.walletMax ?? effectiveAuthLimits().wallet,
      'Too many wallet attempts. Please wait a few minutes and try again.',
    ),
    // Each signed-in user has a budget; preparing a transaction signs a platform co-signature
    signing: limiter(
      60_000,
      options.signingPerMinute ?? env.SIGNING_RATE_LIMIT_PER_MINUTE,
      'Too many signing requests. Please wait a minute and try again.',
      {
        keyGenerator: (req) => req.auth?.user.id ?? rateLimitKey(req.ip),
        validate: { keyGeneratorIpFallback: false },
      },
    ),
    // Anonymous suspicious-certificate reports: a few per address per hour
    report: limiter(
      60 * 60_000,
      options.reportsPerHour ?? env.REPORT_RATE_LIMIT_PER_HOUR,
      'Too many reports from this connection. Please try again later.',
      {
        keyGenerator: (req) => rateLimitKey(req.ip),
        validate: { keyGeneratorIpFallback: false },
      },
    ),
    // Employer bulk verification: each request can check up to 50 credentials, so few per window
    employer: limiter(
      10 * 60_000,
      options.employerPer10Min ?? env.EMPLOYER_RATE_LIMIT_PER_10_MIN,
      'Too many bulk verification requests. Please wait a few minutes and try again.',
      {
        keyGenerator: (req) => rateLimitKey(req.ip),
        validate: { keyGeneratorIpFallback: false },
      },
    ),
    // Keyed by an HMAC of the address (IPv6 per /56), so not even memory holds raw verifier IPs
    publicVerify: limiter(
      60_000,
      options.publicVerifyPerMinute ?? env.PUBLIC_VERIFY_RATE_LIMIT_PER_MINUTE,
      'Too many verification requests. Please wait a minute and try again.',
      {
        keyGenerator: (req) => rateLimitKey(req.ip),
        // rateLimitKey applies ipKeyGenerator itself
        validate: { keyGeneratorIpFallback: false },
      },
    ),
  };
}
