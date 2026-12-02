import { keccak_256 } from '@noble/hashes/sha3.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

/**
 * Sign-In with Ethereum (EIP-4361) helpers shared by the API (which builds and stores the exact
 * message) and the web app (which only displays and signs it). Signing a message never sends a
 * transaction and never costs gas.
 */

export const WALLET_CHALLENGE_PURPOSES = ['LOGIN', 'SIGNUP', 'LINK'] as const;
export type WalletChallengePurpose = (typeof WALLET_CHALLENGE_PURPOSES)[number];

/** Distinct, human-readable statements make purpose confusion visible to the signer too. */
export const WALLET_STATEMENTS: Readonly<Record<WalletChallengePurpose, string>> = {
  LOGIN:
    'Sign in to CertiChain with this wallet. This request does not send a transaction or cost any gas.',
  SIGNUP:
    'Create a CertiChain account secured by this wallet. This request does not send a transaction or cost any gas.',
  LINK: 'Link this wallet to your CertiChain account. This request does not send a transaction or cost any gas.',
};

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
export const isAddress = (value: string) => ADDRESS_RE.test(value);

/** EIP-55 mixed-case checksum encoding (as wallets display addresses). */
export function toChecksumAddress(address: string): string {
  if (!isAddress(address)) throw new Error('Invalid address');
  const lower = address.slice(2).toLowerCase();
  const hash = bytesToHex(keccak_256(utf8ToBytes(lower)));
  let out = '0x';
  for (let i = 0; i < 40; i++) {
    out += parseInt(hash[i]!, 16) >= 8 ? lower[i]!.toUpperCase() : lower[i]!;
  }
  return out;
}

/** "0x1234…abcd" for compact display. */
export const shortAddress = (address: string) =>
  isAddress(address) ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;

export interface SiweFields {
  /** RFC 3986 authority of the requesting site, e.g. "certichain.example" or "localhost:5173". */
  domain: string;
  address: string;
  statement: string;
  /** Origin of the requesting site, e.g. "https://certichain.example". */
  uri: string;
  chainId: number;
  /** At least 8 alphanumeric characters. */
  nonce: string;
  issuedAt: Date;
  expirationTime: Date;
}

/** Builds the exact EIP-4361 message text (the address is rendered in EIP-55 checksum form). */
export function buildSiweMessage(f: SiweFields): string {
  if (!/^[A-Za-z0-9]{8,}$/.test(f.nonce)) throw new Error('Invalid nonce');
  if (f.statement.includes('\n')) throw new Error('Statement must be a single line');
  return [
    `${f.domain} wants you to sign in with your Ethereum account:`,
    toChecksumAddress(f.address),
    '',
    f.statement,
    '',
    `URI: ${f.uri}`,
    'Version: 1',
    `Chain ID: ${f.chainId}`,
    `Nonce: ${f.nonce}`,
    `Issued At: ${f.issuedAt.toISOString()}`,
    `Expiration Time: ${f.expirationTime.toISOString()}`,
  ].join('\n');
}

/** Extracts the nonce line of an EIP-4361 message, or null. Used only to find the stored challenge. */
export function siweNonce(message: string): string | null {
  return /^Nonce: ([A-Za-z0-9]{8,})$/m.exec(message)?.[1] ?? null;
}
