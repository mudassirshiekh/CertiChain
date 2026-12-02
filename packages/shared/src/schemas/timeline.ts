/**
 * Certificate lifecycle timeline. Every entry is a recorded fact: nothing is inferred for records
 * that predate an event log. `source` separates what the blockchain proves from what CertiChain
 * recorded off-chain; an on-chain entry is `verified` only when the Proof Explorer verified it.
 */
export type LifecycleKind =
  | 'CREATED'
  | 'BATCH_VALIDATED'
  | 'FINGERPRINTED'
  | 'SIGNATURE_REQUESTED'
  | 'TRANSACTION_SUBMITTED'
  | 'ANCHOR_FAILED'
  | 'ANCHOR_RETRIED'
  | 'ISSUED_ON_CHAIN'
  | 'REVOCATION_REQUESTED'
  | 'REVOKED_ON_CHAIN'
  | 'REISSUED'
  | 'REPLACES';

export interface LifecycleEvent {
  id: string;
  kind: LifecycleKind;
  title: string;
  /** ISO time, UTC. Null only for an expected on-chain step that has not happened yet. */
  at: string | null;
  source: 'ONCHAIN' | 'OFFCHAIN';
  /** On-chain entries: true only when the receipt and event were read and verified. */
  verified: boolean;
  /** Non-blocking explanation, e.g. why an on-chain entry is pending or unverified. */
  detail: string | null;
  /** Institution users only: the person who did it. Never present on the public timeline. */
  actor: { name: string; role: string } | null;
  txHash: string | null;
  blockNumber: string | null;
  explorerUrl: string | null;
  /** Related certificate (reissue links), by ID code. */
  relatedCode: string | null;
}

export interface CertificateTimeline {
  code: string;
  demo: boolean;
  events: LifecycleEvent[];
  /** True when the record has no off-chain history beyond its creation (e.g. historical records). */
  historyIncomplete: boolean;
  checkedAt: string;
}
