import { z } from 'zod';

const day = z.iso.date();

/** Optional inclusive UTC date range. Both missing means "all time". */
export const analyticsQuerySchema = z
  .object({ from: day.optional(), to: day.optional() })
  .refine((v) => !v.from || !v.to || v.from <= v.to, {
    path: ['to'],
    message: '"to" must not be before "from"',
  });
export type AnalyticsQuery = z.infer<typeof analyticsQuerySchema>;

export interface CountPoint {
  /** YYYY-MM-DD (daily) or YYYY-MM (monthly) */
  period: string;
  count: number;
}
export interface LabelCount {
  label: string;
  count: number;
}

export interface AnalyticsFeeRow {
  chainId: number;
  chainName: string;
  symbol: string;
  testnet: boolean;
  transactions: number;
  /** Transactions whose receipt cost was stored; the rest predate cost recording or could not be read */
  withRecordedFee: number;
  gasUsed: string;
  /** Total fee in wei (string: it can exceed 2^53) for the transactions that have a recorded fee */
  feeWei: string;
}

export interface Analytics {
  range: { from: string | null; to: string | null };
  isDemo: boolean;
  generatedAt: string;
  /** Where each block comes from. Nothing here is re-read from the chain. */
  sources: { database: string; blockchain: string };
  totals: {
    total: number;
    anchored: number;
    active: number;
    revoked: number;
    expired: number;
    pending: number;
    failed: number;
  };
  issuance: { daily: CountPoint[]; monthly: CountPoint[] };
  byCourse: LabelCount[];
  byTemplate: LabelCount[];
  verification: {
    total: number;
    byMethod: { ID: number; QR: number; UPLOAD: number };
    byResult: Record<string, number>;
    daily: CountPoint[];
    /** Lookups of unknown IDs cannot be tied to an institution and are not counted here */
    note: string;
  };
  claims: {
    recipients: number;
    recipientsWithCertificates: number;
    claimedRecipients: number;
    claimRate: number | null;
    invitations: {
      sent: number;
      used: number;
      pending: number;
      expired: number;
      cancelled: number;
    };
  };
  blockchain: {
    issueTransactions: number;
    revokeTransactions: number;
    totalTransactions: number;
    certificatesAnchored: number;
    certificatesPerTransaction: number | null;
    fees: AnalyticsFeeRow[];
    feeNote: string;
  };
}
