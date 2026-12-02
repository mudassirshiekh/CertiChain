/**
 * Blockchain Proof Explorer payloads. Everything here is public chain data or a fingerprint: no
 * personal data. `verified` is true only when this server read a successful receipt from the
 * record's own registry and found the matching event for this certificate; anything else is
 * reported as it is (pending, unavailable, failed, mismatch) and never as verified.
 */
export type ProofStatus =
  'CONFIRMED' | 'PENDING' | 'FAILED' | 'UNAVAILABLE' | 'MISMATCH' | 'NOT_RECORDED';

export interface ProofEvent {
  name: string;
  /** Decoded arguments, rendered as strings (hashes, timestamps). Only this certificate's events. */
  args: Record<string, string>;
  logIndex: number;
}

export interface TransactionProof {
  kind: 'ISSUANCE' | 'REVOCATION';
  status: ProofStatus;
  verified: boolean;
  /** Plain-language explanation of the status. */
  note: string;
  txHash: string | null;
  explorerUrl: string | null;
  blockNumber: string | null;
  blockTimestamp: string | null;
  confirmations: number | null;
  requiredConfirmations: number | null;
  /** Sender of the transaction as read from the chain. */
  signer: string | null;
  signerUrl: string | null;
  signingMethod: 'WALLET' | 'CUSTODIAL' | null;
  gasUsed: string | null;
  gasPriceWei: string | null;
  feeWei: string | null;
  feeNative: string | null;
  nativeSymbol: string | null;
  /** Certificates issued by the same transaction (bulk issuance), when more than one. */
  batchSize: number | null;
  events: ProofEvent[];
}

export interface BlockchainProof {
  code: string;
  demo: boolean;
  registry: {
    chainId: number | null;
    chainName: string | null;
    address: string | null;
    addressUrl: string | null;
    /** Which of this server's registries holds the record; UNKNOWN for an unrecognised deployment. */
    type: 'PRODUCTION' | 'SANDBOX' | 'UNKNOWN';
  };
  fingerprints: {
    certIdHash: string;
    dataHash: string | null;
    fileHash: string | null;
  };
  issuance: TransactionProof;
  revocation: TransactionProof | null;
  checkedAt: string;
}
