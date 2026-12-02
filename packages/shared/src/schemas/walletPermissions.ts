import { z } from 'zod';
import { uuidSchema } from './common';

export const SIGNING_MODES = ['CUSTODIAL', 'WALLET'] as const;
export type SigningModeValue = (typeof SIGNING_MODES)[number];

export const WALLET_PERMISSION_STATUSES = [
  'PENDING_GRANT',
  'ACTIVE',
  'PENDING_REVOKE',
  'REVOKED',
] as const;
export type WalletPermissionStatusValue = (typeof WALLET_PERMISSION_STATUSES)[number];

const txHashSchema = z
  .string()
  .regex(/^0x[0-9a-fA-F]{64}$/, 'Must be a 0x-prefixed 32-byte transaction hash')
  .transform((v) => v.toLowerCase());

/** An institution admin asks for on-chain permissions for a team member's linked wallet. */
export const requestWalletPermissionSchema = z.object({ walletId: uuidSchema });
/** The platform admin reports the transaction their wallet sent. */
export const confirmWalletTransactionSchema = z.object({ txHash: txHashSchema });
export const rotateWalletPrepareSchema = z.object({ newWalletId: uuidSchema });
export const rotateWalletConfirmSchema = z.object({
  newWalletId: uuidSchema,
  txHash: txHashSchema,
});
export const updateSigningModeSchema = z.object({ mode: z.enum(SIGNING_MODES) });
export const walletPermissionListQuerySchema = z.object({
  status: z.enum(WALLET_PERMISSION_STATUSES).optional(),
});

/** Unsigned transaction the platform admin signs in MetaMask. */
export interface PreparedTransaction {
  chainId: number;
  to: string;
  data: string;
  /** Human-readable summary shown before signing */
  summary: string;
}
