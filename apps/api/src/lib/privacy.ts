import { createHmac, randomBytes } from 'node:crypto';
import { isIP } from 'node:net';
import { ipKeyGenerator } from 'express-rate-limit';
import { env } from '../config/env';
import { logger } from './logger';

/** Routes whose requests must never be logged or stored with the client's address. */
export const PUBLIC_API_PREFIX = '/api/public/';

let key: string | undefined;

/** The dedicated HMAC key. Production refuses to start without one (see config/env.ts). */
function hmacKey() {
  if (!key) {
    key = env.VERIFICATION_IP_HMAC_SECRET;
    if (!key) {
      key = randomBytes(32).toString('hex');
      logger.warn(
        'VERIFICATION_IP_HMAC_SECRET is not set: using a random per-process key. Set it outside development.',
      );
    }
  }
  return key;
}

const hmac = (purpose: string, value: string) =>
  createHmac('sha256', hmacKey()).update(`${purpose}\0${value}`).digest('hex');

/** The client address Express derived (honouring `trust proxy`), normalised; null if unusable. */
export function normalizeIp(ip: string | undefined): string | null {
  if (!ip) return null;
  const unmapped = ip.toLowerCase().startsWith('::ffff:') ? ip.slice(7) : ip;
  const candidate = isIP(unmapped) === 4 ? unmapped : ip;
  return isIP(candidate) ? candidate.toLowerCase() : null;
}

/**
 * Keyed HMAC-SHA256 (64 hex chars) of a verifier's IP for verification events. A plain or salted
 * hash would be reversible by enumerating the IPv4 space; the secret key prevents that.
 */
export function hashVerifierIp(ip: string | undefined): string | null {
  const normalized = normalizeIp(ip);
  return normalized ? hmac('verification-ip:v1', normalized) : null;
}

/** Rate-limit bucket: HMAC of the address (IPv6 grouped per /56), so counters hold no raw IPs. */
export function rateLimitKey(ip: string | undefined): string {
  const normalized = normalizeIp(ip);
  return normalized ? hmac('verification-rate:v1', ipKeyGenerator(normalized)) : 'unknown';
}

const FORWARDING_HEADERS = [
  'x-forwarded-for',
  'x-real-ip',
  'forwarded',
  'cf-connecting-ip',
  'true-client-ip',
  'x-client-ip',
];

interface SerializedRequest {
  url?: string;
  remoteAddress?: unknown;
  remotePort?: unknown;
  headers?: Record<string, unknown>;
  [key: string]: unknown;
}

/** pino-http request serializer: public verification requests are logged without client addresses. */
export function serializeRequestForLog(req: SerializedRequest): SerializedRequest {
  if (!req.url?.startsWith(PUBLIC_API_PREFIX)) return req;
  const { remoteAddress: _address, remotePort: _port, headers, ...rest } = req;
  const safeHeaders = { ...headers };
  for (const name of FORWARDING_HEADERS) delete safeHeaders[name];
  return { ...rest, headers: safeHeaders };
}

/** Keyed hash of what a verifier reported (a certificate ID or a PDF fingerprint), for duplicate counts. */
export const hashReportSubject = (subject: string) =>
  hmac('report-subject:v1', subject.toLowerCase());
