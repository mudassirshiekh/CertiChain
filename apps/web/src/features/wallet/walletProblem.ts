import { errorMessage } from '@/lib/api';
import { WalletError } from '@/lib/wallet';

export interface WalletProblem {
  message: string;
  /** Sanitised wallet detail (method, code, wallet text without addresses); for support. */
  details?: string;
}

/** A wallet failure as plain words plus, when the wallet gave one, a technical detail. */
export function toWalletProblem(err: unknown): WalletProblem {
  if (err instanceof WalletError) return { message: err.message, details: err.details };
  return { message: errorMessage(err) };
}
