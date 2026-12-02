import { CERTIFICATE_CODE_ALPHABET } from '@certichain/shared';
import { randomBytes, randomInt } from 'node:crypto';

/** Public certificate id, e.g. CC-7K3M-9QX2-WD4P-HN8T (~79 bits, cryptographically random). */
export function generateCertificateCode(): string {
  const groups = Array.from({ length: 4 }, () =>
    Array.from(
      { length: 4 },
      () => CERTIFICATE_CODE_ALPHABET[randomInt(CERTIFICATE_CODE_ALPHABET.length)],
    ).join(''),
  );
  return `CC-${groups.join('-')}`;
}

/** 32 random bytes as 64 hex chars, mixed into the certificate data hash. */
export const generateSalt = () => randomBytes(32).toString('hex');

/** Public badge verification id, e.g. BG-7K3M-9QX2-WD4P-HN8T (same alphabet and strength as certificate ids). */
export const generateBadgeCode = () => generateCertificateCode().replace(/^CC-/, 'BG-');
