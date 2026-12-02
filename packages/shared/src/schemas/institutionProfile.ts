import { z } from 'zod';
import { certificateCodeSchema } from './certificates';

/** Public URL slug: lowercase letters, digits and single hyphens (also enforced by a DB CHECK). */
export const institutionSlugSchema = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Invalid institution address');

export const profileLookupQuerySchema = z.object({ code: certificateCodeSchema });

/** What the public may see about an institution's standing. Never inferred from the database alone. */
export type PublicInstitutionStanding = 'VERIFIED' | 'PENDING' | 'SUSPENDED' | 'DEMO';

export interface PublicInstitutionProfile {
  slug: string;
  name: string;
  /** True when a logo is available at /api/public/institutions/:slug/logo */
  hasLogo: boolean;
  description: string | null;
  website: string | null;
  standing: PublicInstitutionStanding;
  /** Demo institutions are unverified sandbox test data */
  demo: boolean;
  /** Counts from the CertiChain database. Not on-chain proof by themselves. */
  records: { issued: number; anchored: number; active: number; revoked: number };
  /** What was read from the registry just now. Never a number the database claims. */
  registry: {
    network: string | null;
    chainId: number;
    address: string;
    issuerId: string;
    explorerUrl: string | null;
    /** null when the registry could not be read at this moment */
    suspendedOnChain: boolean | null;
  } | null;
  /** Issuing wallets recorded as authorised, each with the registry's own answer when readable */
  wallets: PublicInstitutionWallet[];
  /** Whether the on-chain evidence could be read right now */
  evidence: 'checked' | 'unavailable';
}

export interface PublicInstitutionWallet {
  address: string;
  /** 'ISSUE' | 'REVOKE' names, from the database record */
  permissions: string[];
  confirmedAt: string | null;
  /** Live registry answer: true when the registry grants this wallet issuing rights for this issuer */
  onChain: boolean | null;
  txHash: string | null;
  explorerUrl: string | null;
}

export interface PublicInstitutionLookup {
  /** True only when the code belongs to this institution */
  match: boolean;
  code: string;
}
